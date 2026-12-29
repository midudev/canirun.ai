#!/usr/bin/env bash
set -euo pipefail
umask 077

# Bootstrap only verified release assets. Update the SHA-256 pins with the versions.
BUN_VERSION=1.5.0
PREBUILT_VERSION=0.3.1
REPO=https://github.com/midudev/canirun.ai.git
case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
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
    bun-darwin-aarch64.zip) hash=f194c2c97c18cf3b1e55b5be86bcc6f31d8fb614e196da266986df44027e6e67 ;;
    bun-darwin-x64-baseline.zip) hash=4a680c67c2534ead464546ef32f541a74de6559790ff9876e029e937d0dfc4ec ;;
    bun-linux-aarch64-musl.zip) hash=b5f0ded586b0df8b01e6ed6747c7e34fe3deed2f3e2a5600c5c43172b2af2d43 ;;
    bun-linux-aarch64.zip) hash=24f0230bcb70747cf48920197a22ba4e057d67636381a3a764b6a77f7062f159 ;;
    bun-linux-x64-baseline.zip) hash=95e57eecbe15d4570b0353bad0e9eee33656c8a4e533aee867781adbe2da701d ;;
    bun-linux-x64-musl-baseline.zip) hash=a68553da0160d45be95d8eca6d4a34320877edf6e5b81286d69080cd956bfa74 ;;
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
  (( BASH_REMATCH[1] < 1 || (BASH_REMATCH[1] == 1 && BASH_REMATCH[2] < 5) )); then
  echo "Upgrade Bun to $BUN_VERSION or newer before installing runai." >&2
  exit 1
fi

bin_dir="${BUN_INSTALL:-$HOME/.bun}/bin"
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
  # Checkouts from runai 0.3.1 and earlier were installed with pnpm.
  if [ -d node_modules/.pnpm ]; then rm -rf node_modules packages/*/node_modules; fi
  bun install --frozen-lockfile --ignore-scripts --filter @canirun/runai </dev/null
  bun run --filter @canirun/compatibility --filter @canirun/models build </dev/null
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
  bun run --filter @canirun/runai "$build_script" </dev/null
)
ln -sfn "$src/packages/runai/bin/runai" "$bin_dir/runai"
"$bin_dir/runai" doctor </dev/null || echo "Run 'runai doctor' to review the installation."
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "Add $bin_dir to your PATH." ;; esac
echo "Done. Type runai to find models for your hardware. Press ? for shortcuts."
