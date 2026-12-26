// Run with: npm test
// TASK-145: saving my profile never erases a field that had not loaded. The real `FreenetClient` over a FeedStore on a fake network (loader hooks as in ortoBlogAddress.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, profileMsg4 } from "../src/crypto.ts";
import { FeedStore } from "../src/feedStore.ts";
import type { FeedState, ProfileInfo, UserIdentity } from "../src/types.ts";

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
const { FreenetClient, ProfileUnreadError } = await import("../src/freenet.ts");


ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));
const secretKey = new Uint8Array(32).fill(7);
const pk = bytesToHex(ed.getPublicKey(secretKey));
const AVATAR = "data:image/png;base64,AA";

const sign = async (m: string) => bytesToHex(await ed.signAsync(new TextEncoder().encode(m), secretKey));
const published: ProfileInfo = { display_name: "Ada", bio: "I grow basil", avatar_url: AVATAR, enc_pub: pk, updated_at: 1000, sig: "", v: 3 };
published.sig = await sign(profileMsg4(pk, published));
const feedText = JSON.stringify({ owner: pk, posts: {}, following: [], profile: published });

const noAnswer = async (): Promise<string | null> => { throw new Error("timeout"); };
const fields = (p?: ProfileInfo) => [p?.display_name, p?.bio, p?.avatar_url];

/** A client in a browser that knows nothing yet, or only `stored`; `getText` is the node's answer for my feed. */
function client(getText: () => Promise<string | null>, stored?: string) {
  const map = new Map<string, string>(stored ? [[`freenet_feed_${pk}`, stored]] : []);
  const pushes: FeedState[] = [];
  const signs: { reads: number }[] = [];
  let reads = 0;
  const c = new FreenetClient() as any;
  c.feeds = new FeedStore({
    storage: { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) },
    net: { getText: () => (reads++, getText()), push: async (_id, d) => void pushes.push(JSON.parse(JSON.stringify(d))), liveAge: () => null, liveIds: () => [] },
    isConnected: () => true,
    me: () => pk,
    onPeerProfile: () => {},
    onChanged: () => {},
    yieldToMain: async () => {},
    schedule: () => {},
  });
  const id: UserIdentity = { pubkey: pk, secretKey, encPub: pk, sign: (m) => (signs.push({ reads }), sign(m)) };
  const save = (edit: Parameters<InstanceType<typeof FreenetClient>["updateProfile"]>[1], force?: boolean): Promise<ProfileInfo> => c.updateProfile(id, edit, force);
  return { save, map, pushes, signs };
}

test("profile not loaded, one field edited: the published name, bio and picture found by the read survive", async () => {
  for (const [edit, want] of [
    [{ display_name: "Ada L." }, ["Ada L.", "I grow basil", AVATAR]],
    [{ bio: "I grow mint" }, ["Ada", "I grow mint", AVATAR]],
    [{ avatar_url: "https://x/y.png" }, ["Ada", "I grow basil", "https://x/y.png"]],
  ] as const) {
    const h = client(async () => feedText);
    const p = await h.save(edit);
    assert.deepEqual(fields(p), want);
    assert.deepEqual(fields(h.pushes.findLast((d) => d.profile)?.profile), want, "and that is what goes to the network");
    assert.equal(await ed.verifyAsync(p.sig, new TextEncoder().encode(profileMsg4(pk, p)), pk), true);
  }
});

test("a stored profile keeps the fields left out, even when the network gives no answer", async () => {
  const h = client(noAnswer, feedText);
  assert.deepEqual(fields(await h.save({ display_name: "Ada L." })), ["Ada L.", "I grow basil", AVATAR]);
});

test("an empty field is a value: it clears the published one", async () => {
  const h = client(noAnswer, feedText);
  assert.deepEqual(fields(await h.save({ bio: "", avatar_url: "" })), ["Ada", "", ""]);
});

test("no profile known and no answer: throws, and nothing is signed, stored or sent", async () => {
  const h = client(noAnswer);
  await assert.rejects(h.save({ bio: "hello" }), ProfileUnreadError);
  assert.deepEqual([h.signs.length, h.map.size, h.pushes.length], [0, 0, 0]);
});

test("force publishes without waiting for the network, and still keeps a stored profile", async () => {
  const never = () => new Promise<string | null>(() => {});
  const p = await client(never).save({ bio: "hello" }, true);
  assert.match(p.display_name, /^Persona @.{6}\.\.\..{6}$/);
  assert.deepEqual([p.bio, p.avatar_url], ["hello", ""]);
  assert.deepEqual(fields(await client(never, feedText).save({ bio: "hello" }, true)), ["Ada", "hello", AVATAR]);
});

test("a feed the network says does not exist is an answer: a new user can save", async () => {
  assert.deepEqual(fields(await client(async () => null).save({ display_name: "Neo" })), ["Neo", "", ""]);
});

test("a name cleared on purpose becomes the default one", async () => {
  assert.match((await client(noAnswer, feedText).save({ display_name: "" })).display_name, /^Persona @/);
});

test("all three fields given: signed before any read", async () => {
  const h = client(noAnswer);
  assert.deepEqual(fields(await h.save({ display_name: "Ada", bio: "b", avatar_url: "" })), ["Ada", "b", ""]);
  assert.equal(h.signs[0].reads, 0);
});
