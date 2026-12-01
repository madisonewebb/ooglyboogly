#!/usr/bin/env bash
# Tests wait-for-ci.sh against a stand-in `gh` that replays canned answers.
# Run it directly (scripts/wait-for-ci.test.sh) or through `task test`, where
# scripts/wait-for-ci.test.ts runs it. Needs bash and jq; takes a few seconds.
set -uo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
script=$here/wait-for-ci.sh
sha=0123456789abcdef0123456789abcdef01234567
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"

# The fake gh logs its arguments, then answers like `gh run list --json ... --jq EXPR`
# with the next line of $STUB_DIR/responses (the last one repeats): NONE (no run
# yet), ERROR (gh fails), or <status>:<conclusion> such as in_progress: or
# completed:success. It runs the script's own jq expression, so that is tested too.
cat >"$tmp/bin/gh" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$STUB_DIR/calls"
n=$(wc -l <"$STUB_DIR/calls")
total=$(wc -l <"$STUB_DIR/responses")
((n <= total)) || n=$total
reply=$(sed -n "${n}p" "$STUB_DIR/responses")
expr=
while (($#)); do
  [[ $1 == --jq ]] && expr=$2
  shift
done
case $reply in
  ERROR)
    echo "gh: HTTP 502" >&2
    exit 1
    ;;
  NONE) json='[]' ;;
  *) json=$(jq -n --arg s "${reply%%:*}" --arg c "${reply#*:}" \
    '[{databaseId: 4242, status: $s, conclusion: $c, url: "https://example.test/runs/4242"}]') ;;
esac
jq -r "$expr" <<<"$json"
STUB
chmod +x "$tmp/bin/gh"

failures=0
output=
code=0

# run_script RESPONSE... : runs wait-for-ci.sh with the fake gh answering in order.
run_script() {
  printf '%s\n' "$@" >"$tmp/responses"
  : >"$tmp/calls"
  code=0
  output=$(STUB_DIR=$tmp PATH="$tmp/bin:$PATH" REPO=octo/repo POLL_INTERVAL=0.1 \
    FIND_TIMEOUT=${FIND_TIMEOUT:-3} RUN_TIMEOUT=${RUN_TIMEOUT:-3} "$script" "$sha" 2>&1) || code=$?
}

# expect NAME WANT_EXIT PATTERN [WANT_CALLS]: checks the last run_script.
expect() {
  local name=$1 want=$2 pattern=$3 want_calls=${4:-}
  local calls ok=1
  calls=$(wc -l <"$tmp/calls")
  ((code == want)) || ok=0
  [[ $output =~ $pattern ]] || ok=0
  [[ -z $want_calls ]] || ((calls == want_calls)) || ok=0
  if ((ok)); then
    echo "ok   $name"
  else
    echo "FAIL $name: exit $code (want $want), $calls gh calls (want ${want_calls:-any}), output should match: $pattern"
    sed 's/^/       | /' <<<"$output"
    failures=$((failures + 1))
  fi
}

run_script completed:success
expect "passes when CI already succeeded" 0 'CI passed' 1
if grep -q -- "run list --repo octo/repo --workflow ci.yaml --event push --commit $sha" "$tmp/calls"; then
  echo "ok   asks for the ci.yaml push run of this commit"
else
  echo "FAIL asks for the ci.yaml push run of this commit; gh was called with:"
  sed 's/^/       | /' "$tmp/calls"
  failures=$((failures + 1))
fi

run_script queued: in_progress: in_progress: completed:success
expect "waits while CI is queued and running, then passes" 0 'CI run 4242 is in_progress.*CI passed' 4

run_script NONE NONE NONE in_progress: completed:success
expect "waits for a run that appears late" 0 'Waiting for ci.yaml to start.*Found ci.yaml run 4242.*CI passed' 5

run_script in_progress: completed:failure
expect "fails when CI failed" 1 '::error::CI failed on 0123456' 2

run_script in_progress: completed:cancelled
expect "fails when CI was cancelled" 1 '::error::CI was cancelled on 0123456' 2

run_script completed:timed_out
expect "fails when CI timed out" 1 '::error::CI timed out on 0123456' 1

run_script completed:action_required
expect "fails on any other conclusion" 1 "::error::CI ended as 'action_required'" 1

run_script ERROR ERROR completed:success
expect "retries when gh fails now and then" 0 '::warning::could not list ci.yaml runs.*CI passed' 3

FIND_TIMEOUT=1 run_script ERROR
expect "gives up when gh keeps failing" 1 '::error::No ci.yaml run appeared for 0123456 within 1s'

FIND_TIMEOUT=1 run_script NONE
expect "fails when the run never appears" 1 '::error::No ci.yaml run appeared for 0123456 within 1s'

RUN_TIMEOUT=1 run_script in_progress:
expect "fails when CI never finishes" 1 '::error::CI did not finish on 0123456 within 1s \(still in_progress\)'

code=0
output=$(env -u REPO -u GITHUB_REPOSITORY PATH="$tmp/bin:$PATH" "$script" 2>&1) || code=$?
: >"$tmp/calls"
expect "refuses to run without a commit" 2 'usage:'

if ((failures > 0)); then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
