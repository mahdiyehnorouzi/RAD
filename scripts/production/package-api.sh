#!/usr/bin/env bash
# Run only on an isolated build runner, after the API and shared types build.
set -euo pipefail
for required in \
  package.json package-lock.json packages \
  apps/api/dist/main.js apps/api/src apps/api/seed/ensure-staff.ts \
  apps/api/package.json apps/api/scripts/start-production.mjs \
  apps/api/tsconfig.json apps/api/tsconfig.build.json tsconfig.json \
  packages/types/dist/index.js \
  VERSION; do
  if [[ ! -e "$required" ]]; then
    echo "::error::${required} missing before packaging — build step above did not produce what was expected."
    exit 1
  fi
done

# A monorepo-wide prune kept Next/SWC and other frontend dependencies in
# the API's ~213 MB archive, repeatedly exhausting the bounded SSH transfer.
# Install only the API runtime in a fresh workspace-shaped staging directory.
# Include the original lockfile and every workspace manifest for npm's lockfile
# validation, but do not import the checkout's existing node_modules.
output="$PWD/api-release.tar.gz"
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
tar_paths=(apps/api/dist apps/api/src apps/api/seed apps/api/package.json \
  apps/api/scripts apps/api/tsconfig.json apps/api/tsconfig.build.json \
  tsconfig.json packages VERSION)
tar --exclude=node_modules -cf - "${tar_paths[@]}" package.json package-lock.json \
  apps/admin/package.json apps/storefront/package.json | tar -xf - -C "$stage"

(
  cd "$stage"
  # @rad/types is consumed by compiled code; @rad/artworks by seed scripts.
  # npm ci uses the checked-in lockfile and preserves API dependency overflow.
  npm ci --omit=dev --workspace @rad/api --workspace @rad/types \
    --workspace @rad/artworks --include-workspace-root=false --no-audit --no-fund
  test -f node_modules/typeorm/cli.js
  test -x node_modules/.bin/tsx
  test -d node_modules/@rad/types
  test -d node_modules/@rad/artworks
  test ! -e node_modules/next
  test ! -e node_modules/@rad/storefront
  test ! -e node_modules/@rad/admin

  # Keep the archive layout and trusted broker inputs unchanged. Root npm
  # metadata is needed for installation only, not shipped to production.
  tar_paths+=(node_modules)
  [[ ! -d apps/api/node_modules ]] || tar_paths+=(apps/api/node_modules)
  # npm/esbuild can use hard links; store those as regular files so the
  # privileged extractor never creates archive-supplied hard links.
  tar --hard-dereference -czf "$output" "${tar_paths[@]}"
)
ls -lh "$output"
