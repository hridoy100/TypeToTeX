#!/bin/bash
# Installs the latest TypeToTeX on a Mac, or updates it:
#
#   curl -fsSL https://typetotex.com/install.sh | bash
#
# It downloads TypeToTeX.dmg from the GitHub release, checks it, copies the app
# to Applications and opens it. It never asks for your password: if you can't
# write to /Applications, or TypeToTeX is already in the Applications folder in
# your home folder, the app goes there. To choose another folder, put
# TYPETOTEX_DIR=/some/folder before "bash".

set -euo pipefail

REPO="hridoy100/TypeToTeX"
tmp=""
mounted=""
staged=""

fail() {
  echo "TypeToTeX was not installed: $*" >&2
  exit 1
}

cleanup() {
  if [ -n "$mounted" ]; then hdiutil detach "$mounted" -force -quiet || true; fi
  if [ -n "$staged" ]; then rm -rf "$staged"; fi
  if [ -n "$tmp" ]; then rm -rf "$tmp"; fi
}

# Everything runs from main, on the last line, so a script that was cut off
# while downloading does nothing.
main() {
  [ "$(uname -s)" = "Darwin" ] || fail "this script is for macOS. For other systems, see https://github.com/$REPO#download"
  [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 11 ] || fail "it needs macOS 11 or later."

  local dir="${TYPETOTEX_DIR:-}"
  if [ -z "$dir" ]; then
    dir="/Applications"
    # Update a copy in the home folder instead of adding a second one.
    if [ ! -w "$dir" ] || { [ ! -e "$dir/TypeToTeX.app" ] && [ -e "$HOME/Applications/TypeToTeX.app" ]; }; then
      dir="$HOME/Applications"
    fi
  fi
  mkdir -p "$dir" || fail "can't create $dir."
  dir=$(cd "$dir" && pwd -P)
  local app="$dir/TypeToTeX.app"
  if [ -e "$app" ] && [ ! -w "$app" ]; then
    fail "you don't have permission to replace $app. Drag it to the Trash and run this again."
  fi
  stop_if_open "$app"

  trap cleanup EXIT
  trap 'exit 130' INT TERM
  tmp=$(mktemp -d)

  # GitHub lists the SHA-256 of every file in a release.
  local release version sum url
  release=$(curl -fsSL --retry 2 "https://api.github.com/repos/$REPO/releases/latest") ||
    fail "can't reach GitHub, or it is limiting requests from your network. Try again later, or download the .dmg from https://github.com/$REPO/releases/latest"
  version=$(printf '%s\n' "$release" | sed -n 's/^ *"tag_name": *"v\([0-9][0-9A-Za-z.-]*\)".*/\1/p' | head -1)
  sum=$(printf '%s\n' "$release" | awk -F'"' '
    $2 == "name" { name = $4 }
    $2 == "digest" && name == "TypeToTeX.dmg" { sub(/^sha256:/, "", $4); print $4 }')
  [ -n "$version" ] && [ "${#sum}" -eq 64 ] || fail "couldn't read the latest release from GitHub."
  url="https://github.com/$REPO/releases/download/v$version/TypeToTeX.dmg"

  echo "Downloading TypeToTeX $version..."
  curl -fL --retry 2 --progress-bar "$url" -o "$tmp/TypeToTeX.dmg" || fail "the download failed. Check your connection and try again."
  [ "$(shasum -a 256 "$tmp/TypeToTeX.dmg" | cut -d' ' -f1)" = "$sum" ] ||
    fail "the download is damaged or incomplete. Try again."

  echo "Installing to $dir..."
  hdiutil attach "$tmp/TypeToTeX.dmg" -nobrowse -readonly -quiet -mountpoint "$tmp/dmg" < /dev/null ||
    fail "couldn't open the download."
  mounted="$tmp/dmg"
  [ -d "$mounted/TypeToTeX.app" ] || fail "the download doesn't contain the app."

  # Copy next to the old version first, so a failed copy leaves that one alone.
  staged=$(mktemp -d "$dir/.typetotex-install.XXXXXX") || fail "can't write to $dir."
  ditto "$mounted/TypeToTeX.app" "$staged/TypeToTeX.app" || fail "couldn't copy the app to $dir."
  stop_if_open "$app"
  if [ -e "$app" ]; then
    mv "$app" "$staged/old.app" || fail "couldn't replace $app."
  fi
  if ! mv "$staged/TypeToTeX.app" "$app"; then
    if [ -e "$staged/old.app" ]; then mv "$staged/old.app" "$app"; fi
    fail "couldn't move the app to $dir."
  fi

  echo "Done. Opening TypeToTeX."
  open "$app" || echo "Open TypeToTeX from $dir."
}

stop_if_open() {
  # Not grep -q: it stops reading at the first match, which makes ps fail, and
  # with pipefail that looks like "not open".
  if ps -axww -o comm= | grep -Fx "$1/Contents/MacOS/typetotex" > /dev/null; then
    fail "it is open. Save your work, quit TypeToTeX (and close its tab in Chrome, if you use it there), then run this again."
  fi
}

main
