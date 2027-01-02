#!/usr/bin/env bash
# Check both the current worktree's tip and the game actually served to the iPad.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
releaseRoot="${TERRAFORM_RELEASE_HOME:-${TERRAFORM_RELEASE_ROOT:-/mnt/sammy/Terraform-Together}}"
url=${TERRAFORM_PLAY_URL:-https://ashbox.tailb01c12.ts.net:4175}
tip=$(git rev-parse HEAD)
# Allow one full 120-minute publisher envelope plus five minutes for handoff.
# Multiple candidates ahead can still block this caller beyond its stall limit.
# This remains a stall timeout, refreshed only for this exact submission.
stall_limit=${TERRAFORM_RELEASE_WAIT_SECONDS:-7500}
if [[ ! $stall_limit =~ ^[1-9][0-9]{0,4}$ ]] || (( stall_limit > 86400 )); then
  echo 'TERRAFORM_RELEASE_WAIT_SECONDS must be whole seconds from 1 to 86400.' >&2
  exit 2
fi
deadline=$((SECONDS + stall_limit))
while :; do
  main=$(git rev-parse refs/heads/main)
  live=$(curl --max-time 8 -fsS -H 'Cache-Control: no-cache' "$url/build-info.json" |
    node -e 'const m=JSON.parse(require("fs").readFileSync(0,"utf8"));if(m.dirty===false)console.log(m.revision)' 2>/dev/null || true)
  service=$(systemctl --user show terraform-publish.service -p ActiveState --value)
  pending=$(find "$releaseRoot/pending" -type f | wc -l)
  if [[ -f "$releaseRoot/request" ]]; then pending=$((pending+1)); fi
  state="HEAD $tip  main $main  HTTPS ${live:-unavailable}  publisher $service  pending $pending"
  if [[ "$state" != "${last:-}" ]]; then echo "$state"; last=$state; fi
  # A later submission can keep the publisher busy after this tip is live.
  # Only ancestry and the clean, matching game can prove this release.
  if [[ "$live" =~ ^[a-f0-9]{40}$ ]] &&
     git merge-base --is-ancestor "$tip" "$main" &&
     git diff --quiet "$live" "$main" -- src public index.html package.json package-lock.json tsconfig.json vite.app.config.ts vite.config.js habitat-tour.html scripts/release/local &&
     cmp -s "$releaseRoot/current/build-info.json" <(curl -fsS --max-time 8 "$url/build-info.json"); then
    if [[ "$live" != "$main" ]]; then echo "Game inputs unchanged since $live"; fi
    echo "Integrated and live at $url/"
    exit 0
  fi
  if [[ "$service" != activating && "$pending" == 0 ]]; then break; fi
  # Treat the limit as a stall timeout while this exact submission is still
  # queued or validating. Unrelated work cannot extend a failed tip's wait.
  if [[ "$main" != "${previous_main:-}" ]] &&
     grep -Fqx -- "$tip" "$releaseRoot"/pending/* "$releaseRoot"/build.????????/request 2>/dev/null; then
    deadline=$((SECONDS + stall_limit))
  fi
  previous_main=$main
  [[ ${1:-} == --wait && $SECONDS -lt $deadline ]] || break
  sleep 5
done
echo 'No verified release for this commit. Check journalctl --user -u terraform-publish.service -n 30' >&2
exit 1
