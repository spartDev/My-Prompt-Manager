#!/usr/bin/env bash
# What failed in a pull request's CI, read from the logs of its failed jobs.
#
#   scripts/ci-failed-log.sh <PR number>
#     Reads the checks of the PR's head commit, of each workflow its latest run.
#   scripts/ci-failed-log.sh --run <run id>
#     Reads the jobs of that workflow run, an earlier run of the PR for instance.
#
# For each failed job it saves the job's log, timestamps and control sequences stripped, and prints
# its path, then what failed:
#   - a Playwright job: the counts of its last line ("20 failed, 7 skipped, 659 passed") and each
#     failed or flaky test: file:line:column, title, the error lines of its first attempt and where
#     each error was thrown. The code frames, call logs and attachments stay in the full log.
#   - any other job (type check, lint, unit tests, the Quality Gate): the last lines of each step
#     that reported an error, the error lines included, the runner's post-job cleanup left out.
# A pull request's run tests the merge of its head into its base as the base was when the run was
# triggered, and a re-run tests that same merge: when the tip of the base branch has moved since,
# it says so, since the failure may come from the old base. A cancelled job gets one line,
# "(cancelled)". A check that is not a GitHub Actions job (CodeRabbit, a code scanning result) is
# named with its link.
#
# Exit status:
#   0  every check passed
#   1  it printed failed or cancelled jobs
#   2  usage error
#   3  nothing has failed, but checks are still running or queued: run it again later. It names
#      them and, for a PR, a failed run that is the last completed run of its workflow on the commit
#   4  GitHub could not be read (no such PR or run, no network, gh not signed in)
#   5  the commit has no check at all, and none is running (a PR pushed seconds ago may get some)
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

