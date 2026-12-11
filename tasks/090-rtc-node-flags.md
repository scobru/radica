# TASK-090: rtc-node updates itself and sends crash reports behind Radica's back

## Context & Goal
The libp2p call backend (TASK-084) starts `rtc-node` from libp2p-rtc's nightly, checked against the sha256 GitHub lists
(`apps/desktop/src/rtc_node.rs`). Two defaults of rtc-node, read in its source (`src/bin/rtc-node/settings.rs`,
`report.rs`, `main.rs`), undo what Radica promises:
- `--auto-update` defaults to true in release builds: the node checks the nightly hourly and replaces its own binary,
  without Radica's digest check. Spore passes `--auto-update false` for this reason.
- `--crash-reports` defaults to true in release builds: panics and errors go to the libp2p-rtc project's Sentry, which
  sees the user's IP. Radica does not tell the user.

Goal: Radica's rtc-node never updates itself and never reports crashes.

## Requirements
- `node_args` adds `--auto-update false` and `--crash-reports false`.
- The existing Rust test on `node_args` checks both.
- CHANGELOG entry. No UI change needed (the Settings text does not mention either).

## Status
🟢 DONE (2026-12-11)

## Reality check (2026-12-11)
- Confirmed: `node_args` (`apps/desktop/src/rtc_node.rs:179`) passes only `--state-dir`, `--allow-origin`, `--ws-listen`,
  `--token`. Neither flag appears anywhere in the repo. Its only caller is `start` (`rtc_node.rs:220`).
- The test `the_node_listens_on_loopback_behind_a_token_for_the_call_page_only` (`rtc_node.rs:304`) asserts the exact
  arg list, so it fails until updated.
- Upstream (libp2p-rtc `src/bin/rtc-node/settings.rs`): both are `Option<bool>` with `num_args = 0..=1`, so the value
  must be a separate arg `"false"` (`--auto-update false`), not a bare flag. Default true in release builds.
- No UI, wire, contract or signed-message change; no user-generated content, so moderation does not apply.
- `CONTEXT.md:47` (rtc-node term) now states the invariant (done by architect).

## Plan
- `apps/desktop/src/rtc_node.rs`: append `"--auto-update", "false", "--crash-reports", "false"` to `node_args`, with a
  one-line why comment (Radica's sha256 check must be the only way a binary changes; no Sentry/IP leak). Update the
  test's expected array.
- `CHANGELOG.md`: **FIX** entry under 5.8.0, TASK-090.
- No `updates.ts` / `#guide-modal` / `README.md` change: invisible to users, no new capability.
- Old nodes: an already downloaded binary just gets the flags on next start; nothing to migrate.

## Tasks
- [x] [core] `rtc_node.rs`: add `--auto-update false --crash-reports false` to `node_args` and update the expected array in `the_node_listens_on_loopback_behind_a_token_for_the_call_page_only`.
  > core: flags appended after `--token` with a why comment; test array updated. `cargo test -p radica-desktop rtc_node`: 4 passed.
- [x] [test] after: core-1. `cargo test -p radica-desktop rtc_node` (in `apps/`), `npm run build`; add CHANGELOG **FIX** entry under 5.8.0; close the spec.
  > test: diff matches plan (flags as separate `"false"` args, test array updated). `cargo test -p radica-desktop rtc_node`: 4 passed, 0 failed. `npm run build`: ok (chunk-size warnings only). CHANGELOG **FIX** added under 5.8.0. AGENTS.md: no UGC (moderation n/a), no user-facing capability (no `updates.ts` / `#guide-modal` / README), CONTEXT.md updated.
