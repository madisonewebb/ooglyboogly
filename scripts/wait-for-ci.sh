#!/usr/bin/env bash
# Waits for the CI workflow to finish on one commit and exits 0 only if it passed.
# The Deploy workflow runs this first (the `gate` job), so a red commit is never
# built or shipped. Needs the gh CLI and GH_TOKEN (actions: read).
#
# Usage: scripts/wait-for-ci.sh <commit-sha>
#
# Environment, all optional:
#   REPO           owner/name (default: $GITHUB_REPOSITORY)
#   CI_WORKFLOW    workflow file to wait for (default: ci.yaml)
#   CI_EVENT       event that started the run (default: push)
#   FIND_TIMEOUT   seconds to wait for the run to appear (default: 300)
#   RUN_TIMEOUT    seconds to wait for it to finish, counted from when it appeared
#                  (default: 1320; CI's own job limit is 20 minutes)
#   POLL_INTERVAL  seconds between polls (default: 15)
set -euo pipefail

sha=${1:-}
repo=${REPO:-${GITHUB_REPOSITORY:-}}
workflow=${CI_WORKFLOW:-ci.yaml}
event=${CI_EVENT:-push}
find_timeout=${FIND_TIMEOUT:-300}
run_timeout=${RUN_TIMEOUT:-1320}
interval=${POLL_INTERVAL:-15}

if [[ -z $sha || -z $repo ]]; then
  echo "usage: REPO=owner/name $0 <commit-sha>" >&2
  exit 2
fi

# Prints "<id> <status> <url> <conclusion>" for the newest run of the workflow on
# the commit, or nothing when there is none yet. The conclusion is empty until the
# run has finished. This is the only call to GitHub, so a test can stub `gh`.
ci_run() {
  gh run list --repo "$repo" --workflow "$workflow" --event "$event" --commit "$sha" \
    --limit 1 --json databaseId,status,conclusion,url \
    --jq '.[0] // empty | "\(.databaseId) \(.status) \(.url) \(.conclusion // "")"'
}

die() {
  echo "::error::$*"
  exit 1
}

short=${sha:0:7}
started=$SECONDS
found=

while :; do
  # A failed listing (network blip, API 5xx) is retried like "no run yet"; gh
  # printed its own error to the log above this warning.
  line=$(ci_run) || {
    echo "::warning::could not list $workflow runs for $short, will retry"
    line=
  }

  if [[ -z $line ]]; then
    ((SECONDS - started < find_timeout)) ||
      die "No $workflow run appeared for $short within ${find_timeout}s, so it is not deployed. Is CI enabled for this branch, and does the token have actions: read?"
    echo "Waiting for $workflow to start on $short..."
  else
    read -r id status url conclusion <<<"$line"
    if [[ -z $found ]]; then
      found=$SECONDS
      echo "Found $workflow run $id: $url"
    fi

    if [[ $status == completed ]]; then
      case $conclusion in
        success)
          echo "CI passed on $short."
          exit 0
          ;;
        cancelled)
          die "CI was cancelled on $short (a newer push cancels the older run), so it is not deployed: $url"
          ;;
        timed_out)
          die "CI timed out on $short, so it is not deployed: $url"
          ;;
        failure)
          die "CI failed on $short, so it is not deployed: $url"
          ;;
        *)
          die "CI ended as '$conclusion' on $short, not 'success', so it is not deployed: $url"
          ;;
      esac
    fi

    ((SECONDS - found < run_timeout)) ||
      die "CI did not finish on $short within ${run_timeout}s (still $status), so it is not deployed: $url"
    echo "CI run $id is $status, waiting..."
  fi

  sleep "$interval"
done
