#!/usr/bin/env bash
# Runs Hive's git helper through a hosted gateway, for .github/workflows/hive.yml:
#   GATEWAY=wss://<host> HIVE_REPO=<owner>/<name> hive.sh push    sends HEAD to master; needs HIVE_DEVICE_KEY
#   GATEWAY=wss://<host> HIVE_REPO=<owner>/<name> hive.sh pulls   opens a GitHub issue per new pull request
set -euo pipefail

mode=${1:-}
: "${GATEWAY:?set GATEWAY to the gateway, e.g. wss://freenet.example.com}"
: "${HIVE_REPO:?set HIVE_REPO to <owner>/<name>}"
script_dir=$(cd "$(dirname "$0")" && pwd)

# The helper 1.4.2. The address is a hash of the files, and the sum is checked before the program ever runs.
helper_path=/v1/contract/web/Dj6zU2SM7SBGk6SsrHEP4o5NtQqi6tN4yiBUuY68thJn/git-remote-hive-linux-x86_64
helper_sha256=ce8d09470021e55ac2a27fd62abf24dc1ab36d9cd67d2ca31a3ec80e4f6220e3

case "$mode" in
  push)
    if [ -z "${HIVE_DEVICE_KEY:-}" ]; then
      echo "The secret HIVE_DEVICE_KEY is missing: see docs/SELF-HOSTING.md, section 2." >&2
      exit 1
    fi
    ;;
  pulls) ;;
  *)
    echo "usage: hive.sh push|pulls" >&2
    exit 1
    ;;
esac

work=$(mktemp -d)
bridge_pid=""
cleanup() {
  if [ -n "$bridge_pid" ]; then
    kill "$bridge_pid" 2>/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

curl -fsSL --retry 3 --max-time 120 -o "$work/git-remote-hive" "${GATEWAY/#ws/http}$helper_path"
echo "$helper_sha256  $work/git-remote-hive" | sha256sum -c --quiet
chmod +x "$work/git-remote-hive"
ln -s git-remote-hive "$work/git-hive"

# The helper speaks plain ws:// and cannot send the user token a hosted node wants; the bridge does both. The token only
# names a namespace for private data, unused here, so a random one is enough.
exec 3< <(exec env -u HIVE_DEVICE_KEY -u GH_TOKEN WSS_BRIDGE_USER_TOKEN="$(openssl rand -hex 32)" node "$script_dir/wss-bridge.mjs" "$GATEWAY")
bridge_pid=$!
IFS= read -r -t 10 node_address <&3 || { echo "The bridge to $GATEWAY did not start." >&2; exit 1; }
exec 3<&-

export PATH="$work:$PATH" XDG_CONFIG_HOME="$work/config"
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=hive.node GIT_CONFIG_VALUE_0="$node_address"

if [ "$mode" = pulls ]; then
  node "$script_dir/hive-pulls.mjs" "$HIVE_REPO"
  exit
fi

mkdir -p "$XDG_CONFIG_HOME/hive"
(umask 077; printf '%s' "$HIVE_DEVICE_KEY" | base64 -d > "$XDG_CONFIG_HOME/hive/device.key")
unset HIVE_DEVICE_KEY
remote=hive://$HIVE_REPO
head=$(git rev-parse HEAD)
# never forced: commits that exist only on Hive stop the push
for attempt in 1 2 3; do
  if git push "$remote" HEAD:refs/heads/master && [ "$(git ls-remote "$remote" refs/heads/master | cut -f1)" = "$head" ]; then
    echo "Hive's master is at $head"
    exit 0
  fi
  echo "Attempt $attempt failed." >&2
  [ "$attempt" = 3 ] || sleep "${RETRY_DELAY:-30}"
done
exit 1
