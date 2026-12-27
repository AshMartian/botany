# Sourced by publish.sh under the release lock. No checkout changes during validation.
main_head() { git -C "$repo" rev-parse --verify refs/heads/main; }
require_main() {
  [[ $(git -C "$repo" symbolic-ref -q HEAD) == refs/heads/main ]] &&
    git -C "$repo" diff --cached --quiet &&
    [[ ! -e $(git -C "$repo" rev-parse --path-format=absolute --git-path MERGE_HEAD) ]] ||
    { echo 'Main checkout is busy. Retry after the pending Git operation.' >&2; return 1; }
}
claim_release() {
  local request tree
  if [[ -f "$home/request" ]]; then
    mv "$home/request" "$tmp/request"
    request=$(cat "$tmp/request")
    [[ -z "$request" || "$request" == refs/heads/main ]] ||
      { echo "Invalid release branch" >&2; return 1; }
    return 0
  fi
  # Newer commits on other branches must not overwrite or cancel this candidate.
  for request in "$home"/pending/*; do
    [[ -f "$request" ]] || continue
    mv "$request" "$tmp/request"
    { read -r branch && read -r tip; } < "$tmp/request"
    case "$branch" in refs/heads/codex/*|refs/heads/agent/*) ;; *) return 1 ;; esac
    git check-ref-format "$branch"
    [[ "$tip" =~ ^[a-f0-9]{40}$ && $(git -C "$repo" rev-parse --verify "$branch") == "$tip" ]] ||
      { echo "Stale submission for $branch. Mark the latest commit ready." >&2; return 1; }
    [[ $(git -C "$repo" log -1 --format='%(trailers:key=Local-Release,valueonly)' "$tip") == ready ]]
    require_main
    if git -C "$repo" merge-base --is-ancestor "$tip" "$base"; then
      echo "Already integrated $branch at $tip"
      tip=''
    elif git -C "$repo" merge-base --is-ancestor "$base" "$tip"; then
      rev="$tip"
    else
      if ! git -C "$repo" merge-tree --write-tree --name-only "$base" "$tip" > "$tmp/merge"; then
        echo "Cannot merge $branch at $tip into $base. Resolve on the worktree branch." >&2
        cat "$tmp/merge" >&2
        return 1
      fi
      read -r tree < "$tmp/merge"
      rev=$(git -C "$repo" commit-tree "$tree" -p "$base" -p "$tip" -m "Integrate ${branch#refs/heads/} into main")
    fi
    echo "Checking $branch $tip with main $base as $rev"
    return 0
  done
  exit 0
}
advance_main() {
  [[ -n "$tip" ]] || return 0
  require_main || return 1
  check_current merge || return 1
  # Git refuses overlapping edits and untracked files. No reset, stash, force or push.
  TERRAFORM_PROMOTING=1 git -C "$repo" merge --ff-only --no-overwrite-ignore "$rev" || return 1
  [[ $(main_head) == "$rev" ]] || return 1
  echo "Integrated $branch at $tip into main $rev"
  base="$rev"
  tip=''
}
