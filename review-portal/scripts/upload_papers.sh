#!/usr/bin/env bash
# Upload every file in data/upload_manifest.tsv to the private R2 bucket.
# Usage: scripts/upload_papers.sh [--local]     (--local fills the wrangler dev bucket instead)
set -euo pipefail

BUCKET="audhd-review-papers"
PARALLEL_UPLOADS=4
PORTAL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MANIFEST="$PORTAL_DIR/data/upload_manifest.tsv"
FAILURES="$PORTAL_DIR/data/upload_failures.tsv"
TARGET_FLAG="--remote"
[[ "${1:-}" == "--local" ]] && TARGET_FLAG="--local"

upload_one() {
  local line="$1" path key content_type
  IFS=$'\t' read -r path key content_type <<<"$line"
  if ! npx wrangler r2 object put "$BUCKET/$key" --file "$path" --content-type "$content_type" "$TARGET_FLAG" >/dev/null 2>&1; then
    printf '%s\n' "$line" >>"$FAILURES"
  fi
}
export -f upload_one
export BUCKET TARGET_FLAG FAILURES

cd "$PORTAL_DIR"
: >"$FAILURES"
tr '\n' '\0' <"${2:-$MANIFEST}" | xargs -0 -n 1 -P "$PARALLEL_UPLOADS" bash -c 'upload_one "$0"'
failed=$(wc -l <"$FAILURES" | tr -d ' ')
echo "uploaded $(( $(wc -l <"${2:-$MANIFEST}") - failed )) files, $failed failed (see $FAILURES)"
