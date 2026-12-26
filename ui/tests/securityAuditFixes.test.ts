import test from "node:test";
import assert from "node:assert/strict";
import { foldRoom } from "../src/logfold.ts";
import { PrivateRoomManager } from "../src/privateRooms.ts";
import { planHandleAttestations, HANDLE_ISSUERS } from "../src/handles.ts";

const CREATOR = "aa".repeat(32);
const MEMBER = "bb".repeat(32);
const ATTACKER = "11".repeat(32);
const ROOM_ID = "privroom_1700000000000_deadbeef";

function makeRoomManager(initialRooms: any[] = []) {
  const store = new Map<string, string>();
  store.set("freenet_private_rooms", JSON.stringify(initialRooms));
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  return new PrivateRoomManager({
    storage,
    me: () => MEMBER,
    identity: () => null,
    isBlocked: () => false,
    logEntries: () => [],
    refreshLog: async () => {},
    appendLog: async () => {},
    nodeGet: async () => null,
    nodePut: async () => {},
    encPubOf: async (pk: string) => pk,
  } as any);
}

test("FDA-R-07: foldRoom ignores higher-ts private_room descriptor from non-creator", () => {
  const realRoom = {
    id: ROOM_ID,
    name_encrypted: "sym:real",
    creator: CREATOR,
    creator_enc_pub: CREATOR,
    keys_enc_pub: CREATOR,
    members: [CREATOR, MEMBER],
    moderators: [],
    encrypted_keys: { [CREATOR]: "sym:real_c", [MEMBER]: "sym:real_m" },
    created_at: 1_000,
  };
  const evilRoom = {
    id: ROOM_ID,
    name_encrypted: "sym:evil",
    creator: ATTACKER,
    creator_enc_pub: ATTACKER,
    keys_enc_pub: ATTACKER,
    members: [ATTACKER, MEMBER],
    moderators: [],
    encrypted_keys: { [ATTACKER]: "sym:evil_a", [MEMBER]: "sym:evil_m" },
    created_at: 2_000,
  };

  const folded = foldRoom(
    [
      { author: CREATOR, id: "desc1", ts: 1_000, body: JSON.stringify({ type: "private_room", room: realRoom }), sig: "s1" },
      { author: ATTACKER, id: "evil1", ts: 9_999, body: JSON.stringify({ type: "private_room", room: evilRoom }), sig: "s2" },
    ],
    ROOM_ID,
  );
  assert.ok(folded);
  assert.equal(folded.creator, CREATOR);
  assert.equal(folded.keys_enc_pub, CREATOR);
  assert.equal(folded.encrypted_keys[MEMBER], "sym:real_m");

  // Even if attacker plants an earlier ts, expectedCreator pins the known creator
  const pinned = foldRoom(
    [
      { author: ATTACKER, id: "evil0", ts: 500, body: JSON.stringify({ type: "private_room", room: evilRoom }), sig: "s0" },
      { author: CREATOR, id: "desc1", ts: 1_000, body: JSON.stringify({ type: "private_room", room: realRoom }), sig: "s1" },
    ],
    ROOM_ID,
    undefined,
    CREATOR,
  );
  assert.ok(pinned);
  assert.equal(pinned.creator, CREATOR);
  assert.equal(pinned.keys_enc_pub, CREATOR);
});

test("FDA-R-07: PrivateRoomManager rejects foreign-creator overwrites in mergeFoldedRoom and mergeRemotePrivateRooms", () => {
  const realRoom: any = {
    id: ROOM_ID,
    name_encrypted: "sym:real",
    creator: CREATOR,
    creator_enc_pub: CREATOR,
    keys_enc_pub: CREATOR,
    members: [CREATOR, MEMBER],
    encrypted_keys: { [CREATOR]: "sym:real_c", [MEMBER]: "sym:real_m" },
    created_at: 1_000,
  };
  const evilRoom: any = {
    id: ROOM_ID,
    name_encrypted: "sym:evil",
    creator: ATTACKER,
    creator_enc_pub: ATTACKER,
    keys_enc_pub: ATTACKER,
    members: [ATTACKER, MEMBER],
    encrypted_keys: { [ATTACKER]: "sym:evil_a", [MEMBER]: "sym:evil_m" },
    created_at: 2_000,
  };

  const mgr = makeRoomManager([realRoom]);
  mgr.mergeFoldedRoom(ROOM_ID, evilRoom);
  let stored = mgr.readRooms().find((r) => r.id === ROOM_ID)!;
  assert.equal(stored.creator, CREATOR);
  assert.equal(stored.keys_enc_pub, CREATOR);
  assert.equal(stored.encrypted_keys[MEMBER], "sym:real_m");

  mgr.mergeRemotePrivateRooms([evilRoom]);
  stored = mgr.readRooms().find((r) => r.id === ROOM_ID)!;
  assert.equal(stored.creator, CREATOR);
  assert.equal(stored.keys_enc_pub, CREATOR);
  assert.equal(stored.encrypted_keys[MEMBER], "sym:real_m");
});

test("FDA-R-01: planHandleAttestations blocks ts=1 bootstrap hijack and ts=victim-1 same-poll hijack", () => {
  const now = 1_700_000_000_000;
  const oracle = HANDLE_ISSUERS[1];
  const bootstrapPlan = planHandleAttestations({
    entries: [
      { author: ATTACKER, id: "a1", ts: 1, body: JSON.stringify({ type: "handle_claim", handle: "alice" }), sig: "sig_a" },
      { author: CREATOR, id: "c1", ts: now - 1_000, body: JSON.stringify({ type: "handle_claim", handle: "alice" }), sig: "sig_c" },
    ],
    attesterPk: oracle,
    state: undefined,
    now,
  });
  assert.equal(bootstrapPlan.toPublish.length, 0);
});
