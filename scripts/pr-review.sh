#!/usr/bin/env bash
# The review threads still open on a pull request: each one blocks the merge, since main requires
# every conversation resolved, a person's as well as a bot's.
#
#   scripts/pr-review.sh <PR number>
#     Lists the unresolved threads a bot (Codex, CodeRabbit, CodeQL) started, one line per thread,
#     tab-separated: comment id, thread id, bot, path:line, priority, title. The priority is Codex's
#     badge (P1) or CodeRabbit's severity (Major), "-" when the bot gives none. A thread on a whole
#     file shows its path alone. A thread whose code has since moved shows its original line,
#     marked "(outdated)". Prints nothing when every bot thread is resolved.
#   scripts/pr-review.sh --all <PR number>
#     Lists every unresolved thread, the ones a person started included, in the same columns: the
#     third is the login of whoever started the thread. A thread a person started has "-" as
#     priority, even when its text reads like a bot's badge or severity. Its title is the first
#     line of its text, outside code blocks, HTML comments and folded blocks, that keeps something
#     once tags, images, ** and a leading # or > are removed; a comment of code alone is titled
#     "(suggestion)" when its first block is a suggestion, "(code)" otherwise; a comment with
#     neither, such as an image or a folded block alone, has an empty title. A thread GitHub
#     returns without a comment has "-" as comment id, author, priority and title: reply refuses
#     that id, and resolve takes its thread id. Prints nothing when no thread holds the merge.
#   scripts/pr-review.sh reply <comment id> <body>
#     Replies in the thread of that comment and prints the reply's link. A body of "-" is read from
#     stdin, for a reply that holds quotes or spans lines.
#   scripts/pr-review.sh resolve <thread id>
#     Resolves the thread and prints the link of its first comment, or the thread id for a thread
#     GitHub returns without a comment. Exits 1 when GitHub answers that the thread is unresolved.
#
# Run from a checkout of the repository: gh fills {owner}/{repo}.
set -euo pipefail

usage() {
  echo "Usage: $0 <PR number>" >&2
  echo "       $0 --all <PR number>" >&2
  echo "       $0 reply <comment id> <body, or - to read it from stdin>" >&2
  echo "       $0 resolve <thread id>" >&2
  exit 2
}

reply() {
  local body=$2 ids pr top
  if [ "$body" = - ]; then
    body=$(cat)
  fi
  [ -n "$body" ] || usage
  # The replies endpoint takes the pull request and the thread's first comment, since GitHub does not
  # support a reply to a reply: a reply's id is traced back to the comment it answers.
  ids=$(gh api "repos/{owner}/{repo}/pulls/comments/$1" \
    --jq '"\(.pull_request_url | split("/") | last) \(.in_reply_to_id // .id)"')
  read -r pr top <<<"$ids"
  gh api "repos/{owner}/{repo}/pulls/$pr/comments/$top/replies" -f body="$body" --jq .html_url
}

