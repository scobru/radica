# Radica 🌱

[![Freenet](https://img.shields.io/badge/Network-Freenet-22c55e.svg)](https://freenet.org)
[![Release](https://img.shields.io/github/v/release/scobru/radica)](https://github.com/scobru/radica/releases)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Radica is a peer-to-peer social network on [Freenet](https://freenet.org): posts, communities, encrypted chat and mail
with no server behind them. Your identity is a key you hold, everything you publish is signed with it, and images are
checked on your own device before they are posted.

## Open Radica

New to Freenet? The [Radica website](https://scobru.github.io/radica/) explains how to install Freenet, open Radica
and make your identity.

- **In the browser**, with a Freenet node running:
  `http://127.0.0.1:7509/v1/contract/web/Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw/`
- **Desktop and Android apps**: download them from the [releases](https://github.com/scobru/radica/releases). The
  desktop app installs Freenet for you if it is missing; on Android you also need
  [Freenet Android Node](https://github.com/HostFat/freenet-android-node). **Radica Messenger** is the chat on its own.

You can look around without an account.

## Features

- **Feed**: posts, photos, videos up to about an hour, polls, events, articles and reposts.
- **Communities**: open your own `r/name`, with moderators, votes and threaded comments.
- **Chat**: encrypted direct messages, groups and channels, and Secret Chats with the Double Ratchet.
- **Calls and local chat**: voice and video calls, and messages over the local Wi-Fi without internet, in the desktop
  and Android apps.
- **Mail**: post-quantum encrypted mail, compatible with [Freenet Mail](https://github.com/freenet/mail).
- **Identity**: a local key or [Viso](https://github.com/scobru/viso) sign-in, a unique `@handle`, optional anonymous
  proof of personhood.
- **Moderation**: image checks on your device, reports, and blocklists you choose to follow. Posts can be hidden
  for you, never deleted from Freenet by anyone else.
- **Fediverse**: follow Mastodon accounts and reply to them through [fedlink](https://github.com/free-network/fedlink).
- **Linfa and Living Tree**: a plant that grows on each profile, and a map of the network your node sees.
- **Supporter badges**: donate on Base and prove it without showing your wallet (on a test network for now).
- **Your language**: interface in six languages, and post translation on your device.

[All features in detail](docs/FEATURES.md) · [Apps and bridges that work with Radica](docs/ECOSYSTEM.md)

## Develop

You need Node.js 22 or newer, and Rust with `rustup target add wasm32-unknown-unknown` for the contracts and the
desktop app.

```bash
git clone https://github.com/scobru/radica.git
cd radica
npm install
npm --prefix ui install
npm run dev              # http://localhost:5173, with a built-in relay between tabs
```

The code is also on Hive, git on Freenet, updated after every merge:
[open it on your node](http://127.0.0.1:7509/v1/contract/web/AqiX61ZEVgTVWudkbTqDv8w57vsQ24ZhjytEGVwzas7A/#/h/icvZq595xrAvFFG96KJXtYoMNNyQyBG741cb6c7Dry7/radica/),
or `git clone hive://icvZq595xrAvFFG96KJXtYoMNNyQyBG741cb6c7Dry7/radica` with Hive's git helper. Please open pull requests on GitHub.

| Command | What it does |
|---|---|
| `npm test` | UI, contract and desktop app tests |
| `npm run build` | contracts (WASM) and web app |
| `npm run app` | desktop app |
| `npm run chat` | terminal chat |
| `npm run app:testnet` | desktop app on an isolated local testnet with test data |
| `npm run freenet:update` | publish a new version to Freenet |

## Documentation

- [Development](docs/DEVELOPMENT.md): code layout, contracts, publishing, desktop and Android apps, terminal chat
- [Testing](docs/TESTING.md): local testnet and end-to-end tests
- [Self-hosting](docs/SELF-HOSTING.md): run your own node, attester, bridges and domain
- [Stack](docs/STACK.md): how Radica is built on Freenet, for people making their own apps
- [Security and privacy](docs/FEATURES.md#security--privacy-model)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). Radica is experimental and comes without warranty: see the [Terms, Disclaimer and Privacy](TERMS.md).
It started from [dan-divy/spruce](https://github.com/dan-divy/spruce); [credits](docs/ECOSYSTEM.md).
