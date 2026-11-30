#!/usr/bin/env bash
# Installs pandoc into .pandoc/ on Linux, for Vercel's build and CI. Its
# version is pinned, so every build writes the same HTML; on a Mac, use
# `brew install pandoc` instead.
set -euo pipefail
cd "$(dirname "$0")/.."

version=3.14
case $(uname -m) in
x86_64)
  arch=amd64
  sha256=c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8
  ;;
aarch64 | arm64)
  arch=arm64
  sha256=c692f3d78a415741bbbac4cdbbbe26fa7edca1f43d2301b982fbf4009cc8cf7f
  ;;
*)
  echo "install-pandoc.sh: no pandoc download for $(uname -m)" >&2
  exit 1
  ;;
esac
if [[ $(uname -s) != Linux ]]; then
  echo "install-pandoc.sh is for Linux; on a Mac, brew install pandoc" >&2
  exit 1
fi

tarball=$(mktemp)
trap 'rm -f "$tarball"' EXIT
curl -fsSL -o "$tarball" "https://github.com/jgm/pandoc/releases/download/$version/pandoc-$version-linux-$arch.tar.gz"
echo "$sha256  $tarball" | sha256sum -c --quiet
rm -rf .pandoc
mkdir -p .pandoc
tar -xzf "$tarball" -C .pandoc --strip-components 1
.pandoc/bin/pandoc --version | head -n 1
