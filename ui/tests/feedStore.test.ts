import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import {
  FEED_POW_BITS,
  bytesToHex,
  commentMsg3,
  deleteMsg3,
  followingMsg3,
  formatFollowingSignatureMessage,
  formatPostSignatureMessage,
  formatProfileSignatureMessage,
  grindNonce,
  postMsg3,
  powBits,
  profileMsg4,
} from "../src/crypto.ts";
import { WORKER_SRC, lightFeedAsync, lightFeedOf, type LightFeed } from "../src/feedlight.ts";
import { overlayFeed } from "../src/feedmerge.ts";
import { FeedStore, type FeedNetworkAdapter, type FeedStorageLike } from "../src/feedStore.ts";
import { verifyFeedFollowing } from "../src/feedVerify.ts";
import type { Comment, FeedState, Post, ProfileInfo, UserIdentity } from "../src/types.ts";
import type { SnapshotPosts } from "../src/legacySnapshot.ts";
import { oldComment, oldLike } from "./legacyFixtures.ts";
import { appPath, connectMessage, type Cert } from "../src/whoiam.ts";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

const enc = new TextEncoder();

function makeStorage(): FeedStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

function makeIdentity(seedByte: number): UserIdentity {
  const secretKey = new Uint8Array(32).fill(seedByte);
  const pubBytes = ed.getPublicKey(secretKey);
  const pubkey = bytesToHex(pubBytes);
  return {
    pubkey,
    secretKey,
    encPub: pubkey,
    sign: async (msg: string) => bytesToHex(await ed.signAsync(enc.encode(msg), secretKey)),
  };
}

async function makeVisoIdentity(personaSeed: number, appSeed: number): Promise<UserIdentity> {
  const personaSk = new Uint8Array(32).fill(personaSeed);
  const personaPk = ed.getPublicKey(personaSk);
  const pubkey = bytesToHex(personaPk);
  const appSk = new Uint8Array(32).fill(appSeed);
  const appPk = bytesToHex(ed.getPublicKey(appSk));
  const base = `http://127.0.0.1:7509${appPath()}`;
  const challenge = `wd1.${appPk}.cafe01`;
  const ts = 1_700_000_000_000;
  const sig = bytesToHex(await ed.signAsync(connectMessage(personaPk, base, challenge, ts), personaSk));
  const cert: Cert = { base, challenge, ts, sig };
  return {
    pubkey,
    secretKey: appSk,
    type: "viso",
    cert,
    encPub: appPk,
    sign: async (msg: string) => bytesToHex(await ed.signAsync(enc.encode(msg), appSk)),
  };
}

async function signPost(id: UserIdentity, postId: string, caption: string, ts: number, overrides: Partial<Post> = {}): Promise<Post> {
  const post: Post = {
    id: postId,
    author: id.pubkey,
    category: "thought",
    caption,
    timestamp: ts,
    sig: "",
    v: 3,
    comments: {},
    likes: {},
    ...(id.cert ? { cert: id.cert } : {}),
    ...overrides,
  };
  post.sig = await id.sign(postMsg3(post));
  return post;
}

async function signLegacyPost(id: UserIdentity, postId: string, caption: string, ts: number): Promise<Post> {
  const post: Post = {
    id: postId,
    author: id.pubkey,
    category: "thought",
    caption,
    timestamp: ts,
    sig: "",
    comments: {},
    likes: {},
  };
  post.sig = await id.sign(formatPostSignatureMessage(post));
  return post;
}

async function signProfile(id: UserIdentity, displayName: string, updatedAt: number, overrides: Partial<ProfileInfo> = {}): Promise<ProfileInfo> {
  const profile: ProfileInfo = {
    display_name: displayName,
    bio: "",
    avatar_url: "",
    enc_pub: id.encPub,
    updated_at: updatedAt,
    sig: "",
    v: 3,
    ...(id.cert ? { cert: id.cert } : {}),
    ...overrides,
  };
  profile.sig = await id.sign(profileMsg4(id.pubkey, profile));
  return profile;
}

async function signFollowing(id: UserIdentity, list: string[], updatedAt: number): Promise<Pick<FeedState, "following" | "following_updated_at" | "following_sig" | "following_v" | "following_cert">> {
  return {
    following: list,
    following_updated_at: updatedAt,
    following_v: 3,
    ...(id.cert ? { following_cert: id.cert } : {}),
    following_sig: await id.sign(followingMsg3(id.pubkey, updatedAt, list)),
  };
}

