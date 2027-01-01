// TASK-184: what a Viso persona signed under a revoked certificate is hidden from readers, never deleted or pushed differently.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as ed from "@noble/ed25519";
import { blake3 } from "@noble/hashes/blake3.js";
import { bytesToHex, commentMsg3, followingMsg3, hexToBytes, logMsg2, postMsg3, profileMsg4 } from "../src/crypto.ts";
import { canonicalCert, CONTENT, enc, slotMsg, state } from "./visoRevocations.helpers.ts";
import { FeedStore } from "../src/feedStore.ts";
import { LogStore } from "../src/logStore.ts";
import { acceptHello, helloPacket, helloSigMessage } from "../src/lanMesh.ts";
import { isSensitiveStorageKey } from "../src/storageKeys.ts";
import type { FeedState, Post, UserIdentity } from "../src/types.ts";
import { visoRevokedOf } from "../src/viso.ts";
import { createRevocations, RECHECK_FOUND_MS, RECHECK_MISSED_MS, REVOKED_KEY } from "../src/visoRevocations.ts";

const personaSk = new Uint8Array(32).fill(7);
const persona = bytesToHex(ed.getPublicKey(personaSk));
const appSk = new Uint8Array(32).fill(8);
const appPub = bytesToHex(ed.getPublicKey(appSk));
const other = new Uint8Array(32).fill(9);

