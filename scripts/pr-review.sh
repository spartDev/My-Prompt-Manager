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
#     once tags, images, ** and a leading # or > are removed (a rule such as *** keeps nothing, nor
#     does a list item that holds nothing else where it starts a block, as "- <div>" or "- ***");
#     a comment of code alone is titled "(suggestion)" when its first block is a suggestion,
#     "(code)" otherwise; a comment with neither, such as an image or a folded block alone, has an
#     empty title. A thread GitHub returns without a comment has "-" as comment id, author,
#     priority and title: reply refuses that id, and resolve takes its thread id. Prints nothing
#     when no thread holds the merge.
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
    # GitHub renders, checked through its Markdown API (POST /markdown, mode gfm) between 2026-12-08
    # and 2026-12-22:
    # - <details> and </details>, in ASCII letters of any case, fold wherever they stand on a line, not
    #   only at its start: the text before an opening tag shows, and so does the text after a closing
    #   one. <details open> shows what it holds, unless a folded block holds it. The tag ends at its
    #   first > outside the quotes of a value: <details title="a>b" open> is a <details open>. Its
    #   open is the name of an attribute, not a value: <details x= open> and
    #   <details title="x open y"> fold. A tag that opens an HTML block with no such > on its line
    #   reads on into the lines below, to that > or to the blank line that ends the block:
    #   <details title="a>b", then open>, is a <details open>.
    # - A thematic break (***, - - -, ___), and the --- under a paragraph that makes it a heading,
    #   show no text and end the paragraph: a lone tag on the next line starts an HTML block. So
    #   does a list item that holds a rule and nothing else (- ***, 1. ___; GitHub: <li><hr></li>),
    #   where it starts a block or where a -, + or * item or a 1. item interrupts a paragraph.
    # - A line that holds a list marker and nothing else that shows, as "- <div>" or "-", is a list
    #   item with no text where it opens the comment or follows a blank line, a fence, a rule or a
    #   --- heading, and a lone tag on the next line starts an HTML block. Under a line of a
    #   paragraph, as "2024." or "*" under an image, it is text.
    # - The header row of a table, a line of a paragraph above a delimiter row (| --- |, --- | :-:)
    #   of as many cells, shows its cells without its outer |: | a | b | reads "a | b" (GitHub:
    #   <th>a</th> <th>b</th>). The delimiter row is indented as a rule is, 3 spaces at most before
    #   it and before each > (4 spaces or a tab make it text), and holds as many > as the deepest
    #   line of the paragraph: under "> | a |", or "> ![x](u)" then "| a |", a "| --- |" is text of
    #   the quoted paragraph, and "> | --- |" makes the table. The delimiter row shows nothing; the
    #   rows below are read as text, | included.
    # - A run of stars with whitespace or the end of the line on both sides is text: "a ** b", "**"
    #   and "- **" keep it (GitHub: <p>a ** b</p>, <li>**</li>). ***text*** shows its text (GitHub:
    #   <em><strong>), when that text holds no star, backslash or backtick.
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
    # - That one tag spells its attributes as GitHub reads them (LONE_TAG_ATTRIBUTE), or it is text
    #   and starts no HTML block: <picture 1>, or <picture x y> with a Unicode space between x and y.
    # - A / after the name of a tag, and no > after that /, as in <details/open> or <div/x>, starts no
    #   HTML block. In a paragraph GitHub shows such a <details/open> or </details/x> as text; in an
    #   HTML block it reads the / as a space, so <details/open> is a <details open>.
    # - A Unicode space (U+00A0, U+3000...), which the \s of jq matches, is no whitespace to GitHub:
    #   it is text before a fence, a tag or a comment, inside a tag, after a fence, and alone on a
    #   line, which it does not make blank. The whitespace read here is ASCII whitespace (SPACE).
    # Not modeled, each checked against POST /markdown too:
    # - indented code blocks, a code span over two lines, <pre>, <script>, <style> or <textarea>
    #   blocks, and the HTML blocks that <?, <! and a capital letter, or <![CDATA[ open, whose lines
    #   are read here as a paragraph: "<?x?> <details/x>" opens a fold on GitHub, and its <details/x>
    #   is text here;
    # - a fold left open when its quote or list ends;
    # - a fence opened on the first line of a list item ("- ```"), and a fence GitHub closes where
    #   its quote ends;
    # - a <details> tag split over two lines in a paragraph ("Text <details title="a>b"", then
    #   "open>"), which GitHub reads as one tag; and a quote left open in a tag, as in <details
    #   title="a>b open>, which GitHub closes at the next quote of that kind in the HTML it renders
    #   (a link, a <p title="x">), or never: from the tag to that quote, it shows nothing, or a
    #   folded block summed up as "Details" that a </details> past the quote closes, and in a
    #   paragraph it shows the tag as text ("![x](u) <details x="a>b"); and a tag that reads on
    #   into the next line from inside a value ("<details x=", then "open>"), whose next line is
    #   read here as more attributes;
    # - a paragraph that a heading, a rule, a fence, a list item, a quote or the start of an HTML
    #   block ends: a --> past that end still closes a <!-- opened in the paragraph, as in
    #   "![x](u) <!-- a", then "- item", "> quote" or "<div>", then "-->";
    # - a heading underlined by = or by one or two -, whose underline is read here as text;
    # - the line after a # heading, a heading underlined by = or by one or two -, a row of a table
    #   under its delimiter row, or a line where an HTML comment that opens a line closes: it is read
    #   as under a line of a paragraph, so a lone tag on it starts no HTML block, where a
    #   </details/x> would close a fold, and a list marker alone on it is text, as in "# ![x](u)",
    #   then "*" or "- <div>", or "<!-- c -->" (or "<!-- c", "d -->"), then "-";
    # - a lone tag under a line of a paragraph of another quote or list item than its own, as in "- a"
    #   or "> a", then "<picture>", or "a", then "> <picture>": GitHub ends the paragraph and starts
    #   an HTML block, and the tag is read here as text of that paragraph;
    # - the end of the line where an HTML comment that opens a line closes, after its -->, as in
    #   "<!-- a --> </details/x>", or "<!-- a" then "b --> <details/x>": GitHub reads it as in an HTML
    #   block, where a backtick is text, </details/x> closes a fold and <details/x> opens one, and it
    #   is read here as in a paragraph, where both are text;
    # - an HTML block opened on the first line of a list item, as in "- <div>" then "  <details/x>":
    #   a line of it that starts no HTML block of its own is read here as in a paragraph, where a
    #   backtick masks a tag and <details/x> is text;
    # - a list item with no text that follows a line of a list item or of a quote ("- ![x](u)",
    #   then "-"; "1. ![x](u)", then "2."; "> ![x](u)", then "*" or "- <div>"), that interrupts a
    #   paragraph ("- <div>" under an image), that a quote opens under a paragraph ("![x](u)", then
    #   "> *"), that a list marker holds ("- -", "1. - <div>"), or that a folded block holds: its
    #   marker is read here as text, and a lone tag on the next line starts no HTML block; so is a
    #   list item holding a rule that a quote opens under a paragraph ("![x](u)", then "> 2. ***",
    #   which GitHub draws as <blockquote><ol start="2"><li><hr>);
    # - a rule indented by 4 or more inside a list item ("- ![x](u)", then "    ***"), or after a
    #   tab that follows the space after a > ("> \t***") or after a list marker ("- \t***"):
    #   GitHub draws a rule, and it is read here as text, after which a lone tag starts no HTML
    #   block;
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
    # An attribute of a tag alone on its line, as the Markdown of GitHub reads one: whitespace, a
    # name, then maybe an = and a value, unquoted or in quotes. \x27 is the single quote, which would
    # end the quotes of this program.
    def LONE_TAG_ATTRIBUTE: "[\(SPACE)]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[\(SPACE)]*=[\(SPACE)]*(?:[^\(SPACE)\"\\x27=<>`]+|\"[^\"]*\"|\\x27[^\\x27]*\\x27))?";
    def LONE_TAG: "^[\(SPACE)>]*(?:<(?!(?i:pre|script|style|textarea)(?:[\(SPACE)/>]|$))[A-Za-z][A-Za-z0-9-]*(?:\(LONE_TAG_ATTRIBUTE))*[\(SPACE)]*/?>|</[A-Za-z][A-Za-z0-9-]*[\(SPACE)]*>)[\(SPACE)]*$";
    # An attribute of a <details> tag, read as HTML reads one: a name, which may start with an =,
    # then maybe an = and a value, in quotes or unquoted. A quote opens a value only after the = that
    # follows a name: in <details x==">" open>, the value is =" and the tag ends at the > after it. A
    # quote left open on the line is read as an unquoted value, up to its >. Each run is kept once
    # taken (*+, ?+, ++).
    def ATTRIBUTE: "[^\(SPACE)/>][^\(SPACE)/>=]*+(?:[\(SPACE)]*+=[\(SPACE)]*+(?:\"[^\"]*\"|\\x27[^\\x27]*\\x27|[^\(SPACE)>]*+))?+";
    # The attributes, apart by whitespace or a /, or by nothing after quotes.
    def ATTRIBUTES: "(?:[\(SPACE)/]++|\(ATTRIBUTE))*+";
    # A comment, closed on the line or not, or a <details> tag: its name in ASCII letters of any
    # case, not matched with (?i:), whose Unicode case folding reads <detailſ> (U+017F), which GitHub
    # shows as text, as a <details>. In a paragraph the tag ends at its >, and one with none on its
    # line is text; its attributes are read only when a > comes after the name ((?=[^>]*>)): with
    # none, the tag fails after one quick scan for it, rather than one attribute at a time. In an HTML
    # block ($html) one with no > goes on to the next line, as the end of the line ($) shows.
    def FOLD_OR_COMMENT($html):
      "\\A(?:<!--(?:.*?-->)?|<(?<close>/?)[Dd][Ee][Tt][Aa][Ii][Ll][Ss]"
      + if $html then "(?=[\(SPACE)/>]|$)\(ATTRIBUTES)(?:>|$))" else "(?=[\(SPACE)/>])(?=[^>]*>)\(ATTRIBUTES)>)" end;
    # Where a comment or a <details> tag may start: no other < starts a match of FOLD_OR_COMMENT.
    def FOLD_OR_COMMENT_START: "\\A<(?:!--|/?[Dd][Ee][Tt][Aa][Ii][Ll][Ss](?:[\(SPACE)/>]|$))";
    # The same test, without a regex, of what follows a < up to the next one, which ends the line
    # when $last: a regex is compiled at each use, and this one ran once per < of a line. Outside an
    # HTML block ($html false), a / after the name of a <details> tag starts one only before a >:
    # GitHub shows <details/open> there as text.
    def fold_or_comment_start($html; $last):
      startswith("!--")
      or (ltrimstr("/") | (.[:7] | ascii_downcase) == "details"
        and (.[7:8] as $next | if $next == "" then $last elif $next == "/" then $html or .[8:9] == ">" else "\t\n\u000b\f\r >" | contains($next) end));
    # An attribute named open, in ASCII letters of any case, among the attributes of a <details>
    # tag, or of the part of one on a line, read as ATTRIBUTES reads them: an open in a value, as in
    # <details x= open> or <details title="x open/y">, is none. The name of the tag is kept once taken
    # (?+): given back, the <details of <details == open> would read as an attribute, whose value is
    # the second =.
    def OPEN: "[Oo][Pp][Ee][Nn](?:[\(SPACE)/>=]|$)";
    def OPEN_ATTRIBUTE: "\\A(?:<[Dd][Ee][Tt][Aa][Ii][Ll][Ss])?+(?:[\(SPACE)/]++|(?!\(OPEN))\(ATTRIBUTE))*+\(OPEN)";
    # A thematic break (***, - - -, ___), which GitHub draws as a rule, or the --- under a
    # paragraph that makes it a heading: a line that shows no text. Up to 3 spaces before it and
    # before each >; 4 make it code, or the text of a paragraph, outside a list item (Not modeled:
    # inside one, or after a tab past the space that follows a >). \r ends a line of a CRLF body.
    def RULE: "(?:(?:\\*[ \\t]*){3,}|(?:-[ \\t]*){3,}|(?:_[ \\t]*){3,})\\r?$";
    def BREAK: "^(?: {0,3}>[ \\t]?+)*+ {0,3}\(RULE)";
    # A list item that holds a rule and nothing else, as "- ***" or "1. - ___": up to 3 spaces, then
    # at most 10 times a list marker and 1 to 4 spaces or a tab. After 5 spaces, what follows a
    # marker is code on GitHub, a rule or a marker alike ("-     ***", "-     - ***"), and the line
    # is read here as text. The spaces are taken whole ({1,4}+): split between two markers in each
    # way they could be, they made each line of markers that ends in no rule cost a tenth of a
    # second.
    def LIST_BREAK: "^(?: {0,3}>[ \\t]?+)*+ {0,3}(?:(?:[-+*]|[0-9]{1,9}[.)])(?: {1,4}+|\\t)){1,10}\(RULE)";
    # A list item that can interrupt a paragraph: a -, + or *, or the number 1.
    def INTERRUPTING_ITEM: "^(?: {0,3}>[ \\t]?+)*+ {0,3}(?:[-+*]|0*1[.)])[ \\t]";
    # A line that opens with a list marker: -, *, + or a number and a . or a ), then whitespace or
    # the end of the line.
    def LIST_ITEM: "^[\(SPACE)>]*(?:[-+*]|[0-9]{1,9}[.)])(?:[\(SPACE)]|$)";
    # The delimiter row of a table, as "| --- |" or "--- | :-:", which holds a | too: cells of - with
    # maybe a : at either end, apart by |. Its > and its indent are read as those of a rule (BREAK).
    def DELIMITER_ROW: "^(?: {0,3}>[ \\t]?+)*+ {0,3}\\|?+[ \\t]*+:?-++:?[ \\t]*+(?:\\|[ \\t]*+:?-++:?[ \\t]*+)*+\\|?+[ \\t]*+\\r?$";
    # The number of cells of a table row: its | count, but for an escaped one, which a cell holds,
    # and for the one that opens the row and the one that ends it.
    def cells: sub("^[\(SPACE)>]*"; "") | gsub("\\\\."; "..") | sub("^\\|"; "") | sub("\\|[\(SPACE)]*$"; "") | split("|") | length;
    # The number of > that open a line: the depth of the quote that holds it.
    def quotes: capture("^(?<lead>[\(SPACE)>]*)").lead | explode | map(select(. == 62)) | length;

    # A <details> tag ends, at its > ($tag: close, and open for an opening tag with an attribute
    # named open): an opening tag opens a block, folded unless open; a closing one closes the
    # innermost block. .depth counts the open blocks; .hidden is the depth of the outermost folded
    # one, or null when none is folded and the text shows.
    def tag_ends($tag):
      if $tag.close then
        if .depth > 0 then .depth -= 1 | if .hidden == .depth then .hidden = null else . end else . end
      else
        (if ($tag.open | not) and .hidden == null then .hidden = .depth else . end) | .depth += 1
      end;

    # Reads $s, a line of markup or what follows the end of a comment or of a tag on it ($start
    # false): adds its text outside folded blocks and comments to .out, and carries the open
    # <details> blocks, a tag left open (.tag) and an unclosed comment to the next line. $closes: a
    # comment that opens here in a paragraph is closed before the paragraph ends.
    # A match of a long line is looked for in the pieces between its <, rather than through the whole
    # line: jq counts the offset of each match from the start of its string, and slices a string from
    # its start, so that one match or one slice per tag made a line of thousands of tags cost its
    # length once per tag. A tag with no quote before the first > of its piece ends at that >. One
    # that reads past the < after its piece is looked for again in its piece and the 15 after it,
    # then by one search of the rest of the line, unless no > (for a tag in a paragraph, and a
    # window that holds no quote, which the quote read after it would close) or --> (for a
    # comment) comes after: so a match is the one the pattern finds in the whole line.
    def markup($s; $start; $closes):
      .html as $html
      | FOLD_OR_COMMENT($html) as $pattern
      # Code spans and escapes masked with spaces of the same length, so that the offsets of a tag
      # in $masked are its offsets in $s.
      | ($s | if $html then . else gsub("(?<text>" + CODE_SPAN + "|" + ESCAPE + ")"; .text | gsub("."; " ")) end) as $masked
      | ($masked | split("<")) as $pieces
      | ($pieces | length) as $count
      # Read after a window of pieces: a quote that closes no value in the window then closes one
      # past it, as it may in the line, and a < reads on, so that a match the window holds is the
      # match in the line.
      | ([39] | implode) as $QUOTE
      | ("\"" + $QUOTE + "<") as $AFTER_WINDOW
      | .text = "" | .at = 0
      # A line with no < where a comment or a <details> tag may start is its own text.
      | if $count == 1 or ($masked | test(FOLD_OR_COMMENT_START | ltrimstr("\\A")) | not) then
          if .hidden == null then .text = $s else . end
        else
          ($s | explode) as $codes
          # $later[$i]: whether a > comes in piece $i or after it, and whether a --> does.
          | ([foreach range($count - 1; -1; -1) as $i ([false, false];
              [.[0] or ($pieces[$i] | contains(">")), .[1] or ($pieces[$i] | contains("-->"))])] | reverse) as $later
          | .pos = ($pieces[0] | length) | .past = 0 | .found = null
          | reduce range(1; $count) as $i (.;
              (if $i <= .past or ($pieces[$i] | fold_or_comment_start($html; $i + 1 == $count) | not) then
                 # Inside a match, or a < where none starts.
                 .
               else
                 .pos as $pos
                 # $found: the piece where the next match starts, this one or one after it, and the
                 # match, or null for none.
                 | ($pieces[$i] | split(">")) as $parts
                 | (if .found.piece == $i then .found
                    elif ($parts | length) > 1 and ($parts[0] | startswith("!--") or contains("\"") or contains($QUOTE) | not) then
                      # A tag with no quote before the first > of its piece ends at that >, as the
                      # pattern reads it, which is not run.
                      ("<" + $parts[0] + ">") as $string
                      | {piece: $i, tag: {string: $string, length: ($string | length), captures: [{string: (if $parts[0] | startswith("/") then "/" else "" end)}]}}
                    else
                      first(
                        ((1, 16) as $n
                        | select($i + $n < $count)
                        | ("<" + ($pieces[$i:$i + $n] | join("<"))) as $window
                        | (first($window + $AFTER_WINDOW | match($pattern)) // null) as $match
                        | ($match != null and ($match.string | startswith("<!--") and (endswith("-->") | not))) as $open_comment
                        | if $match != null and $match.length <= ($window | length) and ($open_comment | not)
                            or ($match == null and ($html or ($later[$i + $n][0] | not) and ($window | contains("\"") or contains($QUOTE) | not)))
                            or ($open_comment and ($later[$i + $n][1] | not)) then
                            {piece: $i, tag: $match}
                          else empty end),
                        # One search of the rest of the line finds the next match, and passes over
                        # the < that start none, which are not looked at again.
                        ($masked[$pos:] as $rest
                        | (first($rest | match($pattern | ltrimstr("\\A"))) // null) as $match
                        | if $match == null then {piece: $count, tag: null}
                          else {piece: ($i + ($rest[:$match.offset] | split("<") | length) - 1), tag: $match} end))
                    end) as $found
                 | .found = null
                 | if $found.piece > $i then
                     .found = $found | .past = $found.piece - 1
                   elif $found.tag == null then
                     .
                   else
                     $found.tag as $tag
                     | ($tag.string | startswith("<!--")) as $comment
                     | ($comment and ($tag.string | endswith("-->") | not)) as $unclosed
                     | if $unclosed and ((.html or $closes or ($start and $i == 1 and ($pieces[0] | test("^[\(SPACE)>]*$")))) | not) then
                         # A <!-- that GitHub shows as text.
                         .
                       else
                         (if .hidden == null then .text += ($codes[.at:$pos] | implode) else . end)
                         | .at = $pos + $tag.length
                         | .past = $i + ($tag.string | split("<") | length) - 2
                         | if $unclosed then .comment = true | .at = ($codes | length) | .past = $count
                           elif $comment then .
                           else
                             ({close: ($tag.captures[0].string == "/"), open: false}
                               | if .close then . else .open = ($tag.string | (ascii_downcase | contains("open")) and test(OPEN_ATTRIBUTE)) end) as $ending
                             # A tag with no > on its line ends on a line below.
                             | if $tag.string | endswith(">") then tag_ends($ending) else .tag = $ending end
                           end
                       end
                   end
               end)
              | .pos += 1 + ($pieces[$i] | length))
          | (if .hidden == null then .text += ($codes[.at:] | implode) else . end)
        end
      | (if .text | test("\\S") then .out += [.text] else . end);

    # Every match of <[^>]*> removed, without a regex: jq counts the offset of each match from the start
    # of its string, so that a line of thousands of tags shown as text, as a paragraph of
    # <details/x> is, cost its length once per tag.
    def without_tags:
      split(">") as $parts
      | ([$parts[:-1][] | split("<") | if length > 1 then .[0] else (.[0] // "") + ">" end] | add // "") + ($parts[-1] // "");
    # Tags, images, ** and a leading # or > removed, but not from a code span; an escaped character
    # shown as GitHub shows it. A run of stars with whitespace or the end of the line on both sides,
    # as in "a ** b" or "- **", is text on GitHub, and kept; a run of 3 that a run of 3 closes on the
    # line, as in ***text***, is removed whole, the text inside read as the rest of the line is. The
    # trailing whitespace is matched from its first character only ((?<!\s)): from each of its
    # characters, a run of spaces before a last character was read to its end once per space.
    def plain:
      # A line with no code span, escape, ** or image has only tags to remove.
      if contains("`") or contains("\\") or contains("**") or contains("![") then gsub("(?<span>" + CODE_SPAN + ")|" + ESCAPE + "|(?<stars>(?<!\\S)\\*{2,}(?!\\S))|(?<![*\\\\])\\*\\*\\*(?<both>[^\\s*`\\\\](?:[^*`\\\\]*[^\\s*`\\\\])?)\\*\\*\\*(?!\\*)|<[^>]*>|!\\[[^]]*\\]\\([^)]*\\)|\\*\\*";
        .span // .char // .stars // (.both // "" | gsub("<[^>]*>|!\\[[^]]*\\]\\([^)]*\\)"; "")))
      else without_tags end
      | gsub("^[#>\\s]+|(?<!\\s)\\s+$"; "");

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
      | [foreach range(0; $all | length) as $i ({depth: 0, hidden: null, tag: null, table: false, quote: 0, fence: null, html: false, comment: false, para: false, text: "", at: 0, pos: 0, past: 0, found: null, out: []};
        $all[$i] as $line
        | ($after[$i] // false) as $closes
        | .out = []
        | if .table then
            # The delimiter row under the header row of a table, which shows no text.
            .table = false | .para = false
          elif .fence then
            .fence as $fence
            | if $line | test("^[\(SPACE)>]*\($fence)\($fence[:1])*[\(SPACE)]*$") then .fence = null else . end
          elif .comment then
            if $line | test("-->") then .comment = false | markup($line | sub("^.*?-->"; ""); false; $closes) else . end
          elif $line | test("^[\(SPACE)>]*$") then
            # A tag left open ends where its HTML block does: the next block GitHub renders starts
            # with a tag, whose > ends it.
            (if .tag != null then tag_ends(.tag) | .tag = null else . end)
            | .html = false | .para = false
          elif .tag != null then
            # The line goes on with the attributes of a tag a line above left open in an HTML block,
            # up to its >.
            ($line | match("\\A\(ATTRIBUTES)(?:>|$)")) as $part
            | .tag.open = (.tag.open or (.tag.close | not) and ($part.string | test("[Oo][Pp][Ee][Nn]") and test(OPEN_ATTRIBUTE)))
            | if $part.string | endswith(">") then
                tag_ends(.tag) | .tag = null | markup($line[$part.length:]; false; $closes)
              else . end
          elif (.html | not) and ($line | test(FENCE)) then
            .fence = ($line | capture(FENCE).run) | .para = false
            | if .hidden == null then .out += [$line] else . end
          elif (.html | not) and ($line | test(BREAK)) then
            # A rule or a heading ends the paragraph: a lone tag after it starts an HTML block.
            .para = false
          elif (.html | not) and ($line | test(LIST_BREAK)) and ((.para | not) or ($line | test(INTERRUPTING_ITEM))) then
            # A list item that holds a rule shows no text either, and opens no paragraph.
            .para = false
          else
            (.para | not) as $block
            | .html = (.html or ($line | block_tag) or ((.para | not) and ($line | test(LONE_TAG))))
            | .para = (.html | not)
            # .quote: the depth of the quote that holds the paragraph, the > count of its first line,
            # or of a deeper line after it. A line with fewer > goes on the same paragraph.
            | (if $line | contains(">") then $line | quotes else 0 end) as $depth
            | .quote = (if $block then $depth else [.quote, $depth] | max end)
            # The header row of a table: a line above a delimiter row of as many cells, in the quote
            # of the paragraph. GitHub draws its outer | as the border of the table, and the ones
            # inside between its cells.
            | ($all[$i + 1] // "") as $next
            | (.para and ($next | contains("|") and test(DELIMITER_ROW)) and ($line | cells) == ($next | cells)
                and ($next | quotes) == .quote) as $header
            | markup(if $header then $line | sub("^(?<lead>[\(SPACE)>]*)\\|"; .lead) | sub("^(?<cells>(?:\\\\.|[^\\\\])*?)\\|(?<end>[\(SPACE)]*)$"; .cells + .end) else $line end; true; $closes)
            | .table = ($header and (.comment | not))
            # A line that starts a block with a list marker, and keeps nothing else, is a list item
            # with no text, as "- <div>" is, which opens no paragraph. One that continues a paragraph
            # is its text.
            | if $block and .para and ($line | test(LIST_ITEM)) and (.out | length) == 1
                and (.out[0] | plain | test("^(?:[-+*]|[0-9]{1,9}[.)])$")) then .out = [] | .para = false else . end
          end;
        .out[])];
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
