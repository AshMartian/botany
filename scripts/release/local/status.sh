#!/usr/bin/env bash
# Check both the current worktree's tip and the game actually served to the iPad.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
home=$HOME/.local/share/terraform-ipad
url=${TERRAFORM_PLAY_URL:-https://ashbox.tailb01c12.ts.net:4175}
tip=$(git rev-parse HEAD)
deadline=$((SECONDS + 1500))
while :; do
  main=$(git rev-parse refs/heads/main)
  live=$(curl --max-time 8 -fsS -H 'Cache-Control: no-cache' "$url/build-info.json" |
    node -e 'const m=JSON.parse(require("fs").readFileSync(0,"utf8"));if(m.dirty===false)console.log(m.revision)' 2>/dev/null || true)
  service=$(systemctl --user show terraform-publish.service -p ActiveState --value)
  pending=$(find "$home/pending" -type f | wc -l)
  if [[ -f "$home/request" ]]; then pending=$((pending+1)); fi
  state="HEAD $tip  main $main  HTTPS ${live:-unavailable}  publisher $service  pending $pending"
  if [[ "$state" != "${last:-}" ]]; then echo "$state"; last=$state; fi
  if [[ "$service" != activating && "$pending" == 0 ]]; then
    if git merge-base --is-ancestor "$tip" "$main" &&
       [[ "$live" =~ ^[a-f0-9]{40}$ ]] &&
       cmp -s "$home/current/build-info.json" <(curl -fsS --max-time 8 "$url/build-info.json") &&
       git diff --quiet "$live" "$main" -- src public index.html package.json package-lock.json tsconfig.json vite.app.config.ts vite.config.js habitat-tour.html scripts/release/local; then
      if [[ "$live" != "$main" ]]; then echo "Game inputs unchanged since $live"; fi
      echo "Integrated and live at $url/"
      exit 0
    fi
    break
  fi
  [[ ${1:-} == --wait && $SECONDS -lt $deadline ]] || break
  sleep 5
done
echo 'No verified release for this commit. Check journalctl --user -u terraform-publish.service -n 30' >&2
exit 1