describe("feedlight WORKER_SRC", () => {
  it("parses and executes standalone worker JS for profiles, canonical posts, and deltas", () => {
    const fn = new Function("self", WORKER_SRC);
    assert.equal(typeof fn, "function");
    const posted: { id: number; feed: any }[] = [];
    const selfStub: { postMessage: (msg: { id: number; feed: any }) => void; onmessage?: (e: { data: any }) => void } = {
      postMessage: (msg) => void posted.push(msg),
    };
    fn(selfStub);
    assert.equal(typeof selfStub.onmessage, "function");

    const raw = JSON.stringify({
      owner: "peer1",
      profile: { display_name: "Ivvor", avatar_url: "data:image/webp;base64,AAA", updated_at: 10, sig: "psig" },
      following: ["k1", 42],
      posts: {
        p1: { id: "p1", author: "peer1", category: "thought", caption: "hello", media_uri: `radica-media:${"ab".repeat(32)}`, timestamp: 100, sig: "s1", likes: {}, comments: {} },
        bad: { id: "bad", author: "peer1", category: "thought:hi", caption: "x", timestamp: 200, sig: "s2", likes: {}, comments: {} },
        pv: { id: "pv", author: "peer1", category: "moment", caption: "video", media_uri: `radica-video:${"aa".repeat(32)}:${"bb".repeat(32)}:${"dd".repeat(32)}`, timestamp: 50, sig: "s4", likes: {}, comments: {} },
        badv: { id: "badv", author: "peer1", category: "moment", caption: "video", media_uri: `radica-video:${"AA".repeat(32)}:${"bb".repeat(32)}`, timestamp: 60, sig: "s5", likes: {}, comments: {} },
      },
    });
    selfStub.onmessage!({ data: { id: 1, raw } });
    assert.deepEqual(posted[0].feed, lightFeedOf(raw));
    assert.deepEqual(posted[0].feed.posts.map((p: Post) => p.id), ["p1", "pv"]); // the worker's regex copy keeps video, drops malformed
    assert.equal(posted[0].feed.profile?.avatar_url, "data:image/webp;base64,AAA");
    assert.equal(posted[0].feed.profile?.display_name, "Ivvor");

    const delta = JSON.stringify({
      owner: "peer1",
      profile: { display_name: "Ivvor", avatar_url: "data:image/webp;base64,BBB", updated_at: 20, sig: "psig2" },
      posts: { p2: { id: "p2", author: "peer1", category: "thought", caption: "newer", timestamp: 300, sig: "s3", likes: {}, comments: {} } },
      following: [],
    });
    selfStub.onmessage!({ data: { id: 2, raw, delta } });
    assert.equal(posted[1].feed.profile?.avatar_url, "data:image/webp;base64,BBB");
    assert.deepEqual(posted[1].feed.posts.map((p: Post) => p.id), ["p2", "p1", "pv"]);
    assert.ok(JSON.parse(posted[1].feed.text).posts.p1);

    selfStub.onmessage!({ data: { id: 3, raw: "{oops" } });
    assert.deepEqual(posted[2].feed, { posts: [] });
  });
});