# One line per check, tab-separated: state (failed, cancelled, pending or ok), name, run id, job id,
# link. A check that is not an Actions job has "-" for its run and job. First a line "head<TAB><sha>"
# and, for an open PR, "base<TAB><branch>": the base of a closed PR no longer moves.
#
# A PR's rollup holds the check runs of every run on its head commit: after a re-run, the failed
# jobs of the earlier run are still there, next to the new run's. Of each workflow only the latest
# run counts (run ids grow), and of each name its latest attempt; in the order they started, which
# puts the Quality Gate after the jobs it sums up.
pr_checks() {
  gh pr view "$1" --json headRefOid,state,baseRefName,statusCheckRollup | jq -r '
    def started: if . == null or startswith("0001") then "9999" else . end;
    "head\t\(.headRefOid)",
    (select(.state == "OPEN") | "base\t\(.baseRefName)"),
    (.statusCheckRollup
      | map(. + {url: (.detailsUrl // .targetUrl // "")}
          | . + (.url | capture("/actions/runs/(?<run>[0-9]+)/job/(?<job>[0-9]+)") // {run: "-", job: "-"}))
      | (map(select(.run != "-")) | group_by(.workflowName)
          | map({key: .[0].workflowName, value: (map(.run | tonumber) | max | tostring)}) | from_entries) as $latest
      | map(select(.run == "-" or .run == $latest[.workflowName]))
      | group_by(.name // .context) | map(max_by(.startedAt | started))
      | sort_by(.startedAt | started)
      | .[]
      | (if .state then
          # A commit status (StatusContext).
          (if .state == "FAILURE" or .state == "ERROR" then "failed"
           elif .state == "PENDING" or .state == "EXPECTED" then "pending" else "ok" end)
        elif .status != "COMPLETED" then "pending"
        elif .conclusion == "CANCELLED" then "cancelled"
        elif (.conclusion | IN("FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED")) then "failed"
        else "ok" end) as $state
      | [$state, (.name // .context // "?"), .run, .job, .url] | @tsv)'
}

# The same lines for the jobs of one run, its latest attempt, and "status<TAB><status>": a queued
# run has no job yet. Its base is the base of the PR of its branch, when there is one.
run_checks() {
  gh run view "$1" --json headSha,headBranch,status,jobs | jq -r --arg run "$1" '
    "head\t\(.headSha)",
    "branch\t\(.headBranch)",
    "status\t\(.status)",
    (.jobs[]
      | (if .status != "completed" then "pending"
         elif .conclusion == "cancelled" then "cancelled"
         elif (.conclusion | IN("failure", "timed_out", "startup_failure")) then "failed"
         else "ok" end) as $state
      | [$state, .name, $run, (.databaseId | tostring), .url] | @tsv)'
}

# "base<TAB><branch>" of the open PR of a branch; nothing when there is none.
branch_base() {
  gh pr view "$1" --json state,baseRefName \
    --jq 'select(.state == "OPEN") | "base\t\(.baseRefName)"' </dev/null 2>/dev/null || true
}

# The commit at the tip of a branch now; nothing when it cannot be read. Not the PR's baseRefOid:
# that is the base of GitHub's last test merge, which lags behind the branch.
branch_tip() {
  gh api "repos/{owner}/{repo}/branches/$1" --jq .commit.sha </dev/null 2>/dev/null || true
}

# Of each workflow that ran on the commit, its last completed run, when that run failed: the run to
# read while a newer one is still going. "<run id><TAB><workflow>" per line, nothing when the runs
# cannot be listed.
last_failed_runs() {
  gh run list --commit "$1" --limit 100 --json databaseId,workflowName,status,conclusion \
    --jq 'map(select(.status == "completed")) | group_by(.workflowName) | map(max_by(.databaseId))
          | .[] | select(.conclusion == "failure") | "\(.databaseId)\t\(.workflowName)"' \
    </dev/null 2>/dev/null || true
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
# reported an error.
summarize() {
  LC_ALL=C awk '
    function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
    # Paths of the runner workspace, relative to the repository.
    function rel(s) { gsub(/\/home\/runner\/work\/[^\/]+\/[^\/]+\//, "", s); return s }
    function flush_step(   from, i, out) {
      if (!steperr) return
      from = nbuf > TAIL ? nbuf - TAIL + 1 : 1
      out = "Step: " step "\n"
      if (from > 1) out = out "  (" from - 1 " lines above it in the full log)\n"
      for (i = from; i <= nbuf; i++) out = out "  " buf[i] "\n"
      steps[++nsteps] = out
      steperr = 0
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

if [ "${1:-}" = --run ]; then
  { [ "$#" -eq 2 ] && [[ $2 =~ ^[0-9]+$ ]]; } || usage
  subject="Run $2" unit=jobs
  checks=$(run_checks "$2") || unreadable "run $2"
  branch=$(printf '%s\n' "$checks" | awk -F'\t' '$1 == "branch" { print $2; exit }')
  if [ -n "$branch" ]; then
    checks=$(printf '%s\n%s\n' "$checks" "$(branch_base "$branch")")
  fi
else
  { [ "$#" -eq 1 ] && [[ $1 =~ ^[0-9]+$ ]]; } || usage
  subject="PR #$1" unit=checks
  checks=$(pr_checks "$1") || unreadable "PR #$1"
fi

# The value of field $2 of the line whose first field is $1, "null" read as nothing.
field() {
  printf '%s\n' "$checks" | awk -F'\t' -v key="$1" -v n="$2" '$1 == key && $n != "null" { print $n; exit }'
}
sha=$(field head 2)
head=${sha:0:7}
base_name=$(field base 2)
status=$(field status 2)
jobs=$(printf '%s\n' "$checks" | awk -F'\t' '$1 == "failed" || $1 == "cancelled" || $1 == "pending" || $1 == "ok"')
total=$(printf '%s\n' "$jobs" | awk 'NF { n++ } END { print n + 0 }')
failed=$(printf '%s\n' "$jobs" | awk -F'\t' '$1 == "failed" || $1 == "cancelled"')
count() { printf '%s\n' "$jobs" | awk -F'\t' -v state="$1" '$1 == state { n++ } END { print n + 0 }'; }
pending=$(printf '%s\n' "$jobs" | awk -F'\t' '$1 == "pending" { printf "%s%s", sep, $2; sep = ", " }')

if [ -z "$failed" ]; then
  if [ "$total" -eq 0 ]; then
    if [ -n "$status" ] && [ "$status" != completed ]; then
      echo "$subject at $head: $status, no job has started yet."
      exit 3
    fi
    echo "$subject at $head: no check at all."
    exit 5
  fi
  if [ -z "$pending" ]; then
    echo "$subject at $head: all $total $unit passed."
    exit 0
  fi
  echo "$subject at $head: nothing has failed yet; still running: $pending."
  if [ "${1:-}" != --run ]; then
    while IFS=$'\t' read -r run workflow; do
      if [ -n "$run" ]; then echo "The last completed run of $workflow on this commit failed: $0 --run $run"; fi
    done <<<"$(last_failed_runs "$sha")"
  fi
  exit 3
fi

summary="$(count failed) of $total $unit failed"
if [ "$(count cancelled)" -gt 0 ]; then
  summary="$summary, $(count cancelled) cancelled"
fi
echo "$subject at $head: $summary."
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
  summarize <"$log"
done <<<"$failed"

if [ -n "$pending" ]; then
  echo
  echo "Still running: $pending."
fi
exit 1
