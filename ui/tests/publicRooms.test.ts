// TASK-156: the Rooms page lists a room only when the person who made it shared its invite.
import test from "node:test";
import assert from "node:assert/strict";
import { encryptWithSymmetricKey, generateRoomKey } from "../src/crypto.ts";
import { foldCommunities, type LogEntry } from "../src/logfold.ts";
import { buildPrivateRoomInviteLink, createNativeRoomDescriptor, roomInvitesIn } from "../src/nativeRooms.ts";
import { collectRoomShares, foldPublicRoom, isRoomControlEntry, listPublicRooms, openRoomName, roomsToRead, type RoomShare, type RoomShareSources } from "../src/publicRooms.ts";
import type { Post } from "../src/types.ts";
import { person } from "./legacyFixtures.ts";

const alice = person(1);
const mallory = person(2);
const ID = "privroom_a1";
let n = 0;
const entry = (author: string, body: object, ts = 100): LogEntry => ({ author, id: `e${++n}`, ts, body: JSON.stringify(body), sig: "", v: 2 });
const post = (author: string, caption: string, id = "p1", ts = 1): Post => ({ id, author, caption, category: "thought", timestamp: ts, sig: "", likes: {}, comments: {} });
const openPolicy: RoomShareSources["policy"] = {
  me: "",
  isAuthorHidden: () => false,
  isTargetReported: () => false,
  isPostHidden: () => null,
  hiddenCommunities: new Map(),
};
const collect = (s: Partial<RoomShareSources>) => collectRoomShares({ posts: [], captionOf: (p) => p.caption, bios: [], communities: [], policy: openPolicy, ...s });

const { room, roomKey } = await createNativeRoomDescriptor(alice, "Garden talk", ID, alice.pubkey, { is_channel: true });
const link = buildPrivateRoomInviteLink(room, roomKey, "Fake name");
const made = entry(alice.pubkey, { type: "private_room", room });

test("roomInvitesIn: native links only, as fragments, without trailing punctuation", () => {
  const [i, ...rest] = roomInvitesIn(`Come (${link}). Old: #river_invite=abc&join_room=${ID}&key=${"a".repeat(64)} https://x.y/#join_room=r&key=short`);
  assert.equal(rest.length, 0);
  assert.equal(i.roomId, ID);
  assert.ok(i.link.startsWith("#join_room="));
  const start = Date.now();
  roomInvitesIn("https://" + "#".repeat(200_000) + "join_room=");
  roomInvitesIn("#join_room=".repeat(20_000));
  assert.ok(Date.now() - start < 1_000);
});

test("a creator's post lists the room under its real name; someone else's post does not", async () => {
  const verdicts = new Map([[ID, foldPublicRoom([made], ID)]]);
  const shares = collect({ posts: [post(alice.pubkey, link), post(alice.pubkey, link, "p2", 2), post(mallory.pubkey, link, "p3", 3)] });
  assert.deepEqual(shares.map((s) => s.sourceId), ["p2", "p1"]);
  const [card, ...rest] = await listPublicRooms(shares, verdicts);
  assert.equal(rest.length, 0);
  assert.equal(card.name, "Garden talk");
  assert.equal(card.is_channel, true);
  assert.equal(card.share.sourceId, "p2");
  // a link that names its poster as creator is still not the creator
  const forged = collect({ posts: [post(mallory.pubkey, link.replace(alice.pubkey, mallory.pubkey))] });
  assert.equal(forged.length, 1);
  assert.deepEqual(await listPublicRooms(forged, verdicts), []);
});

test("foldPublicRoom: a second self-named creator, however dated, makes the room disputed", () => {
  const fake = { ...room, creator: mallory.pubkey };
  assert.equal(foldPublicRoom([made], ID)?.creator, alice.pubkey);
  for (const ts of [1, 999]) assert.equal(foldPublicRoom([made, entry(mallory.pubkey, { type: "private_room", room: fake }, ts)], ID), null);
  assert.equal(foldPublicRoom([made, entry(mallory.pubkey, { type: "private_room", room })], ID)?.creator, alice.pubkey, "naming someone else is no claim");
  assert.equal(foldPublicRoom([entry(alice.pubkey, { type: "private_room", room: { ...room, members: "x" } })], ID), null);
  assert.equal(foldPublicRoom([], ID), null);
  assert.equal(isRoomControlEntry(made), true);
  assert.equal(isRoomControlEntry(entry(alice.pubkey, { type: "chat" })), false);
  assert.equal(isRoomControlEntry(null as any), false);
});

test("openRoomName: a rotated key or a name that is not sealed does not open", async () => {
  const hex = roomInvitesIn(link)[0].keyHex;
  assert.equal(await openRoomName(hex, room.name_encrypted), "Garden talk");
  assert.equal(await openRoomName(hex, await encryptWithSymmetricKey(generateRoomKey(), "New")), null);
  for (const bad of ["Plain", "sym:zz", "", undefined as any]) assert.equal(await openRoomName(hex, bad), null);
});

