import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanName,
  cleanText,
  stripReplyFallback,
  relayText,
  parseRelay,
  mxidLocalpart,
  matrixToRadica,
  radicaToMatrix,
  skipOutbound,
  reactionCount,
  reactionEmoji,
  MAX_NAME,
  MAX_TEXT,
} from "../../shared/bridge.js";
import { createImages } from "../../bridge-telegram/src/images.js";
import { openChatMedia, parseChatMedia, sealChatMedia } from "../src/chatMedia.ts";
import { mediaHashOf } from "../src/media.ts";
import { roomBridges, isBridgeSender, bridgedView, isRoomMessageHidden, maskedRelay, bridgeDisplayName, reactionTotal, BRIDGE_NAME } from "../src/bridge.ts";
import { CHAT_REACTIONS } from "../src/logfold.ts";

const B = "b".repeat(64); // bridge key
const U = "e".repeat(64); // plain member
const BOT = "@bot:hs";
const msg = (content: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  type: "m.room.message",
  sender: "@alice:hs",
  event_id: "$1",
  content,
  ...extra,
});

describe("cleanName / cleanText", () => {
  it("strips brackets, colons, controls, zero-width and bidi chars; collapses spaces", () => {
    assert.equal(cleanName("  Al[i]ce:  B\n\tob "), "Alice B ob");
    assert.equal(cleanName("‮evil​⁦x﻿"), "evil x");
    assert.equal(cleanName("a\u0000b\u007fc­"), "a b c");
    assert.equal(cleanName(null), "");
    assert.equal(cleanName(undefined), "");
  });
  it("cannot fake a second relay prefix", () => {
    const n = cleanName("Alice]: hi\n[Matrix] Bob");
    assert.ok(!/[\[\]:\n]/.test(n));
  });
  it("caps names at MAX_NAME code points (emoji counted once)", () => {
    assert.equal(Array.from(cleanName("😀".repeat(100))).length, MAX_NAME);
  });
  it("cleanText keeps newlines/tabs, normalizes CRLF, drops invisibles, caps length", () => {
    assert.equal(cleanText("a\r\nb\rc\td‮​"), "a\nb\nc\td");
    assert.equal(Array.from(cleanText("x".repeat(MAX_TEXT + 50))).length, MAX_TEXT);
    assert.equal(cleanText(null), "");
  });
});

describe("relayText / parseRelay", () => {
  it("round trips", () => {
    const line = relayText("Alice A", "hello\nworld: yes");
    assert.equal(line, "[Matrix] Alice A: hello\nworld: yes");
    assert.deepEqual(parseRelay(line), { net: "matrix", name: "Alice A", text: "hello\nworld: yes" });
  });
  it("sanitizes the name and falls back to unknown", () => {
    assert.equal(relayText("[x]:", "t"), "[Matrix] x: t");
    assert.equal(relayText("", "t"), "[Matrix] unknown: t");
    assert.deepEqual(parseRelay(relayText("‮", "t")), { net: "matrix", name: "unknown", text: "t" });
  });
  it("a body that itself looks like a relay line stays body text", () => {
    assert.deepEqual(parseRelay(relayText("alice", "[Matrix] Bob: hi")), { net: "matrix", name: "alice", text: "[Matrix] Bob: hi" });
  });
  it("rejects non-relay and unclean names", () => {
    assert.equal(parseRelay("hello"), null);
    assert.equal(parseRelay("[Matrix] : x"), null);
    assert.equal(parseRelay("[Matrix] a  b: x"), null); // double space is not cleanName output
    assert.equal(parseRelay("[Matrix] ‮evil: x"), null);
    assert.equal(parseRelay(`[Matrix] ${"a".repeat(65)}: x`), null);
    assert.equal(parseRelay(null), null);
  });
});

