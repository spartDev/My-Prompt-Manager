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
#     "(suggestion)" when its first block is a suggestion, "(code)" otherwise. A thread GitHub
#     returns without a comment has "-" as comment id, author, priority and title: reply refuses
#     that id, and resolve takes its thread id. Prints nothing when no thread holds the merge.
#   scripts/pr-review.sh reply <comment id> <body>
#     Replies in the thread of that comment and prints the reply's link. A body of "-" is read from
#     stdin, for a reply that holds quotes or spans lines.
#   scripts/pr-review.sh resolve <thread id>
#     Resolves the thread and prints the link of its first comment.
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
  link=$(gh api graphql -f thread="$1" -f query='
    mutation($thread: ID!) {
      resolveReviewThread(input: {threadId: $thread}) {
        thread { isResolved comments(first: 1) { nodes { url } } }
      }
    }' --jq '.data.resolveReviewThread.thread | select(.isResolved) | .comments.nodes[0].url')
  if [ -z "$link" ]; then
    echo "Thread $1 is still unresolved." >&2
    exit 1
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
    # GitHub renders, checked through its Markdown API (POST /markdown, mode gfm) on 2026-12-08:
    # - <details> and </details> fold wherever they stand on a line, not only at its start: the text
    #   before an opening tag shows, and so does the text after a closing one. <details open> shows
    #   what it holds, unless a folded block holds it.
    # - A tag inside a code span, a fenced code block (``` or ~~~, closed by a fence of the same
    #   character at least as long) or an HTML comment is text, and so is a tag whose < a backslash
    #   escapes. Of a fenced code block, only its opening fence is kept, as a marker.
    # - An HTML comment that opens a line, or opens inside an HTML block, hides all up to its -->,
    #   blank lines included, or to the end. One that opens inside a paragraph hides only when its
    #   --> comes before the paragraph ends; otherwise its <!-- is text.
    # - A line that opens with a block tag (<details>, <summary>, <div>...), or that holds one tag
    #   and nothing else outside a paragraph, starts an HTML block that runs to the next blank line:
    #   there a backtick, a backslash or a fence is text, so a tag between backticks folds.
    # Not modeled: indented code blocks, a code span over two lines, <pre> or <script> blocks, and a
    # fold left open when its quote or list ends.
    def CODE_SPAN: "(?<!`)(?<ticks>`+)(?!`).*?(?<!`)\\k<ticks>(?!`)";
    def ESCAPE: "\\\\(?<char>[!-/:-@\\[-`{-~])";
    def FENCE: "^[\\s>]*(?<run>`{3,}(?=[^`]*$)|~{3,})";
    def HTML_BLOCK: "^[\\s>]*</?(?i:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\\s/>]|$)";
    def LONE_TAG: "^[\\s>]*(?:<(?!(?i:pre|script|style|textarea)(?:[\\s/>]|$))[A-Za-z][A-Za-z0-9-]*(?:\\s[^>]*)?/?>|</[A-Za-z][A-Za-z0-9-]*\\s*>)\\s*$";
    # A comment, closed on the line or not, or a <details> tag.
    def FOLD_OR_COMMENT: "<!--(?:.*?-->)?|<(?<close>/?)(?i:details)(?=[\\s/>])[^>]*>";

    # Reads $s, a line of markup or what follows the end of a comment on it ($start false): adds
    # its text outside folded blocks and comments to .lines, and carries the open <details> blocks
    # (.folds, true for a folded one) and an unclosed comment to the next line. $closes: a comment
    # that opens here in a paragraph is closed before the paragraph ends.
    def markup($s; $start; $closes):
      . as $state
      # Code spans and escapes masked with spaces of the same length, so that the offsets of a tag
      # in $masked are its offsets in $s.
      | ($s | if $state.html then . else gsub("(?<text>" + CODE_SPAN + "|" + ESCAPE + ")"; .text | gsub("."; " ")) end) as $masked
      | reduce ($masked | match(FOLD_OR_COMMENT; "g")) as $tag ($state + {text: "", at: 0};
          ($tag.string | startswith("<!--")) as $comment
          | ($comment and ($tag.string | endswith("-->") | not)) as $unclosed
          | if .comment or ($unclosed and ((.html or $closes or ($start and ($masked[:$tag.offset] | test("^[\\s>]*$")))) | not)) then
              # Already in a comment, or a <!-- that GitHub shows as text.
              .
            else
              (if .folds | any | not then .text += $s[.at:$tag.offset] else . end)
              | .at = $tag.offset + $tag.length
              | if $unclosed then .comment = true | .at = ($s | length)
                elif $comment then .
                elif $tag.captures[0].string == "/" then .folds |= .[:-1]
                else .folds += [$tag.string | test("\\sopen(?:[\\s=/>]|$)"; "i") | not]
                end
            end)
      | (if .folds | any | not then .text += $s[.at:] else . end)
      | (if .text | test("\\S") then .lines += [.text] else . end)
      | del(.text, .at);

    # The lines of text a reader sees, by the rules above. .fence holds the run of the open fence;
    # .para says the line above continues a paragraph, which a lone tag cannot interrupt.
    def visible:
      split("\n") as $all
      | reduce range(0; $all | length) as $i ({folds: [], fence: null, html: false, comment: false, para: false, lines: []};
        $all[$i] as $line
        # Whether a --> comes on the lines after this one, before a blank line ends the paragraph.
        | (if $line | test("<!--") then $all[$i + 1:] | first(.[] | select(test("^[\\s>]*$") or test("-->"))) // "" | test("-->") else false end) as $closes
        | if .fence then
            .fence as $fence
            | if $line | test("^[\\s>]*\($fence)\($fence[:1])*\\s*$") then .fence = null else . end
          elif .comment then
            if $line | test("-->") then .comment = false | markup($line | sub("^.*?-->"; ""); false; $closes) else . end
          elif $line | test("^[\\s>]*$") then
            .html = false | .para = false
          elif (.html | not) and ($line | test(FENCE)) then
            .fence = ($line | capture(FENCE).run) | .para = false
            | if .folds | any | not then .lines += [$line] else . end
          else
            .html = (.html or ($line | test(HTML_BLOCK)) or ((.para | not) and ($line | test(LONE_TAG))))
            | .para = (.html | not)
            | markup($line; true; $closes)
          end)
      | .lines;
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
            # alone takes its title from its first code block.
            [$lines[] | select(test(FENCE))] as $blocks
            | ["-", ([$lines[] | select(test(FENCE) | not) | plain | select(. != "")] | first)
                // (if $blocks == [] then "" elif $blocks[0] | test(FENCE + "\\s*suggestion(?:\\s|$)") then "(suggestion)" else "(code)" end)]
          elif $head | test("\\*\\* · \\*\\*") then
            # CodeRabbit: "**<icon> Minor** · **<category>** · **<effort>**", then the title, the last
            # bold line before the text: a security finding puts its category and metadata ahead of it.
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