describe("FeedStore", () => {
  it("isolates returned following/top-level copies while keeping posts ref stability until saveFeed", async () => {
    const storage = makeStorage();
    const me = makeIdentity(1);
    const feed: FeedState = {
      owner: me.pubkey,
      posts: { p1: await signPost(me, "p1", "hi", 100) },
      ...(await signFollowing(me, ["peer1"], 10)),
    };
    storage.setItem(`freenet_feed_${me.pubkey}`, JSON.stringify(feed));

    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => ["feed:a"] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    assert.equal(store.hostedFeeds(), 1);
    const a = await store.getFeed(me.pubkey);
    const b = await store.getFeed(me.pubkey);
    assert.equal(a.posts, b.posts); // Preserves UI `sizedPosts` ref check between cached reads.
    a.following.push("mutated-locally");
    const c = await store.getFeed(me.pubkey);
    assert.deepEqual(c.following, ["peer1"]);

    await store.saveFeed(c);
    const d = await store.getFeed(me.pubkey);
    assert.notEqual(d.posts, b.posts); // saveFeed refreshes `posts` reference.
  });

  it("handles peer delta ingestion, fallback refresh, and profile updates", async () => {
    const storage = makeStorage();
    const me = makeIdentity(1);
    const peer = makeIdentity(2);
    const peerFeed: FeedState = {
      owner: peer.pubkey,
      profile: await signProfile(peer, "Bob", 10),
      posts: { p1: await signPost(peer, "p1", "post one", 10) },
      ...(await signFollowing(peer, [me.pubkey], 10)),
    };
    const profiles: string[] = [];
    let getTextCalls = 0;

    const net: FeedNetworkAdapter = {
      getText: async () => {
        getTextCalls++;
        return JSON.stringify(peerFeed);
      },
      push: async () => {},
      liveAge: () => null,
      liveIds: () => [],
    };
    const store = new FeedStore({
      storage,
      net,
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: (_o, p) => profiles.push(p.display_name),
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    storage.setItem(`freenet_feed_${peer.pubkey}`, JSON.stringify(peerFeed));
    await store.applyChange(peer.pubkey, {
      delta: JSON.stringify({
        owner: peer.pubkey,
        posts: { p2: await signPost(peer, "p2", "post two", 20) },
        following: [],
      }),
    });
    assert.deepEqual(store.followingOf(peer.pubkey), [me.pubkey]);
    assert.deepEqual(store.followersOf(me.pubkey), [peer.pubkey]);
    assert.equal(store.knownPostCount(), 2);
    assert.deepEqual(profiles, ["Bob"]);

    // Corrupt change falls back to full refresh.
    await store.applyChange(peer.pubkey, { delta: "{invalid" });
    assert.equal(getTextCalls, 1);
  });

  it("requeues lost own deletions and syncs fresh browser feed before migrating v3", async () => {
    const storage = makeStorage();
    const me = makeIdentity(3);
    const post = await signLegacyPost(me, "p1", "hello", 100);
    const legacyProfile: ProfileInfo = {
      display_name: "Alice",
      bio: "bio",
      avatar_url: "",
      enc_pub: "old",
      updated_at: 10,
      sig: await me.sign(formatProfileSignatureMessage(me.pubkey, "Alice", "bio", "", "old", 10)),
    };
    const remoteState: FeedState = {
      owner: me.pubkey,
      profile: legacyProfile,
      posts: { p1: post },
      following: ["f1"],
      following_updated_at: 10,
      following_sig: await me.sign(formatFollowingSignatureMessage(me.pubkey, 10, ["f1"])),
    };
    const pushedDeltas: FeedState[] = [];
    const scheduled: Array<() => void> = [];

    const store = new FeedStore({
      storage,
      net: {
        getText: async () => JSON.stringify(remoteState),
        push: async (_id, d) => {
          pushedDeltas.push(d as FeedState);
          overlayFeed(remoteState, structuredClone(d as FeedState)); // the network keeps it, as the contract does
        },
        liveAge: () => null,
        liveIds: () => [],
      },
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
      now: () => 5000,
      schedule: (fn) => scheduled.push(fn),
    });

    let afterInitialFetch = false;
    await store.syncOwnFeed(me, {
      onAfterInitialFetch: () => {
        afterInitialFetch = true;
      },
    });
    assert.equal(afterInitialFetch, true);
    assert.equal(storage.getItem(`radica_feed_v4_${me.pubkey}`), "1");
    const migrated = await store.getFeed(me.pubkey);
    assert.equal(migrated.profile?.enc_pub, me.encPub);
    assert.equal(migrated.posts.p1.v, 3);
    assert.deepEqual([migrated.following, migrated.following_v, migrated.following_updated_at], [["f1"], 3, 5000], "an old list is signed again");
    assert.ok(await verifyFeedFollowing(me.pubkey, migrated));
    assert.ok(await ed.verifyAsync(Buffer.from(migrated.posts.p1.sig, "hex"), enc.encode(postMsg3(migrated.posts.p1)), Buffer.from(me.pubkey, "hex")));
    assert.ok(await ed.verifyAsync(Buffer.from(migrated.profile!.sig, "hex"), enc.encode(profileMsg4(me.pubkey, migrated.profile!)), Buffer.from(me.pubkey, "hex")));
    // Let saveFeed's background refresh settle before mutating storage out-of-band for requeueLostDeletions.
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(pushedDeltas.length, 1);
    assert.equal(scheduled.length, 0);

    // Test requeueLostDeletions when valid local tombstone is missing in fetched state.
    const validDelSig = await me.sign(deleteMsg3(me.pubkey, "p1"));
    const withDel: FeedState = {
      owner: me.pubkey,
      posts: {},
      following: [],
      deleted: { p1: { sig: validDelSig, v: 3 } },
    };
    storage.setItem(`freenet_feed_${me.pubkey}`, JSON.stringify(withDel));
    const networkWithoutDel: FeedState = {
      owner: me.pubkey,
      posts: { p1: migrated.posts.p1 },
      following: [],
    };
    await store.takeFeed(me.pubkey, JSON.stringify(networkWithoutDel));
    assert.equal(scheduled.length, 1);
    const afterTake = JSON.parse(storage.getItem(`freenet_feed_${me.pubkey}`)!);
    assert.equal(afterTake.posts.p1, undefined);
    assert.equal(afterTake.deleted.p1.sig, validDelSig);
  });

  it("a kept following list signed by an earlier app key of my Viso persona is accepted (TASK-182)", async () => {
    const [before, now] = [await makeVisoIdentity(5, 51), await makeVisoIdentity(5, 52)];
    assert.notDeepEqual(before.cert, now.cert);
    const storage = makeStorage();
    const following = ["a", "b"];
    const list = { following, following_updated_at: 20, following_sig: await before.sign(followingMsg3(now.pubkey, 20, following)), following_cert: before.cert, following_v: 3 };
    storage.setItem(`radica_following_${now.pubkey}`, JSON.stringify(list));
    const pushed: FeedState[] = [];
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async (_id, d) => void pushed.push(d as FeedState), liveAge: () => null, liveIds: () => [] },
      isConnected: () => true,
      me: () => now.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
    });
    assert.deepEqual((await store.getFeed(now.pubkey)).following, following);
    await store.refresh(now.pubkey, true);
    assert.deepEqual([pushed[0].following, pushed[0].following_cert], [following, before.cert]);
  });

  it("emits onPeerProfile when reading stored feeds via getFeed and peerPosts", async () => {
    const storage = makeStorage();
    const me = makeIdentity(1);
    const peer = makeIdentity(2);
    const peer2 = makeIdentity(3);
    storage.setItem(
      `freenet_feed_${peer.pubkey}`,
      JSON.stringify({
        owner: peer.pubkey,
        profile: await signProfile(peer, "Ivvor", 50, { avatar_url: "data:image/webp;base64,IVV" }),
        posts: { p1: await signPost(peer, "p1", "hi", 10) },
        following: [],
      }),
    );
    storage.setItem(
      `freenet_feed_${peer2.pubkey}`,
      JSON.stringify({
        owner: peer2.pubkey,
        profile: await signProfile(peer2, "HostFat", 60, { avatar_url: "https://example.com/a.png" }),
        posts: { p2: await signPost(peer2, "p2", "yo", 20) },
        following: [],
      }),
    );
    const seen: Record<string, string | undefined> = {};
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: (owner, prof) => {
        seen[owner] = prof.avatar_url;
      },
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    await store.getFeed(peer.pubkey);
    assert.equal(seen[peer.pubkey], "data:image/webp;base64,IVV");
    await store.peerPosts(peer2.pubkey);
    assert.equal(seen[peer2.pubkey], "https://example.com/a.png");
  });

  it("saveFeed enqueues and pushes a newly published delta post alongside existing feed posts", async () => {
    const storage = makeStorage();
    const me = makeIdentity(4);
    const oldPost = await signPost(me, "p_old", "existing", 100);
    const newPost = await signPost(me, "p_new", "brand new", 200);
    const feed: FeedState = {
      owner: me.pubkey,
      posts: { p_old: oldPost, p_new: newPost },
      following: [],
    };
    const pushed: Array<{ id: string; value: FeedState }> = [];
    let pushResolve!: () => void;
    const pushedDone = new Promise<void>((r) => {
      pushResolve = r;
    });

    const store = new FeedStore({
      storage,
      net: {
        getText: async () => null,
        push: async (id, value) => {
          pushed.push({ id, value: value as FeedState });
          pushResolve();
        },
        liveAge: () => null,
        liveIds: () => [],
      },
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    await store.saveFeed(feed, { owner: me.pubkey, posts: { p_new: newPost }, following: [] });
    await pushedDone;

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].id, `feed:${me.pubkey}`);
    assert.deepEqual(Object.keys(pushed[0].value.posts), ["p_new"]);
    assert.equal(pushed[0].value.posts.p_new.caption, "brand new");
  });

  it("drops forged records from net.getText and scrubs tampered cold storage across getFeed, peerPosts, followingOf, knownPostCount, and onPeerProfile", async () => {
    const storage = makeStorage();
    const me = makeIdentity(5);
    const peerA = makeIdentity(6);
    const peerB = makeIdentity(7);
    const peerNet = makeIdentity(8);

    const validA = await signPost(peerA, "p_ok_a", "valid A", 100);
    const forgedA: Post = { ...validA, id: "p_bad_a", caption: "forged A", sig: "ff".repeat(64) };
    storage.setItem(
      `freenet_feed_${peerA.pubkey}`,
      JSON.stringify({
        owner: peerA.pubkey,
        profile: { display_name: "SpoofA", bio: "", avatar_url: "", updated_at: 999, sig: "ff".repeat(64), v: 3 },
        following: [me.pubkey],
        following_updated_at: 500,
        following_sig: "ff".repeat(64),
        following_v: 3,
        posts: { p_ok_a: validA, p_bad_a: forgedA },
      }),
    );

    const validB = await signPost(peerB, "p_ok_b", "valid B", 120);
    const forgedB: Post = { ...validB, id: "p_bad_b", caption: "forged B", sig: "ee".repeat(64) };
    storage.setItem(
      `freenet_feed_${peerB.pubkey}`,
      JSON.stringify({
        owner: peerB.pubkey,
        profile: { display_name: "SpoofB", bio: "", avatar_url: "", updated_at: 999, sig: "ee".repeat(64), v: 3 },
        following: [me.pubkey],
        following_updated_at: 500,
        following_sig: "ee".repeat(64),
        following_v: 3,
        posts: { p_ok_b: validB, p_bad_b: forgedB },
      }),
    );

    const validNet = await signPost(peerNet, "p_ok_net", "valid Net", 140);
    const forgedNet: Post = { ...validNet, id: "p_bad_net", caption: "forged Net", sig: "dd".repeat(64) };
    const netPayload = JSON.stringify({
      owner: peerNet.pubkey,
      profile: { display_name: "SpoofNet", bio: "", avatar_url: "", updated_at: 999, sig: "dd".repeat(64), v: 3 },
      following: [me.pubkey],
      following_updated_at: 500,
      following_sig: "dd".repeat(64),
      following_v: 3,
      posts: { p_ok_net: validNet, p_bad_net: forgedNet },
    });

    const seenProfiles: Array<{ owner: string; name: string }> = [];
    const store = new FeedStore({
      storage,
      net: {
        getText: async (id) => (id === `feed:${peerNet.pubkey}` ? netPayload : null),
        push: async () => {},
        liveAge: () => null,
        liveIds: () => [],
      },
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: (owner, p) => seenProfiles.push({ owner, name: p.display_name }),
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    // Cold getFeed scrubs tampered storage and drops forged profile/following/posts
    const feedA = await store.getFeed(peerA.pubkey);
    assert.equal(feedA.profile, undefined);
    assert.deepEqual(feedA.following, []);
    assert.deepEqual(Object.keys(feedA.posts), ["p_ok_a"]);
    const scrubbedA = JSON.parse(storage.getItem(`freenet_feed_${peerA.pubkey}`)!);
    assert.equal(scrubbedA.posts.p_bad_a, undefined);
    assert.equal(scrubbedA.profile, undefined);

    // Cold peerPosts scrubs tampered storage and drops forged profile/following/posts
    const postsB = await store.peerPosts(peerB.pubkey);
    assert.deepEqual(postsB.map((p) => p.id), ["p_ok_b"]);
    assert.deepEqual(store.followingOf(peerB.pubkey), []);
    const scrubbedB = JSON.parse(storage.getItem(`freenet_feed_${peerB.pubkey}`)!);
    assert.equal(scrubbedB.posts.p_bad_b, undefined);

    // Network refresh drops forged records from net.getText
    await store.refresh(peerNet.pubkey, true);
    const postsNet = await store.peerPosts(peerNet.pubkey);
    assert.deepEqual(postsNet.map((p) => p.id), ["p_ok_net"]);
    assert.deepEqual(store.followingOf(peerNet.pubkey), []);
    assert.equal(store.knownPostCount(), 3); // 1 from peerA + 1 from peerB + 1 from peerNet
    assert.deepEqual(seenProfiles, []);
  });

  it("ignores forged applyChange delta (profile, following, deleted, post) so valid peer state stays intact", async () => {
    const storage = makeStorage();
    const me = makeIdentity(9);
    const peer = makeIdentity(10);
    const validPost = await signPost(peer, "p1", "legit caption", 100);
    const validFeed: FeedState = {
      owner: peer.pubkey,
      profile: await signProfile(peer, "RealPeer", 100),
      ...(await signFollowing(peer, [me.pubkey], 100)),
      posts: { p1: validPost },
    };
    storage.setItem(`freenet_feed_${peer.pubkey}`, JSON.stringify(validFeed));

    const seenProfiles: string[] = [];
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: (_o, p) => seenProfiles.push(p.display_name),
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    await store.applyChange(peer.pubkey, {
      delta: JSON.stringify({
        owner: peer.pubkey,
        profile: { display_name: "EvilPeer", bio: "", avatar_url: "", updated_at: 999_999, sig: "ff".repeat(64), v: 3 },
        following: ["cc".repeat(32)],
        following_updated_at: 999_999,
        following_sig: "ff".repeat(64),
        following_v: 3,
        deleted: { p1: { sig: "ff".repeat(64), v: 3 } },
        posts: {
          p1: { ...validPost, caption: "TAMPERED", sig: "ff".repeat(64) },
          p_forged: { ...validPost, id: "p_forged", caption: "forged post", sig: "ff".repeat(64) },
        },
      }),
    });

    const posts = await store.peerPosts(peer.pubkey);
    assert.deepEqual(posts.map((p) => p.id), ["p1"]);
    assert.equal(posts[0].caption, "legit caption");
    assert.deepEqual(store.followingOf(peer.pubkey), [me.pubkey]);
    assert.deepEqual(seenProfiles, ["RealPeer"]);
    const saved = await store.getFeed(peer.pubkey);
    assert.equal(saved.profile?.display_name, "RealPeer");
    assert.equal(saved.deleted, undefined);
  });

  it("ignores forged radica_profile_<owner> fallback and accepts genuinely signed fallback", async () => {
    const storage = makeStorage();
    const me = makeIdentity(11);
    const peer = makeIdentity(12);
    storage.setItem(
      `freenet_feed_${peer.pubkey}`,
      JSON.stringify({ owner: peer.pubkey, posts: {}, following: [] }),
    );
    storage.setItem(
      `radica_profile_${peer.pubkey}`,
      JSON.stringify({ display_name: "ForgedFallback", bio: "", avatar_url: "", updated_at: 50, sig: "ff".repeat(64), v: 3 }),
    );

    const seen: string[] = [];
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: (_o, p) => seen.push(p.display_name),
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    const first = await store.getFeed(peer.pubkey);
    assert.equal(first.profile, undefined);
    assert.deepEqual(seen, []);

    const signedProf = await signProfile(peer, "SignedFallback", 60);
    storage.setItem(`radica_profile_${peer.pubkey}`, JSON.stringify(signedProf));
    const second = await store.getFeed(peer.pubkey);
    assert.equal(second.profile?.display_name, "SignedFallback");
    assert.deepEqual(seen, ["SignedFallback"]);
  });

  it("ignores forged tombstones in requeueLostDeletions while requeuing valid signed tombstones", async () => {
    const storage = makeStorage();
    const me = makeIdentity(13);
    const p1 = await signPost(me, "p1", "keep me", 100);
    const p2 = await signPost(me, "p2", "delete me", 200);
    const validDelP2 = await me.sign(deleteMsg3(me.pubkey, "p2"));

    storage.setItem(
      `freenet_feed_${me.pubkey}`,
      JSON.stringify({
        owner: me.pubkey,
        posts: {},
        following: [],
        deleted: {
          p1: { sig: "ff".repeat(64), v: 3 },
          p2: { sig: validDelP2, v: 3 },
        },
      }),
    );

    const scheduled: Array<() => void> = [];
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
      schedule: (fn) => scheduled.push(fn),
    });

    await store.takeFeed(
      me.pubkey,
      JSON.stringify({ owner: me.pubkey, posts: { p1, p2 }, following: [] }),
    );

    assert.equal(scheduled.length, 1);
    const stored = JSON.parse(storage.getItem(`freenet_feed_${me.pubkey}`)!);
    assert.ok(stored.posts.p1);
    assert.equal(stored.posts.p2, undefined);
    assert.equal(stored.deleted?.p1, undefined);
    assert.equal(stored.deleted?.p2?.sig, validDelP2);
  });

  it("migrateOwnFeed keeps valid Viso-delegated comment and drops non-PoW non-owner v3 comment", async () => {
    const storage = makeStorage();
    const me = makeIdentity(14);
    const visoPeer = await makeVisoIdentity(15, 16);
    const noPowPeer = makeIdentity(17);

    const legacyPost = await signLegacyPost(me, "p1", "own post", 100);

    // Valid Viso-delegated non-owner v3 comment with 12-bit PoW
    const visoComment: Comment = {
      id: "c_viso",
      post_id: "p1",
      author: visoPeer.pubkey,
      text: "viso delegated comment",
      timestamp: 200,
      v: 3,
      cert: visoPeer.cert,
      nonce: 0,
      sig: "",
    };
    visoComment.nonce = grindNonce((n) => commentMsg3(me.pubkey, { ...visoComment, nonce: n }), 0);
    visoComment.sig = await visoPeer.sign(commentMsg3(me.pubkey, visoComment));

    // Non-owner v3 comment with valid signature but missing 12-bit BLAKE3 PoW
    let badNonce = 0;
    while (powBits(commentMsg3(me.pubkey, { id: "c_nopow", post_id: "p1", author: noPowPeer.pubkey, text: "no pow", timestamp: 201, nonce: badNonce })) >= FEED_POW_BITS) {
      badNonce++;
    }
    const noPowComment: Comment = {
      id: "c_nopow",
      post_id: "p1",
      author: noPowPeer.pubkey,
      text: "no pow",
      timestamp: 201,
      v: 3,
      nonce: badNonce,
      sig: "",
    };
    noPowComment.sig = await noPowPeer.sign(commentMsg3(me.pubkey, noPowComment));

    legacyPost.comments = {
      [`${visoPeer.pubkey}:c_viso`]: visoComment,
      [`${noPowPeer.pubkey}:c_nopow`]: noPowComment,
    };

    storage.setItem(
      `freenet_feed_${me.pubkey}`,
      JSON.stringify({ owner: me.pubkey, posts: { p1: legacyPost }, following: [] }),
    );

    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
    });

    await store.migrateOwnFeed(me);
    const migrated = await store.getFeed(me.pubkey);
    assert.equal(migrated.posts.p1.v, 3);
    assert.ok(migrated.posts.p1.comments[`${visoPeer.pubkey}:c_viso`]);
    assert.equal(migrated.posts.p1.comments[`${noPowPeer.pubkey}:c_nopow`], undefined);
  });

  it("takeFeed re-runs lightFeed when sanitization drops records (json !== text) even if light was supplied", async () => {
    const storage = makeStorage();
    const me = makeIdentity(18);
    const peer = makeIdentity(19);
    const validPost = await signPost(peer, "p_valid", "clean", 100);
    const forgedPost: Post = { ...validPost, id: "p_forged", caption: "forged", sig: "ff".repeat(64) };

    let lightCalls = 0;
    const seenProfiles: string[] = [];
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me.pubkey,
      onPeerProfile: (_o, p) => seenProfiles.push(p.display_name),
      onChanged: () => {},
      yieldToMain: async () => {},
      lightFeed: async (raw, delta) => {
        lightCalls++;
        return lightFeedAsync(raw, delta);
      },
    });

    const dirtyText = JSON.stringify({
      owner: peer.pubkey,
      profile: { display_name: "ForgedName", bio: "", avatar_url: "", updated_at: 999, sig: "ff".repeat(64), v: 3 },
      posts: { p_valid: validPost, p_forged: forgedPost },
      following: [],
    });
    const staleLight: LightFeed = {
      posts: [forgedPost, validPost],
      profile: { display_name: "ForgedName", bio: "", avatar_url: "", updated_at: 999, sig: "ff".repeat(64), v: 3 },
      total: 2,
      following: [],
    };

    await store.takeFeed(peer.pubkey, dirtyText, staleLight);
    assert.equal(lightCalls, 1);
    assert.deepEqual(seenProfiles, []);
    assert.equal(store.knownPostCount(), 1);
    assert.deepEqual((await store.peerPosts(peer.pubkey)).map((p) => p.id), ["p_valid"]);

    // Clean text with supplied light reuses light without re-running lightFeed
    const cleanPeer = makeIdentity(20);
    const cleanPost = await signPost(cleanPeer, "p_clean", "clean", 200);
    const cleanProf = await signProfile(cleanPeer, "CleanPeer", 200);
    const cleanText = JSON.stringify({
      owner: cleanPeer.pubkey,
      profile: cleanProf,
      posts: { p_clean: cleanPost },
      following: [],
    });
    const cleanLight: LightFeed = { posts: [cleanPost], profile: cleanProf, total: 1, following: [] };
    await store.takeFeed(cleanPeer.pubkey, cleanText, cleanLight);
    assert.equal(lightCalls, 1);
    assert.deepEqual(seenProfiles, ["CleanPeer"]);
  });

  const offlineStore = (storage: FeedStorageLike, me: string) =>
    new FeedStore({
      storage,
      net: { getText: async () => null, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => false,
      me: () => me,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
    });

  it("a reader keeps a signed v3 video post (TASK-126)", async () => {
    const storage = makeStorage();
    const author = makeIdentity(21);
    const reader = makeIdentity(22);
    const p1 = await signPost(author, "p1", "photo", 100, { media_uri: `radica-media:${"ab".repeat(32)}` });
    const pv = await signPost(author, "pv", "LIGHT OF SALVATION / old video art piece by me. #video #art", 200, {
      category: "moment",
      community_id: "art",
      is_nsfw: true,
      media_uri: `radica-video:${"aa".repeat(32)}:${"bb".repeat(32)}:${"dd".repeat(32)}`,
    });
    storage.setItem(`freenet_feed_${author.pubkey}`, JSON.stringify({ owner: author.pubkey, posts: { p1, pv }, following: [] }));

    const store = offlineStore(storage, reader.pubkey);
    assert.deepEqual((await store.peerPosts(author.pubkey)).map((p) => p.id), ["pv", "p1"]);
    assert.ok((await store.getFeed(author.pubkey)).posts.pv);
  });

  it("peerPosts(me) never rewrites my stored feed (TASK-126)", async () => {
    const storage = makeStorage();
    const me = makeIdentity(23);
    const p1 = await signPost(me, "p1", "canonical", 100);
    const pi = await signPost(me, "pi", "media the reader whitelist rejects", 200, { media_uri: "ipfs://x" });
    const key = `freenet_feed_${me.pubkey}`;
    const stored = JSON.stringify({ owner: me.pubkey, posts: { p1, pi }, following: [] });
    storage.setItem(key, stored);

    const store = offlineStore(storage, me.pubkey);
    await store.peerPosts(me.pubkey);
    assert.equal(storage.getItem(key), stored);
    assert.deepEqual(Object.keys((await store.getFeed(me.pubkey)).posts).sort(), ["p1", "pi"]);
  });
});

