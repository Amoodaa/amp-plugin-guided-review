#!/usr/bin/env bash
# Cut a Prologue release: bump the version, commit, and push a v<version>
# tag. The Release workflow (.github/workflows/release.yml) then builds the
# signed Mac app and the Linux web bundles and publishes them once you
# approve its `release` environment run. Shipped apps poll
#   https://github.com/skylerkatz/Prologue/releases/latest/download/latest.json
# so publishing the release is all it takes to roll every install forward.
#
# usage: scripts/release.sh <version>     e.g. scripts/release.sh 0.2.0
set -euo pipefail

cd "$(dirname "$0")/.."

REPO="skylerkatz/Prologue"

VERSION="${1:-}"
VERSION="${VERSION#v}"
if [[ -z "$VERSION" ]]; then
  echo "usage: scripts/release.sh <version>  (e.g. scripts/release.sh 0.2.0)" >&2
  exit 1
fi
# The version lands in the git tag and the updater manifest URL — anything
# but plain MAJOR.MINOR.PATCH would produce a broken release.
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "invalid version '$VERSION' — expected MAJOR.MINOR.PATCH (e.g. 0.2.0)" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "working tree is not clean — commit or stash first" >&2
  exit 1
fi

# Release notes are authored ahead of time (see .claude/skills/release-notes)
# and must already be committed — the clean-tree check above enforces that.
# The Release workflow turns the entry into the GitHub Release body and the
# updater manifest notes, and fails without it; check before tagging.
if ! node -e '
  const fs = require("fs");
  let list = [];
  try { list = JSON.parse(fs.readFileSync("src/release-notes.json", "utf8")); } catch {}
  const entry = list.find((e) => e.version === process.argv[1]);
  if (!(entry?.notes ?? "").trim()) process.exit(1);
' "$VERSION"; then
  echo "no release notes for v$VERSION in src/release-notes.json" >&2
  echo "run /release-notes $VERSION in Claude, review, and commit the entry first" >&2
  exit 1
fi

if git rev-parse -q --verify "refs/tags/v$VERSION" >/dev/null ||
  git ls-remote --exit-code --tags origin "refs/tags/v$VERSION" >/dev/null; then
  echo "tag v$VERSION already exists; to rebuild it, run the Release workflow on that tag" >&2
  exit 1
fi

BRANCH="$(git branch --show-current)"
if [[ "$BRANCH" != "main" ]]; then
  echo "warning: releasing from branch '$BRANCH', not main" >&2
fi

# Non-interactive shells on this machine don't have cargo on PATH.
command -v cargo >/dev/null 2>&1 || export PATH="$HOME/.cargo/bin:$PATH"

# The version lives in two files; keep them in lockstep.
npm pkg set "version=$VERSION"
npm install --package-lock-only >/dev/null
node -e '
  const fs = require("fs");
  const path = "src-tauri/tauri.conf.json";
  const conf = JSON.parse(fs.readFileSync(path, "utf8"));
  conf.version = process.argv[1];
  fs.writeFileSync(path, JSON.stringify(conf, null, 2) + "\n");
' "$VERSION"
# The Rust crates (CLI, server, app) share [workspace.package].version, so
# `prologue --version` and the web bundle match the app. Refresh the lock
# now: CI builds with --locked from this commit.
node -e '
  const fs = require("fs");
  const path = "src-tauri/Cargo.toml";
  const toml = fs.readFileSync(path, "utf8");
  const bumped = toml.replace(
    /(\[workspace\.package\]\nversion = ")[^"]*(")/,
    `$1${process.argv[1]}$2`,
  );
  if (bumped === toml && !toml.includes(`[workspace.package]\nversion = "${process.argv[1]}"`)) {
    console.error("no [workspace.package] version in src-tauri/Cargo.toml");
    process.exit(1);
  }
  fs.writeFileSync(path, bumped);
' "$VERSION"
(cd src-tauri && cargo update --workspace --offline --quiet)

# No bump commit when re-releasing the version already in the files.
VERSION_FILES=(package.json package-lock.json src-tauri/tauri.conf.json
  src-tauri/Cargo.toml src-tauri/Cargo.lock)
if ! git diff --quiet "${VERSION_FILES[@]}"; then
  git add "${VERSION_FILES[@]}"
  git commit -m "release: v$VERSION"
fi
git push origin "$BRANCH"

# The tag starts the Release workflow, which builds, signs, and publishes.
git tag -a "v$VERSION" -m "Prologue v$VERSION"
git push origin "v$VERSION"

echo
echo "pushed v$VERSION. Approve the release environment run to publish it:"
echo "  https://github.com/$REPO/actions/workflows/release.yml"
