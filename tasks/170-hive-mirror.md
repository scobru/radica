# TASK-170: keep the Hive repository in step with master

## Context & Goal
Maintainer request (2026-12-30): after a merge into `master` on GitHub, push to Radica's repository on Hive (git on
Freenet), and keep an eye on the pull requests opened there.

## Requirements
- Every push to `master` reaches Hive's `master`, never forced. A pull request here sees no secret.
- Each new open pull request on Hive becomes one GitHub issue. Hive's text is untrusted.
- Works with the maintainer's computer off: through `freenet-gateway.scobrudot.dev`, like TASK-136.

## Reality check (2026-12-30)
- Checked on a GitHub runner: Hive's helper 1.4.2 lists refs and pull requests through the gateway, once
  `wss-bridge.mjs` adds the `userToken` a hosted node wants. The helper cannot send it itself.
- `git hive mcp` is the only machine interface to the pull request list; its answer is text, so a format change must fail.
- The device key is `$XDG_CONFIG_HOME/hive/device.key`; the owner adds its public half as a maintainer in Hive's Settings.
- A Hive repository holds 512 pushes; `git hive compact` frees room.

## Tasks
- [x] [core] `userToken` in the bridge, `hive.sh`, `hive-pulls.mjs`, workflow
- [x] [test] `ui/tests/hive.test.ts`, read half run on the pull request
- [x] [test] docs, `CHANGELOG.md`. Nothing visible in the app: no `updates.ts` or guide entry
- [ ] [test] first real push, once the secret is set

## Status
🟡 IN_PROGRESS: waits for the secret and the first merge.