const memory = (init: Record<string, string> = {}) => {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const session = (ts: number): UserIdentity => ({
  pubkey: persona, secretKey: appSk, type: "viso", encPub: appPub, cert: canonicalCert(personaSk, appPub, ts),
  sign: async (m: string) => bytesToHex(await ed.signAsync(enc.encode(m), appSk)),
});
/** Revocations that start empty; `revoke` makes the contract hold one and asks. */
function setup(slots: () => Uint8Array | null = () => null) {
  let now = 1_000_000;
  let online = true;
  let asked = 0;
  const told: string[] = [];
  const storage = memory();
  const make = () => createRevocations({ lookup: async () => (asked++, slots()), storage, isConnected: () => online, onRevoked: (pk) => told.push(pk), now: () => now });
  return { r: make(), make, storage, told, asked: () => asked, tick: (ms: number) => (now += ms), online: (v: boolean) => (online = v) };
}

describe("visoRevokedOf", () => {
  it("takes only slots the persona signed, with the content 1 and a lowercase key as name", async () => {
    const good = state(personaSk, { [`revoked:${appPub}`]: [500, CONTENT] });
    assert.deepEqual([...(await visoRevokedOf(good, persona))], [[appPub, 500]]);
    for (const [why, s] of Object.entries({
      "signed by another key": state(other, { [`revoked:${appPub}`]: [500, CONTENT] }),
      "deleted slot": state(personaSk, { [`revoked:${appPub}`]: [500, new Uint8Array()] }),
      "other content": state(personaSk, { [`revoked:${appPub}`]: [500, enc.encode("2")] }),
      "not a key": state(personaSk, { "revoked:nope": [500, CONTENT] }),
      "uppercase key": state(personaSk, { [`revoked:${"AB".repeat(32)}`]: [500, CONTENT] }),
      "no slots (destroyed)": state(personaSk, null),
    })) assert.equal((await visoRevokedOf(s, persona)).size, 0, why);
  });

  it("matches the message Viso signs", () => {
    const name = enc.encode(`revoked:${appPub}`);
    const expected = [...enc.encode("whoiam-slot-v1"), ...hexToBytes(persona), name.length, 0, 0, 0, ...name, 5, 0, 0, 0, 0, 0, 0, 0, ...blake3(CONTENT)];
    assert.deepEqual([...slotMsg(persona, `revoked:${appPub}`, 5, CONTENT)], expected);
  });
});

describe("createRevocations", () => {
  const cert = (ts: number) => canonicalCert(personaSk, appPub, ts);

  it("voids certificates up to the revocation, not newer ones, other keys or records without one", async () => {
    const s = setup(() => state(personaSk, { [`revoked:${appPub}`]: [500, CONTENT] }));
    assert.equal(s.r.isVoid(persona, cert(400)), false, "unknown until Viso answered");
    await settle();
    assert.equal(s.r.isVoid(persona, cert(499)), true);
    assert.equal(s.r.isVoid(persona, cert(500)), true, "cert.ts == revocation.ts is void");
    assert.equal(s.r.isVoid(persona, cert(501)), false, "signed in again");
    assert.equal(s.r.isVoid(persona, canonicalCert(personaSk, bytesToHex(ed.getPublicKey(other)), 400)), false);
    assert.equal(s.r.isVoid(persona, undefined), false);
    assert.equal(s.r.isVoid(bytesToHex(ed.getPublicKey(other)), cert(400)), false);
    assert.deepEqual(s.told, [persona]);
    assert.equal(s.r.version, 1);
  });

  it("keeps what it knows through a miss, an older copy, a destroyed persona and a restart", async () => {
    let answer: Uint8Array | null = state(personaSk, { [`revoked:${appPub}`]: [500, CONTENT] });
    const s = setup(() => answer);
    s.r.isVoid(persona, cert(400));
    await settle();
    for (const later of [null, state(personaSk, { [`revoked:${appPub}`]: [300, CONTENT] }), state(personaSk, null), new Uint8Array([0xff])]) {
      answer = later;
      s.tick(RECHECK_MISSED_MS);
      s.r.recheck();
      await settle();
      assert.equal(s.r.isVoid(persona, cert(500)), true);
    }
    assert.equal(s.asked(), 5);
    assert.equal(s.told.length, 1);
    assert.equal(s.make().isVoid(persona, cert(500)), true);
    assert.equal(isSensitiveStorageKey(REVOKED_KEY), true, "never taken from a link");
  });

  it("asks once per persona, again when the answer is old, and never while offline", async () => {
    let answer: Uint8Array | null = state(personaSk, {});
    const s = setup(() => answer);
    s.online(false);
    s.r.isVoid(persona, cert(1));
    await settle();
    assert.equal(s.asked(), 0);
    s.online(true);
    s.r.recheck();
    s.r.recheck();
    s.r.isVoid(persona, cert(1));
    await settle();
    assert.equal(s.asked(), 1);
    s.tick(RECHECK_FOUND_MS - 1);
    s.r.recheck();
    assert.equal(s.asked(), 1);
    s.tick(1);
    answer = null;
    s.r.recheck();
    await settle();
    assert.equal(s.asked(), 2);
    s.tick(RECHECK_FOUND_MS);
    s.r.recheck();
    assert.equal(s.asked(), 2, "a miss stands longer");
  });
});

describe("readers", () => {
  const revokedAt = (ts: number) => setup(() => state(personaSk, { [`revoked:${appPub}`]: [ts, CONTENT] }));

  it("LogStore hides void entries once known, and still stores and pushes them", async () => {
    const s = revokedAt(500);
    const pushed: unknown[] = [];
    const storage = memory();
    const store = new LogStore({
      storage, revocations: s.r, isConnected: () => true, identity: () => null, onApplied: () => {}, onChanged: () => {},
      net: { get: async () => null, push: async (_id, v) => void pushed.push(v), liveAge: () => null },
    });
    const entry = async (id: string, certTs: number) => {
      const me = session(certTs);
      const e = { author: persona, id, ts: 900, body: "{}", sig: "", v: 2, nonce: 0, cert: me.cert };
      e.sig = await me.sign(logMsg2("people", persona, id, 900, "{}", 0));
      return e;
    };
    const [old, fresh] = [await entry("old", 400), await entry("new", 600)];
    await store.take("people", { [`${persona}:old`]: old, [`${persona}:new`]: fresh });
    const count = () => store.memo("people", "count", (es) => es.map((e) => e.id).sort().join());
    assert.equal(count(), "new,old");
    await settle();
    assert.equal(count(), "new", "a memoized fold is computed again");
    assert.equal(store.entries("people"), store.entries("people"), "same array while nothing changes");
    assert.equal(store.allEntries("people").length, 2);
    assert.deepEqual((await store.verified("people", { [`${persona}:old`]: old, [`${persona}:new`]: fresh })).map((e) => e.id), ["new"]);
    await store.take("people", {});
    assert.equal(Object.keys((pushed[0] as { entries: object }).entries).length, 2, "sync does not depend on the revocation");
    assert.equal(Object.keys(JSON.parse(storage.map.get("freenet_log_people")!)).length, 2);
  });

  async function feedBy(me: UserIdentity, id: string): Promise<FeedState> {
    const post: Post = { id, author: persona, category: "thought", caption: id, timestamp: 900, sig: "", v: 3, comments: {}, likes: {}, cert: me.cert };
    post.sig = await me.sign(postMsg3(post));
    const profile = { display_name: "Ada", bio: "", avatar_url: "", enc_pub: appPub, updated_at: 900, sig: "", cert: me.cert, v: 3 };
    profile.sig = await me.sign(profileMsg4(persona, profile));
    const following = [bytesToHex(ed.getPublicKey(other))];
    return { owner: persona, posts: { [id]: post }, profile, following, following_updated_at: 900, following_cert: me.cert, following_v: 3, following_sig: await me.sign(followingMsg3(persona, 900, following)) };
  }
  function feeds(s: ReturnType<typeof setup>, me: string, remote: { text: string | null }, storage = memory()) {
    const pushed: FeedState[] = [];
    const names: string[] = [];
    const store = new FeedStore({
      storage, revocations: s.r, isConnected: () => true, mayKeepFollowing: () => true, me: () => me, onChanged: () => {}, yieldToMain: async () => {}, schedule: () => {},
      onPeerProfile: (_o, p) => names.push(p.display_name),
      net: { getText: async () => remote.text, push: async (_id, d) => void pushed.push(d as FeedState), liveAge: () => null, liveIds: () => [] },
    });
    return { store, pushed, names };
  }

  it("FeedStore hides another person's void posts, comments, profile and follows", async () => {
    const s = revokedAt(500);
    const feed = await feedBy(session(400), "p1");
    // a valid post with a comment signed under the void certificate
    const keep = (await feedBy(session(600), "p2")).posts.p2;
    const c = { id: "c1", post_id: "p2", author: persona, text: "hi", timestamp: 901, sig: "", v: 3, nonce: 0, cert: session(400).cert };
    c.sig = await session(400).sign(commentMsg3(persona, c));
    feed.posts.p2 = { ...keep, comments: { [`${persona}:c1`]: c } };
    const { store, names } = feeds(s, "someone", { text: JSON.stringify(feed) });
    await store.refresh(persona, true);
    await store.getFeed(persona);
    await settle();
    names.length = 0;
    const shown = await store.getFeed(persona);
    assert.deepEqual(Object.keys(shown.posts), ["p2"]);
    assert.deepEqual(shown.posts.p2.comments, {});
    assert.equal(shown.profile, undefined);
    assert.deepEqual(shown.following, []);
    assert.deepEqual(names, [], "its name is not taken either");
    assert.deepEqual((await store.peerPosts(persona)).map((p) => p.id), ["p2"]);
    assert.deepEqual(store.followingOf(persona), []);
    assert.deepEqual(store.followersOf(bytesToHex(ed.getPublicKey(other))), []);
    assert.equal(await store.profileVoided(persona), true);
  });

  it("after a new sign-in my profile and follows are signed again, my posts stay void", async () => {
    const s = revokedAt(500);
    const { store, pushed } = feeds(s, persona, { text: JSON.stringify(await feedBy(session(400), "p1")) });
    await store.refresh(persona, true);
    await store.getFeed(persona);
    await settle();
    const mine = await store.getFeed(persona);
    assert.deepEqual(mine.posts, {});
    assert.equal(mine.profile?.display_name, "Ada", "kept for me, or saving would erase it");
    assert.equal(mine.following.length, 1);

    await store.resignVoided(session(450));
    assert.equal(pushed.length, 0, "not with a revoked session");
    await store.resignVoided(session(600));
    await settle();
    // this network keeps answering with the old list, so the new one is sent again (TASK-182), and nothing else
    assert.ok(pushed.length >= 1);
    for (const again of pushed.slice(1)) assert.deepEqual([again.following_sig, again.profile, again.posts], [pushed[0].following_sig, undefined, {}]);
    assert.equal(pushed[0].profile?.cert?.ts, 600);
    assert.equal(pushed[0].following_cert?.ts, 600);
    assert.equal(pushed[0].following.length, 1);
    assert.deepEqual(pushed[0].posts, {});
  });

  it("the kept follow list is signed again too, and dated after the void one when this clock is behind", async () => {
    const s = revokedAt(500);
    const { following, ...rest } = await feedBy(session(400), "p1");
    const at = Date.now() + 60_000;
    const list = { following, following_updated_at: at, following_cert: session(400).cert, following_v: 3, following_sig: await session(400).sign(followingMsg3(persona, at, following)) };
    const storage = memory({ [`radica_following_${persona}`]: JSON.stringify(list) });
    const { store, pushed } = feeds(s, persona, { text: JSON.stringify({ ...rest, following: [], following_updated_at: 0, following_sig: "", following_cert: undefined }) }, storage);
    await store.refresh(persona, true);
    await store.getFeed(persona);
    await settle();
    await store.resignVoided(session(600));
    await settle();
    const last = pushed.at(-1)!;
    assert.equal(last.following_cert?.ts, 600);
    assert.deepEqual(last.following, following);
    assert.equal(last.following_updated_at, at + 1);
    const kept = JSON.parse(storage.map.get(`radica_following_${persona}`)!);
    assert.equal(kept.following_cert.ts, 600, "the void copy must not come back");
  });

  it("does not sign again when the network cannot be read", async () => {
    const s = revokedAt(500);
    const remote = { text: JSON.stringify(await feedBy(session(400), "p1")) as string | null };
    const { store, pushed } = feeds(s, persona, remote);
    await store.refresh(persona, true);
    await store.getFeed(persona);
    await settle();
    Object.defineProperty(remote, "text", { get() { throw new Error("offline"); } });
    await store.resignVoided(session(600));
    assert.equal(pushed.length, 0);
  });

  it("the LAN refuses a hello under a void certificate", async () => {
    const me = session(400);
    const h = { pubkey: persona, encPub: appPub, name: "Ada", ts: 1000 };
    const raw = helloPacket(h, await me.sign(helloSigMessage(h)), me.cert);
    assert.ok(await acceptHello(raw, "x", () => false, 1000));
    assert.equal(await acceptHello(raw, "x", () => false, 1000, () => true), null);
  });
});
