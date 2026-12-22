# TASK-132: ready config for your own fedlink bridge

## Context & Goal
Maintainer request (2026-12-22): write the developer-side configuration the fediverse part needs. Radica already has a
default bridge (`fedlinkConfig.ts`) and the testnet starts its own (TASK-102). What an operator of a bridge of their own
had was prose only (`docs/SELF-HOSTING.md` section 7).

## Requirements
- `bridge-fedlink/fedlink.toml.example` and `Caddyfile.example` for the published Radica.
- `npm run fedlink:setup`: add Radica's directory log to a running bridge, print the domain and key for Settings.
- The guide uses them. The default bridge does not change.

## Reality check
- The guide said no command prints the production directory id, and cited fedlink's example `B9yiawF7…`. That id belongs to
  the previous `log.wasm` (`1435c72b…`); today's is `96nKb99y…`, the one the default bridge mirrors (TASK-105).
- `ensureRadicaSource` (`ui/testnet/fedlink/bridge.mjs`) already creates or moves the source; reused as is.

- Read fedlink `60a606a` (2026-12-14): `Config` in `fedlink-bridge/src/main.rs` has `deny_unknown_fields`; the signing key is
  in the database (`db.rs` `inbox_key`); its clover-extract (`c967bb1`) reads only log code `8fcda219…`, so the old id fails.

## Tasks
- [x] [core] `bridge-fedlink/`, `ui/scripts/fedlink-setup.mjs`, `package.json`, `.gitignore`
- [x] [ui] none in the app (operator only: no `updates.ts` or guide modal entry, as TASK-110)
- [x] [test] `ui/tests/fedlinkSetup.test.ts`

Not verified: a run of the real fedlink bridge with this config (keys compared with its `Config` struct; setup tested against a
fake admin API).

## Status
🟢 DONE (2026-12-22)