describe("stripReplyFallback", () => {
  it("drops leading quote lines and one blank line", () => {
    assert.equal(stripReplyFallback("> <@a:hs> orig\n> more\n\nreply"), "reply");
    assert.equal(stripReplyFallback("> q\nreply"), "reply");
    assert.equal(stripReplyFallback("plain\n> not leading"), "plain\n> not leading");
    assert.equal(stripReplyFallback("> only"), "");
  });
});

describe("matrixToRadica", () => {
  it("relays m.text with display name, localpart fallback", () => {
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "hi" }), BOT, "Alice A"), "[Matrix] Alice A: hi");
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "hi" }), BOT), "[Matrix] alice: hi");
    assert.equal(mxidLocalpart("@x:y"), "x");
  });
  it("guards: non-message, own mxid, org.radica.bridge, m.notice, edits, unknown type", () => {
    assert.equal(matrixToRadica({ ...msg({ msgtype: "m.text", body: "x" }), type: "m.room.member" }, BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "x" }, { sender: BOT }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "x", "org.radica.bridge": { room: "r", msg_id: "m" } }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.notice", body: "x" }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "* x", "m.relates_to": { rel_type: "m.replace", event_id: "$0" } }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "* x", "m.new_content": { body: "x" } }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.location", body: "geo" }), BOT), null);
    assert.equal(matrixToRadica(null as any, BOT), null);
  });
  it("drops redacted/empty events", () => {
    assert.equal(matrixToRadica(msg({}), BOT), null);
    assert.equal(matrixToRadica({ type: "m.room.message", sender: "@a:hs" } as any, BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "   " }), BOT), null);
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "> quote only\n\n" }), BOT), null);
  });
  it("strips the reply fallback", () => {
    assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: "> <@b:hs> q\n\nanswer" }), BOT), "[Matrix] alice: answer");
  });
  it("media becomes a placeholder, emote gets a star", () => {
    for (const [t, k] of [["m.image", "an image"], ["m.file", "a file"], ["m.video", "a video"], ["m.audio", "an audio"]]) {
      assert.equal(matrixToRadica(msg({ msgtype: t, body: "x.png", url: "mxc://a/b" }), BOT), `[Matrix] alice: sent ${k} (not bridged)`);
    }
    assert.equal(matrixToRadica(msg({ msgtype: "m.emote", body: "waves" }), BOT), "[Matrix] alice: * waves");
  });
  it("a spoofing display name cannot inject a second prefix", () => {
    const line = matrixToRadica(msg({ msgtype: "m.text", body: "hi" }), BOT, "Bob: x\n[Matrix] Eve")!;
    assert.equal(parseRelay(line)?.text, "hi");
  });
});

describe("radicaToMatrix", () => {
  it("shape, txnId = msg id, bridge marker", () => {
    assert.deepEqual(radicaToMatrix({ id: "m1", sender: U, text: "hello" }, "Ann", "privroom_x"), {
      txnId: "m1",
      content: { msgtype: "m.text", body: "Ann: hello", "org.radica.bridge": { room: "privroom_x", msg_id: "m1" } },
    });
  });
  it("name falls back to 8 hex of the key, then unknown; name is sanitized", () => {
    assert.equal(radicaToMatrix({ id: "m", sender: U, text: "t" }, "", "r")!.content.body, "eeeeeeee: t");
    assert.equal(radicaToMatrix({ id: "m", sender: U, text: "t" }, "[:]", "r")!.content.body, "eeeeeeee: t");
    assert.equal(radicaToMatrix({ id: "m", text: "t" } as any, "", "r")!.content.body, "unknown: t");
    assert.equal(radicaToMatrix({ id: "m", sender: U, text: "t" }, "A‮B", "r")!.content.body, "A B: t");
  });
  it("media tags become a link hint; empty or id-less messages are null", () => {
    assert.equal(radicaToMatrix({ id: "m", sender: U, text: "look [radica-cm1:abc] [RADICA-CM1:x]" }, "A", "r")!.content.body, "A: look [media, open in Radica] [media, open in Radica]");
    assert.equal(radicaToMatrix({ id: "m", sender: U, text: "  ​ " }, "A", "r"), null);
    assert.equal(radicaToMatrix({ id: "", sender: U, text: "x" }, "A", "r"), null);
    assert.equal(radicaToMatrix(null as any, "A", "r"), null);
  });
  it("a relayed Matrix message is guarded on the way back (loop)", () => {
    const req = radicaToMatrix({ id: "m", sender: U, text: "x" }, "A", "r")!;
    assert.equal(matrixToRadica({ type: "m.room.message", sender: "@other:hs", content: req.content }, BOT), null);
  });
});