resolve() {
  local link
  # isResolved decides the exit. A thread GitHub returns without a comment has no link to print,
  # and gh prints a null as an empty line, which reads as unresolved: such a thread prints its id.
  link=$(gh api graphql -f thread="$1" -f query='
    mutation($thread: ID!) {
      resolveReviewThread(input: {threadId: $thread}) {
        thread { isResolved comments(first: 1) { nodes { url } } }
      }
    }' --jq '.data.resolveReviewThread.thread | select(.isResolved) | .comments.nodes[0].url // "-"')
  if [ -z "$link" ]; then
    echo "Thread $1 is still unresolved." >&2
    exit 1
  fi
  if [ "$link" = - ]; then
    link=$1
  fi
  echo "$link"
}

# list <PR number> <bots|all>
list() {
  # --paginate follows pageInfo through $endCursor; --slurp gathers the pages into one array.
  gh api graphql --paginate --slurp -F owner='{owner}' -F name='{repo}' -F number="$1" -f query='
    query($owner: String!, $name: String!, $number: Int!, $endCursor: String) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          reviewThreads(first: 100, after: $endCursor) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id isResolved path line originalLine subjectType
              comments(first: 1) { nodes { databaseId author { __typename login } body } }
            }
          }
        }
      }
    }' | jq -r --arg threads "$2" '
    # The text a reader sees, line by line, outside code blocks, HTML comments and folded <details>
    # blocks (CodeRabbit folds its analysis and its prompt for agents). Each rule below is what
    # GitHub renders, checked through its Markdown API (POST /markdown, mode gfm) on 2026-12-08 and
    # 2026-12-13:
    # - <details> and </details>, in ASCII letters of any case, fold wherever they stand on a line, not
    #   only at its start: the text before an opening tag shows, and so does the text after a closing
    #   one. <details open> shows what it holds, unless a folded block holds it; an open inside the
    #   value of an attribute, as in <details title="click to open it">, opens nothing.
    # - A tag inside a code span, a fenced code block (``` or ~~~, closed by a fence of the same
    #   character at least as long) or an HTML comment is text, and so is a tag whose < a backslash
    #   escapes. Of a fenced code block, only its opening fence is kept, as a marker.
    # - An HTML comment that opens a line, or opens inside an HTML block, hides all up to its -->,
    #   blank lines included, or to the end. One that opens inside a paragraph hides only when its
    #   --> comes before the paragraph ends; otherwise its <!-- is text.
    # - A line that opens with a block tag (<details>, <SUMMARY>, <div>...: a name of BLOCK_TAGS, in
    #   ASCII letters of any case, then whitespace, a >, a /> or the end of the line), or that holds
    #   one tag and nothing else outside a paragraph, starts an HTML block that runs to the next blank
    #   line: there a backtick, a backslash or a fence is text, so a tag between backticks folds.
    # - That one tag spells its attributes as GitHub reads them (ATTRIBUTE), or it is text and starts
    #   no HTML block: <picture 1>, or <picture x y> with a Unicode space between x and y.
    # - A / after the name of a tag, and no > after that /, as in <details/open> or <div/x>, starts no
    #   HTML block. In a paragraph GitHub shows such a <details/open> or </details/x> as text; in an
    #   HTML block it reads the / as a space, so <details/open> is a <details open>.
    # - A Unicode space (U+00A0, U+3000...), which the \s of jq matches, is no whitespace to GitHub:
    #   it is text before a fence, a tag or a comment, inside a tag, after a fence, and alone on a
    #   line, which it does not make blank. The whitespace read here is ASCII whitespace (SPACE).
    # Not modeled, each checked against POST /markdown too:
    # - indented code blocks, a code span over two lines, <pre> or <script> blocks, and the HTML
    #   blocks that <?, <! and a letter, or <![CDATA[ open, whose lines are read here as a
    #   paragraph: "<?x?> <details/x>" opens a fold on GitHub, and its <details/x> is text here;
    # - a fold left open when its quote or list ends;
    # - a fence opened on the first line of a list item ("- ```"), and a fence GitHub closes where
    #   its quote ends;
    # - a <details> tag split over two lines;
    # - a paragraph that a heading or a fence ends: a --> past that end still closes a <!-- opened
    #   in the paragraph;
    # - an HTML block that a lone tag starts after a heading or after a line of comment alone;
    # - the end of the line where an HTML comment that opens a line closes, after its -->, as in
    #   "<!-- a --> </details/x>", or "<!-- a" then "b --> <details/open>": GitHub reads it as in an
    #   HTML block, where a backtick is text, </details/x> closes a fold and <details/open> opens
    #   one, and it is read here as in a paragraph, where both are text;
    # - an HTML block opened on the first line of a list item, as in "- <div>" then
    #   "  <details/open>": its lines are read here as a paragraph, where a backtick masks a tag and
    #   <details/open> is text;
    # - a <details> opened mid-line in a heading or a table cell, which GitHub closes where that
    #   heading or cell ends;
    # - a <details> or </details> mid-line with attributes GitHub does not read, such as <details 1>,
    #   </details x> or </details/>, or one with a Unicode space between two attributes: GitHub
    #   shows it as text;
    # - a form feed or a vertical tab, read here as a space wherever a space counts: GitHub reads a
    #   form feed as one only in or after a tag, and shows a vertical tab as U+FFFD.
    # The whitespace of the Markdown and of its tags, as the members of a bracket class: the ASCII
    # whitespace that \s matches, without its Unicode spaces, which GitHub reads as text. \x0B is the
    # vertical tab: jq reads \v as a v. The text of a line and of a title is still read with \s,
    # since a Unicode space looks as blank to a reader as an ASCII one.
    def SPACE: "\\t\\n\\x0B\\f\\r ";
    def CODE_SPAN: "(?<!`)(?<ticks>`+)(?!`).*?(?<!`)\\k<ticks>(?!`)";
    def ESCAPE: "\\\\(?<char>[!-/:-@\\[-`{-~])";
    def FENCE: "^[\(SPACE)>]*(?<run>`{3,}(?=[^`]*$)|~{3,})";
    # The tag a line opens with, and the block tags among them: a name looked up in a list rather
    # than matched by one pattern of every name, since jq compiles a pattern at each use and that
    # one took more time than all the others together.
    def OPENING_TAG: "^[\(SPACE)>]*</?(?<name>[A-Za-z][A-Za-z0-9]*)(?:[\(SPACE)>]|/>|$)";
    def BLOCK_TAGS: " address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param section source summary table tbody td tfoot th thead title tr track ul ";
    def block_tag: (capture(OPENING_TAG).name // "" | ascii_downcase) as $name | $name != "" and (BLOCK_TAGS | contains(" \($name) "));
    # An attribute of a tag, as GitHub reads one: whitespace, a name, then maybe an = and a value,
    # unquoted or in quotes. \x27 is the single quote, which would end the quotes of this program.
    def ATTRIBUTE: "[\(SPACE)]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[\(SPACE)]*=[\(SPACE)]*(?:[^\(SPACE)\"\\x27=<>`]+|\"[^\"]*\"|\\x27[^\\x27]*\\x27))?";
    def LONE_TAG: "^[\(SPACE)>]*(?:<(?!(?i:pre|script|style|textarea)(?:[\(SPACE)/>]|$))[A-Za-z][A-Za-z0-9-]*(?:\(ATTRIBUTE))*[\(SPACE)]*/?>|</[A-Za-z][A-Za-z0-9-]*[\(SPACE)]*>)[\(SPACE)]*$";
    # A comment, closed on the line or not, or a <details> tag: its name in ASCII letters of any
    # case, not matched with (?i:), whose Unicode case folding reads <detailſ> (U+017F), which GitHub
    # shows as text, as a <details>. slash: a / after the name, and no > after that /, kept once
    # taken (?+): giving it back could not make the tag match, and would read the line once more.
    def FOLD_OR_COMMENT: "<!--(?:.*?-->)?|<(?<close>/?)[Dd][Ee][Tt][Aa][Ii][Ll][Ss](?=[\(SPACE)/>])(?<slash>/(?!>))?+[^>]*>";
    # An opening tag with an open attribute (in ASCII letters of any case), read as HTML reads one,
    # in one pass: attributes apart, each a name and maybe an = and a value, by whitespace or a /,
    # or by nothing after quotes. A name may start with an =, as in <details = open>, whose open is
    # an attribute. An open inside a value, as in title="docs/open file" or x=a/open, is none. Each
    # attribute is taken whole ((?>...)*+): given back, x=a/open would read as an x=a and an open.
    def OPEN_ATTRIBUTE: "^<[A-Za-z]++(?>[\(SPACE)/]|(?![Oo][Pp][Ee][Nn](?:[\(SPACE)/>=]|$))[^\(SPACE)/>][^\(SPACE)/>=]*(?:[\(SPACE)]*=[\(SPACE)]*(?:\"[^\"]*\"|\\x27[^\\x27]*\\x27|[^\(SPACE)>]*))?)*+[Oo][Pp][Ee][Nn](?:[\(SPACE)/>=]|$)";

    # Reads $s, a line of markup or what follows the end of a comment on it ($start false): adds
    # its text outside folded blocks and comments to .out, and carries the open <details> blocks
    # (.folds, true for a folded one) and an unclosed comment to the next line. $closes: a comment
    # that opens here in a paragraph is closed before the paragraph ends.
    def markup($s; $start; $closes):
      .html as $html
      # Code spans and escapes masked with spaces of the same length, so that the offsets of a tag
      # in $masked are its offsets in $s.
      | ($s | if $html then . else gsub("(?<text>" + CODE_SPAN + "|" + ESCAPE + ")"; .text | gsub("."; " ")) end) as $masked
      | .text = "" | .at = 0
      | reduce ($masked | match(FOLD_OR_COMMENT; "g")) as $tag (.;
          ($tag.string | startswith("<!--")) as $comment
          | ($comment and ($tag.string | endswith("-->") | not)) as $unclosed
          | if .comment or ($unclosed and ((.html or $closes or ($start and ($masked[:$tag.offset] | test("^[\(SPACE)>]*$")))) | not))
              or ((.html | not) and $tag.captures[1].string == "/") then
              # Already in a comment, or a <!-- or a <details/open> that GitHub shows as text.
              .
            else
              (if .folds | any | not then .text += $s[.at:$tag.offset] else . end)
              | .at = $tag.offset + $tag.length
              | if $unclosed then .comment = true | .at = ($s | length)
                elif $comment then .
                elif $tag.captures[0].string == "/" then .folds |= .[:-1]
                else .folds += [$tag.string | test(OPEN_ATTRIBUTE) | not]
                end
            end)
      | (if .folds | any | not then .text += $s[.at:] else . end)
      | (if .text | test("\\S") then .out += [.text] else . end);

    # The lines of text a reader sees, by the rules above. .fence holds the run of the open fence;
    # .para says the line above continues a paragraph, which a lone tag cannot interrupt; .out, the
    # lines this line gives. A body costs one read of each line, however long: the state keeps the
    # same keys (jq copies an object with room for every key it ever held) and gives out its lines
    # rather than growing a list of them (jq copies the list at each line added).
    def visible:
      split("\n") as $all
      # $after[$i]: whether a --> comes on the lines after line $i, before a blank line ends the
      # paragraph. Read once, from the last line up.
      | (reduce range(($all | length) - 1; 0; -1) as $i ([];
          .[$i - 1] = if $all[$i] | test("^[\(SPACE)>]*$") then false else ($all[$i] | contains("-->")) or .[$i] end)) as $after
      | [foreach range(0; $all | length) as $i ({folds: [], fence: null, html: false, comment: false, para: false, text: "", at: 0, out: []};
        $all[$i] as $line
        | ($after[$i] // false) as $closes
        | .out = []
        | if .fence then
            .fence as $fence
            | if $line | test("^[\(SPACE)>]*\($fence)\($fence[:1])*[\(SPACE)]*$") then .fence = null else . end
          elif .comment then
            if $line | test("-->") then .comment = false | markup($line | sub("^.*?-->"; ""); false; $closes) else . end
          elif $line | test("^[\(SPACE)>]*$") then
            .html = false | .para = false
          elif (.html | not) and ($line | test(FENCE)) then
            .fence = ($line | capture(FENCE).run) | .para = false
            | if .folds | any | not then .out += [$line] else . end
          else
            .html = (.html or ($line | block_tag) or ((.para | not) and ($line | test(LONE_TAG))))
            | .para = (.html | not)
            | markup($line; true; $closes)
          end;
        .out[])];
    # Tags, images, ** and a leading # or > removed, but not from a code span; an escaped character
    # shown as GitHub shows it.
    def plain:
      gsub("(?<span>" + CODE_SPAN + ")|" + ESCAPE + "|<[^>]*>|!\\[[^]]*\\]\\([^)]*\\)|\\*\\*"; .span // .char // "")
      | gsub("^[#>\\s]+|\\s+$"; "");
    def bold_line: test("^\\*\\*([^*]|\\*(?!\\*))+\\*\\*\\s*$");

    .[].data.repository.pullRequest.reviewThreads.nodes[]
    | select(.isResolved | not)
    | .comments.nodes[0] as $first
    | ($first.author.__typename == "Bot") as $bot
    | select($threads == "all" or $bot)
    | (if $first == null then
        # Nothing to read, but the thread still holds the merge.
        ["-", "-"]
      else
        ($first.body | visible) as $lines
        | ($lines[0] // "") as $head
        | if $bot | not then
            # A person: no priority, whatever bot format the text looks like. A comment of code
            # alone takes its title from its first code block. Lines read only up to the title.
            ["-", first($lines[] | select(test(FENCE) | not) | plain | select(. != ""))
                // first($lines[] | select(test(FENCE)) | if test(FENCE + "[\(SPACE)]*suggestion(?:[\(SPACE)]|$)") then "(suggestion)" else "(code)" end)
                // ""]
          elif $head | test("\\*\\* · \\*\\*") then
            # CodeRabbit: "**<icon> Minor** · **<category>** · **<effort>**", then the title, the last
            # bold line before the text: a security finding puts its category and metadata ahead of it.
            # A <details open> block ahead of the title, which CodeRabbit does not post, would give
            # its summary as the title.
            $lines[1:] as $rest
            | ([$rest | to_entries[] | select(.value | test("^(\\*\\*|\\[)") | not) | .key] | first) as $text
            | [($head | plain | split(" · ")[0]), (([$rest[:$text][] | select(bold_line)] | last) // $rest[0] // "" | plain)]
          else
            # Codex: "**<P2 badge> Title**". CodeQL: "## CodeQL / Title".
            [($head | capture("!\\[(?<p>P[0-9]) Badge\\]").p // "-"), ($head | plain)]
          end
      end) as [$priority, $title]
    | [
        ($first.databaseId // "-"),
        .id,
        ($first.author.login // "-"),
        "\(.path)\(if .subjectType == "FILE" then "" else ":\(.line // .originalLine)" end)\(if .line == null then " (outdated)" else "" end)",
        $priority,
        $title
      ]
    | @tsv'
}

case "${1:-}" in
  reply)
    { [ "$#" -eq 3 ] && [[ $2 =~ ^[0-9]+$ ]]; } || usage
    reply "$2" "$3"
    ;;
  resolve)
    { [ "$#" -eq 2 ] && [[ $2 =~ ^PRRT_ ]]; } || usage
    resolve "$2"
    ;;
  --all)
    { [ "$#" -eq 2 ] && [[ $2 =~ ^[0-9]+$ ]]; } || usage
    list "$2" all
    ;;
  *)
    { [ "$#" -eq 1 ] && [[ $1 =~ ^[0-9]+$ ]]; } || usage
    list "$1" bots
    ;;
esac
