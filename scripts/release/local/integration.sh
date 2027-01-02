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
  if [[ -f "$releaseRoot/request" ]]; then
    mv "$releaseRoot/request" "$tmp/request"
    request=$(cat "$tmp/request")
    [[ -z "$request" || "$request" == refs/heads/main ]] ||
      { echo "Invalid release branch" >&2; return 1; }
    return 0
  fi
  # Newer commits on other branches must not overwrite or cancel this candidate.
  for request in "$releaseRoot"/pending/*; do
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
# Under the publisher lock, carry only overlapping, unstaged text edits across
# a validated fast-forward. Never include local work in the index or release.
advance_checkout() (
  cd "$repo" || return 1
  export LC_ALL=C GIT_LITERAL_PATHSPECS=1
  local path save="" result=0
  local -a files=() carry=()
  git diff --no-renames --name-only -z --diff-filter=M "$base" "$rev" > "$tmp/incoming" || return 1
  git diff --no-renames --name-only -z --diff-filter=M > "$tmp/modified" || return 1
  mapfile -d '' -t files < <(comm -z -12 <(sort -z "$tmp/incoming") <(sort -z "$tmp/modified"))
  if (( ${#files[@]} )); then
    mkdir -p -m700 "$releaseRoot/recovery" || return 1
    save=$(mktemp -d "$releaseRoot/recovery/checkout.XXXXXXXX") || return 1
    echo "Checking overlapping edits. Recovery directory $save"
    printf '%s\n' "$base" "$rev" > "$save/revisions" || return 1
    git diff --summary -- "${files[@]}" > "$save/modes" || return 1
    [[ ! -s "$save/modes" ]] || { echo 'Local mode changes need reconciliation.' >&2; return 1; }
    git diff --no-ext-diff --no-textconv --binary -- "${files[@]}" > "$save/local.patch" || return 1
    # Rehearse the patch on the candidate, then compare to an independent
    # three-way merge. A same-line conflict or ambiguous patch stops here.
    for path in "${files[@]}"; do
      [[ -f "$path" && ! -L "$path" ]] || return 1
      mkdir -p "$save"/{original,next,expected}/"$(dirname -- "$path")" || return 1
      cp -p -- "$path" "$save/original/$path" 2>/dev/null || cp -- "$path" "$save/original/$path" || return 1
      git show "$base:$path" > "$save/base" || return 1
      git show "$rev:$path" > "$save/next/$path" || return 1
      git merge-file -p "$save/original/$path" "$save/base" "$save/next/$path" > "$save/expected/$path" || return 1
      # The candidate may already include every local edit alongside other
      # changes. Preserve the full rollback patch, but don't apply edits twice.
      if ! cmp -s "$save/expected/$path" "$save/next/$path"; then carry+=("$path"); fi
    done
    if (( ${#carry[@]} )); then
      git diff --no-ext-diff --no-textconv --binary -- "${carry[@]}" > "$save/next.patch" || return 1
      (cd "$save/next" && git apply --whitespace=nowarn "$save/next.patch") || return 1
    fi
    for path in "${files[@]}"; do
      cmp "$save/expected/$path" "$save/next/$path" || return 1
      cmp "$save/original/$path" "$path" || return 1
    done
    require_main && check_current checkout || return 1
    # Keep a durable recovery copy if interrupted. Git applies the patch
    # without staging, and refuses to overwrite conflicting intervening edits.
    restore_checkout() {
      local patch="$save/local.patch"
      if [[ $(main_head) == "$rev" ]]; then patch="$save/next.patch"; fi
      [[ ! -s "$patch" ]] || git apply --whitespace=nowarn "$patch" || {
        echo "Restore edits from $save" >&2
        return 1
      }
    }
    git apply --reverse --whitespace=nowarn "$save/local.patch" || return 1
    trap restore_checkout EXIT
  fi
  TERRAFORM_PROMOTING=1 git merge --ff-only --no-overwrite-ignore "$rev" || result=$?
  if [[ -n "$save" ]]; then
    trap - EXIT
    restore_checkout || return 1
    local expected=original
    if [[ $(main_head) == "$rev" ]]; then expected=next; fi
    for path in "${files[@]}"; do
      cmp "$save/$expected/$path" "$path" || return 1
    done
    echo "Unpublished edits restored and verified."
    rm -r -- "$save"
  fi
  return "$result"
)
advance_main() {
  [[ -n "$tip" ]] || return 0
  require_main || return 1
  check_current merge || return 1
  advance_checkout || return 1
  [[ $(main_head) == "$rev" ]] || return 1
  echo "Integrated $branch at $tip into main $rev"
  base="$rev"
  tip=''
}