describe("skipOutbound", () => {
  it("matches bridge senders case-insensitively", () => {
    assert.equal(skipOutbound(B, { [B]: "x" }), true);
    assert.equal(skipOutbound(B.toUpperCase(), { [B]: "x" }), true);
    assert.equal(skipOutbound(B, { [B.toUpperCase()]: "x" }), true);
    assert.equal(skipOutbound(U, { [B]: "x" }), false);
    assert.equal(skipOutbound(B, undefined), false);
    assert.equal(skipOutbound(undefined as any, { [B]: "x" }), false);
  });
});

describe("ui/src/bridge.ts", () => {
  const room = { bridges: { [B]: "k" } };
  const line = "[Matrix] Alice: hi";
  it("roomBridges / isBridgeSender", () => {
    assert.deepEqual(roomBridges(room), [B]);
    assert.deepEqual(roomBridges(null), []);
    assert.deepEqual(roomBridges({}), []);
    assert.equal(isBridgeSender(room, B), true);
    assert.equal(isBridgeSender(room, U), false);
    assert.equal(isBridgeSender(undefined, B), false);
  });
  it("bridgeDisplayName: BRIDGE_NAME for a bridge key (any case), fallback otherwise", () => {
    assert.equal(BRIDGE_NAME, "Bridge");
    assert.equal(bridgeDisplayName(room, B, "@persona"), BRIDGE_NAME);
    assert.equal(bridgeDisplayName(room, B.toUpperCase(), "@persona"), BRIDGE_NAME);
    assert.equal(bridgeDisplayName({ bridges: { [B.toUpperCase()]: "k" } }, B, "@persona"), BRIDGE_NAME);
    assert.equal(bridgeDisplayName(room, U, "Eve"), "Eve");
    assert.equal(bridgeDisplayName(null, B, "@persona"), "@persona");
    assert.equal(bridgeDisplayName(undefined, B, "@persona"), "@persona");
    assert.equal(bridgeDisplayName({}, B, "@persona"), "@persona");
  });
  it("bridgedView only for bridge senders", () => {
    assert.deepEqual(bridgedView({ sender: B, text: line }, room), { net: "matrix", name: "Alice", text: "hi" });
    assert.equal(bridgedView({ sender: U, text: line }, room), null, "spoofed relay line from a member");
    assert.equal(bridgedView({ sender: B, text: line }, {}), null);
    assert.equal(bridgedView({ sender: B, text: "announcement" }, room), null);
  });

  it("maskedRelay masks name and text only when a mask is given, null for members", () => {
    const up = (t: string) => t.toUpperCase();
    assert.deepEqual(maskedRelay({ sender: B, text: line }, room, up), { net: "matrix", name: "ALICE", text: "HI" });
    assert.deepEqual(maskedRelay({ sender: B, text: line }, room, null), { net: "matrix", name: "Alice", text: "hi" });
    assert.deepEqual(maskedRelay({ sender: B, text: line }, room), { net: "matrix", name: "Alice", text: "hi" });
    assert.equal(maskedRelay({ sender: U, text: line }, room, up), null, "spoofed relay line from a member");
  });

  const policy = (hidden: string[] = [], reported: string[] = []) => ({
    isAuthorHidden: (pk: string) => hidden.includes(pk),
    isTargetReported: (t: string) => reported.includes(t),
  });
  const m = { id: "m1", sender: B };
  it("isRoomMessageHidden", () => {
    assert.equal(isRoomMessageHidden(m, room, { policy: policy() }), false, "clean");
    assert.equal(isRoomMessageHidden(m, room, { policy: policy([B]) }), true, "hidden author");
    assert.equal(isRoomMessageHidden(m, room, { policy: policy([], [`${B}:m1`]) }), true, "reported");
    assert.equal(isRoomMessageHidden(m, room, { policy: policy([], [`${B}:m2`]) }), false, "other message reported");
    assert.equal(isRoomMessageHidden(m, room, { policy: policy(), held: new Set([`${B}:m1`]) }), true, "AI held");
    assert.equal(
      isRoomMessageHidden(m, room, { policy: policy([B], [`${B}:m1`]), held: new Set([`${B}:m1`]), me: B }),
      false,
      "author sees own",
    );
    assert.equal(isRoomMessageHidden({ id: "m1", sender: U }, null, { policy: policy([U]), me: null }), true);
  });
});

