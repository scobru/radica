# Radica's ecosystem

## Origin & Acknowledgments

- **Upstream Repository**: [dan-divy/spruce](https://github.com/dan-divy/spruce)
- **Author & Maintainer**: [Francesco Bruno (scobru)](https://github.com/scobru/radica)
- **Decentralized Network**: [Freenet Project](https://freenet.org)
- **Decentralized Identity Provider**: [Viso (scobru/viso)](https://github.com/scobru/viso) (Freenet persona delegation, `DelegationProofV1` persona handoff, anonymous RFC 9474 Blind-RSA `poh:github` Proof-of-Personhood badges & cryptographic sign-in)
- **Freenet dApp Architecture**: [Freenet River](https://github.com/freenet/river) (WASM state contract patterns & P2P sync reference)
- **Freenet Companion Ecosystem** (the app list in Radica and Liliput comes from [radica-apps](https://github.com/scobru/radica-apps): add or change an app there, never in `ui/src/apps.json`, a copy that `.github/workflows/sync-apps.yml` updates by pull request; it also lists Ghostkey Vault, Fora, FreePinion, Contracts Radar, FreeSwap, Mecenate and Distant Worlds):
  - [Spore](https://github.com/scobru/spore/releases) (Desktop app for live peer-to-peer radio: a `spore:radio:<id>` link in a post, chat or profile bio shows the station with its live, offline or unknown status; station text is not verified. The **Radio** page lists clock-synced **FreeTunes Radio** channels played directly inside Radica on web, desktop and Android without exposing your IP, the live stations on air in Spore's lobby with a link to Spore's web listener, and an external **SporeFM ↗** link; in Radica Desktop, **Listen in Radica** plays a live Spore station in the Music player through rtc-node)
  - [FreeTunes](https://github.com/scobru/freetunes) (Decentralized music player & releases: a release link in a post, repost or chat shows a player that keeps playing while the feed updates; its `bot/` can seed live releases on a node, a backup copy, off by default, no availability guarantee)
  - [libp2p-rtc](https://github.com/free-network/libp2p-rtc) (`rtc-node`, the libp2p sidecar behind Radica's **libp2p** call backend on Windows, Linux and macOS: protocol v3 with `live` framing, the built-in node or a Local one you run, its multiaddrs and connection graph in the Debug view)
  - [Clover Reader](https://github.com/free-network/clover-reader) (`74GCZ122m8rqodD3NH66jQk6gwYiCQHX9p8H2sfUw2us`) (Feed reader for Freenet sites and feeds, Radica included, by clover; in the Apps Launcher)
  - [FreePolls](https://github.com/scobru/freepolls) (Anonymous polls in posts & chat)
  - [FreeNames](https://github.com/scobru/freenames) (Decentralized names and resolver)
  - [Orto](https://github.com/scobru/orto) (Encrypted organizer & public blog: your Orto blog shows on your Radica profile, by itself with the same Viso identity or by the blog key you set in Edit Profile, and a `#blog=` link in a post shows a card with the post's title and excerpt)
    - Orto mini-apps: Notes, Calendar, Tasks, Contacts, Files (with Photos) and Secrets open on their own (`?app=`) as separate cards in the Apps launcher, same sign-in and data as Orto
  - [fedlink](https://github.com/free-network/fedlink) (Freenet ↔ fediverse bridge: claim your persona's `@name@radica.<bridge>` account, follow Mastodon accounts, see their posts as cards and like/reply back from Radica; default bridge `freenet-fedlink.com`, configurable in Settings; following through a public bridge makes your handle and follows public on the fediverse)
  - [Fisherman's Horizon](https://github.com/scobru/FH) (Curated Freenet bookmark lists)
  - [FreeHole](https://github.com/scobru/freehole) (Decentralized file transfer via Freenet chunk contracts with Reed-Solomon redundancy)
  - [Asocial](https://gitlab.com/porky11/asocial) (Browser and HTML5/WASM games on Freenet, by porky11: a game link opens a sandboxed player in posts and chat, and creators can link their Asocial profile)
  - [Freetree](https://github.com/scobru/freetree) (Decentralized Linktree for Freenet & Delta)
  - [Aula](https://github.com/scobru/aula) (`GbG8dmva2QsVJMqCnv9iTXwwdbVjKMfZcTRCF94oTUes`) (Decentralized classroom & coursework on Freenet: classes, assignments, grades)
  - **Hive** (`AqiX61ZEVgTVWudkbTqDv8w57vsQ24ZhjytEGVwzas7A`) (Decentralized Git & code collaboration on Freenet, by `@holdmylatte`)
  - **Atlas** (`771DvtPMwt2PumPyrFvsz7fpvU1gogcmb5qtS1yYEEH9`) (Companion Freenet web app available in the Apps Launcher)
  - [freenet-blob](https://github.com/scobru/freenet-blob) (Fault-tolerant blob storage with Reed-Solomon FEC & auto-healing)
  - [Folio](https://github.com/scobru/folio) (`pzYToSx8kK9xZmc1a5A4nvwy1npgcMMedA4xj7cLaqK`) (Account-free Markdown article writer in the spirit of telegra.ph, also in the Apps Launcher; publishes straight to Radica's own `media-contract` with no Viso persona, and hands back a `radica-article:<hash>` token — paste it into any Radica post and it renders as a full Article card under that post's own real identity)
  - [Liliput](https://github.com/scobru/liliput) (Minimalist Android launcher with a built-in Freenet node, native Radica feed, encrypted DMs/libp2p calls, Viso and Orto sync, alongside Radica and Radica Messenger on Android)
- **Matrix bridge** ([`bridge-matrix/`](../bridge-matrix/)): a relay bot you run yourself (Docker, next to your Freenet node) that links a native Radica group to one unencrypted Matrix room, and through mautrix bridges to Telegram, WhatsApp, Signal and Discord. A group with both this and the Telegram bridge relays between the two networks. Needs both the group owner's consent (Add bridge) and the operator's; members see a Bridged badge, removal rotates the room key.
- **Telegram bridge** ([`bridge-telegram/`](../bridge-telegram/)): a relay bot you run yourself (same container as the Matrix bridge) that links a native Radica group to one Telegram group, text both ways, with the same two-party consent; with a Matrix bridge in the same group, Matrix and Telegram users see each other. Telegram reads relayed messages in clear.
- **Archive** ([`archive/`](../archive/)): a backup you run yourself beside your Freenet node (Docker, or the attester container with `archive` in `RADICA_SERVICES`) that keeps a compressed copy of public feeds and logs, so they survive when the network drops them. Read only, no key; no direct messages, rooms or media files; what authors or moderators remove is removed from it too.
- **maplesyrup** ([maplesyrup.space](https://maplesyrup.space/), [repo](https://github.com/free-network/maplesyrup)): a community Matrix bridge run by a third party outside Freenet, for those without a server of their own; it reads bridged messages in clear.
- **On-Device AI Engine**: [Desert Ant Labs](https://desertant.com)
