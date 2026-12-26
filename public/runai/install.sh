#!/usr/bin/env bash
set -euo pipefail
umask 077

# Bootstrap only verified release assets. Update the SHA-256 pins with the versions.
BUN_VERSION=1.4.5
PNPM_VERSION=12.29.0
PREBUILT_VERSION=0.3.1
REPO=https://github.com/midudev/canirun.ai.git
case "$(uname -s)" in
  Darwin) os=darwin; export PNPM_HOME="${PNPM_HOME:-$HOME/Library/pnpm}" ;;
  Linux) os=linux; export PNPM_HOME="${PNPM_HOME:-$HOME/.local/share/pnpm}" ;;
  *) echo "runai supports macOS, Linux and WSL." >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64; bun_arch=aarch64 ;;
  x86_64) arch=x64; bun_arch=x64 ;;
  *) echo "Unsupported CPU architecture." >&2; exit 1 ;;
esac
libc=""
if [ "$os" = linux ] && { [[ "$(ldd --version 2>&1 || true)" == *musl* ]] || compgen -G "/lib/ld-musl-*.so.1" >/dev/null; }; then
  libc=-musl
fi

download() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --proto '=https' --proto-redir '=https' "$1"
  else
    wget --https-only -qO- "$1"
  fi
}

verified_asset() {
  local asset="$1" url="$2" hash actual
  case "$asset" in
    runai-npm.tgz) hash=67feedb83caa545bef3280f944625b265288276d82ca8fd465549dce51621e7d ;;
    bun-darwin-aarch64.zip) hash=b5d6bc2e13caf14e57c89661e89efd073ff16165b41bfe43882616410609cd10 ;;
    bun-darwin-x64-baseline.zip) hash=fb0121739a7e80e7511b6bfe4d2116422b48ba18a013acadef0c425348e95891 ;;
    bun-linux-aarch64-musl.zip) hash=d655765d3a0c0fdf707e27c7aa1a4f2c84f1bbc1f759db7e6e3d3c5be414396c ;;
    bun-linux-aarch64.zip) hash=18656a3bf0ea5641f5796ae4213b75255579a70a0fded2f337933785568cdf84 ;;
    bun-linux-x64-baseline.zip) hash=dcb23a18a1c2fff12d57bcef696dbbb42eb67fde29f43816ecb595459a24c463 ;;
    bun-linux-x64-musl-baseline.zip) hash=96fb94108eed872ff623ed39007d6b5699a83a5d0086fcfba84921c18145e3e6 ;;
    pnpm-darwin-arm64.tar.gz) hash=4718bb2908ac21ceab16abc4d9d075d9ef4c4998982e95b334846f9386381a52 ;;
    pnpm-darwin-x64.tar.gz) hash=432c7ca3b4b4789a176dd5760d881d45dc87fad1464eed3c838be2654c95dcb9 ;;
    pnpm-linux-arm64-musl.tar.gz) hash=0743d9881b6fb531ed44c0c92fde9a064e77c0227d9762794e5efe4a5b7bad01 ;;
    pnpm-linux-arm64.tar.gz) hash=62da1af9a1f23233c9871b5501cfc5ba380d985f9e584018871314d7359780e2 ;;
    pnpm-linux-x64-musl.tar.gz) hash=c996895e2487dc6946336576d188f24ac2ed315759f109bea0ef529deeac3b06 ;;
    pnpm-linux-x64.tar.gz) hash=a53b536f534d100d1b1d7e7409495910bd52b2014a73156ae1dd463db8b61eaf ;;
    *) echo "No verified release for $asset" >&2; exit 1 ;;
  esac
  download "$url/$asset" >"$tmp/$asset"
  if command -v sha256sum >/dev/null; then
    actual=$(sha256sum "$tmp/$asset")
  else
    actual=$(shasum -a 256 "$tmp/$asset")
  fi
  if [ "${actual%% *}" != "$hash" ]; then
    echo "SHA-256 mismatch for $asset. Installation stopped." >&2
    exit 1
  fi
}

