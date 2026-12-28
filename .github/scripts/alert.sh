#!/usr/bin/env bash
# Hibajegy nyitása / lezárása a repóban: a hozzárendelt személy a GitHubtól e-mailt kap. Külön kulcs nem kell (a futás saját GITHUB_TOKEN-je).
#   alert.sh open  "<cím>" "<szöveg>"   – ha már van nyitott ilyen című jegy, nem nyit újat
#   alert.sh close "<cím>"              – ha a gond megszűnt
set -euo pipefail
mode="$1"; title="$2"; body="${3:-}"
num=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open --limit 100 --json number,title | jq -r --arg t "$title" '[.[] | select(.title == $t)][0].number // empty')
if [ "$mode" = open ] && [ -z "$num" ]; then
  gh issue create --repo "$GITHUB_REPOSITORY" --title "$title" --assignee "$GITHUB_REPOSITORY_OWNER" \
    --body "$body"$'\n\n'"Futás: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
elif [ "$mode" = close ] && [ -n "$num" ]; then
  gh issue close "$num" --repo "$GITHUB_REPOSITORY" --comment "Megoldódott."
fi
