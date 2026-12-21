#!/usr/bin/env bash
# Builds the GitHub release body in a changelog layout:
#   hand-written highlights (release-notes/<tag>.md)
#   + one download table generated from the real asset names
#   + a link to every change since the previous release.
# Usage: build-release-notes.sh <tag> <asset-dir> <repo> > release-notes.md
set -euo pipefail
tag="$1"
assets="$2"
repo="$3"
base="https://github.com/${repo}/releases/download/${tag}"

link() { # link <file> <label>
  if [ -n "$1" ] && [ -f "${assets}/$1" ]; then printf '[%s](%s/%s)' "$2" "$base" "$1"; else printf -- '—'; fi
}
first() { find "$assets" -maxdepth 1 -type f -name "$1" -printf '%f\n' | sort | head -n1; }

exe="$(first '*.exe')"
appimage="$(first '*.AppImage')"
deb="$(first '*.deb')"
rpm="$(first '*.rpm')"

if [ -f "release-notes/${tag}.md" ]; then
  cat "release-notes/${tag}.md"
else
  printf -- '- Fixes and small improvements.\n'
fi

cat <<NOTES

## Downloads

| System | File |
| --- | --- |
| Windows 10/11 | $(link "$exe" "UNCHARTABLE.exe") |
| Linux, any distro | $(link "$appimage" "AppImage") |
| Debian / Ubuntu | $(link "$deb" "deb") |
| Fedora / openSUSE | $(link "$rpm" "rpm") |

SHA-256: $(link "${exe:+$exe.sha256}" "Windows") · $(link "UNCHARTABLE-linux.sha256" "Linux")
NOTES

previous="$(git tag --sort=-v:refname | grep -E '^v[0-9]' | grep -vx "$tag" | head -n1 || true)"
if [ -n "$previous" ]; then
  echo
  echo "[All changes since ${previous}](https://github.com/${repo}/compare/${previous}...${tag})"
fi