describe("Telegram relay lines (TASK-071)", () => {
  const room = { bridges: { [B]: "k" } };
  const line = relayText("Tom T", "ciao: a\nb", "[Telegram]");
  const view = { net: "telegram", name: "Tom T", text: "ciao: a\nb" };
  it("tag and parse; [Matrix] stays the default", () => {
    assert.equal(line, "[Telegram] Tom T: ciao: a\nb");
    assert.deepEqual(parseRelay(line), view);
    assert.equal(relayText("a", "t"), "[Matrix] a: t");
    assert.deepEqual(parseRelay("[Matrix] a: [Telegram] b: x"), { net: "matrix", name: "a", text: "[Telegram] b: x" });
  });
  it("rejects other tags, unclean names; a name cannot inject a prefix", () => {
    for (const bad of ["[telegram] a: x", "[Signal] a: x", " [Telegram] a: x", "[Telegram] : x", "[Telegram] a  b: x", "[Telegram] \u202eevil: x"]) {
      assert.equal(parseRelay(bad), null, bad);
    }
    assert.equal(parseRelay(relayText("Bob: x\n[Matrix] Eve", "hi", "[Telegram]"))?.text, "hi");
  });
  it("only a bridge of the room is parsed: a member cannot spoof it", () => {
    assert.deepEqual(bridgedView({ sender: B, text: line }, room), view);
    assert.equal(bridgedView({ sender: U, text: line }, room), null);
    assert.equal(maskedRelay({ sender: U, text: line }, room), null);
    assert.equal(bridgedView({ sender: B, text: line }, {}), null);
  });
  it("mask and hide apply to Telegram lines", () => {
    assert.deepEqual(maskedRelay({ sender: B, text: line }, room, (t) => t.toUpperCase()), { net: "telegram", name: "TOM T", text: "CIAO: A\nB" });
    assert.deepEqual(maskedRelay({ sender: B, text: line }, room), view);
    const m = { id: "t1", sender: B };
    const none = { isAuthorHidden: () => false, isTargetReported: () => false };
    assert.equal(isRoomMessageHidden(m, room, { policy: none }), false);
    assert.equal(isRoomMessageHidden(m, room, { policy: { ...none, isAuthorHidden: (pk: string) => pk === B } }), true, "Hide bridge");
    assert.equal(isRoomMessageHidden(m, room, { policy: { ...none, isTargetReported: (t: string) => t === `${B}:t1` } }), true, "Report");
    assert.equal(isRoomMessageHidden(m, room, { policy: none, held: new Set([`${B}:t1`]) }), true, "AI held");
  });
});