test("a community lists only links its founder published, and moderation spares my own shares", () => {
  const comm = (by: string, description: string, ts: number) => entry(by, { type: "community_create", community: { id: "c_x", name: "X", description } }, ts);
  const mod = entry(alice.pubkey, { type: "community_mod_add", community_id: "c_x", target: mallory.pubkey }, 2);
  const byMod = foldCommunities([comm(alice.pubkey, "Hi", 1), mod, comm(mallory.pubkey, link, 3)], []);
  assert.equal(byMod[0].description, link);
  assert.deepEqual(collect({ communities: byMod }), []);
  const byFounder = foldCommunities([comm(alice.pubkey, link, 1), mod, comm(mallory.pubkey, `Hello ${link}`, 3)], []);
  assert.equal(collect({ communities: byFounder })[0].source, "community");

  const bios: RoomShareSources["bios"] = [[alice.pubkey, { bio: link, ts: 5 }]];
  const reported = { ...openPolicy, isTargetReported: (t: string) => t === `${alice.pubkey}:${ID}` };
  assert.equal(collect({ bios }).length, 1);
  assert.equal(collect({ bios, policy: { ...openPolicy, isAuthorHidden: () => true } }).length, 0);
  assert.equal(collect({ bios, policy: reported }).length, 0);
  assert.equal(collect({ bios, policy: { ...reported, me: alice.pubkey } }).length, 1);
});

test("roomsToRead: 10 per sharer and 40 per opening, cached ones free", () => {
  const shares = Array.from({ length: 8 }, (_, a) => Array.from({ length: 12 }, (_, r) => ({ roomId: `privroom_${a}_${r}`, sharer: String(a) }) as RoomShare)).flat();
  const first = roomsToRead(shares, new Set(), () => false);
  assert.equal(first.length, 40);
  assert.equal(first.filter((id) => id.startsWith("privroom_0_")).length, 10);
  assert.deepEqual(roomsToRead(shares, new Set(first), () => false), []);
  assert.equal(roomsToRead(shares, new Set(first.slice(0, 15)), () => false).length, 25);
  assert.equal(roomsToRead(shares, new Set(), (id) => first.includes(id))[0], "privroom_0_10");
});

test("the current caption decides; hidden, removed or malformed shares are dropped", () => {
  const p = post(alice.pubkey, link);
  assert.equal(collect({ posts: [p] }).length, 1);
  assert.equal(collect({ posts: [p], captionOf: () => "edited: link removed" }).length, 0);
  assert.equal(collect({ posts: [post(alice.pubkey, "first version")], captionOf: () => link }).length, 1);
  assert.equal(collect({ posts: [p], policy: { ...openPolicy, isPostHidden: () => "reported" as never } }).length, 0);
  assert.equal(collect({ posts: [p], policy: { ...openPolicy, me: alice.pubkey, isPostHidden: () => "reported" as never } }).length, 1);

  const inComm = { ...p, community_id: "c_x" };
  const comm = foldCommunities([entry(mallory.pubkey, { type: "community_create", community: { id: "c_x", name: "X", description: "" } }, 1)], []);
  assert.equal(collect({ posts: [inComm], communities: comm }).length, 1);
  assert.equal(collect({ posts: [inComm], communities: comm, policy: { ...openPolicy, hiddenCommunities: new Map([["c_x", ""]]) as never } }).length, 0);
  assert.equal(collect({ posts: [inComm], communities: [{ ...comm[0], deleted_post_ids: [p.id] }] }).length, 0);

  for (const id of ["room1", "privroom_a%2Fb", "privroom_", `privroom_${"a".repeat(81)}`]) assert.equal(collect({ posts: [post(alice.pubkey, link.replace(ID, id))] }).length, 0, id);
  assert.equal(collect({ posts: [post("not-a-key", link)] }).length, 0);
  assert.equal(collect({ posts: [post(alice.pubkey, link.replace(/&creator=[^&]*/, ""))] }).length, 0, "no creator named");
});

test("listPublicRooms: a newer share with a stale key does not hide an older one that opens", async () => {
  const stale = buildPrivateRoomInviteLink(room, generateRoomKey(), "Old key");
  const shares = collect({ posts: [post(alice.pubkey, link, "good", 1), post(alice.pubkey, stale, "stale", 2)] });
  const list = await listPublicRooms(shares, new Map([[ID, foldPublicRoom([made], ID)]]));
  assert.deepEqual(list.map((r) => r.share.sourceId), ["good"]);
  assert.deepEqual(await listPublicRooms(shares, new Map([[ID, null]])), []);
});

test("foldPublicRoom: a kick's new name replaces the old one, and an impostor's room_invite is a dispute too", async () => {
  const fresh = await encryptWithSymmetricKey(generateRoomKey(), "Garden talk");
  const withMallory = entry(alice.pubkey, { type: "private_room", room: { ...room, members: [alice.pubkey, mallory.pubkey] } });
  const kick = entry(alice.pubkey, { type: "room_kick", roomId: ID, target: mallory.pubkey, encrypted_keys: { [alice.pubkey]: "x" }, name_encrypted: fresh }, 200);
  assert.equal(foldPublicRoom([withMallory, kick], ID)?.name_encrypted, fresh);
  assert.equal(await openRoomName(roomInvitesIn(link)[0].keyHex, fresh), null);
  assert.equal(foldPublicRoom([made, entry(mallory.pubkey, { type: "room_invite", room: { ...room, creator: mallory.pubkey } }, 1)], ID), null);
});
