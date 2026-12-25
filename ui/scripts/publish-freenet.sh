#!/usr/bin/env bash
# Publishes a built app (ui/dist-app) to Radica's Freenet address through a hosted gateway, for
# .github/workflows/freenet-publish.yml:
#   WEBSITE_KEY=<contents of radica.toml> GATEWAY=wss://<host> publish-freenet.sh <dir> <fdev>
# RADICA_KEY (default: the official address in src/whoiam.ts) is the address the key must own.
set -euo pipefail

dir=$1
fdev=$2
: "${GATEWAY:?set GATEWAY to the gateway, e.g. wss://freenet.example.com}"
if [ -z "${WEBSITE_KEY:-}" ]; then
  echo "The secret FREENET_WEBSITE_KEY_RADICA is missing: see docs/SELF-HOSTING.md, section 2." >&2
  exit 1
fi
expected=${RADICA_KEY:-$(sed -n 's|^export const RADICA_APP_PATH = "/v1/contract/web/\([^/]*\)/";$|\1|p' "$(dirname "$0")/../src/whoiam.ts")}
: "${expected:?RADICA_APP_PATH not found in src/whoiam.ts}"

# fdev reads its keys from <config dir>/freenet/website-keys/<name>.toml
XDG_CONFIG_HOME=$(mktemp -d)
export XDG_CONFIG_HOME
trap 'rm -rf "$XDG_CONFIG_HOME"' EXIT
mkdir -p "$XDG_CONFIG_HOME/freenet/website-keys"
(umask 077; printf '%s\n' "$WEBSITE_KEY" > "$XDG_CONFIG_HOME/freenet/website-keys/radica.toml")
unset WEBSITE_KEY

# another key would publish a second site at another address; `list` never prints the file, not even a broken one
actual=$("$fdev" website list | awk '$1 == "radica" { print $2 }')
if [ "$actual" != "$expected" ]; then
  echo "FREENET_WEBSITE_KEY_RADICA is not Radica's key: expected address $expected, got ${actual:-none}." >&2
  exit 1
fi

# A hosted node wants a user token on every connection. It only names a namespace for private data, which publishing does
# not use, so a random one per run is enough: what authorizes the update is the site's signature.
token=$(openssl rand -hex 32)
export FREENET_NODE_URL="$GATEWAY/v1/contract/command?encodingProtocol=native&userToken=$token"

# a repeat is harmless: each one is signed with a newer version
for attempt in 1 2 3; do
  if "$fdev" website update "$dir" --key radica --timeout 300; then
    echo "Radica is at ${GATEWAY/#ws/http}/v1/contract/web/$expected/"
    exit 0
  fi
  echo "Attempt $attempt failed." >&2
  [ "$attempt" = 3 ] || sleep "${RETRY_DELAY:-30}"
done
exit 1