describe("Telegram pictures (TASK-168)", () => {
  const TAG = `[radica-cm1:img:image/jpeg:${"a".repeat(64)}:${"c".repeat(64)}:9x9]`;
  it("a tag typed by hand is never an attachment, however it is hidden", () => {
    const inner = TAG.slice("[radica-".length);
    const typed = [TAG, TAG.toUpperCase(), `[radica-\u200b${inner}`, `\u202e[ra\u00addica-${inner}`, `[radica-${TAG}${inner}`, `[${TAG}`, `${TAG}${TAG}`, `a\n${TAG}`];
    for (const net of ["[Matrix]", "[Telegram]"]) {
      for (const text of typed) {
        const line = relayText("Eve", text, net);
        assert.doesNotMatch(line, /\[radica-cm1:/i, line);
        assert.deepEqual(parseChatMedia(line).items, [], line);
      }
    }
    assert.deepEqual(parseChatMedia(matrixToRadica(msg({ msgtype: "m.text", body: TAG }), BOT)!).items, []);
    assert.equal(relayText("Eve", "[radica] [x] radica-cm1:"), "[Matrix] Eve: [radica] [x] radica-cm1:", "other text is untouched");
  });
  it("what the bridge seals opens in the client, under the relay line, with the caption apart", async () => {
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, ...Array.from({ length: 5000 }, (_, i) => i % 251)]);
    let sealed = new Uint8Array();
    const images = createImages({ fetchFile: async () => bytes, loadScan: async () => async () => 0 });
    const tag = await images.make({ id: "f", uid: "u", w: 640.4, h: 99999 }, async (b: Uint8Array) => mediaHashOf((sealed = Uint8Array.from(b))));
    for (const [line, caption] of [[relayText("Bob", "", "[Telegram]") + tag, ""], [`${relayText("Bob", "look", "[Telegram]")}\n${tag}`, "look"]]) {
      const view = bridgedView({ sender: B, text: line }, { bridges: { [B]: "k" } })!;
      assert.equal(view.name, "Bob");
      const media = parseChatMedia(view.text);
      assert.equal(media.caption, caption);
      assert.equal(media.items.length, 1);
      const [item] = media.items;
      assert.deepEqual([item.kind, item.mime, item.width, item.height], ["img", "image/jpeg", 640, 9999]);
      assert.deepEqual(await openChatMedia(sealed, item.hash, item.keyHex), bytes);
    }
  });
});

describe("Radica images to Telegram (TASK-169)", () => {
  it("what the client seals, the bridge finds, opens and scans", async () => {
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, ...Array.from({ length: 5000 }, (_, i) => i % 251)]);
    const { sealed, hash, keyHex } = await sealChatMedia(bytes);
    const scanned: Uint8Array[] = [];
    const images = createImages({ fetchFile: async () => null, loadScan: async () => async (b: Uint8Array) => { scanned.push(b); return 0; } });
    const tag = images.find(`look\n[radica-cm1:img:image/webp:${hash}:${keyHex}:9x9]`)!;
    assert.equal(tag.rest, "look\n ");
    const out = await images.open(tag, async (h: string) => (h === hash ? sealed : null));
    assert.deepEqual(Uint8Array.from(out as Uint8Array), bytes);
    assert.equal(scanned[0], out, "the bytes scanned are the bytes sent");
  });
});