describe("FeedStore own profile (TASK-145)", () => {
  function setup(getText: FeedNetworkAdapter["getText"], online = true) {
    const storage = makeStorage();
    const me = makeIdentity(31);
    const store = new FeedStore({
      storage,
      net: { getText, push: async () => {}, liveAge: () => null, liveIds: () => [] },
      isConnected: () => online,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
      schedule: () => {},
    });
    const keep = (profile?: ProfileInfo) => storage.setItem(`freenet_feed_${me.pubkey}`, JSON.stringify({ owner: me.pubkey, posts: {}, following: [], ...(profile && { profile }) }));
    const saveApart = (profile: ProfileInfo) => storage.setItem(`radica_profile_${me.pubkey}`, JSON.stringify(profile));
    const shown = async () => (await store.getFeed(me.pubkey)).profile?.display_name;
    const stored = (): FeedState => JSON.parse(storage.getItem(`freenet_feed_${me.pubkey}`)!);
    return { store, me, keep, saveApart, shown, stored };
  }

  it("refresh says whether the network answered", async () => {
    const pk = makeIdentity(31).pubkey;
    const text = setup(async () => JSON.stringify({ owner: pk, posts: {}, following: [] }));
    assert.equal(await text.store.refresh(pk), true);
    assert.equal(await text.store.refresh(pk), false, "throttled");
    assert.equal(await text.store.refresh(pk, true), true, "forced");
    text.store.feedsPaused = true;
    assert.equal(await text.store.refresh("a".repeat(64)), false, "paused");
    assert.equal(await setup(async () => null).store.refresh(pk), true, "no such feed is an answer");
    assert.equal(await setup(async () => null, false).store.refresh(pk, true, true), false, "offline");
    assert.equal(await setup(async () => { throw new Error("timeout"); }).store.refresh(pk, true, true), false, "failed read");
    assert.equal(await setup(async () => "{oops").store.refresh(pk, true, true), false, "unreadable answer");
  });

  it("getFeed takes the profile saved apart only when it is newer and signed by its owner", async () => {
    const h = setup(async () => null, false);
    const at = (name: string, ts: number) => signProfile(h.me, name, ts);
    h.saveApart(await at("only", 10));
    assert.equal(await h.shown(), "only", "no stored feed");
    h.keep();
    assert.equal(await h.shown(), "only", "a stored feed without a profile");
    h.keep(await at("feed", 20));
    assert.equal(await h.shown(), "feed", "older one ignored");
    h.saveApart(await at("newer", 30));
    assert.equal(await h.shown(), "newer");
    h.saveApart({ ...(await at("newer", 30)), display_name: "forged" });
    assert.equal(await h.shown(), "feed", "badly signed one ignored");
  });

  it("migrateOwnFeed leaves a v3 profile as it is and signs an older one", async () => {
    let h = setup(async () => null, false);
    const v3 = await signProfile(h.me, "Ada", 10);
    h.keep(v3);
    await h.store.migrateOwnFeed(h.me);
    assert.equal(JSON.stringify(h.stored().profile), JSON.stringify(v3));

    const { v: _v, ...old } = { ...v3, bio: "hello" };
    old.sig = await h.me.sign(formatProfileSignatureMessage(h.me.pubkey, old.display_name, old.bio, old.avatar_url, old.enc_pub!, old.updated_at));
    h = setup(async () => null, false); // it runs once per browser
    h.keep(old);
    await h.store.migrateOwnFeed(h.me);
    const p = h.stored().profile!;
    assert.deepEqual([p.v, p.display_name, p.bio], [3, "Ada", "hello"]);
    assert.ok(p.updated_at > 10);
    assert.equal(await ed.verifyAsync(p.sig, enc.encode(profileMsg4(h.me.pubkey, p)), h.me.pubkey), true);
  });
});

