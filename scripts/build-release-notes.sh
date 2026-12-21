#!/usr/bin/env bash
# Builds the GitHub release body in a changelog layout:
#   hand-written highlights (release-notes/<tag>.md)
#   + compare link and contributors
#   + per-platform download tables generated from the real asset names.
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
  printf '## Highlights\n\n- Maintenance release for UNCHARTABLE %s.\n' "$tag"
fi

previous="$(git tag --sort=-v:refname | grep -E '^v[0-9]' | grep -vx "$tag" | head -n1 || true)"
echo
echo "## Contributors and full changelog"
echo
if [ -n "$previous" ]; then
  commits="$(git rev-list --count "${previous}..${tag}" 2>/dev/null || echo 0)"
  echo "[Compare ${previous} with ${tag}](https://github.com/${repo}/compare/${previous}...${tag}) · ${commits} commits."
  authors="$(git log --format='%an' "${previous}..${tag}" | sort -u | paste -sd ',' - | sed 's/,/, /g')"
  [ -n "$authors" ] && { echo; echo "Thanks to: ${authors}."; }
else
  echo "First tracked release."
fi

cat <<NOTES

## Downloads

Every file has a SHA-256 checksum in this release. The app checks for new versions on launch (Settings → app updates) and verifies the checksum before installing.

## Windows

| Build | Download | Notes |
| --- | --- | --- |
| x86_64 portable | $(link "$exe" "exe") · $(link "${exe:+$exe.sha256}" "sha256") | No installer: run it from any folder you can write to. Updates itself in place. Windows 10/11 with WebView2 |

## Linux

| Build | Download | Notes |
| --- | --- | --- |
| AppImage (x86_64) | $(link "$appimage" "AppImage") | Any distro: \`chmod +x\` and run. Updates itself in place and registers \`unchartable://\` links |
| Debian / Ubuntu | $(link "$deb" "deb") | \`sudo apt install ./${deb:-UNCHARTABLE.deb}\`. Updates through new releases |
| Fedora / openSUSE | $(link "$rpm" "rpm") | \`sudo dnf install ./${rpm:-UNCHARTABLE.rpm}\` |
| Checksums | $(link "UNCHARTABLE-linux.sha256" "sha256") | \`sha256sum -c UNCHARTABLE-linux.sha256\` |

Linux builds need WebKitGTK 4.1 (Ubuntu 22.04, Fedora 38, Debian 12 or newer). On the NVIDIA proprietary driver UNCHARTABLE disables WebKit's DMA-BUF renderer automatically to avoid a blank window.
NOTES
