# TASK-136: publish Radica to Freenet from GitHub Actions

## Context & Goal
Maintainer request (2026-12-25): a CI that publishes Radica on Freenet by itself, through `freenet-gateway.scobrudot.dev`.
Today `npm run freenet:update` is run by hand on the maintainer's machine, next to a local node.

## Requirements
- Pushing a `v*` tag publishes the app container at the same address. Pull requests never publish and see no secret.
- One secret, the existing `radica` fdev website key. A wrong key must stop the run, not create a second site.
- The heavy containers and the languages stay manual.

## Reality check (2026-12-25)
- `fdev website update` takes a remote node through `FREENET_NODE_URL` and puts a state signed with the website key.
- A hosted node refuses a WebSocket with no `userToken` (403) and accepts any non-empty one, which only names a namespace for
  delegate secrets. Checked with the pinned freenet 0.2.177 in hosted mode behind a proxy: no token 403, random token published,
  and a second random token updated the same site.
- On Linux the split script refused the build: "The files of radica-filter changed". The published container was built on
  Windows: gzip's OS byte is 10 (3 on Linux) and `model/README.txt` has CRLF. With both, the fingerprint is the pinned one, on
  Node 20 to 26. Matching those bytes avoids publishing the 28 MiB container again and changing its pin.

## Plan
- `ui/vite.config.ts` sets the gzip OS byte to 10; `.gitattributes` checks the README out with CRLF.
- `freenet-publish.yml`: a `build` job (npm, no secrets) and a `publish` job (pinned fdev only, tags only).
- `ui/scripts/publish-freenet.sh`: checks the key's address against `RADICA_APP_PATH`, then publishes, 3 attempts.
- Nothing visible in the app: no `updates.ts` or guide entry. No user-generated content, so no moderation work.

## Tasks
- [x] [core] same `radica-filter` bytes on every system
- [x] [core] workflow and publish script
- [x] [test] script against a local hosted node: missing, wrong and broken key, publish, update, gateway down
- [x] [test] docs, `CHANGELOG.md`
- [ ] [test] first real run on a tag, once the secret is set

## Status
🟡 IN_PROGRESS: waits for the secret and the first tag.
