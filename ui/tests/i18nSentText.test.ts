// Run with: npm test
// TASK-143: with the interface in Italian, text that is sent or stored stays English, and media refusals are told apart
// by their `code`, not by a message that is now translated. (Loader hooks as in dmWakeup.test.ts.)
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { bytesToHex, encryptWithSymmetricKey, generateRoomKey } from "../src/crypto.ts";
import { encodeChatMediaToken, isRefusedMedia, prepareChatVideoNote, refusedMedia, summarizeChatMediaText } from "../src/chatMedia.ts";
import { initUiLang, setUiLang, t } from "../src/i18n.ts";
import { parseRoomInviteParams } from "../src/nativeRooms.ts";
import { notifLabel } from "../src/notifText.ts";
import { getSecretRoomId } from "../src/secretChat.ts";
import type { NotificationItem, PrivateRoom, UserIdentity } from "../src/types.ts";
import { prepareVideo } from "../src/video.ts";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@desert-ant-labs/moderator") return { url: "stub:model", shortCircuit: true };
    if (/\.(wasm|css)$|\?url$|\.wasm\?/.test(spec)) return { url: "stub:asset", shortCircuit: true };
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".")) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
  load(url, ctx, next) {
    if (url === "stub:asset") return { format: "module", source: "export default ''", shortCircuit: true };
    if (url === "stub:model") return { format: "module", source: "export const Moderator = { load: async () => ({ analyze: async () => ({}) }) };", shortCircuit: true };
    return next(url, ctx);
  },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel; // the client singleton would keep the test process open
const { FreenetClient } = await import("../src/freenet.ts");

const ME = "a".repeat(64);
const PEER = "b".repeat(64);
const ROOM = `${ME}:${PEER}`;
const HASH = "c".repeat(64);
const KEY = "d".repeat(64);
const PHOTO = encodeChatMediaToken({ kind: "img", mime: "image/png", hash: HASH, keyHex: KEY });
const VOICE = encodeChatMediaToken({ kind: "voice", mime: "audio/webm", hash: HASH, keyHex: KEY, durationSec: 42 });

test.beforeEach(() => initUiLang("it"));
test.after(() => setUiLang("en"));

test('"Following##state" shows "Following" in English and has its own translation', async () => {
  assert.equal(t("Following##state"), "Segui già");
  assert.notEqual(t("Following"), t("Following##state"));
  for (const lang of ["fr", "pt", "es", "de"]) {
    await setUiLang(lang);
    assert.ok(!t("Following##state").includes("##"), lang);
    assert.notEqual(t("Following##state"), "Following", lang);
  }
  await setUiLang("en");
  assert.equal(t("Following##state"), "Following");
  assert.equal(t("not in any catalogue {n}##verb", { n: 2 }), "not in any catalogue 2");
});

test("summarizeChatMediaText: translated on screen, English when asked", async () => {
  assert.equal(summarizeChatMediaText(PHOTO), "📷 Foto");
  assert.equal(summarizeChatMediaText(PHOTO, undefined, true), "📷 Photo");
  assert.equal(summarizeChatMediaText(VOICE, undefined, true), "🎙️ Voice message (0:42)");
  assert.notEqual(summarizeChatMediaText(VOICE), "🎙️ Voice message (0:42)");
  assert.equal(summarizeChatMediaText(`Photo\n${PHOTO}`), "📷 Photo", "a caption is the author's, never translated");
  for (const lang of ["fr", "pt", "es", "de"]) {
    await setUiLang(lang);
    assert.equal(summarizeChatMediaText(PHOTO, undefined, true), "📷 Photo", lang);
    assert.equal(summarizeChatMediaText(VOICE, undefined, true), "🎙️ Voice message (0:42)", lang);
    assert.notEqual(summarizeChatMediaText(VOICE), "🎙️ Voice message (0:42)", lang);
  }
});

/** The real client, no network: what it stores for me and what it appends to other people's inboxes. */
function client() {
  const c = new FreenetClient() as any;
  c.me = ME;
  c.identity = { pubkey: ME };
  const stored: NotificationItem[] = [];
  const sent: { text: string }[] = [];
  c.storeNotification = (_owner: string, n: NotificationItem) => void stored.push(n);
  c.logAppend = async (_log: string, body: any) => void (body.type === "notif" && sent.push(body.notif));
  return { c, stored, sent };
}

