#!/usr/bin/env bash
# What failed in a pull request's CI, read from the logs of its failed jobs.
#
#   scripts/ci-failed-log.sh <PR number>
#     Reads the checks of the PR's head commit, of each workflow its latest run. Workflows are told
#     apart by their ids, read from the latest 100 runs of the commit; a run older than those is
#     left out when one of them has its workflow's name, else read by name. When the runs cannot be
#     listed, workflows are told apart by their names, and of two workflows of the same name only
#     the run with the highest id is read.
#   scripts/ci-failed-log.sh --run <run id>
#     Reads the jobs of that workflow run, an earlier run of the PR for instance.
#
# For each failed job it saves the job's log, timestamps and control sequences stripped, and prints
# its path, then what failed:
#   - a Playwright job: the counts of its last line ("20 failed, 7 skipped, 659 passed") and each
#     failed or flaky test: file:line:column, title, the error lines of its first attempt and where
#     each error was thrown. The code frames, call logs and attachments stay in the full log.
#   - the Quality Gate (a job whose name ends in "Quality Gate Summary"): one line naming the jobs it
#     needs that did not succeed, read from its log, as those that failed have their own blocks
#     above it; then any other step of it that reported an error.
#   - any other job (type check, lint, unit tests): the last lines of each step that reported an
#     error, the error lines included, the runner's post-job cleanup left out.
# A pull request's run tests the merge of its head into its base as the base was when the run was
# triggered, and a re-run tests that same merge: when the tip of the base branch has moved since,
# it says so, since the failure may come from the old base. A cancelled job gets one line,
# "(cancelled)". A check that is not a GitHub Actions job (CodeRabbit, a code scanning result) is
# named with its link. A run that ended without success while none of its jobs failed (a
# startup_failure or an action_required run has no job at all) is named with its conclusion. A
# control character in the name of a check or a workflow, which a fork's PR may put there, prints
# as a space.
#
# A skipped job has not passed: it is counted apart, and a draft PR says it is one, since Pull
# Request Checks skips every job of a draft. While a run goes on, a job that waits on others (its
# needs) has no check yet: such jobs are named "not started yet", read from the run's workflow file
# at the commit. A re-run is a new attempt of the run: until it queues a job again, the check of
# that job's earlier attempt is left out, and the job is named "not started yet".
#
# Exit status:
#   0  every check passed
#   1  it printed failed or cancelled jobs, or a run that did not succeed
#   2  usage error
#   3  nothing has failed, but checks are still running or queued, or a run goes on whose next
#      jobs have not started: run it again later. It names them and, for a PR, a failed run that
#      is the last completed run of its workflow on the commit
#   4  GitHub could not be read (no such PR or run, no network, gh not signed in)
#   5  the commit has no check at all, and none is running (a PR pushed seconds ago may get some)
#   6  nothing failed or runs, but checks were skipped: on a draft PR, every job of Pull Request
#      Checks
#
# The logs go to $CI_FAILED_LOG_DIR, by default $TMPDIR/ci-failed-log, one file per job, named
# after its id. Runs under macOS's bash 3.2. Run from a checkout of the repository: gh fills
# {owner}/{repo}.
set -euo pipefail

usage() {
  echo "Usage: $0 <PR number>" >&2
  echo "       $0 --run <run id>" >&2
  exit 2
}

TMP=${TMPDIR:-/tmp}
LOG_DIR=${CI_FAILED_LOG_DIR:-${TMP%/}/ci-failed-log}