// TASK-154: the shipped copy of old comments and likes is for readers only.
describe("FeedStore: frozen old comments and likes", () => {
  async function rig(owner: UserIdentity, opts: { me?: string; fan: UserIdentity; post?: Post }) {
    const storage = makeStorage();
    const pushed: FeedState[] = [];
    const state: { frozen?: SnapshotPosts } = {
      frozen: {
        p1: { comments: { [`${opts.fan.pubkey}:c1`]: await oldComment(opts.fan, "p1", "c1") }, likes: { [opts.fan.pubkey]: await oldLike(opts.fan, owner, "p1") } },
        gone: { comments: { [`${opts.fan.pubkey}:c2`]: await oldComment(opts.fan, "gone", "c2") } }, // a post the feed no longer holds
      },
    };
    const p2 = await signPost(owner, "p2", "no old records", 90);
    const feed: FeedState = { owner: owner.pubkey, posts: { p1: opts.post ?? (await signPost(owner, "p1", "hi", 100)), p2 }, following: [] };
    storage.setItem(`freenet_feed_${owner.pubkey}`, JSON.stringify(feed));
    const store = new FeedStore({
      storage,
      net: { getText: async () => null, push: async (_id, v) => void pushed.push(v as FeedState), liveAge: () => null, liveIds: () => [] },
      isConnected: () => true,
      me: () => opts.me ?? "",
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
      frozen: (o) => (o === owner.pubkey ? state.frozen : undefined),
    });
    return { store, storage, pushed, state, key: `${opts.fan.pubkey}:c1`, raw: () => storage.getItem(`freenet_feed_${owner.pubkey}`)! };
  }

  it("getFeed and peerPosts show them on the posts the feed still holds, without touching storage", async () => {
    const [owner, fan] = [makeIdentity(31), makeIdentity(32)];
    const r = await rig(owner, { fan });
    const before = r.raw();
    const feed = await r.store.getFeed(owner.pubkey);
    assert.deepEqual(Object.keys(feed.posts).sort(), ["p1", "p2"], "an old comment brings no deleted post back");
    assert.equal(feed.posts.p1.comments[r.key].text, "text c1");
    assert.equal(feed.posts.p1.likes[fan.pubkey].liked, true);
    const posts = await r.store.peerPosts(owner.pubkey);
    assert.equal(posts.find((p) => p.id === "p1")!.comments[r.key].text, "text c1");
    assert.equal(posts.length, 2);
    assert.equal(r.raw().includes("text c1"), false);
    assert.equal(before.includes("text c1"), false);
  });

  it("a record of the feed wins under the same key", async () => {
    const [owner, fan] = [makeIdentity(33), makeIdentity(34)];
    const c: Comment = { id: "c1", post_id: "p1", author: fan.pubkey, text: "", timestamp: 100, sig: "", v: 3, nonce: 0 }; // deleted since
    c.nonce = grindNonce((nonce) => commentMsg3(owner.pubkey, { ...c, nonce }), FEED_POW_BITS);
    c.sig = await fan.sign(commentMsg3(owner.pubkey, c));
    const r = await rig(owner, { fan, post: await signPost(owner, "p1", "hi", 100, { comments: { [`${fan.pubkey}:c1`]: c } }) });
    const feed = await r.store.getFeed(owner.pubkey);
    assert.equal(feed.posts.p1.comments[r.key].text, "");
    assert.equal(feed.posts.p1.likes[fan.pubkey].liked, true);
  });

  it("the same objects while nothing changes; new ones when the copy arrives or changes, others untouched", async () => {
    const [owner, fan] = [makeIdentity(35), makeIdentity(36)];
    const r = await rig(owner, { fan });
    const copy = r.state.frozen;
    r.state.frozen = undefined;
    const bare = (await r.store.getFeed(owner.pubkey)).posts;
    const barePeer = await r.store.peerPosts(owner.pubkey);
    r.state.frozen = copy;
    const got = (await r.store.getFeed(owner.pubkey)).posts;
    assert.notEqual(got, bare);
    assert.deepEqual(bare.p1.comments, {}, "merged on copies");
    assert.equal(got.p2, bare.p2);
    assert.equal((await r.store.getFeed(owner.pubkey)).posts, got);
    const peer = await r.store.peerPosts(owner.pubkey);
    assert.notEqual(peer, barePeer);
    assert.equal(await r.store.peerPosts(owner.pubkey), peer);
    r.state.frozen = {};
    assert.equal((await r.store.getFeed(owner.pubkey)).posts, bare);
  });

  it("saving a feed read with them stores and sends none", async () => {
    const [owner, fan] = [makeIdentity(37), makeIdentity(38)];
    const r = await rig(owner, { fan, me: owner.pubkey });
    const feed = await r.store.getFeed(owner.pubkey);
    assert.ok(feed.posts.p1.comments[r.key]);
    await r.store.saveFeed(feed, { owner: owner.pubkey, posts: { p1: feed.posts.p1 }, following: [] });
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(r.raw().includes(fan.pubkey), false);
    assert.equal(r.pushed.length > 0, true);
    assert.equal(JSON.stringify(r.pushed).includes(fan.pubkey), false);
  });

  it("the own feed's sync and migration never see them", async () => {
    const [owner, fan] = [makeIdentity(39), makeIdentity(40)];
    const r = await rig(owner, { fan, me: owner.pubkey, post: await signLegacyPost(owner, "p1", "hi", 100) });
    await r.store.syncOwnFeed(owner);
    await new Promise((res) => setTimeout(res, 20));
    assert.equal(r.storage.getItem(`radica_feed_v4_${owner.pubkey}`), "1", "it did migrate");
    assert.equal(r.raw().includes(fan.pubkey), false);
    assert.equal(JSON.stringify(r.pushed).includes(fan.pubkey), false);
    assert.ok((await r.store.getFeed(owner.pubkey)).posts.p1.comments[r.key], "and readers still do");
  });
});

