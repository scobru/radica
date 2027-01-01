// Run with: npm test
// TASK-182 (issue 636): following somebody never replaces a list that was not read, and my list survives a closed browser. The real
// `FreenetClient` (loader hooks as in updateProfile.test.ts), with the node's delegate and the network replaced by fakes.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, followingMsg3 } from "../src/crypto.ts";
import { durable } from "../src/durable.ts";
import { overlayFeed } from "../src/feedmerge.ts";
import { FeedStore } from "../src/feedStore.ts";
import { verifyFeedFollowing } from "../src/feedVerify.ts";
import { safeStorage } from "../src/storage.ts";
import type { FeedState, UserIdentity } from "../src/types.ts";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@desert-ant-labs/moderator") return { url: "stub:model", shortCircuit: true };
    if (spec === "./delegate.ts") return { url: "stub:delegate", shortCircuit: true };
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
    if (url === "stub:delegate") return { format: "module", source: "const kv = globalThis.nodeKv; export const nodeRead = async (k) => kv.get(k) ?? null; export const nodeGet = nodeRead; export const nodePut = async (k, v) => void kv.set(k, v);", shortCircuit: true };
    if (url === "stub:model") return { format: "module", source: "export const Moderator = { load: async () => ({ analyze: async () => ({}) }) };", shortCircuit: true };
    return next(url, ctx);
  },
});
(globalThis as unknown as { nodeKv: Map<string, string> }).nodeKv = new Map(); // what the node keeps for this app
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel; // the client singleton would keep the test process open
const { FreenetClient, FollowingUnreadError } = await import("../src/freenet.ts");

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));
const persona = (seed: number) => {
  const secretKey = new Uint8Array(32).fill(seed);
  const pk = bytesToHex(ed.getPublicKey(secretKey));
  const sign = async (m: string) => bytesToHex(await ed.signAsync(new TextEncoder().encode(m), secretKey));
  return { pk, id: { pubkey: pk, secretKey, encPub: pk, sign } as UserIdentity };
};
const { pk, id } = persona(7);
const [ada, bea, cleo, dora] = [1, 2, 3, 4].map((n) => persona(n).pk);

const feedText = async (ts: number, following: string[]) =>
  JSON.stringify({ owner: pk, posts: {}, following, following_updated_at: ts, following_sig: await id.sign(followingMsg3(pk, ts, following)), following_v: 3 });
const noAnswer = async (): Promise<string | null> => { throw new Error("timeout"); };
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

/** A client whose page storage holds only `stored`; `getText` is the node's answer for my feed. */
function client(getText: () => Promise<string | null>, stored?: string) {
  const map = new Map<string, string>(stored ? [[`freenet_feed_${pk}`, stored]] : []);
  const pushes: FeedState[] = [];
  const notified: string[] = [];
  let signs = 0;
  const c = new FreenetClient() as any;
  c.addNotification = async (to: string) => void notified.push(to);
  c.feeds = new FeedStore({
    storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) },
    net: { getText, push: async (_id, d) => void pushes.push(structuredClone(d) as FeedState), liveAge: () => null, liveIds: () => [] },
    isConnected: () => true,
    me: () => pk,
    onPeerProfile: () => {},
    onChanged: () => {},
    yieldToMain: async () => {},
    schedule: () => {},
  });
  const me: UserIdentity = { ...id, sign: (m) => (signs++, id.sign(m)) };
  const setFollow = (who: string, follow: boolean, force?: boolean): Promise<boolean> => c.setFollow(me, who, follow, force);
  const mine = async (): Promise<FeedState> => c.feeds.getFeed(pk);
  return { setFollow, mine, map, pushes, notified, signs: () => signs };
}

