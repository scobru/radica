# Developing Radica

How to build, publish and run each part. Install and start the dev server first: [README](../README.md#develop).
The testnet and the CI end-to-end tests are in [TESTING.md](TESTING.md); running your own infrastructure is in
[SELF-HOSTING.md](SELF-HOSTING.md); how the pieces fit together on Freenet is in [STACK.md](STACK.md).

## Architecture

```
radica/
├── contract/                    # Freenet WASM State Contract (Rust)
│   ├── Cargo.toml               # freenet-stdlib 0.8, ed25519-dalek, blake3
│   └── src/
│       └── lib.rs               # FeedState, idempotence, delta computation & unit tests
├── ui/                          # Client-Side Application (Vite + TypeScript)
│   ├── src/
│   │   ├── crypto.ts            # Ed25519 signatures, X25519 ECDH + AES-256-GCM E2EE
│   │   ├── secretRatchet.ts     # Secret Chat v2: Double Ratchet sessions (Olm-style, per base key)
│   │   ├── avatar.ts            # Deterministic SVG identicons & client-side Canvas compression
│   │   ├── storage.ts           # SafeStorage parent shell hash sync & persistence engine
│   │   ├── whoiam.ts            # Viso / Whoiam decentralized SSO identity bridge
│   │   ├── moderation.ts        # Desert Ant Labs WASM loader & text/PII censorship
│   │   ├── freenetMail.ts       # Freenet Mail post-quantum seeds & recovery key codec
│   │   ├── mailClient.ts        # Built-in mail store, reply threading & mailbox manager
│   │   ├── mail.css             # Responsive dual-pane layout & post-quantum mail styling
│   │   ├── communitiesPage.ts   # Pure helpers for Reddit-style Communities view (net score, hot/top ranking, title/body split, flairs)
│   │   ├── repost.ts            # Reposts: a post whose caption carries the shared post's permalink
│   │   ├── linfa.ts             # Linfa: a profile's score, counted from signed acts and weighed by trust
│   │   ├── plant.ts             # The plant a Linfa grows: procedural SVG seeded by the persona's key
│   │   ├── treeGraph.ts         # Living Tree: botanical network graph layout, SVG & inspector renderer
│   │   ├── treeCharts.ts        # Living Tree Charts tab: daily totals, per-day & per-week activity, SVG line charts (pure)
│   │   ├── treePage.ts          # Living Tree page controller (tabs, pan/zoom, time-lapse, chart cursor)
│   │   ├── freenet.ts           # Freenet client, P2P broadcast channel & room key cache
│   │   ├── nativeRooms.ts       # Pure native E2EE room descriptors, invite link codecs & channel filters
│   │   ├── types.ts             # Contract state & delta interface declarations
│   │   ├── icons.ts             # SVG icon definitions & helpers
│   │   ├── style.css            # Dark mode, glassmorphism & responsive typography
│   │   └── main.ts              # Timeline, anti-flood controller & community management
│   ├── vite.config.ts           # Vite config with WASM support and dev peer sync
│   └── package.json
├── donation-contract/           # RadicaSupport.sol (Hardhat): USDC donations -> Semaphore tier groups, on Base
├── donate-app/                  # Static donate page (Vite + viem + Semaphore), published to GitHub Pages
├── attester/                    # Bot: verifies ZK donation proofs on-chain, issues supporter receipts (Docker / CapRover)
└── package.json                 # Monorepo development scripts
```

## Contract Compilation & Testing

Execute the contract unit tests (validates idempotent delta merges and cryptographic signatures):

```bash
npm run test:contract
```

Compile the contract to WebAssembly release:

```bash
npm run build:contract
```

The compiled WASM artifact is generated at:
`contract/target/wasm32-unknown-unknown/release/radica_contract.wasm`

`media-contract/` (built into `ui/src/wasm/media.wasm`) holds one image per contract, keyed by the BLAKE3 hash of its bytes; a post names it as `media_uri = "radica-media:<hash>"`. Rebuild it only when you must: a new build leaves every image at its old key (see `ui/src/legacy.ts`).

A new contract build moves every feed and log to a new key. When you replace `ui/src/wasm/contract.wasm` or `ui/src/wasm/log.wasm`, move the old hash into `LEGACY` in `ui/src/legacy.ts` and put the new one in `CURRENT` (the UI tests fail until you do). Clients then find data left under the old build and carry it forward.

## Build Production Web Application

Compile TypeScript and build the optimized production web assets:

```bash
npm run build:ui
```

## Publish to Freenet

Needs [`fdev`](https://github.com/freenet/freenet-core) and a running node. The first time, create the signing key (its name decides the app address): `fdev website init radica`.

```bash
npm run freenet:build     # production build in ui/dist
npm run freenet:publish   # build + publish as a new website (first time)
npm run freenet:update    # build + publish a new version at the same address
```

A `v*` tag, or **Run workflow** on `master`, does the last step on GitHub: `.github/workflows/freenet-publish.yml` builds the tag and publishes it through the public gateway ([setup](SELF-HOSTING.md#publish-from-github-actions)).

The image filter (its wasm, runtime and model), the translation engine and the stock GIFs are ~75 MB that almost never change, so they live in three extra web containers and a Radica update uploads only the app (~8 MB):

| Container | Holds | Size |
|-----------|-------|------|
| `radica-assets` | stock GIFs, translation engine | ~11 MiB |
| `radica-filter` | the filter's wasm (gzipped, see below) and model | ~28 MiB |
| `radica-litert` | the LiteRT runtime | ~18 MiB |

**Node limit:** Freenet 0.2.161+ refuses a web container that unpacks to more than 48 MiB, holds a file over 32 MiB, or has more than 4096 entries (`failed unpacking contract`). The filter's wasm is 44 MiB, so the build publishes it gzipped (`moderation/filter/ModeratorWeb.gz.bin`, 18 MiB) and the app unpacks it in the browser (`src/filterWasm.ts`). `scripts/split-freenet-dist.mjs` fails when a container (the app's included) would not unpack, with some room under the limits (`LIMITS` in `ui/scripts/heavy.mjs`). GhostKey's wasm ships with the app: what the app needs to work must not depend on an optional container.

Once, for each container (the first already exists as `radica-assets`):

```bash
fdev website init radica-filter
fdev website init radica-litert
npm run freenet:assets:update    # the existing radica-assets key: now only GIFs and translation engine
npm run freenet:filter:publish   # prints the radica-filter contract key
npm run freenet:litert:publish   # prints the radica-litert contract key
```

Put the keys in `ui/freenet-assets.json` (`"key"` for radica-assets, `"filterKey"`, `"litertKey"`), commit it, then publish Radica as usual. `freenet:update` refuses to publish when a container's files changed (e.g. after upgrading the moderator package) and names the `npm run freenet:<name>:update` to run first, and when a key is missing (`"legacyKey"`, the copy of the old public records, included: `docs/MIGRATION_RUNBOOK.md` section 5.1). The fingerprint covers the exact bytes, and the build gives the same ones on Windows, Linux and macOS.

**Post translation** runs on the reader's device with [Bergamot](https://browser.mt/) (Mozilla's Firefox Translations engine): its engine is in `radica-assets`, and each language's models (to and from English, ~44 MB) are a web container of their own, `radica-lang-<code>`, published once. Languages: `it es fr de pt` (English is the pivot). There is one Portuguese model for both countries: Brazilian posts are recognised, and translations into Portuguese may mix Brazilian and European forms.

```bash
npm run freenet:lang -- it --publish   # download, verify and publish radica-lang-it; prints its contract key
```

Add each key to `ui/freenet-assets.json` under `"langs"` (e.g. `"langs": { "it": "<key>" }`), commit, and run `npm run freenet:update`. A language without a key is simply not offered. For dev, `npm run freenet:lang -- it` (no `--publish`) downloads the models into `ui/translation-models/`, which the dev server serves.

## Launch the Desktop App (Rust + Freenet node)

The desktop app under `apps/` (`apps/desktop`) is Radica web in a native window, so it does what the web does from one codebase, plus the Freenet node underneath. It ships two binaries: **`radica`** (the full social + chat + mail experience) and **`radica-messenger`** (standalone Signal/WhatsApp-style encrypted chat window sharing the same `storage.json` identity store while keeping Identity/Profile/Settings accessible from the inbox `⋮` menu). On launch it probes port `7509`, auto-starts an installed Freenet service, or downloads and Ed25519-verifies the official Freenet release, then opens Radica web from the node in a [wry](https://github.com/tauri-apps/wry) window (WebView2 on Windows, WebKit on macOS and Linux; Linux builds need `libwebkit2gtk-4.1-dev`). Links to other sites open in the system browser. It lives in its own Cargo workspace so desktop dependencies never alter WASM contract or delegate hashes.

**Android** (`apps/android`): builds two side-by-side installable flavors — `full` (**Radica**, `org.freenet.radica`) and `messenger` (**Radica Messenger**, `org.freenet.radica.messenger`) — in a WebView over the Freenet node that [Freenet Android Node](https://github.com/HostFat/freenet-android-node) (community app by HostFat, unofficial) runs on the phone. When no node answers, the app says whether that app is missing (with where to get it) or installed but stopped (with a button to open it), and opens Radica by itself once the node is up. On Android you can also use [Liliput](https://github.com/scobru/liliput), an affiliated minimalist Android launcher that runs an official `freenet-core` node inside the app and interoperates with Radica (feed, encrypted DMs, libp2p calls), Viso and Orto.

Builds for Windows (x86_64), Linux (x86_64, needs WebKitGTK 4.1, glibc 2.39+ and `libpipewire-0.3` installed, e.g. Ubuntu 24.04 / Debian 13 or newer), macOS (Apple Silicon and Intel, unsigned `.app` bundles), and Android (release `.apk`s for both `full` and `messenger`) come from `.github/workflows/desktop.yml`: every run keeps them as artifacts, and a `v*` tag attaches them to its GitHub release. Radica's version lives in the root `package.json`: the desktop app (`apps/Cargo.toml`, checked by a test), the Android app and the macOS bundle carry it, and a release tag must be `v` plus that version (for example `v1.0.0`) or its build fails.

The desktop binary and the APK embed `ui/dist` (without the image filter, translation engine and GIFs) for **Open without Freenet**: `npm run app*` and CI build the UI first; a build without `ui/dist` simply has no offline mode.

```bash
npm run app            # cargo run --manifest-path apps/Cargo.toml -p radica-desktop (full Radica)
npm run app:messenger  # cargo run --manifest-path apps/Cargo.toml -p radica-desktop --bin radica-messenger
npm run test:app       # Freenet installer/probe + desktop mode tests
```

## Terminal Chat

Radica's own client code (`ui/src/freenet.ts`) runs in Node as a terminal chat: DMs and Secret Chats through the local Freenet node, and over the LAN mesh (UDP 47509, Nearby) when there is none, so it talks to the desktop and Android apps nearby.

```bash
npm run chat   # builds ui/dist-cli/radica-chat.mjs and starts it; data in ~/.radica (or RADICA_HOME)
```

In a terminal it runs full screen: conversations on the left (↑ ↓, Enter, Del twice to remove), the open one on the right, input at the bottom (Tab switches, PgUp/PgDn scroll); `RADICA_PLAIN=1` keeps it line by line. `/new` or `/import <seed>` to sign in (local identities only, no Viso), then `/me`, `/list`, `/open <who>`, `/secret <who>`, `/devices` and `/revoke <n> confirm` (stop other people sealing messages to one of your devices, for good; the app has the same in Identity & keys > Devices), `/feed [following|explore|me|<who>]` (posts, text only: ↑ ↓ choose, Enter opens one with its comments, `/more` older), `/post <text>`, `/report [n]`, `/hide [n]`, `/clear`, `/delete`, `/nearby`, `/visible on|off`, `/block`, `/help`. Slow? `~/.radica/chat.log` lists every main-thread stall, and `RADICA_PROFILE=1 npm run chat` prints the busiest functions on `/quit`.