describe("FeedStore: who a person follows, or not known yet (TASK-172)", () => {
  it("unknown until the network answered; no feed counts as following nobody; my own follows are the stored ones", async () => {
    const [me, peer] = [makeIdentity(31), makeIdentity(32)];
    const storage = makeStorage();
    let answer: string | null | Error = new Error("timeout");
    const store = new FeedStore({
      storage,
      net: {
        getText: async () => {
          if (answer instanceof Error) throw answer;
          return answer;
        },
        push: async () => {},
        liveAge: () => null,
        liveIds: () => [],
      },
      isConnected: () => true,
      me: () => me.pubkey,
      onPeerProfile: () => {},
      onChanged: () => {},
      yieldToMain: async () => {},
    });
    const feedOf = async (who: UserIdentity, following: string[], at: number) =>
      JSON.stringify({ owner: who.pubkey, posts: {}, following, following_updated_at: at, following_v: 3, following_sig: await who.sign(followingMsg3(who.pubkey, at, following)) });

    storage.setItem(`freenet_feed_${peer.pubkey}`, await feedOf(peer, [me.pubkey], 1));
    assert.deepEqual([store.followingKnown(peer.pubkey), store.hasRead(peer.pubkey)], [undefined, false], "stored earlier is not read this session");
    await store.refresh(peer.pubkey, true);
    assert.deepEqual([store.followingKnown(peer.pubkey), store.hasRead(peer.pubkey)], [undefined, false], "a timeout is not an answer");
    assert.deepEqual(store.followingOf(peer.pubkey), []);

    answer = await feedOf(peer, [me.pubkey], 2);
    await store.refresh(peer.pubkey, true);
    assert.deepEqual([store.followingKnown(peer.pubkey), store.hasRead(peer.pubkey)], [[me.pubkey], true]);
    await store.applyChange(peer.pubkey, { state: await feedOf(peer, [], 3) });
    assert.deepEqual(store.followingKnown(peer.pubkey), [], "a later unfollow arrives by itself");

    const nobody = makeIdentity(33).pubkey;
    answer = null;
    await store.refresh(nobody, true);
    assert.deepEqual([store.followingKnown(nobody), store.hasRead(nobody)], [[], true], "no such feed");

    answer = await feedOf(me, [peer.pubkey], 4);
    await store.refresh(me.pubkey, true);
    assert.deepEqual(store.followingKnown(me.pubkey), [peer.pubkey]);
    storage.setItem(`freenet_feed_${me.pubkey}`, await feedOf(me, [], 5)); // unfollowed here, not sent yet
    assert.deepEqual(store.followingKnown(me.pubkey), []);
  });
});
