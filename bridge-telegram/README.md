# Radica <-> Telegram bridge

A relay bot you run yourself. It copies text between one native Radica group (`privroom_…`) and one Telegram group,
both ways, with the sender's name. It uses the Telegram Bot API with long polling: no webhook, no open port.

## Privacy warning

**A bridged group is no longer end-to-end encrypted beyond the bridge.** The bridge is a member of the group: it holds
the group key, reads every message in clear and posts it to the Telegram group, where **Telegram can read it**. Radica
shows a "Bridged" badge and the bridge announces itself in the group when it joins. Only bridge groups whose members
accept this.

## Setup

1. **Bot.** In Telegram, talk to [@BotFather](https://t.me/BotFather): `/newbot`, then copy the token. The token is a
   password: keep it out of git and logs.
2. **Privacy mode off.** Still in @BotFather: `/setprivacy` -> your bot -> **Disable**. Then add the bot to the group
   (if it was already there, **remove it and add it again**, or the change does not apply). Making the bot a group
   admin also works.
3. **Chat id.** Send a message in the group, then, before starting the bridge, open
   `https://api.telegram.org/bot<token>/getUpdates` and read `message.chat.id` (a negative number, supergroups start
   with `-100`). That URL contains your token: do not share it or the page.
4. **Run** your own bridge, no attester needed: see [Run your own bridge](#run-your-own-bridge-without-the-attester)
   below. The log prints `Radica bridge key (…): <64 hex chars>`. It is public; give it to the group owner.
5. **Add the bridge in Radica.** The group owner or a moderator opens the group -> **Info** -> **Add bridge** and pastes
   the key. Copy the **Group ID** from the same page.
6. **Map the group.** Set the pair and restart:
   ```
   TELEGRAM_ROOMS=privroom_xxxx=-1001234567890
   ```
   Several groups: comma separated, one Telegram group per Radica group. A bad pair is ignored with a warning.

Both are needed (two-party consent): the Radica group must have added this key **and** the operator must list the pair.
Nothing from before the bridge started is copied.

**Stop bridging:** in Radica, press **Remove** on the bridge's member tile, or remove the pair from `TELEGRAM_ROOMS`.

Need the chat id once the bridge already runs? Stop it first, send a message, then open the URL of step 3.

## Run your own bridge, without the attester

**CapRover.**

1. Apps -> create an app (e.g. `radica-bridge`), tick **Has Persistent Data**.
2. App Configs -> **Persistent Directories**: `/data` (bridge key and state) and `/root/.local/share/freenet` (node).
3. **Environmental Variables**: `RADICA_SERVICES=telegram`, `TELEGRAM_BOT_TOKEN`. Save.
4. Deployment: deploy this repository (GitHub repo + branch `master`, or `caprover deploy`). No port to expose.
5. App -> Deployment -> View app logs shows `services: freenet telegram`, then
   `[telegram] … Radica bridge key (…): <64 hex>`. The secret half is `/data/telegram/bridge.key`.
6. In Radica: group -> **Info** -> **Add bridge**, paste the key, copy the **Group ID**.
7. Add `TELEGRAM_ROOMS=privroom_x=-100…` to the variables and save (the app restarts).

**Plain Docker (one container: Freenet node + bridge, no attester).** From the repository root (on Windows, clone with
`git clone -c core.autocrlf=false` so the start script keeps Unix line endings):

1. Put the settings in a file outside git, e.g. `bridge.env`:
   ```
   RADICA_SERVICES=telegram
   TELEGRAM_BOT_TOKEN=…
   ```
2. Build and run. The `/data` volume holds the bridge key: **never delete it**, or the bridge gets a new key and must
   be added to every group again.
   ```bash
   docker build -f attester/Dockerfile.caprover -t radica-bridge .
   docker run -d --name radica-bridge --restart unless-stopped --env-file bridge.env \
     -v radica-data:/data -v freenet-data:/root/.local/share/freenet -v freenet-config:/root/.config/freenet radica-bridge
   ```
3. Read the bridge key: `docker logs -f radica-bridge`, line `[telegram] … Radica bridge key (…): <64 hex>`. The secret
   half is `/data/telegram/bridge.key`; back it up with
   `docker cp radica-bridge:/data/telegram/bridge.key .` and keep that copy private.
4. In Radica: group -> **Info** -> **Add bridge**, paste the key, copy the **Group ID**.
5. Add the room pair to `bridge.env`, then recreate the container (`docker rm -f radica-bridge` and the `docker run`
   above; `docker restart` does not reread the file).

Both bridges in one container: `RADICA_SERVICES=bridge,telegram` with both sets of variables. Run one container, not
two. No attester setting (`RPC_URLS`, `OPENROUTER_API_KEY`, attester key) is needed.

A crash restarts only the bridge. Already running the attester app? Just set `TELEGRAM_BOT_TOKEN` there (leave
`RADICA_SERVICES` unset): data goes to `/data/telegram`.

Without Docker (Node 22+, a local Freenet node): `cd attester && npm ci && cd ..`, then
`DATA_DIR=./bridge-telegram/data TELEGRAM_BOT_TOKEN=… node bridge-telegram/src/main.js`.

[Matrix bridge](../bridge-matrix/README.md).

## Link your account

A member can tie their Telegram account to their Radica account: their lines then show in Radica with their Radica name and
picture, always marked "via Telegram".

1. In Radica: group -> **Info** -> **Linked accounts** -> **Link**. Radica shows a line, `radica-link <code>`, valid 10 minutes.
2. Paste it, as a new message, in this group's Telegram group, from the account to link. The bridge does not relay it, works out the
   link and answers in the Telegram group. A code works once: copying it afterwards does nothing.
3. To undo: **Unlink** in Radica, or send `radica-unlink` from the linked account in the Telegram group (this ends that account's links in
   every group of this bridge).

- The code is refused, and a new one is needed, when it is late, when it comes from a bot, a channel or an anonymous admin, or when
  the bridge may have missed messages after it was made.
- Any line containing `radica-link` or `radica-unlink` is never relayed, in either direction.
- That a member is linked is visible to whoever can read the group's log. The Telegram id is never in it; the username
  only when the member chose to show it on their badge.
- One link per account: linking it to another Radica account ends the first link.
- Badges count only for the bridge keys pinned in Radica (`BRIDGE_ISSUERS` in `shared/protocol.js`); with your own bridge, linking
  works and the badge choice is hidden.

**What the operator holds.** `bridge.json`, next to `bridge.key`, stores the Telegram ids and usernames of linked people, codes waiting to be matched and
the codes already used. It is private data: never share it. Back it up together with `bridge.key`: without it people must link
again, and the bridge can no longer revoke the badges it signed.

**Updating.** An older bridge relays the code in clear, so Radica shows the Link button only once the bridge announces support.
Redeploy the bridge to turn it on; nothing to configure. If you go back to an older version, it drops the links from `bridge.json`.

## Settings

| Variable | Default | |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | required | from @BotFather |
| `TELEGRAM_ROOMS` | empty | `privroom_x=-100…` pairs |
| `TELEGRAM_MAX_PER_MIN` | 20 | Radica -> Telegram, per group |
| `RADICA_MAX_PER_MIN` | 20 | Telegram -> Radica, per group |
| `POLL_MS` | 5000 | long-poll duration |
| `DATA_DIR` | `/data` | key and state |
| `FREENET_WS`, `RADICA_APP` | local node, official app | as for the Matrix bridge |

## Limits (v1)

- Text only. Media, captions, edits and deletes are not bridged either way (a Radica attachment shows as
  `[media, open in Radica]`). No channels, no River rooms.
- Telegram messages appear as `[Telegram] Name: text`, posted by the bridge member: Radica readers can Report a
  message or Hide the bridge, not single Telegram senders. Older Radica versions show the line as is, labelled Matrix.
- If Telegram accepts a message but the answer is lost, or the process dies before saving, it is posted twice.
- A message Telegram refuses as a bad request (for example the bot has no right to write) is skipped, not retried.
- A group upgraded to a supergroup changes id: the bridge stops and logs the new one.
- A group bridged to both Matrix and Telegram relays between them, as `name (Matrix): text`. Update both bridges.
  - Do not also link that Matrix room and Telegram group with another bridge: messages appear twice (an echo guard stops
    the loop).
  - A line containing `(Matrix): ` or `(Telegram): ` is not passed to the other network.
  - Deleting on one network removes the Radica copy, not the copy on the other network.
- One bot token per running bridge: a second poller or a webhook gives error 409.

## Development

```bash
cd attester && npm ci && cd ../bridge-telegram && npm test
```

No dependencies of its own: it reuses `bridge-matrix/src/`, `attester/` and `shared/`.