describe("Emoji and reactions (TASK-176)", () => {
  const ZWJ = "\u200d";
  const family = `👨${ZWJ}👩${ZWJ}👧`;
  const joined = [family, `🏳\ufe0f${ZWJ}🌈`, `❤\ufe0f${ZWJ}🔥`, `👩🏽${ZWJ}💻`, `👨${ZWJ}👩${ZWJ}👧${ZWJ}👦`];

  it("the 16 of the picker keep their spelling, with or without U+FE0F", () => {
    for (const e of CHAT_REACTIONS) {
      assert.equal(reactionEmoji(e), e);
      assert.equal(reactionEmoji(e.replaceAll("\ufe0f", "")), e);
      assert.equal(reactionEmoji(`${e.replaceAll("\ufe0f", "")}\ufe0f`), e);
    }
  });
  it("joined, toned, flag and keycap emoji are one; the result is stable", () => {
    for (const e of [...joined, "👍🏽", "🇮🇹", "🏴\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}", "1\ufe0f\u20e3", "#\u20e3"]) {
      const c = reactionEmoji(e);
      assert.ok(c, e);
      assert.equal(reactionEmoji(c), c);
      assert.equal(reactionEmoji(e.replaceAll("\ufe0f", "")), c, e);
    }
    assert.equal(reactionEmoji("#\u20e3"), "#\ufe0f\u20e3");
  });
  it("text, two emoji, pieces, custom keys and non-strings are refused", () => {
    const bad = ["", "a", "1", "ok", ":+1:", "👍👍", "👍 ", " 👍", "👍a", "🇮", "🇮🇹🇫🇷", ZWJ, `👍${ZWJ}`, `${ZWJ}👍`, "🏽", "\ufe0f", "\u20e3", "mxc://hs/abc", "<b>", "__proto__",
      Array(5).fill("👩").join(ZWJ), "🏴\u{e0068}\u{e0069}\u{e007f}", "👍\n", "👍\u202e", null, undefined, 1, {}, ["👍"]];
    for (const b of bad) assert.equal(reactionEmoji(b), "", JSON.stringify(b));
  });
  it("U+200D stays inside an emoji only, in both directions", () => {
    for (const e of joined) {
      assert.equal(cleanText(`a ${e}b${e}`), `a ${e}b${e}`);
      assert.equal(matrixToRadica(msg({ msgtype: "m.text", body: e }), BOT, "Al"), `[Matrix] Al: ${e}`);
      assert.equal(radicaToMatrix({ id: "m", sender: U, text: e }, "Al", "r")!.content.body, `Al: ${e}`);
    }
    for (const [dirty, clean] of [[`a${ZWJ}b`, "ab"], [`${ZWJ}👩${ZWJ}`, "👩"], [`👩${ZWJ}${ZWJ}👧`, "👩👧"], [`👩${ZWJ}a`, "👩a"], [`1${ZWJ}👩`, "1👩"], [`👩\u200b${ZWJ}👧`, "👩👧"]]) {
      assert.equal(cleanText(dirty), clean, JSON.stringify(dirty));
    }
    assert.equal(cleanName(`a${ZWJ}b`), "a b");
    assert.equal(cleanText("x".repeat(MAX_TEXT - 2) + family).endsWith(ZWJ), false, "cut inside an emoji");
  });
  it("a Matrix sticker is its text; redacted, own and marked ones are dropped", () => {
    const sticker = (content: object, extra = {}) => matrixToRadica(msg(content as Record<string, unknown>, { type: "m.sticker", ...extra }), BOT, "Al");
    assert.equal(sticker({ body: "wave", url: "mxc://hs/1" }), "[Matrix] Al: wave (sticker)");
    for (const body of [undefined, "", "  ", 5]) assert.equal(sticker({ body, url: "mxc://hs/1" }), "[Matrix] Al: (sticker)");
    for (const c of [{}, { body: "wave" }, { url: "" }, { url: 5 }, { url: "mxc://hs/1", "org.radica.bridge": {} }]) assert.equal(sticker(c), null, JSON.stringify(c));
    assert.equal(sticker({ url: "mxc://hs/1" }, { sender: BOT }), null);
  });
  it("only a bridge of the room counts for more than one", () => {
    for (const n of [1, 3, 9999]) assert.equal(reactionCount(n), n);
    for (const n of [0, -1, 1.5, 10_000, NaN, Infinity, "3", null, undefined, {}]) assert.equal(reactionCount(n), 1);
    const room = { bridges: { [B]: "k" } };
    assert.equal(reactionTotal([B, U], { [B]: 3, [U]: 50 }, room), 4);
    assert.equal(reactionTotal([B, U], { [B]: 3 }, {}), 2, "a removed bridge is one again");
    assert.equal(reactionTotal([B, U], undefined, room), 2);
    assert.equal(reactionTotal([B], { [B]: 1e9 }, room), 1);
  });
});