command -v git >/dev/null || { echo "Install Git to build runai." >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -r -- "$tmp"' EXIT
tools="$HOME/.local/share/runai/tools"
mkdir -p "$tools"
if ! command -v bun >/dev/null; then
  target="bun-$os-$bun_arch$libc"
  if [ "$arch" = x64 ]; then target="$target-baseline"; fi
  verified_asset "$target.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION"
  unzip -q "$tmp/$target.zip" "$target/bun" -d "$tmp"
  install -m 755 "$tmp/$target/bun" "$tools/bun"
  export PATH="$tools:$PATH"
fi
bun_version=$(bun --version </dev/null)
if ! [[ "$bun_version" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] ||
  (( BASH_REMATCH[1] < 1 || (BASH_REMATCH[1] == 1 && (BASH_REMATCH[2] < 4 || (BASH_REMATCH[2] == 4 && BASH_REMATCH[3] < 5))) )); then
  echo "Upgrade Bun to $BUN_VERSION or newer before installing runai." >&2
  exit 1
fi

if [ "$(pnpm --version </dev/null 2>/dev/null || true)" != "$PNPM_VERSION" ]; then
  asset="pnpm-$os-$arch$libc.tar.gz"
  verified_asset "$asset" "https://github.com/pnpm/pnpm/releases/download/v$PNPM_VERSION"
  mkdir -p "$tmp/pnpm-bin"
  tar -xzf "$tmp/$asset" -C "$tmp/pnpm-bin"
  export PATH="$tmp/pnpm-bin:$PATH"
fi
bin_dir=$(pnpm bin --global </dev/null 2>/dev/null || echo "$PNPM_HOME/bin")
mkdir -p "$bin_dir"
if [ "${1:-}" = --release ]; then
  [[ "${2:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid release version." >&2; exit 1; }
  tag="refs/tags/runai-v$2"
  revision=$(git ls-remote --exit-code --refs "$REPO" "$tag" </dev/null | cut -f1)
else
  revision=$(download https://canirun.ai/runai/revision.txt)
fi
if ! [[ "$revision" =~ ^[a-f0-9]{40}$ ]]; then
  echo "Invalid runai release revision." >&2; exit 1
fi

src="$HOME/.local/share/runai/src"
if [ ! -d "$src/.git" ]; then
  mkdir "$src"
  git -C "$src" init -q
  git -C "$src" remote add origin "$REPO"
fi
if [ "$(git -C "$src" remote get-url origin)" != "$REPO" ] ||
   [ -n "$(git -C "$src" status --porcelain --untracked-files=normal)" ]; then
  echo "Unexpected source checkout or local changes in $src. Installation stopped." >&2; exit 1
fi
echo "Installing runai from $revision..."
git -C "$src" fetch --quiet --depth=1 "$REPO" "$revision" </dev/null
git -C "$src" checkout --quiet --detach "$revision" </dev/null
[ "$(git -C "$src" rev-parse HEAD)" = "$revision" ] || exit 1
(
  cd "$src"
  if [ "${1:-}" = --release ]; then
    [ "$(bun -p 'require("./packages/runai/package.json").version' </dev/null)" = "$2" ] || exit 1
  fi
  pnpm install --frozen-lockfile --ignore-scripts --filter @canirun/runai... </dev/null
  pnpm --filter @canirun/compatibility --filter @canirun/models build </dev/null
  # Install only the native modules from the exact attested release. The CLI
  # and catalog still come from the verified Git revision above.
  version=$(bun -p 'require("./packages/runai/package.json").version' </dev/null)
  build_script=build
  if [ "$version" = "$PREBUILT_VERSION" ] && [ -z "$libc" ] && [ -z "${RUNAI_NATIVE_BACKEND:-}" ] &&
     [ -z "${RUNAI_LLAMA_ARCHIVE:-}" ] && ! { command -v nvcc && command -v nvidia-smi; } >/dev/null; then
    verified_asset runai-npm.tgz "https://github.com/midudev/canirun.ai/releases/download/runai-v$PREBUILT_VERSION"
    backend=cpu
    case "$os-$arch" in
      darwin-arm64) targets=(mac-arm64-metal); backend=metal ;;
      darwin-x64) targets=(mac-x64) ;;
      linux-x64) targets=(linux-x64 linux-x64-vulkan) ;;
      linux-arm64) targets=(linux-arm64) ;;
    esac
    builds=packages/runai/node_modules/node-llama-cpp/llama/localBuilds
    mkdir -p "$builds"
    entries=()
    for target in "${targets[@]}"; do
      for file in buildDone.status Release/llama-addon.node Release/_nlcBuildMetadata.json Release/LICENSE-llama.cpp; do
        entries+=("package/dist/runtime/llama/localBuilds/$target/$file")
      done
    done
    tar -xzf "$tmp/runai-npm.tgz" -C "$builds" --strip-components=5 "${entries[@]}"
    if RUNAI_NATIVE_BACKEND="$backend" bun packages/runai/scripts/verify-native.ts </dev/null; then
      build_script=build:cli
    else
      echo "This system needs a local build of the pinned runtime." >&2
    fi
  fi
  pnpm --filter @canirun/runai "$build_script" </dev/null
)
ln -sfn "$src/packages/runai/bin/runai" "$bin_dir/runai"
"$bin_dir/runai" doctor </dev/null || echo "Run 'runai doctor' to review the installation."
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "Add $bin_dir to your PATH." ;; esac
echo "Done. Type runai to find models for your hardware. Press ? for shortcuts."