test("notifications are stored in English, and translated only when shown", async () => {
  for (const lang of ["it", "fr", "pt", "es", "de"]) {
    await setUiLang(lang);
    const { c, stored } = client();
    const chat = (id: string, text: string, room_id = ROOM) =>
      c.handlePeerEvent({ type: "chat", message: { id, sender: PEER, recipient: ME, room_id, text, timestamp: 5 } });
    chat("1", PHOTO);
    chat("2", "e2e:xyz");
    chat("3", "secret:v2:xyz", getSecretRoomId(ME, PEER));
    assert.deepEqual(stored.map((n) => n.text), ['sent you a message: "📷 Photo"', "sent you an encrypted direct message", "sent you a secret chat message"], lang);
    for (const n of stored) assert.notEqual(notifLabel(n.text), n.text, `${lang}: ${n.text}`);
  }
});

test("notifications sent to others stay English", async () => {
  for (const lang of ["it", "fr", "pt", "es", "de"]) {
    await setUiLang(lang);
    const { c, sent } = client();
    await c.notifyMentions(`hello @${PEER}`, "p1", ME);
    await c.toggleCommentLike({ pubkey: ME }, PEER, "p1", "c1", PEER, "Photo");
    assert.equal(sent.length, 2, lang);
    assert.match(sent[0].text, /^mentioned you: "hello /, lang);
    assert.equal(sent[1].text, 'liked your comment: "Photo"', lang);
  }
});

test("the stand-in for an unreadable room name: translated on screen, English in an invite link", async () => {
  const { c } = client();
  const me = { pubkey: ME, secretKey: new Uint8Array(32) } as unknown as UserIdentity;
  const key = generateRoomKey();
  const room = { id: "privroom_abcdef123", creator: ME, members: [ME], encrypted_keys: {}, name_encrypted: "x" } as unknown as PrivateRoom;
  for (const lang of ["it", "fr", "pt", "es", "de"]) {
    await setUiLang(lang);
    c.privateRooms.getPrivateRoomKey = async () => null;
    assert.equal(await c.getPrivateRoomDecryptedName(me, room), `${t("Private Room")} (abcdef)`, lang);
    assert.notEqual(t("Private Room"), "Private Room", lang);
    const name = await c.getPrivateRoomDecryptedName(me, room, true);
    assert.equal(name, "Private Room (abcdef)", lang);
    const link: string = c.getPrivateRoomInviteLink(room, key, name);
    assert.equal(parseRoomInviteParams(new URLSearchParams(link.split("#")[1]))!.name, "Private Room (abcdef)", lang);
    assert.equal(await c.getPrivateRoomDecryptedName(me, { ...room, river: {} }, true), "River archive (def123)", lang);
    // a name that can be read is the room's own: the same in both
    c.privateRooms.getPrivateRoomKey = async () => key;
    room.name_encrypted = await encryptWithSymmetricKey(key, "Private Room");
    assert.equal(await c.getPrivateRoomDecryptedName(me, room), "Private Room", lang);
  }
  assert.equal(bytesToHex(key).length, 64);
});

/** One second of silence: a file that opens and has no video track. */
function wav(): Blob {
  const rate = 8000;
  const v = new DataView(new ArrayBuffer(44 + rate));
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF"), v.setUint32(4, 36 + rate, true), ascii(8, "WAVEfmt "), v.setUint32(16, 16, true);
  v.setUint16(20, 1, true), v.setUint16(22, 1, true), v.setUint32(24, rate, true), v.setUint32(28, rate, true);
  v.setUint16(32, 1, true), v.setUint16(34, 8, true), ascii(36, "data"), v.setUint32(40, rate, true);
  return new Blob([v], { type: "video/mp4" }); // the declared type would let the raw fallback take it
}

test("refused media: the code decides, not the words", async () => {
  assert.equal(isRefusedMedia(refusedMedia("qualsiasi testo")), true);
  for (const e of [new Error("Video is over the limit, blocked by on-device moderation"), "refused", { code: "other" }, null, undefined]) assert.equal(isRefusedMedia(e), false);

  const scan = async () => assert.fail("nothing to scan");
  for (const lang of ["it", "fr", "pt", "es", "de", "en"]) {
    await setUiLang(lang);
    // no fallback to the raw file, in any language
    await assert.rejects(prepareChatVideoNote(wav(), { scan }), (e: Error) => isRefusedMedia(e) && e.message === t("No video track found in this clip."));
    await assert.rejects(prepareVideo(wav(), scan, 0.8), (e: Error) => isRefusedMedia(e) && e.message === t("No video track in this file."));
  }
  // a file that cannot be decoded is not refused: it reaches the fallback, which reports it unverified (not published)
  const { worst, bytes } = await prepareVideo(new Blob(["junk"], { type: "video/mp4" }), scan, 0.8);
  assert.equal(worst.unverified, true);
  assert.equal(bytes, undefined);
});
