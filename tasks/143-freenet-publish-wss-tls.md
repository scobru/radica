# TASK-143: CI Publish to Freenet fails with `TLS support not compiled in`

## Context & Goal
Follow-up to TASK-136. The first live `Publish to Freenet` run (`workflow_dispatch` on `master`, run `51853481250`) built `dist-app` and validated the `radica` website key, then failed all 3 publish attempts inside `ui/scripts/publish-freenet.sh`:

```
ERROR fdev::commands::v1: url: wss://freenet-gateway.scobrudot.dev/v1/contract/command?..., err: URL error: TLS support not compiled in
```

`fdev` (both the pinned `v0.2.177` binary and upstream `freenet-core` `main`) builds `tokio-tungstenite` without any TLS feature, so `fdev` can only connect to `ws://` URLs and always rejects `wss://` URLs.

Goal: make `ui/scripts/publish-freenet.sh` (and `.github/workflows/freenet-publish.yml` if needed) reliably publish over `wss://` gateways such as `wss://freenet-gateway.scobrudot.dev` without changing the `fdev` pin or introducing npm dependencies into the `publish` job.

## Requirements
- When `GATEWAY` uses `wss://`, bridge local plain `ws://127.0.0.1:<ephemeral-port>` traffic from `fdev` to the upstream `wss://` gateway over verified TLS (`rejectUnauthorized: true`, proper SNI, `ALPNProtocols: ["http/1.1"]`, and HTTP `Host` header rewritten to the upstream gateway's host).
- When `GATEWAY` uses `ws://`, keep connecting `fdev` directly without starting a proxy.
- Zero third-party / npm dependencies in the `publish` job (keep the security isolation where no npm packages run next to `FREENET_WEBSITE_KEY_RADICA`, and start any helper only after `unset WEBSITE_KEY`).
- Handle optional non-default ports, optional base paths, trailing slashes, and all 3 retry attempts cleanly; always tear down the helper process and temp dir on exit.
- Keep the printed published URL using the original `GATEWAY` (`https://.../v1/contract/web/<key>/`).
- Unit and integration tests in `ui/tests/` proving: `fdev` TLS failure is bypassed via the local bridge, `Host` header and WebSocket upgrade/frames round-trip over real TLS (`wss://`), bad certs are rejected, `ws://` bypasses the proxy, and retry/cleanup work.

## Reality check (2026-12-25)
- **Live CI confirmation**: `gh run view 51853481250 --repo scobru/radica --log-failed` confirms `dist-app` compressed (`1610796 bytes`, `84 files`) and the `radica` key passed address verification (`Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw`), then all 3 `fdev website update` attempts failed at `crates/fdev/src/commands/v1.rs:55` with:
  `Error: failed to connect to the host(wss://freenet-gateway.scobrudot.dev/v1/contract/command?...): URL error: TLS support not compiled in`
- **Local reproduction**: Downloaded pinned `fdev` from `ui/testnet/freenet-tools.json` (`v0.2.177` / `Freenet Development Tool 0.3.339`, sha256 `55dde5a438fd9d00c63e559ec5e6c7ab6ca6d2b59f9d3350515dc7438a368590`) into a temp dir (cleaned up afterward), generated a throwaway key, and ran `FREENET_NODE_URL="wss://127.0.0.1:<port>/v1/contract/command?encodingProtocol=native&userToken=test123" fdev website update ...` against a local TCP listener. Reproduced the exact same failure at `crates/fdev/src/commands/v1.rs:55` (`URL error: TLS support not compiled in`).
- **Captured `fdev` WebSocket upgrade request**: Against `ws://127.0.0.1:<port>/custom/base/v1/contract/command?encodingProtocol=native&userToken=test123`, pinned `fdev` sent:
  ```http
  GET /custom/base/v1/contract/command?encodingProtocol=native&userToken=test123 HTTP/1.1
  Host: 127.0.0.1:<port>
  Connection: Upgrade
  Upgrade: websocket
  Sec-WebSocket-Version: 13
  Sec-WebSocket-Key: <base64>
  ```
  `fdev` preserves custom base paths verbatim and sets `Host: 127.0.0.1:<port>`, which reverse proxies such as Caddy (`docs/SELF-HOSTING.md` §9) reject unless `Host` is rewritten to the upstream gateway host and TLS negotiates SNI + `http/1.1` ALPN.
- **Current scripts & workflow**:
  - `ui/scripts/publish-freenet.sh` exports `FREENET_NODE_URL="$GATEWAY/v1/contract/command?..."` verbatim with no `wss://` bridge and no trailing-slash normalization (a trailing slash in `GATEWAY` produces `//v1/contract/command` and `//v1/contract/web/`).
  - `.github/workflows/freenet-publish.yml` isolates `publish` from `npm`, does not currently pin `node` in `publish` (while `build` uses `actions/setup-node@v4` with `node-version: 22`), and omits `ui/scripts/publish-freenet.sh` from `pull_request.paths`.
  - Node's WHATWG `URL.hostname` keeps brackets on IPv6 literals (e.g. `"[::1]"`), where `net.isIP("[::1]") === 0`; stripping `[`/`]` yields `"::1"` (`net.isIP("::1") === 6`) for `tls.connect` and SNI suppression, while `URL.host` (`"[::1]:8443"`) is directly valid for the HTTP `Host:` header.

## Plan

### Reuse & existing patterns
- Extend `ui/scripts/publish-freenet.sh` (from TASK-136) instead of embedding proxy logic in workflow YAML.
- Add a standalone zero-dependency ESM helper `ui/scripts/wss-bridge.mjs` matching the `ui/scripts/*.mjs` convention (`heavy.mjs`, `split-freenet-dist.mjs`), using only Node built-ins (`node:net`, `node:tls`, `node:fs`, `node:path`, `node:url`).
- Extend `.github/workflows/freenet-publish.yml` to pin Node 22 in `publish` (runtime only, zero npm) and watch the publish scripts on PRs.
- Add `ui/tests/publishFreenet.test.ts` following `ui/tests/` (`node:test`, `node:assert/strict`, `node --experimental-strip-types --test`), generating ephemeral self-signed certs at runtime via `openssl` (no PEM key literals in git, per TASK-107).

### Files touched
1. `ui/scripts/wss-bridge.mjs` (new)
2. `ui/scripts/publish-freenet.sh` (modified)
3. `.github/workflows/freenet-publish.yml` (modified)
4. `ui/tests/publishFreenet.test.ts` (new)
5. `CHANGELOG.md` (updated by `[test]` when closing)

### Exact behavior

#### 1. `ui/scripts/wss-bridge.mjs`
- Exports `parseUpstreamUrl(rawUrl)`, `rewriteUpgradeHeaders(headBytes, upstreamHost)`, and `createWssBridge(rawUrl, options?)` for direct unit/integration testing, plus a CLI entrypoint (`node ui/scripts/wss-bridge.mjs <wss-url>`) guarded by `realpath` comparison against `import.meta.url`.
- **URL parsing (`parseUpstreamUrl`)**:
  - Parses with `new URL(rawUrl)`. Requires `protocol === "wss:"`, non-empty `hostname`, no `username`/`password`, and no `search`/`hash`.
  - `connectHost`: `url.hostname` with surrounding `[`/`]` stripped for IPv6 literals.
  - `port`: `url.port ? Number(url.port) : 443` (validated `1..65535`).
  - `hostHeader`: `url.host` (omits `:443`, keeps non-default `:port`, keeps brackets on IPv6).
  - `servername`: `net.isIP(connectHost) ? undefined : connectHost` (RFC 6066: never send IP literals in SNI).
- **HTTP/1.1 Upgrade header buffering & rewriting (`rewriteUpgradeHeaders`)**:
  - Buffers client bytes per connection until `\r\n\r\n`, enforcing `MAX_HEADER_BYTES = 16384` (16 KiB) and a header read timeout (10 s). If the limit is exceeded before `\r\n\r\n`, writes `HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n` and closes without connecting upstream. If the client closes early, tears down cleanly.
  - Splits at `\r\n\r\n` into `headerBlock` (`latin1`) and `remainder` (raw `Buffer`, preserving any trailing/pipelined bytes after `\r\n\r\n`).
  - Validates the request line matches `/^[A-Z]+ \S+ HTTP\/1\.1$/` (otherwise responds `400 Bad Request` and closes).
  - Rewrites `Host:` header case-insensitively (`/^host\s*:/i`) to `Host: ${upstream.hostHeader}`, dropping any duplicate `Host:` lines, or appending `Host: ${upstream.hostHeader}` if missing.
  - Pauses the client socket as soon as `\r\n\r\n` is found so no subsequent WebSocket frames are lost before the TLS handshake completes.
- **Verified TLS upstream connection**:
  - Calls `tls.connect({ host: upstream.connectHost, port: upstream.port, servername: upstream.servername, rejectUnauthorized: true, ALPNProtocols: ["http/1.1"], ...(ca ? { ca } : {}) })`.
  - `rejectUnauthorized` is hardcoded `true` and never disabled. Optional `ca` (from `options.ca` in library calls or `fs.readFileSync(process.env.WSS_BRIDGE_CA_FILE)` in CLI mode) is ONLY for testing with a local self-signed CA; when unset, Node's default root CA store is used.
  - On `secureConnect`: writes the rewritten headers + preserved `remainder`, pipes `client <-> upstream` bidirectionally (preserving backpressure for multi-MiB container uploads), and resumes the client socket.
  - Error & teardown handling: attaches `"error"` handlers to both sockets so upstream TLS or network errors never crash the bridge; logs upstream errors to `stderr` (never `stdout`); if upstream fails before `secureConnect`, writes `HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n` and closes the client socket; whenever either side closes or errors, destroys the peer so `fdev` fails promptly and enters its retry loop instead of stalling until `--timeout 300`.
- **Loopback listener & lifecycle**:
  - Binds strictly to `127.0.0.1` port `0` (`server.listen(0, "127.0.0.1")`).
  - CLI writes `127.0.0.1:<port>\n` once to `stdout` on `"listening"` and never writes to `stdout` again.
  - Stays alive across multiple connections (covering all 3 `fdev` retry attempts).
  - Tracks active sockets in a `Set`; on `close()` or `SIGTERM`/`SIGINT`, closes the server and destroys active sockets so `wait` exits immediately.

#### 2. `ui/scripts/publish-freenet.sh`
- Strip trailing `/` characters from `GATEWAY` into `gateway` (`while [[ "$gateway" == */ ]]; do gateway=${gateway%/}; done`) and require `gateway` to start with `ws://` or `wss://` with a non-empty host (exit 1 with an error on stderr otherwise).
- Keep the existing `XDG_CONFIG_HOME` temp dir (`umask 077`), write `radica.toml`, `unset WEBSITE_KEY`, and verify `fdev website list` matches `$expected` before starting any bridge.
- Replace the simple `EXIT` trap with a `cleanup()` function (plus `INT`/`TERM` traps that exit cleanly so `EXIT` runs) that kills and `wait`s on `$bridge_pid` (when started) and removes `$XDG_CONFIG_HOME`.
- When `gateway` starts with `ws://`: set `connect_gateway=$gateway` directly and do NOT start `wss-bridge.mjs`.
- When `gateway` starts with `wss://`:
  - Extract optional base path: `rest=${gateway#wss://}`; if `rest` contains `/`, `base_path=/${rest#*/}`, else `base_path=""`.
  - Create a `0600` FIFO `$XDG_CONFIG_HOME/bridge.ready` and launch the bridge AFTER `unset WEBSITE_KEY` with `env -u XDG_CONFIG_HOME` (so the bridge process inherits neither `WEBSITE_KEY` nor `XDG_CONFIG_HOME`):
    `env -u XDG_CONFIG_HOME "${NODE:-node}" "$script_dir/wss-bridge.mjs" "$gateway" > "$ready_fifo" &`
  - Read `bridge_addr` with timeout (`IFS= read -r -t 10 bridge_addr < "$ready_fifo" || true`), verify `bridge_addr` matches `^127\.0\.0\.1:[0-9]+$` and `kill -0 "$bridge_pid"` (else emit error to stderr and `exit 1`).
  - Set `connect_gateway="ws://${bridge_addr}${base_path}"`.
- Export `FREENET_NODE_URL="$connect_gateway/v1/contract/command?encodingProtocol=native&userToken=$token"`.
- Keep the 3-attempt retry loop (`--timeout 300`, `${RETRY_DELAY:-30}`). On success, print `Radica is at ${gateway/#ws/http}/v1/contract/web/$expected/` (preserving the original gateway host, port, and base path with `https://` or `http://` and no double slash).

#### 3. `.github/workflows/freenet-publish.yml`
- Add `actions/setup-node@v4` with `node-version: 22` to the `publish` job (matching `build`; zero `npm` steps or packages) so the Node runtime and root CA bundle are pinned rather than drifting with runner images.
- Add `ui/scripts/publish-freenet.sh` and `ui/scripts/wss-bridge.mjs` to `pull_request.paths`.

### Edge cases & invariants
- **Edge cases**: trailing slashes (`wss://host/`, `wss://host/base/`), non-default ports (`wss://host:8443`), custom base paths (`wss://host/sub/path`), IPv4 and bracketed IPv6 literals (`127.0.0.1`, `[::1]`), HTTP Upgrade headers split across multiple TCP chunks, pipelined bytes after `\r\n\r\n`, lowercase or missing `Host:` header, duplicate `Host:` headers, oversized header blocks (>16 KiB), untrusted/self-signed/mismatched certs rejected with TLS error on stderr + `502` to client, retry attempts 1→2→3 reusing the same bridge, bridge failure at startup exiting cleanly without hanging on the FIFO.
- **Security invariants**:
  - Zero npm / third-party packages run in the `publish` job (Node built-ins only).
  - Bridge binds strictly to `127.0.0.1` (loopback only).
  - `WEBSITE_KEY` is `unset` and key ownership is validated before `wss-bridge.mjs` is spawned; `XDG_CONFIG_HOME` is also unset in the bridge process environment (`env -u XDG_CONFIG_HOME`).
  - `rejectUnauthorized: true` is never disabled; `WSS_BRIDGE_CA_FILE` only supplies a test CA bundle.
  - Tests generate ephemeral certs at runtime via `openssl` (no hardcoded private key/cert literals in the repository, honoring TASK-107).
- **App docs / moderation applicability**: CI/deployment script fix only — no user-facing app feature, UI change, or user-generated content is touched, so `ui/src/updates.ts`, `ui/index.html` (`#guide-modal`), `README.md`, `CONTEXT.md`, and the 3-layer moderation rules do not apply.

## Tasks
- [x] [core] Create zero-dependency TLS bridge `ui/scripts/wss-bridge.mjs` (`parseUpstreamUrl`, `rewriteUpgradeHeaders`, `createWssBridge`, CLI loopback listener with `rejectUnauthorized: true`, SNI, `ALPNProtocols: ["http/1.1"]`, optional `WSS_BRIDGE_CA_FILE`, header size/timeout caps, trailing-byte preservation, and clean socket/signal teardown)
- [x] [core] Update `ui/scripts/publish-freenet.sh` to normalize `GATEWAY`, bypass the bridge for `ws://`, spawn `wss-bridge.mjs` via FIFO after `unset WEBSITE_KEY` (with `env -u XDG_CONFIG_HOME`) for `wss://`, preserve base paths and retries, print the original `https://`/`http://` URL, and tear down bridge + temp dir on `EXIT`/`INT`/`TERM` (depends on `wss-bridge.mjs`)
- [x] [core] Update `.github/workflows/freenet-publish.yml` to pin `actions/setup-node@v4` (`node-version: 22`, zero npm) in `publish` and add `ui/scripts/publish-freenet.sh` and `ui/scripts/wss-bridge.mjs` to `pull_request.paths`
- [x] [test] Add unit and integration tests in `ui/tests/publishFreenet.test.ts` using runtime `openssl` certs (TASK-107): URL parsing & IPv6 SNI/Host, chunked/rewritten Upgrade headers + trailing bytes + >16 KiB rejection, real TLS `wss://` WebSocket upgrade/frames round-trip with Host/ALPN/SNI checks, bad/untrusted cert rejection, `publish-freenet.sh` `ws://` bypass + `wss://` bridge + base path + trailing slash + retry + printed URL + bridge/temp cleanup; run `npm test` and `npm run build`, update `CHANGELOG.md`, and close TASK-143 (depends on all `[core]` tasks)

## Status
🟢 DONE (2026-12-25)