# jq's functions. ctl: each control character of a string (C0, DEL, C1) turned into a space. A fork's
# PR runs its own workflow file, whose job and workflow names GitHub keeps as they are: an ESC or a
# BEL in a name must not reach the terminal, and a space is what workflow_jobs reads a control
# character of a name as, so a check still stands for its job. tsv: an array as one line of
# tab-separated fields, each through ctl, which turns a tab or a line break in a field into a space
# too; jq's @tsv would write a backslash, which a job's name may hold, as two. run_line: a line per
# run, each field "-" when GitHub gives none (bash's read would merge two tabs): "run", run id,
# workflow id, status, conclusion, workflow name, link. It reads an object with gh's field names.
JQ_DEFS='def ctl: gsub("\\p{Cc}"; " ");
  def tsv: map(. // "" | tostring | ctl) | join("\t");
  def v: if . == null or . == "" then "-" else tostring end;
  def run_line: ["run", (.databaseId | v), (.workflowDatabaseId | v), (.status | v), (.conclusion | v),
    (.workflowName | v), (.url | v)] | tsv;'

# One line per check, tab-separated: state (failed, cancelled, pending, skipped or ok), name, run id,
# job id, link. A check that is not an Actions job has "-" for its run and job. First a line
# "head<TAB><sha>", for an open PR "base<TAB><branch>" (the base of a closed PR no longer moves),
# and "draft<TAB>true" for a draft. It reads the PR's JSON on stdin and, in $1, what commit_runs
# printed of its head commit.
#
# A PR's rollup holds, of each name, the latest check run of each run on its head commit: after a
# new run, the jobs of the earlier run are still there, next to the new run's. Of each workflow only
# its latest run counts, the one the runs of the commit name: a newer run still queued has no check,
# and hides the checks of the older one all the same. A check names its workflow by name only, and
# two workflows may share one: the runs of the commit give each run's workflow id, which tells them
# apart. The list holds the latest 100 runs, newest first: a run it leaves out is older than every
# run it names, so is dropped when a listed run bears its workflow's name. When the runs cannot be
# listed, or a run is left out and no listed run bears its workflow's name, its workflow is told
# apart by name, and of its runs the one with the highest id among the checks counts (run ids
# grow). A re-run is a new attempt of the same run, and the rollup keeps the check of a job's
# earlier attempt until the new attempt queues the job: of a run re-run, only the checks of the jobs
# of its latest attempt count. Then of each name in each run, its latest check; in the order they
# started, which puts the Quality Gate after the jobs it sums up.
pr_checks() {
  jq -r --arg runs "$1" "$JQ_DEFS"'
    def started: if . == null or startswith("0001") then "9999" else . end;
    ($runs | split("\n") | map(split("\t"))) as $lines
    | ($lines | map(select(.[0] == "superseded") | .[1])) as $superseded
    | ($lines | map(select(.[0] == "run" and .[2] != "-") | {key: .[1], value: .[2]}) | from_entries) as $workflow
    | ($lines | map(select(.[0] == "attempt") | {key: .[1], value: (.[2] // "" | split(","))}) | from_entries) as $attempt
    | ($lines | map(select(.[0] == "run"))) as $listed
    | ($listed | map(.[1])) as $listedruns
    | ($listed | map(.[5])) as $listednames
    | def workflow: if $workflow[.run] then "id\t" + $workflow[.run] else "name\t" + (.workflowName // "") end;
    "head\t\(.headRefOid)",
    (select(.state == "OPEN") | "base\t\(.baseRefName)"),
    (select(.isDraft == true) | "draft\ttrue"),
    (.statusCheckRollup
      | map(. + {url: (.detailsUrl // .targetUrl // "")}
          | . + (.url | capture("/actions/runs/(?<run>[0-9]+)/job/(?<job>[0-9]+)") // {run: "-", job: "-"}))
      | map(select(.run as $run | ($run | IN($superseded[]) | not) and ($attempt[$run] == null or (.job | IN($attempt[$run][])))))
      | map(select(.run == "-" or (.run | IN($listedruns[])) or (.workflowName // "" | ctl | IN($listednames[]) | not)))
      | (map(select(.run != "-")) | group_by(workflow)
          | map({key: (.[0] | workflow), value: (map(.run | tonumber) | max | tostring)}) | from_entries) as $latest
      | map(select(.run == "-" or .run == $latest[workflow]))
      | group_by([.run, .workflowName, (.name // .context)]) | map(max_by(.startedAt | started))
      | sort_by(.startedAt | started)
      | .[]
      | (if .state then
          # A commit status (StatusContext).
          (if .state == "FAILURE" or .state == "ERROR" then "failed"
           elif .state == "PENDING" or .state == "EXPECTED" then "pending" else "ok" end)
        elif .status != "COMPLETED" then "pending"
        elif .conclusion == "CANCELLED" then "cancelled"
        elif .conclusion == "SKIPPED" then "skipped"
        elif (.conclusion | IN("FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED")) then "failed"
        else "ok" end) as $state
      | [$state, (.name // .context // "?"), .run, .job, .url] | tsv)'
}

# The same lines for the jobs of one run, its latest attempt, "status<TAB><status>" (a queued run
# has no job yet) and the run's own line. Its base is the base of the PR of its branch, when there
# is one.
run_checks() {
  gh run view "$1" --json headSha,headBranch,status,conclusion,url,workflowDatabaseId,workflowName,jobs | jq -r --arg run "$1" "$JQ_DEFS"'
    "head\t\(.headSha)",
    "branch\t\(.headBranch)",
    "status\t\(.status)",
    (. + {databaseId: $run} | run_line),
    (.jobs[]
      | (if .status != "completed" then "pending"
         elif .conclusion == "cancelled" then "cancelled"
         elif .conclusion == "skipped" then "skipped"
         elif (.conclusion | IN("failure", "timed_out", "startup_failure", "action_required")) then "failed"
         else "ok" end) as $state
      | [$state, .name, $run, (.databaseId | tostring), .url] | tsv)'
}

# Of each workflow that ran on the commit, the line of its latest run and "superseded<TAB><run id>"
# for each of its older runs; nothing when the runs cannot be listed. Then, of each workflow, its
# last completed run, when that run failed: the run to read while a newer one is still going,
# "failedrun<TAB><run id><TAB><workflow>". Then, of a latest run that was re-run,
# "rerun<TAB><run id><TAB><attempt>" and, when they can be read, the ids of the jobs of that
# attempt, ","-separated: "attempt<TAB><run id><TAB><job ids>".
commit_runs() {
  local list kind run attempt ids
  list=$(gh run list --commit "$1" --limit 100 --json databaseId,attempt,workflowDatabaseId,workflowName,status,conclusion,url \
    --jq "$JQ_DEFS"'
          def workflows: group_by(.workflowDatabaseId // .workflowName);
          def latest: workflows | map(max_by(.databaseId)) | .[];
          (latest | run_line),
          (workflows | map(sort_by(.databaseId) | .[:-1][]) | .[] | "superseded\t\(.databaseId)"),
          (map(select(.status == "completed")) | latest | select(.conclusion == "failure")
            | ["failedrun", .databaseId, .workflowName] | tsv),
          (latest | select((.attempt // 1) > 1) | "rerun\t\(.databaseId)\t\(.attempt)")' \
    </dev/null 2>/dev/null) || return 0
  printf '%s\n' "$list"
  while IFS=$'\t' read -r kind run attempt; do
    if [ "$kind" != rerun ]; then continue; fi
    ids=$(gh api --paginate "repos/{owner}/{repo}/actions/runs/$run/attempts/$attempt/jobs?per_page=100" --jq '.jobs[].id' \
      </dev/null 2>/dev/null) || continue
    printf 'attempt\t%s\t%s\n' "$run" "$(printf '%s' "$ids" | tr '\n' ',')"
  done <<<"$list"
}

# "base<TAB><branch>" of the open PR of a branch, and "draft<TAB>true" when it is a draft; nothing
# when there is none.
branch_base() {
  gh pr view "$1" --json state,isDraft,baseRefName \
    --jq 'select(.state == "OPEN") | "base\t\(.baseRefName)", (select(.isDraft == true) | "draft\ttrue")' \
    </dev/null 2>/dev/null || true
}

# The jobs of a workflow file read on stdin, in its order, a line each: its kind, a tab, its name,
# or its id when it has none. Its kind holds "m" when the job has a strategy, so a matrix, whose
# values GitHub appends to the name of each of its checks, "c" when it calls a workflow, whose jobs'
# checks are named "<job> / <called job>", or is "-". The jobs are the keys under the top-level
# "jobs:", their name, strategy and uses the keys at their own first level: a step's name, a
# "with:" name or a script's line are deeper, so left out. A quoted key or value reads as YAML
# reads it ('' a quote in single quotes; each escape in double quotes, a surrogate pair as the one
# character it stands for, a lone surrogate as U+FFFD), its comment left out, a name that is only a
# comment read as none; a control character, from an escape or written as it is (a tab), reads as a
# space, as it does in a check's name (ctl). A line may end in CRLF. Not read, the job named by its
# id: a name that goes on past its line (a block scalar, | or >, or a plain or quoted name over
# several lines), and a job written as a flow mapping ({ }). Not read either: an anchor, alias or
# tag (&n, *n, !!str), read as the text it is.
workflow_jobs() {
  LC_ALL=C awk -v q="'" '
    # The value of the hexadecimal digits h.
    function hex(h,   i, v) {
      for (i = 1; i <= length(h); i++) v = v * 16 + index("0123456789abcdef", tolower(substr(h, i, 1))) - 1
      return v
    }
    # The code point n in UTF-8, a space for a control character.
    function utf8(n) {
      if (n < 32 || (n >= 127 && n < 160)) return " "
      if (n < 128) return sprintf("%c", n)
      if (n < 2048) return sprintf("%c%c", 192 + int(n / 64), 128 + n % 64)
      if (n < 65536) return sprintf("%c%c%c", 224 + int(n / 4096), 128 + int(n / 64) % 64, 128 + n % 64)
      return sprintf("%c%c%c%c", 240 + int(n / 262144), 128 + int(n / 4096) % 64, 128 + int(n / 64) % 64, 128 + n % 64)
    }
    # The escape that starts at the backslash s[i] of a double-quoted scalar, as YAML reads it; its
    # length in esclen. A high surrogate followed by the escape of a low one (\u or \U), the one
    # character they stand for; any other surrogate, U+FFFD, as a UTF-8 encoder writes it. Not an
    # escape, the backslash alone.
    function unescape(s, i,   e, h, low, n, v) {
      e = substr(s, i + 1, 1); esclen = 2
      if (e == "\"" || e == "/" || e == "\\") return e
      if (index("0abtnvfre\t N", e)) return " "
      if (e == "_") return "\302\240"
      if (e == "L") return "\342\200\250"
      if (e == "P") return "\342\200\251"
      n = e == "x" ? 2 : e == "u" ? 4 : e == "U" ? 8 : 0
      h = substr(s, i + 2, n)
      if (n && length(h) == n && h !~ /[^0-9A-Fa-f]/ && hex(h) <= 1114111) {
        esclen = 2 + n; v = hex(h)
        if (v < 55296 || v >= 57344) return utf8(v)
        low = substr(s, i + esclen, 10)
        if (v >= 56320) return "\357\277\275"
        if (low ~ /^\\u[dD][c-fC-F][0-9A-Fa-f][0-9A-Fa-f]/) { esclen += 6; low = substr(low, 3, 4) }
        else if (low ~ /^\\U0000[dD][c-fC-F][0-9A-Fa-f][0-9A-Fa-f]/) { esclen += 10; low = substr(low, 7, 4) }
        else return "\357\277\275"
        return utf8(65536 + (v - 55296) * 1024 + hex(low) - 56320)
      }
      esclen = 1
      return "\\"
    }
    # The scalar at the start of s, a key when iskey; what follows it in rest, the ":" of a key
    # taken off; in multi, whether it goes on past s: a quote left open, or a block scalar. A job
    # id has no ":", nor have the keys read here.
    function scalar(s, iskey,   c, d, i, n, out) {
      sub(/^[ \t]+/, "", s)
      c = substr(s, 1, 1); multi = 0
      if (c == "\"" || c == q) {
        n = length(s); out = ""; multi = 1
        for (i = 2; i <= n; i++) {
          d = substr(s, i, 1)
          if (c == q && d == q && substr(s, i + 1, 1) == q) { out = out q; i++; continue }
          if (d == c) { multi = 0; break }
          if (c == "\"" && d == "\\" && i < n) { out = out unescape(s, i); i += esclen - 1; continue }
          out = out d
        }
        rest = substr(s, i + 1)
        if (iskey) sub(/^[ \t]*:/, "", rest)
        return out
      }
      if (iskey) {
        i = index(s, ":")
        rest = i ? substr(s, i + 1) : ""
        out = i ? substr(s, 1, i - 1) : s
        sub(/[ \t]+$/, "", out)
        return out
      }
      rest = ""
      sub(/(^|[ \t]+)#.*$/, "", s); sub(/[ \t]+$/, "", s)
      multi = c == "|" || c == ">"
      return s
    }
    # Each control character of s, C0, DEL or C1 in its UTF-8 form, a space.
    function spaced(s) { gsub(/[\001-\037\177]/, " ", s); gsub(/\302[\200-\237]/, " ", s); return s }
    function flush() {
      if (id != "") print (kind != "" ? kind : "-") "\t" spaced(name != "" && !unread ? name : id)
      id = ""; name = ""; kind = ""; unread = 0
    }
    { sub(/\r$/, "") }
    /^[ \t]*(#.*)?$/ { next }
    /^[^ ]/ { flush(); injobs = ($0 ~ /^jobs:[ \t]*(#.*)?$/); jobindent = 0; next }
    !injobs { next }
    {
      match($0, /^ */); indent = RLENGTH
      if (!jobindent) jobindent = indent
      if (indent <= jobindent) {
        flush(); id = scalar(substr($0, indent + 1), 1); propindent = 0
        flow = rest ~ /^[ \t]*[{[]/
      } else if (!flow) {
        if (!propindent) propindent = indent
        if (indent == propindent) {
          key = scalar(substr($0, indent + 1), 1)
          if (key == "name") { name = scalar(rest); unread = multi }
          else if (key == "strategy") kind = kind "m"
          else if (key == "uses") kind = kind "c"
        } else if (indent > propindent && key == "name") {
          unread = 1
        }
      }
    }
    END { flush() }'
}

# The jobs, as workflow_jobs prints them on stdin, that none of the checks named in $1, one a line,
# stands for, ", "-separated. A check stands for a job when it bears the job's name, any text in
# place of each ${{ }} expression of it ("🎯 E2E Shard ${{ matrix.shard }}/3"); for a job with a
# matrix, the name followed by values in parentheses ("🧪 Test Suite & Coverage (22.x)"); for a job
# that calls a workflow, the name followed by " / " and a job of that workflow. The other
# characters of the name are compared as they are, none of them a wildcard.
unstarted() {
  CI_FAILED_LOG_CHECKS=$1 LC_ALL=C awk -v q="'" '
    # The name as a pattern, ANY in place of each expression. As GitHub reads one, an expression
    # ends at the first "}}" outside a string of it, between single quotes (two of which are one).
    function pattern(s,   c, i, j, n, str, out) {
      out = ""
      while ((i = index(s, "${{")) > 0) {
        out = out substr(s, 1, i - 1)
        s = substr(s, i + 3); n = length(s); str = 0
        for (j = 1; j < n; j++) {
          c = substr(s, j, 1)
          if (c == q) str = !str
          else if (!str && c == "}" && substr(s, j + 1, 1) == "}") break
        }
        if (j >= n) return out "${{" s
        out = out ANY; s = substr(s, j + 2)
      }
      return out s
    }
    # Whether t matches the pattern p: its first and last pieces at its ends, the others in order.
    function matches(t, p,   from, i, k, n, piece, to) {
      if (!index(p, ANY)) return t == p
      n = split(p, piece, ANY)
      if (length(t) < length(piece[1]) + length(piece[n])) return 0
      if (substr(t, 1, length(piece[1])) != piece[1]) return 0
      if (substr(t, length(t) - length(piece[n]) + 1) != piece[n]) return 0
      from = length(piece[1]) + 1; to = length(t) - length(piece[n])
      for (i = 2; i < n; i++) {
        if (piece[i] == "") continue
        k = index(substr(t, from, to - from + 1), piece[i])
        if (!k) return 0
        from += k - 1 + length(piece[i])
      }
      return 1
    }
    function stands(t, p, kind) {
      if (matches(t, p)) return 1
      if (index(kind, "m") && matches(t, p " (" ANY ")")) return 1
      if (index(kind, "c") && matches(t, p " / " ANY)) return 1
      return index(kind, "m") && index(kind, "c") && matches(t, p " (" ANY ") / " ANY)
    }
    BEGIN { ANY = "\001"; nchecks = split(ENVIRON["CI_FAILED_LOG_CHECKS"], check, "\n") }
    {
      tab = index($0, "\t"); kind = substr($0, 1, tab - 1); name = substr($0, tab + 1)
      p = pattern(name); found = 0
      for (i = 1; i <= nchecks && !found; i++) found = check[i] != "" && stands(check[i], p, kind)
      if (!found) { printf "%s%s", sep, name; sep = ", " }
    }'
}

# The commit at the tip of a branch now; nothing when it cannot be read. Not the PR's baseRefOid:
# that is the base of GitHub's last test merge, which lags behind the branch.
branch_tip() {
  gh api "repos/{owner}/{repo}/branches/$1" --jq .commit.sha </dev/null 2>/dev/null || true
}

# The job's raw log. The REST endpoint serves a finished job of a run still in progress, which
# `gh run view --log` refuses. When the log holds an escape sequence, as every job log does, gh
# 2.103 prints nothing and exits 1 unless given --allow-escape-sequences; versions from before the
# flag do not know it. ESCAPES holds the flag when gh's help names it, and `clean` then takes the
# escape sequences out. (Read whole, not through grep -q: under pipefail, gh killed by grep's early exit would
# read as no flag.) Stdin closed, since the caller reads the failed checks from its own.
ESCAPES=
fetch_log() {
  gh api ${ESCAPES:+"$ESCAPES"} "repos/{owner}/{repo}/actions/jobs/$1/logs" </dev/null
}

# Strips the byte order mark, the timestamp of each line and every control sequence. A job log
# prints what the tested code printed, a fork's PR included: an OSC sequence (a window title, a
# clipboard write, a link), a CSI one (colors, the alternate screen) or another control byte must
# not reach the terminal of who reads it, nor the saved log. So: OSC up to its BEL or ST, CSI, then
# any control byte left but the tab, and the C1 controls in their UTF-8 form. Bytes, not
# characters: the log mixes UTF-8 with the BOM, and awk's regex then matches the same everywhere.
clean() {
  LC_ALL=C awk '{
    sub(/^\357\273\277/, "")
    sub(/^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9:.]*Z ?/, "")
    gsub(/\033\][^\007\033]*(\007|\033\\)/, "")
    gsub(/\033\[[0-9:;<=>?]*[ -\/]*[@-~]/, "")
    gsub(/[\001-\010\013-\037\177]/, "")
    gsub(/\302[\200-\237]/, "")
    print
  }'
}

# What failed in one cleaned job log. A Playwright run ends with its list reporter's epilogue: one
# numbered block per failed or flaky test ("  1) [project] › file:line:col › title"), then the counts,
# each followed by its tests. Without such a block, the job failed elsewhere: print the steps that
# reported an error. With "gate", the log of the Quality Gate, whose step prints "<job>: <result>"
# for each job it needs: the jobs whose result is not success, in one line, in place of that step.
summarize() {
  LC_ALL=C awk -v gate="${1:-}" '
    function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
    # Paths of the runner workspace, relative to the repository.
    function rel(s) { gsub(/\/home\/runner\/work\/[^\/]+\/[^\/]+\//, "", s); return s }
    function flush_step(   from, i, out) {
      if (steperr) {
        from = nbuf > TAIL ? nbuf - TAIL + 1 : 1
        out = "Step: " step "\n"
        if (from > 1) out = out "  (" from - 1 " lines above it in the full log)\n"
        for (i = from; i <= nbuf; i++) out = out "  " buf[i] "\n"
        steps[++nsteps] = out
        ofresults[nsteps] = results
      }
      steperr = 0; results = 0
    }
    function add(t) {
      if (++lines[nt] <= MAX) body[nt] = body[nt] "    " t "\n"
      else more[nt]++
    }
    function show(i, label,   out) {
      out = label "  " file[i]
      if (attempts[i] > 1) out = out "  (" attempts[i] " attempts, the first shown)"
      print ""
      print out
      print "    " title[i]
      printf "%s", body[i]
      if (more[i]) print "    (" more[i] " more lines in the full log)"
    }
    BEGIN { MAX = 25; TAIL = 50; step = "Set up job"; SEP = " \342\200\272 " }
    {
      line = $0

      # Every step: its output after the group of its header, kept for the step that reports an error.
      # Once the runner cleans up after the last step, only an error line of that cleanup is kept.
      if (line ~ /^(Post job cleanup\.|Cleaning up orphan processes|Evaluate and set job outputs)$/) {
        if (!postjob) { flush_step(); step = "Post job cleanup"; nbuf = 0; inheader = 0; postjob = 1 }
      } else if (postjob) {
        if (line ~ /^##\[error\]/) { steperr = 1; buf[++nbuf] = "error: " rel(substr(line, 10)) }
      } else if (line ~ /^##\[group\]Run /) {
        flush_step()
        step = substr(line, 14)
        if (length(step) > 100) step = substr(step, 1, 100) "..."
        inheader = 1; nbuf = 0
      } else if (inheader) {
        if (line ~ /^##\[endgroup\]/) inheader = 0
      } else if (line ~ /^##\[(group|endgroup)\]/) {
      } else if (line ~ /^##\[error\]/) {
        steperr = 1; buf[++nbuf] = "error: " rel(substr(line, 10))
      } else if (line ~ /^##\[warning\]/) {
        buf[++nbuf] = "warning: " rel(substr(line, 12))
      } else if (trim(line) != "") {
        buf[++nbuf] = rel(line)
        if (gate && line ~ /^[^ \t].*: (success|failure|cancelled|skipped)$/) {
          results = 1
          if (line !~ /: success$/) {
            p = length(line); while (substr(line, p, 2) != ": ") p--
            needs = needs (needs ? ", " : "") substr(line, 1, p - 1) " (" substr(line, p + 2) ")"
          }
        }
      }

      # The Playwright epilogue.
      if (line ~ /^  [0-9]+\) \[/) {
        h = trim(line); sub(/^[0-9]+\) /, "", h)
        key[++nt] = h
        p = index(h, "] ")
        if (p) h = substr(h, p + 2)
        if (index(h, "\342\200\272 ") == 1) h = substr(h, 5)
        p = index(h, SEP)
        file[nt] = p ? substr(h, 1, p - 1) : h
        title[nt] = p ? substr(h, p + length(SEP)) : ""
        attempts[nt] = 1; done = 0; mode = ""; atseen = 0; inblock = 1; section = ""
        next
      }
      if (nt && line ~ /^  [0-9]+ (failed|flaky|interrupted|skipped|passed|did not run)/) {
        inblock = 0
        counts = counts (counts ? ", " : "") trim(line)
        section = line; sub(/^  [0-9]+ /, "", section); sub(/ .*/, "", section)
        next
      }
      if (section != "") {
        if (line ~ /^    \[/) category[trim(line)] = section
        else section = ""
        next
      }
      if (!inblock) next

      t = trim(rel(line))
      if (t ~ /^Retry #[0-9]+/) { attempts[nt]++; done = 1; next }
      if (done) next
      if (mode == "attachment") { if (index(t, "\342\224\200") == 1) mode = ""; next }
      if (mode == "call log") { if (t == "") mode = ""; next }
      if (t == "") next
      if (t ~ /^attachment #[0-9]+/) { mode = "attachment"; next }
      if (t ~ /^Error Context:/) next
      if (t == "Call log:") { mode = "call log"; next }
      if (t ~ /^>? *[0-9]+ \|/ || t ~ /^\|/) next
      # Where the error was thrown: the first "at" line after it, the rest of the stack left out.
      if (t ~ /^at /) { if (!atseen) add("  " t); atseen = 1; next }
      add(t); atseen = 0
    }
    END {
      flush_step()
      if (nt) {
        print "Playwright: " (counts ? counts : "no summary line")
        for (i = 1; i <= nt; i++) if (category[key[i]] != "flaky") show(i, category[key[i]] == "interrupted" ? "INTERRUPTED" : "FAILED")
        for (i = 1; i <= nt; i++) if (category[key[i]] == "flaky") show(i, "FLAKY (passed on a retry)")
      } else if (needs != "") {
        print "Jobs it needs that did not succeed: " needs "."
        for (i = 1; i <= nsteps; i++) if (!ofresults[i]) printf "%s", steps[i]
      } else if (nsteps) {
        for (i = 1; i <= nsteps; i++) printf "%s", steps[i]
      } else {
        print "No error line in this log: read the full log."
      }
    }'
}


# Stops with status 4 when GitHub could not be read; gh has said why on stderr.
unreadable() {
  echo "Could not read $1 from GitHub." >&2
  exit 4
}

# The value of field $2 of the line whose first field is $1, "null" read as nothing.
field() {
  printf '%s\n' "$checks" | awk -F'\t' -v key="$1" -v n="$2" '$1 == key && $n != "null" { print $n; exit }'
}

if [ "${1:-}" = --run ]; then
  { [ "$#" -eq 2 ] && [[ $2 =~ ^[0-9]+$ ]]; } || usage
  subject="Run $2" unit=jobs which="the run"
  checks=$(run_checks "$2") || unreadable "run $2"
  branch=$(field branch 2)
  if [ -n "$branch" ]; then
    checks=$(printf '%s\n%s\n' "$checks" "$(branch_base "$branch")")
  fi
else
  { [ "$#" -eq 1 ] && [[ $1 =~ ^[0-9]+$ ]]; } || usage
  subject="PR #$1" unit=checks which="a run"
  pr=$(gh pr view "$1" --json headRefOid,state,isDraft,baseRefName,statusCheckRollup) || unreadable "PR #$1"
  runs=$(commit_runs "$(printf '%s\n' "$pr" | jq -r '.headRefOid // empty')")
  checks=$(printf '%s\n' "$pr" | pr_checks "$runs") || unreadable "PR #$1"
  checks=$(printf '%s\n%s\n' "$checks" "$runs")
fi

sha=$(field head 2)
head=${sha:0:7}
base_name=$(field base 2)
status=$(field status 2)
draft=$(field draft 2)
jobs=$(printf '%s\n' "$checks" | awk -F'\t' '$1 ~ /^(failed|cancelled|pending|skipped|ok)$/')
total=$(printf '%s\n' "$jobs" | awk 'NF { n++ } END { print n + 0 }')
count() { printf '%s\n' "$jobs" | awk -F'\t' -v state="$1" '$1 == state { n++ } END { print n + 0 }'; }
names() { printf '%s\n' "$jobs" | awk -F'\t' -v state="$1" '$1 == state { printf "%s%s", sep, $2; sep = ", " }'; }
pending=$(names pending)

# The runs that ended without success while none of their jobs failed or was cancelled, in the
# checks' form, "runfailed", the run's conclusion in place of a job id. A run given by its id that
# has no job is one, whatever its conclusion; a run of a PR's commit whose jobs the PR's checks do
# not show is one when its conclusion says so: startup_failure and action_required runs have no job.
runfailed=$(printf '%s\n' "$checks" | awk -F'\t' -v byid="${1:-}" '
  $1 == "run" { n++; id[n] = $2; status[n] = $4; conclusion[n] = $5; workflow[n] = $6; url[n] = $7; next }
  $1 == "failed" || $1 == "cancelled" { bad[$3] = 1 }
  $1 ~ /^(failed|cancelled|pending|skipped|ok)$/ { has[$3] = 1 }
  END {
    for (i = 1; i <= n; i++) {
      if (status[i] != "completed" || bad[id[i]]) continue
      if (conclusion[i] ~ /^(success|neutral|skipped|-)$/ && (has[id[i]] || byid != "--run")) continue
      printf "runfailed\t%s\t%s\t%s\t%s\n", workflow[i], id[i], conclusion[i], url[i]
    }
  }')
failed=$(printf '%s\n%s\n' "$(printf '%s\n' "$jobs" | awk -F'\t' '$1 == "failed" || $1 == "cancelled"')" "$runfailed" | awk 'NF')

if [ -z "$failed" ] && [ "$total" -eq 0 ] && [ -n "$status" ] && [ "$status" != completed ]; then
  echo "$subject at $head: $status, no job has started yet."
  exit 3
fi

# The jobs of the runs still going on that have no check yet, ", "-separated. A job gets its check
# once it is queued, so one that waits on others (its needs) has none: of each such run, the jobs of
# its workflow file at the commit that none of its checks stands for, in the file's order. The file
# at the head commit, which GitHub links the run to: a pull_request run reads it from the merge
# with the base, which differs only when the base has changed the file. When the file cannot be read
# and none of the run's checks is running, "the next jobs of <workflow>", for the run goes on all
# the same.
not_started() {
  local kind run workflow_id run_status workflow own jobnames names list=''
  while IFS=$'\t' read -r kind run workflow_id run_status _ workflow _; do
    if [ "$kind" != run ] || [ "$run_status" = completed ] || [ "$run_status" = - ]; then continue; fi
    own=$(printf '%s\n' "$jobs" | awk -F'\t' -v run="$run" '$3 == run')
    jobnames=
    if [ "$workflow_id" != - ]; then
      jobnames=$(gh workflow view "$workflow_id" --yaml --ref "$sha" </dev/null 2>/dev/null | workflow_jobs) || jobnames=
    fi
    if [ -z "$jobnames" ]; then
      if ! printf '%s\n' "$own" | awk -F'\t' '$1 == "pending" { found = 1 } END { exit !found }'; then
        list="${list:+$list, }the next jobs of $workflow"
      fi
      continue
    fi
    names=$(printf '%s\n' "$jobnames" | unstarted "$(printf '%s\n' "$own" | awk -F'\t' '{ print $2 }')")
    if [ -n "$names" ]; then list="${list:+$list, }$names"; fi
  done <<<"$checks"
  printf '%s' "$list"
}
notstarted=$(not_started)
going=$pending
if [ -n "$going" ]; then going="still running: $going"; fi
if [ -n "$notstarted" ]; then going="${going:+$going; }not started yet: $notstarted"; fi

# Says the PR is a draft when checks were skipped.
draft_line() {
  if [ -n "$draft" ] && [ "$(count skipped)" -gt 0 ]; then
    echo "The PR is a draft: jobs that skip drafts run once it is marked ready for review."
  fi
}

if [ -z "$failed" ]; then
  if [ -z "$going" ]; then
    if [ "$total" -eq 0 ]; then
      echo "$subject at $head: no check at all."
      exit 5
    fi
    if [ "$(count skipped)" -gt 0 ]; then
      echo "$subject at $head: $(count ok) of $total $unit passed, $(count skipped) skipped: $(names skipped)."
      draft_line
      exit 6
    fi
    echo "$subject at $head: all $total $unit passed."
    exit 0
  fi
  echo "$subject at $head: nothing has failed yet; $going."
  while IFS=$'\t' read -r kind run workflow; do
    if [ "$kind" = failedrun ]; then echo "The last completed run of $workflow on this commit failed: $0 --run $run"; fi
  done <<<"$checks"
  exit 3
fi

if [ $(($(count failed) + $(count cancelled))) -gt 0 ]; then
  summary="$(count failed) of $total $unit failed"
  if [ "$(count cancelled)" -gt 0 ]; then summary="$summary, $(count cancelled) cancelled"; fi
  if [ "$(count skipped)" -gt 0 ]; then summary="$summary, $(count skipped) skipped"; fi
elif [ "$total" -eq 0 ]; then
  summary="no ${unit%s} ran, and $which did not succeed"
else
  summary="none of its $total $unit failed, but $which did not succeed"
fi
echo "$subject at $head: $summary."
draft_line
mkdir -p "$LOG_DIR"
case "$(gh api --help 2>&1 </dev/null)" in
  *--allow-escape-sequences*) ESCAPES=--allow-escape-sequences ;;
esac
said='' tip='' tip_read=''
while IFS=$'\t' read -r state name run job url; do
  echo
  if [ "$state" = cancelled ]; then
    echo "== $name (cancelled)"
    continue
  fi
  echo "== $name"
  if [ "$state" = runfailed ]; then
    if [ "$job" = - ]; then
      echo "Run $run ended with no conclusion and no failed job. Its page says why: $url"
    else
      echo "Run $run ended $job with no failed job. Its page says why: $url"
    fi
    continue
  fi
  if [ "$job" = - ]; then
    echo "Not a GitHub Actions job, so no log here: $url"
    continue
  fi
  log="$LOG_DIR/job-$job.log"
  if ! fetch_log "$job" | clean >"$log"; then
    echo "Its log could not be read: $url"
    continue
  fi
  echo "Run $run, job $job. Full log: $log"
  # actions/checkout of a pull_request run: "HEAD is now at <sha> Merge <head> into <base>".
  # The tip of the base branch, read once, at the first log that names a merge.
  tested=$(awk '/^HEAD is now at [0-9a-f]+ Merge [0-9a-f]+ into [0-9a-f]+$/ { print $NF; exit }' "$log")
  if [ -n "$tested" ] && [ -n "$base_name" ] && [ -z "$tip_read" ]; then
    tip=$(branch_tip "$base_name") tip_read=1
  fi
  if [ -n "$tested" ] && [ -n "$tip" ] && [ "$tested" != "$tip" ]; then
    case " $said " in
      *" $run "*) ;;
      *)
        echo "Tested against $base_name at ${tested:0:7}; $base_name is now ${tip:0:7}. The failure may come from the old $base_name, and a re-run tests the same merge: merge $base_name or push to test the new one."
        said="$said $run"
        ;;
    esac
  fi
  case $name in
    *"Quality Gate Summary") summarize gate <"$log" ;;
    *) summarize <"$log" ;;
  esac
done <<<"$failed"

if [ -n "$going" ]; then
  echo
  echo "$(printf '%s' "${going:0:1}" | tr '[:lower:]' '[:upper:]')${going:1}."
fi
exit 1