test("issue 636: a new session with empty page storage, and a feed read that fails or is slow: following one more keeps everybody", async () => {
  for (const [n, how] of ["fails", "is slow"].entries()) {
    const { pk, id } = persona(20 + n);
    let network: FeedState | null = null; // my feed contract: the newest list wins
    let read = async (): Promise<string | null> => network && JSON.stringify(network);
    /** The browser was closed and opened again: page storage is empty, the node's delegate and the network are not. */
    const session = () => {
      safeStorage.handleStorageEvent({ key: null, newValue: null });
      const c = new FreenetClient() as any;
      c.isConnected = true;
      c.addNotification = async () => {};
      Object.assign(c.net, {
        getText: async (contract: string) => (contract === `feed:${pk}` ? read() : null),
        push: async (contract: string, d: FeedState) => {
          if (contract === `feed:${pk}`) network = overlayFeed(network ?? { owner: pk, posts: {}, following: [] }, structuredClone(d));
        },
        legacy: async () => ({ states: [], complete: true }),
        putMedia: noAnswer,
      });
      c.setIdentity(id);
      return c;
    };
    const first = session();
    for (const who of [ada, bea, cleo]) await first.setFollow(id, who, true);
    await durable.flush(); // what closing the page does
    await wait();
    assert.deepEqual(network!.following, [ada, bea, cleo]);
    first.isConnected = false;

    const answer = read;
    read = how === "fails" ? noAnswer : async () => (await wait(100), answer());
    const second = session();
    await second.setFollow(id, dora, true);
    await wait(250);
    assert.deepEqual(network!.following, [ada, bea, cleo, dora], `the read ${how}`);
    assert.ok(await verifyFeedFollowing(pk, network!));
    second.isConnected = false;
  }
});

test("no list known and no answer: throws, and nothing is signed, stored or sent; force follows anyway", async () => {
  const h = client(noAnswer);
  await assert.rejects(h.setFollow(ada, true), FollowingUnreadError);
  await assert.rejects(h.setFollow(ada, false), FollowingUnreadError);
  assert.deepEqual([h.signs(), h.map.size, h.pushes.length, h.notified], [0, 0, 0, []]);
  assert.equal(await h.setFollow(ada, true, true), true); // and a failed call does not block the next
  assert.deepEqual([(await h.mine()).following, h.pushes[0].following, h.notified], [[ada], [ada], [ada]]);
});

test("the list found by the read is kept, and a feed the network says does not exist is an answer", async () => {
  const h = client(async () => feedText(1000, [ada, bea]));
  await h.setFollow(cleo, true);
  assert.deepEqual(h.pushes.at(-1)!.following, [ada, bea, cleo]);
  await h.setFollow(ada, false);
  assert.deepEqual(h.pushes.at(-1)!.following, [bea, cleo]);
  assert.deepEqual(h.notified, [cleo]); // nobody is told of an unfollow
  assert.ok(await verifyFeedFollowing(pk, await h.mine()));
  assert.equal(await client(async () => null).setFollow(ada, true), true);
});

test("a stored list is built on when the network does not answer", async () => {
  const h = client(noAnswer, await feedText(1000, [ada, bea]));
  await h.setFollow(cleo, true);
  assert.deepEqual((await h.mine()).following, [ada, bea, cleo]);
});

test("a click does what the button said: already so, nothing is published", async () => {
  const h = client(async () => feedText(1000, [ada]));
  assert.equal(await h.setFollow(ada, true), true); // the button said Follow because the list had not loaded
  assert.equal(await h.setFollow(bea, false), false);
  assert.deepEqual([h.signs(), h.pushes.length, h.notified], [0, 0, []]);
});

test("two clicks at once both count, and the date is later than a list dated in the future", async () => {
  const future = Date.now() + 1e9;
  const h = client(async () => feedText(future, [ada]));
  await Promise.all([h.setFollow(bea, true), h.setFollow(cleo, true)]);
  const mine = await h.mine();
  assert.deepEqual([mine.following, mine.following_updated_at], [[ada, bea, cleo], future + 2]);
});
