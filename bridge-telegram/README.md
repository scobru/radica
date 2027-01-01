# Radica <-> Telegram bridge

A relay bot you run yourself. It copies text between one native Radica group (`privroom_…`) and one Telegram group,
both ways, with the sender's name. Stickers and photos from Telegram show in Radica as images, and images from Radica
arrive on Telegram as photos ([how](#stickers-and-photos)). It uses the Telegram Bot API with long polling: no webhook, no open port.

## Privacy warning

**A bridged group is no longer end-to-end encrypted beyond the bridge.** The bridge is a member of the group: it holds
the group key, reads every message in clear and posts it to the Telegram group, where **Telegram can read it**. This
includes the images members send in Radica: Telegram receives them in clear, unless you set `IMAGE_SCAN=0`. Radica
shows a "Bridged" badge and the bridge announces itself in the group when it joins. Only bridge groups whose members
accept this.

## Setup

1. **Bot.** In Telegram, talk to [@BotFather](https://t.me/BotFather): `/newbot`, then copy the token. The token is a
   password: keep it out of git and logs.
2. **Privacy mode off.** Still in @BotFather: `/setprivacy` -> your bot -> **Disable**. Then add the bot to the group
   (if it was already there, **remove it and add it again**, or the change does not apply). Making the bot a group
   admin also works, and is needed for [reactions](#reactions) from Telegram.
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
two. No attester setting (`RPC_URLS`, attester key) is needed; `OPENROUTER_API_KEY` only to
[moderate the Telegram group](#moderate-the-telegram-group).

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

## Stickers and photos

A sticker or a photo sent in the Telegram group shows as an image in the Radica group, with its caption. Nothing to turn on.
An image sent in the Radica group arrives on Telegram as a photo, with `Name: text` as its caption
([details](#images-from-radica-to-telegram)).

- An animated or video sticker shows its still preview, or its emoji when Telegram gives no preview.
- The bridge scores each image for explicit content on its own machine, with the model Radica runs at upload
  ([Moderator by Desert Ant Labs](https://desertant.com/models/moderator/)). No image is sent to a third party to be checked.
- A score of 0.8 or more, an image that cannot be read, or a scanner that does not load: the image is not shown. A line of text takes
  its place: `😀 (sticker)`, or `sent a photo (not shown)` after the caption.
- The image is encrypted with its own key before it is published on Freenet. Only the group can open it. When the message is
  deleted, the encrypted file may stay on nodes for a while, as with any chat attachment.
- An attachment tag typed by hand on Telegram or Matrix is relayed as plain text, so nobody can skip the check.

### Images from Radica to Telegram

- The bridge opens the image, turns a WebP or PNG into a JPEG (transparent parts become white) and makes the same check for
  explicit content on its own machine. Telegram gets exactly the picture that was checked.
- The line of text with `[media, open in Radica]` goes out instead when the image is flagged, damaged, moving or cannot be checked,
  when Telegram refuses it, or when the caption with the name is over 1024 characters.
- Only the first image of a message becomes a photo; the others stay `[media, open in Radica]` in the caption. What a Matrix
  bridge in the same group relays is always text.
- An image not yet on the bridge's Freenet node holds that group's messages to Telegram for about 60 seconds at most in any 10 minutes,
  then goes out as text. A photo whose sending fails 3 times goes out as text too.
- Deleting the message in Radica does not delete the photo on Telegram.

### What it needs

- **Memory:** about 290 MB more for the bridge, from the first image on. In one container with the attester, the attester's own scanner
  uses as much again.
- **Network:** at the first image the model is downloaded from `huggingface.co` into `DATA_DIR/models`. The library also sends licence
  requests, with a random install id, to `events.desertant.com`. The model has its own
  [licence](https://license.desertant.com/1.0).
- **System:** Linux x64 or arm64 (with `libcurl4`), or macOS arm64. The container from `attester/Dockerfile.caprover` has what it needs.
- The model is loaded once per start. If that fails, the log says so and images stay lines of text until you restart the bridge.

**Turn it off.** Set `IMAGE_SCAN=0` and restart: images become lines of text in both directions, and nothing is downloaded. In one container this turns off
the attester's image check too.

**Limits, from Telegram to Radica.**

- JPEG, WebP and PNG that do not move, up to 768 KB. For a photo the bridge takes the largest size Telegram offers under that.
- At most 10 new images a minute per group; the others become lines of text. A sticker already seen since the start does not count.
- A download or upload that fails is tried 3 times, then becomes a line of text. The messages after it in that group wait, usually for
  seconds. The first image may take up to 2 minutes longer, while the model loads.
- If the scanner crashes the bridge 3 times in a row, images become lines of text for 24 hours, in both directions. Text goes on.

**Updating.** Redeploy the bridge. If the group also has a Matrix bridge, update both: an older Matrix bridge still relays a tag
typed by hand as if it were a checked image.

## Reactions

Reactions pass both ways. Nothing to set, but **the bot must be a group admin**: Telegram tells only admins about reactions.
Without it, reactions from Radica still show on Telegram, and those from Telegram do not arrive.

- Radica shows each emoji with the number of people who chose it on Telegram. That emoji and its count go in the group's log, which
  **anyone who can read the log sees in clear**, without names or ids. The ids of who reacted are in `bridge.json`: private data, as above.
- On Telegram the bot reacts in its own name, for everybody in Radica. A bot can set **one reaction per message**, from Telegram's
  own list: it shows the most used one that is on the list. A few are swapped for a near one (😂 becomes 🤣, 😮 becomes 😱,
  ✅ becomes 👌, 🥳 becomes 🎉); an emoji with no equivalent is not sent.
- Only standard emoji: custom emoji are ignored. Joined emoji (families, flags, skin tones) stay whole, in messages too.
- Only messages the bridge carried, in either direction, and only reactions made after the updated bridge first started.
- At most 10 updates a minute per group in each direction; the rest follow in the next minutes. Messages always go first.

**Updating.** Redeploy the bridge. Then make the bot a group admin, if it is not one yet.

## Moderate the Telegram group

Optional, off by default. The bot reads the Telegram group's messages with an AI model, by the same rules as Radica's AI helper, The Gardener,
and deletes spam, scams, threats, illegal content and doxxing, on Telegram and in Radica.

**Turn it on.**

1. In Telegram, make the bot a group admin with the **Delete messages** right.
2. Set `TELEGRAM_MODERATION=1` and `OPENROUTER_API_KEY` (from [openrouter.ai](https://openrouter.ai)), then restart.
3. The bot says once in the group, before the first check, that an AI service reads the messages.

**What happens.** A message is relayed at once and checked later: when 10 are waiting in the group, or after 15 minutes. A flagged one is
checked a second time alone, and deleted only if both answers agree. The first time, the bot also posts a short warning, which names
nobody (a name can itself be the advert); after that it only deletes.
It **never bans or mutes**: that stays with the human admins.

**What the AI service reads.** The first 1000 characters of each new or edited message or caption, plus the web addresses
hidden behind its words (1500 characters in all), without the sender's name or id, sent to OpenRouter and the model it picks. Never sent: messages of admins, bots and channels, and account link codes.

**When it does nothing.** Without the admin right, or when the list of admins cannot be read, nothing is sent or deleted; the log says so once
and bridging goes on. The same when the model is down or the daily limit is reached: those messages are not checked later.

**Daily limit.** `TELEGRAM_MOD_DAILY_REQUESTS` is 10 by default (at least 2 are needed: a check and its second opinion). It is separate from The
Gardener's 40, but free models share one quota per account: [OpenRouter allows](https://openrouter.ai/docs/api-reference/limits.md) 50 requests a
day, or 1000 once you have bought at least 10 credits, and 20 a minute in both cases. One request checks up to 10 messages. A busy group needs
the 10 credits and a higher `TELEGRAM_MOD_DAILY_REQUESTS`.

**Limits.**

- Several people flooding with different texts can fill more than half of a check: that answer is then refused, and the messages are left to the
  human admins. Telegram's slow mode helps.
- One person flooding with different texts costs about 1.5 requests per text: 10 texts need 15 requests, more than the default day. The same
  text repeated counts once.
- Messages waiting when the bridge restarts are not checked; at most 200 wait.
- The AI service never sees images (the bridge [checks those itself](#stickers-and-photos)). In an album only the message with the caption is deleted.
- Messages sent as a channel are not checked. A message that is only a link command is not checked either;
  in any other text a link code is cut out before the text is sent to the model.

**Turn it off.** Unset `TELEGRAM_MODERATION` and restart, or take the bot's admin right away. Removing the bridge in Radica stops the relay, **not**
the moderation: also remove the pair from `TELEGRAM_ROOMS`.

`bridge.json` then also holds the Telegram ids of the people already warned: private data, as above.

## Settings

| Variable | Default | |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | required | from @BotFather |
| `TELEGRAM_ROOMS` | empty | `privroom_x=-100…` pairs |
| `TELEGRAM_MAX_PER_MIN` | 20 | Radica -> Telegram, per group |
| `RADICA_MAX_PER_MIN` | 20 | Telegram -> Radica, per group |
| `TELEGRAM_MODERATION` | off | `1` = [moderate the Telegram group](#moderate-the-telegram-group) |
| `OPENROUTER_API_KEY` | empty | needed by moderation; a password, keep it out of git |
| `TELEGRAM_MOD_DAILY_REQUESTS` | 10 | model requests per day, all groups together |
| `MOD_MODEL` | `openrouter/free` | model, shared with the attester |
| `IMAGE_SCAN` | on | `0` = [stickers and photos](#stickers-and-photos) become lines of text, both ways; shared with the attester |
| `MEDIA_WASM` | `ui/src/wasm/media.wasm` of this repository | contract the images are published with |
| `POLL_MS` | 5000 | long-poll duration |
| `DATA_DIR` | `/data` | key, state and the image model |
| `FREENET_WS`, `RADICA_APP` | local node, official app | as for the Matrix bridge |

## Limits (v1)

- Text and [reactions](#reactions) both ways, plus [stickers and photos](#stickers-and-photos) from Telegram and images from Radica. Videos, files, voice notes, edits and
  deletes are not bridged (what the bot removes when it [moderates](#moderate-the-telegram-group) also goes in Radica). Any other Radica
  attachment shows on Telegram as `[media, open in Radica]`. No channels, no River rooms.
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
