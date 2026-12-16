#!/usr/bin/env bash
# Keeps local clones healthy: prunes stale remote-tracking refs and worktree
# records, deletes local branches whose work is already on origin's default
# branch (true merges and squash merges), clears Workshop's leftover temp refs,
# and runs git's incremental maintenance tasks (commit-graph, loose objects,
# incremental repack, pack-refs) — not `gc`, which repacks everything and is
# too slow on very large repos.
#
# A branch is only deleted when its work is provably on origin/<default>, so
# unpushed or unmerged work is never touched. Never deleted: the default branch,
# any branch checked out in a worktree (live Workshop sessions included).
#
# Repos: every git repo under the repo root ($1, $GIT_HYGIENE_ROOT, or Workshop's
# repo_root setting) plus every repo registered in Workshop (global and track repos).

# No -u and no associative arrays: macOS runs this under bash 3.2.
set -o pipefail

export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -o ConnectTimeout=10 -o ServerAliveInterval=10 -o ServerAliveCountMax=3 -o BatchMode=yes}"
export GIT_TERMINAL_PROMPT=0

WORKSHOP_DB="${WORKSHOP_DB:-$HOME/.workshop/workshop.db}"
REPO_ROOT="${1:-${GIT_HYGIENE_ROOT:-}}"
if [[ -z "$REPO_ROOT" && -f "$WORKSHOP_DB" ]]; then
  REPO_ROOT=$(sqlite3 "$WORKSHOP_DB" "SELECT value FROM settings WHERE key='repo_root';" 2>/dev/null || true)
fi
REPO_ROOT="${REPO_ROOT/#\~/$HOME}"

repos=()
if [[ -n "$REPO_ROOT" && -d "$REPO_ROOT" ]]; then
  for dir in "$REPO_ROOT"/*/; do repos+=("${dir%/}"); done
fi
if [[ -f "$WORKSHOP_DB" ]]; then
  while IFS= read -r p; do [[ -n "$p" ]] && repos+=("${p/#\~/$HOME}"); done < <(
    sqlite3 "$WORKSHOP_DB" "SELECT path FROM repos UNION SELECT path FROM track_repos;" 2>/dev/null || true
  )
fi
[[ ${#repos[@]} -gt 0 ]] || { echo "[git-hygiene] no repos: pass a root as \$1 or set GIT_HYGIENE_ROOT"; exit 1; }

default_branch() {
  local repo="$1" d
  d=$(git -C "$repo" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null)
  d="${d#origin/}"
  if [[ -z "$d" ]]; then
    for b in main master; do
      git -C "$repo" rev-parse --verify --quiet "refs/remotes/origin/$b" >/dev/null && { d="$b"; break; }
    done
  fi
  printf '%s' "$d"
}

# Squash-merged: the branch's whole diff (from its merge-base) matches a commit on base by patch-id.
squash_merged() {
  local repo="$1" branch="$2" base="$3" mb tmp
  mb=$(git -C "$repo" merge-base "$base" "$branch" 2>/dev/null) || return 1
  tmp=$(git -C "$repo" commit-tree "$branch^{tree}" -p "$mb" -m squash-probe 2>/dev/null) || return 1
  [[ $(git -C "$repo" cherry "$base" "$tmp" 2>/dev/null) == -* ]]
}

echo "[git-hygiene] $(date '+%Y-%m-%d %H:%M')"
failed=0
seen=$'\n'

for repo in "${repos[@]}"; do
  top=$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null) || continue
  # Dedupe on the shared git dir so a clone listed twice (or via a linked worktree) runs once.
  common=$(git -C "$top" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || continue
  [[ "$seen" == *$'\n'"$common"$'\n'* ]] && continue
  seen+="$common"$'\n'
  name=$(basename "$top")
  git -C "$top" remote get-url origin >/dev/null 2>&1 || { echo "  $name: no origin, skipped"; continue; }

  if ! git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 -C "$top" fetch --prune --quiet origin 2>/dev/null; then
    echo "  $name: fetch failed, using last-known origin refs"
    failed=1
  fi
  # A worktree record whose directory is missing is only pruned when it lives under this
  # machine's $HOME. A clone shared with a container (or another host) records worktrees at
  # paths that don't exist here; pruning those would break them on the other side.
  foreign=$(git -C "$top" worktree list --porcelain | awk '/^worktree /{p=substr($0,10)} /^prunable/{print p}' | grep -vc "^$HOME/")
  if [[ "$foreign" -gt 0 ]]; then
    echo "  $name: $foreign missing worktree(s) outside $HOME (container or another machine?), worktree prune skipped"
  else
    git -C "$top" worktree prune
  fi

  # Workshop's per-session fetch handles (refs/workshop/start/*) are only ever transient.
  stale_refs=0
  while IFS= read -r ref; do
    git -C "$top" update-ref -d "$ref" && stale_refs=$((stale_refs + 1))
  done < <(git -C "$top" for-each-ref --format='%(refname)' refs/workshop/start/)

  default=$(default_branch "$top")
  if [[ -z "$default" ]]; then
    echo "  $name: no main/master on origin, pruned only"
    continue
  fi
  base="refs/remotes/origin/$default"

  busy=$'\n'$(git -C "$top" worktree list --porcelain | sed -n 's|^branch refs/heads/||p')$'\n'

  deleted=() kept=()
  while IFS= read -r branch; do
    [[ "$branch" == "$default" || "$busy" == *$'\n'"$branch"$'\n'* ]] && continue
    if git -C "$top" merge-base --is-ancestor "refs/heads/$branch" "$base" || squash_merged "$top" "refs/heads/$branch" "$base"; then
      git -C "$top" branch -D --quiet "$branch" && deleted+=("$branch")
    elif [[ "$branch" == workshop/* ]]; then
      kept+=("$branch")
    fi
  done < <(git -C "$top" for-each-ref --format='%(refname:short)' refs/heads/)

  # pack-refs is a maintenance task only from git 2.42; retry without it on older git.
  git -C "$top" maintenance run --quiet --task=commit-graph --task=loose-objects --task=incremental-repack --task=pack-refs 2>/dev/null \
    || git -C "$top" maintenance run --quiet --task=commit-graph --task=loose-objects --task=incremental-repack 2>/dev/null \
    || echo "  $name: git maintenance failed"

  summary="${#deleted[@]} merged branch(es) deleted"
  [[ $stale_refs -gt 0 ]] && summary+=", $stale_refs stale temp ref(s) cleared"
  echo "  $name: $summary"
  for b in "${deleted[@]}"; do echo "    - $b"; done
  [[ ${#kept[@]} -gt 0 ]] && echo "    kept ${#kept[@]} unmerged workshop/ branch(es) with unpushed work: ${kept[*]}"
done

echo "[git-hygiene] done"
exit "$failed"
