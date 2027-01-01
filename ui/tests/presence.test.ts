// TASK-172: the online dot. First presence.ts alone (its clock, network and eligibility injected), then the real client
// with its network stubbed. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import {
  MAX_PRESENCE_PEERS,
  PRESENCE_BEAT_MS,
  PRESENCE_FRESH_MS,
  PRESENCE_HIDDEN_MS,
  PRESENCE_KEY_PREFIX,
  PRESENCE_KEY_RETRY_MS,
  PRESENCE_SKEW_MS,
  beatEntry,
  createPresence,
  presenceKeyOf,
  type PresenceRecord,
  type Standing,
} from "../src/presence.ts";
import { LogStore } from "../src/logStore.ts";
import { stateSlotFor, type LogEntry } from "../src/logfold.ts";
import { LIVE_RECHECK_MS } from "../src/refresh.ts";
import { safeStorage } from "../src/storage.ts";

// node cannot load the wasm/css/url assets nor the image model (as calls.test.ts)
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@desert-ant-labs/moderator" || /\.(wasm|css)$|\?url$|\.wasm\?/.test(spec)) return { url: "stub:asset", shortCircuit: true };
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".")) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
  load: (url, ctx, next) => (url === "stub:asset" ? { format: "module", source: "export default ''; export const Moderator = {}", shortCircuit: true } : next(url, ctx)),
});
delete (globalThis as any).BroadcastChannel; // the client singleton would keep the test process open
// a client without a node leaves long request timers behind: they must not hold the test process open
const st = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => {
  const t = st(f, ms, ...a);
  if ((ms ?? 0) >= 2000) t.unref();
  return t;
}) as typeof setTimeout;
const { FreenetClient } = await import("../src/freenet.ts");

const ME = "a".repeat(64);
const P = "b".repeat(64);
const Q = "c".repeat(64);
type Entries = Record<string, LogEntry>;
const settle = () => new Promise((r) => setTimeout(r, 15));

/** The real entry check of the log store (shape, author, signature). */
const checker = new LogStore({ storage: { getItem: () => null, setItem() {} }, net: {} as any, isConnected: () => false, identity: () => null, onApplied() {}, onChanged() {} });

function rig(o: { map?: Map<string, string>; logs?: Record<string, Entries> } = {}) {
  const map = o.map ?? new Map<string, string>();
  const c = {
    map,
    logs: o.logs ?? ({} as Record<string, Entries>), // the network
    me: ME,
    now: 1e12,
    hidden: 0,
    connected: true,
    settled: true,
    peers: [P, Q],
    standing: { [P]: "yes", [Q]: "yes" } as Record<string, Standing>,
    keys: {} as Record<string, string[]>,
    /** Everything that left or was asked, in order: "beat", "key", "read", "save". */
    did: [] as string[],
    pushes: [] as { log: string; e: LogEntry }[],
    sent: [] as { peer: string; key: string; slot: string }[],
    reads: [] as string[],
    pushFails: false,
    acks: true,
    persistFails: false,
    whileSealing: async () => {},
    rec: (): PresenceRecord => JSON.parse(map.get(PRESENCE_KEY_PREFIX + c.me)!),
    p: null as unknown as ReturnType<typeof createPresence>,
  };
  c.p = createPresence({
    store: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
        c.did.push("save");
      },
    },
    persist: async () => {
      if (c.persistFails) throw new Error("disk full");
    },
    me: () => c.me,
    now: () => c.now,
    hiddenFor: () => c.hidden,
    connected: () => c.connected,
    settled: () => c.settled,
    peers: () => c.peers,
    standing: (p) => c.standing[p] ?? "no",
    sendKey: async (peer, key, slot, allowed, onPushed) => {
      assert.equal(c.rec().given[peer], false, "written down as given before it is sent");
      await c.whileSealing();
      if (!allowed()) return;
      c.did.push("key");
      c.sent.push({ peer, key, slot });
      if (c.acks) onPushed();
    },
    keysOf: async (p) => c.keys[p] ?? [],
    push: async (log, entries) => {
      const [e] = Object.values(entries);
      c.did.push("beat");
      c.pushes.push({ log, e });
      if (c.pushFails) throw new Error("no answer");
      c.logs[log] = entries;
    },
    read: async (log) => {
      c.reads.push(log);
      return c.logs[log] ?? null;
    },
    liveAge: () => null,
    verified: (log, entries) => checker.verified(log, entries),
  });
  return c;
}
type Rig = ReturnType<typeof rig>;

const on = async (c: Rig) => {
  c.p.setOn(true);
  await settle();
};
const later = async (c: Rig, ms: number) => {
  c.now += ms;
  await c.p.tick();
};
const isOn = (e: LogEntry) => JSON.parse(e.body).on;
/** A reader for whom P's devices beat with `seeds`, each beat `on` at `ts`. */
function reader(devices: { seed: string; ts?: number; on?: boolean }[]) {
  const c = rig();
  c.peers = [P];
  c.keys[P] = devices.map((d) => presenceKeyOf(d.seed));
  for (const d of devices) {
    const e = beatEntry(d.seed, d.on ?? true, d.ts ?? c.now);
    c.logs[`presence/${e.author}`] = { [`${e.author}:${e.id}`]: e };
  }
  return c;
}
const seedOf = (n: number) => n.toString(16).padStart(64, "0");

// ---- the module ----

test("presence: off, nothing is sent or read, and nobody is online", async () => {
  const c = rig();
  c.keys[P] = [presenceKeyOf(seedOf(1))];
  await c.p.tick();
  await later(c, PRESENCE_BEAT_MS);
  c.p.close();
  assert.deepEqual([c.did, c.reads, c.p.isOn(), c.p.isOnline(P)], [[], [], false, false]);
});

test("presence: signed out it stays off, a damaged record counts as off", async () => {
  const c = rig();
  await on(c);
  c.me = "";
  assert.equal(c.p.isOn(), false);
  c.me = ME;
  assert.equal(c.p.isOn(), true);
  for (const bad of ["{", "null", '{"on":true}', JSON.stringify({ ...c.rec(), seed: "zz" }), JSON.stringify({ ...c.rec(), given: null })]) {
    c.map.set(PRESENCE_KEY_PREFIX + ME, bad);
    assert.equal(c.p.isOn(), false, bad);
  }
});

test("presence: nothing leaves before what I decided was read, nor offline; the choice is kept", async () => {
  const c = rig();
  c.settled = false;
  c.standing[P] = "no";
  await on(c);
  await later(c, PRESENCE_BEAT_MS);
  c.p.close();
  assert.equal(c.p.isOn(), true);
  assert.deepEqual([c.pushes, c.sent, c.reads], [[], [], []]);
  c.settled = true;
  c.connected = false;
  await later(c, PRESENCE_BEAT_MS);
  assert.deepEqual([c.pushes, c.sent, c.reads], [[], [], []]);
  c.connected = true;
  await c.p.tick();
  assert.equal(c.pushes.length, 1);
  assert.deepEqual(c.sent.map((s) => s.peer), [Q]);
});

test("presence: a beat names nobody and is signed by the presence key alone", async () => {
  const c = rig();
  await on(c);
  const [{ log, e }] = c.pushes;
  const key = presenceKeyOf(c.rec().seed);
  assert.equal(log, `presence/${key}`);
  assert.deepEqual(Object.keys(e).sort(), ["author", "body", "id", "nonce", "sig", "ts", "v"], "no cert, no other field");
  assert.deepEqual([e.author, e.body, e.id], [key, '{"type":"presence","on":true}', stateSlotFor({ type: "presence" })]);
  for (const who of [ME, P, Q, c.rec().slot, c.rec().seed]) assert.ok(!JSON.stringify([log, e]).includes(who), who.slice(0, 4));
  assert.equal((await checker.verified(log, c.logs[log])).length, 1, "the log takes it as its owner's entry");
  // the key is random: not derived from the persona, and another one for the next persona or device
  const other = rig();
  await on(other);
  assert.notEqual(other.rec().seed, c.rec().seed);
  assert.notEqual(other.rec().slot, c.rec().slot);
});

test("presence: one beat a minute however many peers, all in one slot; each key is given once, after the first beat", async () => {
  const c = rig();
  await on(c);
  assert.deepEqual(c.did.filter((d) => d !== "save"), ["beat", "key", "key"]);
  assert.deepEqual(c.sent.map((s) => [s.peer, s.key, s.slot]), [P, Q].map((p) => [p, presenceKeyOf(c.rec().seed), c.rec().slot]));
  assert.deepEqual(c.rec().given, { [P]: true, [Q]: true });
  await later(c, PRESENCE_BEAT_MS - 1);
  assert.equal(c.pushes.length, 1);
  await later(c, 1);
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 3);
  assert.equal(new Set(c.pushes.map((x) => x.e.id)).size, 1);
  assert.equal(c.sent.length, 2);
  // the next start of the app gives nothing again either: that would tell when I come online
  const again = rig({ map: c.map });
  await again.p.tick();
  assert.deepEqual([again.pushes.length, again.sent.length], [1, 0]);
  assert.equal(again.pushes[0].log, c.pushes[0].log);
});

test("presence: no key is given while the first beat has not reached the network", async () => {
  const c = rig();
  c.pushFails = true;
  await on(c);
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 2);
  assert.deepEqual([c.sent, c.rec().given], [[], {}]);
});

test("presence: someone not yet known to be eligible gets no key, is not read or shown, and does not replace the key", async () => {
  const c = rig();
  c.standing[P] = "unknown";
  const theirs = beatEntry(seedOf(7), true, c.now);
  c.keys[P] = [theirs.author];
  c.logs[`presence/${theirs.author}`] = { [`${theirs.author}:${theirs.id}`]: theirs };
  await on(c);
  assert.deepEqual(c.sent.map((s) => s.peer), [Q]);
  assert.deepEqual([c.reads, c.p.isOnline(P)], [[], false]);
  // given while eligible, then unknown (the next start of the app): the key stays
  c.standing[P] = "yes";
  await c.p.tick();
  assert.equal(c.p.isOnline(P), true);
  const { seed } = c.rec();
  c.standing[P] = "unknown";
  assert.equal(c.p.isOnline(P), false, "at once, without waiting for a tick");
  await later(c, PRESENCE_BEAT_MS);
  assert.deepEqual([c.rec().seed, c.rec().given[P]], [seed, true]);
});

test("presence: when someone who has the key is out, it is replaced before the next beat and only the others get the new one", async () => {
  const c = rig();
  await on(c);
  const old = c.rec();
  c.standing[P] = "no";
  c.did.length = c.sent.length = 0;
  await later(c, 10_000);
  assert.equal(c.did[0], "save", "the new key is saved before anything is sent");
  assert.notEqual(c.rec().seed, old.seed);
  assert.equal(c.rec().slot, old.slot, "same slot: it replaces the old entry in the others' inboxes");
  assert.equal(c.pushes.length, 2, "beats at once with the new key");
  assert.equal(c.pushes[1].log, `presence/${presenceKeyOf(c.rec().seed)}`);
  assert.deepEqual(c.sent.map((s) => [s.peer, s.key]), [[Q, presenceKeyOf(c.rec().seed)]]);
  assert.deepEqual(c.rec().given, { [Q]: true });
  // eligible again: they get the new key, which is not replaced a second time
  const { seed } = c.rec();
  c.standing[P] = "yes";
  await later(c, 10_000);
  assert.deepEqual([c.sent.at(-1)!.peer, c.rec().seed], [P, seed]);
});

test("presence: a key that was only maybe sent counts as given, also after a crash", async () => {
  const c = rig();
  c.acks = false;
  await on(c);
  assert.deepEqual(c.rec().given, { [P]: false, [Q]: false });
  const { seed } = c.rec();
  const restarted = rig({ map: new Map(c.map) });
  restarted.standing[P] = "no";
  await restarted.p.tick();
  assert.notEqual(restarted.rec().seed, seed);
  assert.ok(restarted.pushes.every((x) => x.e.author !== presenceKeyOf(seed)));
  // not acknowledged: tried again, at most once a minute
  assert.equal(c.sent.length, 2);
  await later(c, 10_000);
  assert.equal(c.sent.length, 2);
  await later(c, PRESENCE_KEY_RETRY_MS);
  assert.equal(c.sent.length, 4);
});

test("presence: no key leaves when it cannot be written down first", async () => {
  const c = rig();
  c.persistFails = true;
  await on(c);
  await c.p.tick().catch(() => {});
  assert.deepEqual(c.sent, []);
});

test("presence: blocked, switched off, signed out or disconnected while the key is being sealed: it is not sent", async () => {
  const changes: Record<string, (c: Rig) => void> = {
    blocked: (c) => (c.standing[P] = "no"),
    unknown: (c) => (c.standing[P] = "unknown"),
    off: (c) => c.p.setOn(false),
    disconnected: (c) => (c.connected = false),
    "another persona": (c) => {
      c.me = "d".repeat(64);
      c.p.reset();
    },
  };
  for (const [name, change] of Object.entries(changes)) {
    const c = rig();
    c.peers = [P];
    // the rig's sendKey checks the record of the persona it started with, so change only once inside
    c.whileSealing = async () => change(c);
    await on(c);
    assert.deepEqual(c.sent, [], name);
  }
});

test("presence: once someone with the key is out, nothing more is signed with it, not even the last word", async () => {
  for (const end of ["off", "close"] as const) {
    const c = rig();
    await on(c);
    c.standing[P] = "no"; // no tick since
    if (end === "off") c.p.setOn(false);
    else c.p.close();
    await settle();
    assert.equal(c.pushes.length, 1, end);
  }
});

test("presence: a second window does not sign with the key another window replaced", async () => {
  const a = rig();
  await on(a);
  const b = rig({ map: a.map, logs: a.logs });
  await b.p.tick();
  assert.equal(b.pushes[0].e.author, a.pushes[0].e.author, "one device, one key");
  a.standing[P] = b.standing[P] = "no";
  await later(a, 10_000); // window A replaces the key; B is closed before its next tick
  const old = b.pushes[0].e.author;
  assert.notEqual(presenceKeyOf(a.rec().seed), old);
  b.now += 10_000;
  b.p.close();
  await settle();
  assert.deepEqual(b.pushes.slice(1).filter((x) => x.e.author === old), []);
});

test("presence: a failed beat is forgotten, never sent again later", async () => {
  const c = rig();
  await on(c);
  c.pushFails = true;
  await later(c, PRESENCE_BEAT_MS);
  const lost = c.pushes[1].e;
  c.pushFails = false;
  await later(c, 10_000);
  assert.equal(c.pushes.length, 2);
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 3);
  assert.ok(c.pushes[2].e.ts > lost.ts);
  assert.deepEqual([...c.map.keys()], [PRESENCE_KEY_PREFIX + ME], "no beat is stored");
  assert.ok(!c.map.get(PRESENCE_KEY_PREFIX + ME)!.includes(lost.sig));
});

test("presence: no second beat while one is in flight", async () => {
  const c = rig();
  let answer = () => {};
  const slow = createPresence({
    store: { getItem: (k) => c.map.get(k) ?? null, setItem: (k, v) => void c.map.set(k, v) },
    persist: async () => {}, me: () => ME, now: () => c.now, hiddenFor: () => 0, connected: () => true, settled: () => true, peers: () => [], standing: () => "no",
    sendKey: async () => {}, keysOf: async () => [], read: async () => null, liveAge: () => null, verified: async () => [],
    push: (log, entries) => {
      c.pushes.push({ log, e: Object.values(entries)[0] });
      return new Promise((r) => (answer = r));
    },
  });
  slow.setOn(true);
  c.now += 3 * PRESENCE_BEAT_MS;
  void slow.tick();
  assert.equal(c.pushes.length, 1);
  answer();
  await settle();
  assert.equal(c.pushes.length, 2);
});

test("presence: after 5 minutes hidden the beats stop, back in view they start again", async () => {
  const c = rig();
  await on(c);
  c.hidden = PRESENCE_HIDDEN_MS - 1;
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 2);
  c.hidden = PRESENCE_HIDDEN_MS;
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 2);
  c.hidden = 0;
  await c.p.tick();
  assert.equal(c.pushes.length, 3);
});

test("presence: switching off and closing send one offline beat, newer than the last one even in the same millisecond", async () => {
  for (const end of ["off", "close"] as const) {
    const c = rig();
    await on(c);
    if (end === "off") c.p.setOn(false);
    else c.p.close();
    c.p.close();
    await settle();
    assert.equal(c.pushes.length, 2, end);
    assert.equal(isOn(c.pushes[1].e), false);
    assert.ok(c.pushes[1].e.ts > c.pushes[0].e.ts);
    assert.equal(c.pushes[1].e.author, c.pushes[0].e.author);
  }
  // offline: nothing to send, it expires by itself
  const c = rig();
  await on(c);
  c.connected = false;
  c.p.setOn(false);
  c.connected = true;
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, 1);
});

test("presence: online means a beat under 150 s old and at most 60 s ahead", async () => {
  const c = reader([{ seed: seedOf(1) }]);
  const at = c.now;
  await on(c);
  assert.equal(c.p.isOnline(P), true);
  assert.equal(c.p.isOnline(Q), false);
  for (const [now, want] of [[at + PRESENCE_FRESH_MS - 1, true], [at + PRESENCE_FRESH_MS, false], [at - PRESENCE_SKEW_MS, true], [at - PRESENCE_SKEW_MS - 1, false]] as const) {
    c.now = now;
    assert.equal(c.p.isOnline(P), want, `${now - at} ms`);
  }
  assert.deepEqual([PRESENCE_FRESH_MS, PRESENCE_SKEW_MS], [150_000, 60_000]);
});

test("presence: an offline beat takes the dot away, an older beat that comes late does not bring it back", async () => {
  const c = reader([{ seed: seedOf(1) }]);
  await on(c);
  let told = 0;
  const stop = c.p.onChange(() => told++);
  const key = presenceKeyOf(seedOf(1));
  const arrive = (e: LogEntry, as: "state" | "delta" = "delta") => c.p.changed(key, { [as]: JSON.stringify({ entries: { [`${e.author}:${e.id}`]: e } }) });
  await arrive(beatEntry(seedOf(1), false, c.now + 5));
  assert.deepEqual([c.p.isOnline(P), told], [false, 1]);
  await arrive(beatEntry(seedOf(1), true, c.now + 4));
  assert.deepEqual([c.p.isOnline(P), told], [false, 1]);
  await arrive(beatEntry(seedOf(1), true, c.now + 6), "state");
  assert.deepEqual([c.p.isOnline(P), told], [true, 2]);
  c.now += PRESENCE_FRESH_MS + 6;
  c.connected = false; // the dot expires without a node too
  await c.p.tick();
  assert.deepEqual([c.p.isOnline(P), told], [false, 3]);
  stop();
  c.p.setOn(false);
  assert.equal(told, 3, "unsubscribed");
});

test("presence: only the presence key itself can say it is online", async () => {
  const c = reader([]);
  const key = presenceKeyOf(seedOf(1));
  c.keys[P] = [key];
  const stranger = beatEntry(seedOf(2), true, c.now);
  const forged = { ...stranger, author: key };
  const moved = beatEntry(seedOf(1), false, c.now);
  c.logs[`presence/${key}`] = {
    [`${stranger.author}:${stranger.id}`]: stranger,
    [`${key}:${forged.id}`]: forged,
    [`${key}:x`]: { ...moved, id: "x", body: '{"type":"presence","on":true}' }, // body changed after signing
  };
  await on(c);
  assert.equal(c.p.isOnline(P), false);
});

test("presence: any of a peer's devices is enough, up to the 3 given", async () => {
  const old = 1e12 - PRESENCE_FRESH_MS;
  const second = reader([{ seed: seedOf(1), on: false }, { seed: seedOf(2) }]);
  await on(second);
  assert.equal(second.p.isOnline(P), true);
  const fourth = reader([{ seed: seedOf(1), ts: old }, { seed: seedOf(2), ts: old }, { seed: seedOf(3), ts: old }, { seed: seedOf(4) }]);
  await on(fourth);
  assert.equal(fourth.p.isOnline(P), false);
  assert.deepEqual(fourth.reads.sort(), [1, 2, 3].map((n) => `presence/${presenceKeyOf(seedOf(n))}`).sort());
});

test("presence: a log not there yet is asked for again at most once a minute", async () => {
  const c = reader([]);
  c.keys[P] = [presenceKeyOf(seedOf(1))];
  await on(c);
  await later(c, 10_000);
  assert.equal(c.reads.length, 1);
  await later(c, 60_000);
  assert.equal(c.reads.length, 2);
});

test("presence: a change of a log nobody I follow gave me is ignored, a reconnect reads the followed ones again", async () => {
  const c = reader([{ seed: seedOf(1) }]);
  await on(c);
  c.reads.length = 0;
  const mine = presenceKeyOf(c.rec().seed);
  await c.p.changed(mine);
  await c.p.changed(presenceKeyOf(seedOf(9)));
  assert.deepEqual(c.reads, []);
  await c.p.changed(presenceKeyOf(seedOf(1)));
  assert.equal(c.reads.length, 1);
  c.p.setOn(false);
  await c.p.changed(presenceKeyOf(seedOf(1)));
  assert.equal(c.reads.length, 1);
  assert.equal(c.p.isOnline(P), false);
});

test("presence: switching off forgets the dots and tells the page; switching on reads again", async () => {
  const c = reader([{ seed: seedOf(1) }]);
  await on(c);
  let told = 0;
  c.p.onChange(() => told++);
  c.p.setOn(false);
  assert.equal(c.p.isOnline(P), false);
  assert.equal(told, 1);
  const { seed } = c.rec();
  await on(c);
  assert.equal(c.p.isOnline(P), true);
  assert.equal(c.rec().seed, seed, "same key: nobody has to be given another");
});

test("presence: another persona has its own switch and key, and nothing of the one before", async () => {
  const c = reader([{ seed: seedOf(1) }]);
  await on(c);
  const first = c.rec();
  c.me = Q;
  c.p.reset();
  assert.deepEqual([c.p.isOn(), c.p.isOnline(P)], [false, false]);
  const n = c.pushes.length;
  await later(c, PRESENCE_BEAT_MS);
  assert.equal(c.pushes.length, n);
  await on(c);
  assert.notEqual(c.rec().seed, first.seed);
  assert.notEqual(c.rec().slot, first.slot);
  assert.equal(c.pushes.at(-1)!.e.author, presenceKeyOf(c.rec().seed));
});

test("presence: 30 conversations have a dot; the people known to be out take no place", async () => {
  const c = rig();
  const many = Array.from({ length: 50 }, (_, i) => (i + 1).toString(16).padStart(64, "0"));
  c.peers = many;
  many.forEach((p, i) => (c.standing[p] = i < 10 ? "no" : i < 15 ? "unknown" : "yes"));
  await on(c);
  assert.deepEqual(c.sent.map((s) => s.peer), many.slice(15, 10 + MAX_PRESENCE_PEERS));
});

// ---- the real client ----

type Person = { pk: string; identity: any };
function person(): Person {
  const sk = randomBytes(32);
  const pk = bytesToHex(ed25519.getPublicKey(sk));
  return { pk, identity: { pubkey: pk, secretKey: sk, encPub: pk, sign: async (m: string) => bytesToHex(ed25519.sign(new TextEncoder().encode(m), sk)) } };
}

/** The real client for `who`; `net` is the network's logs. Its own inbox, blocklist and feed still have to be read. */
function client(who: Person, net: Map<string, { entries: Entries }>, follows: Record<string, string[] | undefined>) {
  const c = new FreenetClient() as any;
  c.logs.scheduleRetry = () => 0;
  c.me = who.pk;
  c.identity = who.identity;
  c.isConnected = true;
  c.presenceRestored = true; // there is no delegate to say so
  c.encPubOf = async (pk: string) => pk;
  c.encPubsOf = async (pk: string) => [pk];
  c.pushed = [] as string[];
  c.net.push = async (id: string, v: { entries: Entries }) => {
    c.pushed.push(id);
    net.set(id, { entries: { ...net.get(id)?.entries, ...v.entries } });
  };
  c.net.get = async (id: string) => net.get(id) ?? null;
  c.net.getText = async () => null;
  c.net.liveAge = () => null;
  c.feeds.hasRead = (pk: string) => follows[pk] !== undefined;
  c.feeds.followingKnown = (pk: string) => follows[pk];
  c.feeds.refresh = async () => true;
  return c;
}
const chatOf = (a: string, b: string) => `freenet_chat_${[a, b].sort().join(":")}`;
const recOf = (pk: string): PresenceRecord => JSON.parse(safeStorage.getItem(PRESENCE_KEY_PREFIX + pk)!);

/** Two people who follow each other and have a DM. */
function pair() {
  const [A, B] = [person(), person()];
  const net = new Map<string, { entries: Entries }>();
  const follows: Record<string, string[] | undefined> = { [A.pk]: [B.pk], [B.pk]: [A.pk] };
  safeStorage.setItem(`freenet_chat_peers_${A.pk}`, JSON.stringify([B.pk]));
  safeStorage.setItem(`freenet_chat_peers_${B.pk}`, JSON.stringify([A.pk]));
  return { A, B, net, follows, a: client(A, net, follows), b: client(B, net, follows) };
}
async function until(what: string, ok: () => boolean, clients: any[]) {
  for (let i = 0; i < 100 && !ok(); i++) {
    await new Promise((r) => setTimeout(r, 50));
    for (const c of clients) {
      await c.refreshLog(`inbox/${c.me}`, true);
      await c.presence.tick();
    }
  }
  assert.ok(ok(), what);
}

test("presence client: both on, both see the dot; the key is sealed, leaves no trace in the chat, and no beat is kept", async () => {
  const { A, B, net, a, b } = pair();
  await a.setPresenceOn(true);
  await b.setPresenceOn(true);
  await until("both online", () => a.isPeerOnline(B.pk) && b.isPeerOnline(A.pk), [a, b]);

  const key = presenceKeyOf(recOf(A.pk).seed);
  const got = Object.values(net.get(`log:inbox/${B.pk}`)!.entries).filter((e) => e.body.includes("presence_key"));
  assert.equal(got.length, 1);
  const body = JSON.parse(got[0].body);
  assert.equal(got[0].author, A.pk);
  assert.equal(got[0].id, stateSlotFor({ type: "presence_key", slot: body.slot }));
  assert.deepEqual(Object.keys(body).sort(), ["enc_pub", "slot", "text", "to_enc_pub", "type"]);
  assert.match(body.text, /^e2e:/);
  assert.ok(!got[0].body.includes(key), "sealed");

  const beats = [...net].filter(([id]) => id.startsWith("log:presence/"));
  assert.deepEqual(beats.map(([id]) => id).sort(), [A, B].map((x) => `log:presence/${presenceKeyOf(recOf(x.pk).seed)}`).sort());
  for (const [id, { entries }] of beats) {
    assert.equal(Object.keys(entries).length, 1, "one entry however many beats");
    for (const { pk } of [A, B]) assert.ok(!JSON.stringify([id, entries]).includes(pk));
  }

  assert.deepEqual(safeStorage.keys().filter((k: string) => /log_presence|legacy_probed/.test(k)), []);
  assert.ok(![...a.logs.unsentLogs, ...b.logs.unsentLogs, ...a.logs.loadedLogs, ...b.logs.loadedLogs].some((l: string) => l.startsWith("presence/")));
  for (const { pk } of [A, B]) assert.equal(safeStorage.getItem(`freenet_notifs_${pk}`), null, "no notification");
  assert.deepEqual(JSON.parse(safeStorage.getItem(chatOf(A.pk, B.pk)) ?? "[]"), [], "no message, so no preview or unread mark");
});

test("presence client: a third person, and a log or a report, learn nothing of the key", async () => {
  const { A, B, net, a, b } = pair();
  const C = person();
  const lines: string[] = [];
  const real = { warn: console.warn, debug: console.debug, error: console.error, log: console.log };
  for (const k of Object.keys(real) as (keyof typeof real)[]) console[k] = (...x: unknown[]) => void lines.push(x.map((y) => (y instanceof Error ? y.stack : String(y))).join(" "));
  try {
    const push = a.net.push;
    await a.setPresenceOn(true);
    await until("A gave the key", () => recOf(A.pk).given[B.pk] === true, [a]);
    a.net.push = async (id: string) => {
      throw new Error(`could not reach ${id}`);
    };
    a.presence.close();
    await a.presence.tick();
    await settle();
    a.net.push = push;
    b.net.get = async (id: string) => {
      if (id.startsWith("log:presence/")) throw new Error(`timeout ${id}`);
      return net.get(id) ?? null;
    };
    await b.setPresenceOn(true);
    await until("B gave the key", () => recOf(B.pk).given[A.pk] === true, [b]);
  } finally {
    Object.assign(console, real);
  }
  for (const pk of [A.pk, B.pk]) assert.ok(!lines.some((l) => l.includes(presenceKeyOf(recOf(pk).seed)) || l.includes(recOf(pk).seed)), lines.join("\n"));
  // C reads B's inbox but cannot open the key
  const c = client(C, net, { [C.pk]: [A.pk], [A.pk]: [C.pk] });
  const [e] = Object.values(net.get(`log:inbox/${B.pk}`)!.entries).filter((x) => x.body.includes("presence_key"));
  const opened = await c.openDirect(C.identity, e, JSON.parse(e.body)).catch(() => "unreadable");
  assert.ok(!String(opened).includes(presenceKeyOf(recOf(A.pk).seed)));
});

test("presence client: nothing is sent before the stored data, inbox, blocklist and feed are all back", async () => {
  const { A, a, follows } = pair();
  const real = a.net.get;
  a.presenceRestored = false; // what the node kept did not come back complete
  await a.setPresenceOn(true);
  await until("own logs read", () => a.logs.hasLoaded(`inbox/${A.pk}`) && a.logs.hasLoaded(`blocklist/${A.pk}`), [a]);
  await a.presence.tick();
  assert.equal(a.presenceSettled(), false);
  a.presenceRestored = true;
  assert.equal(a.presenceSettled(), true);
  follows[A.pk] = undefined;
  assert.equal(a.presenceSettled(), false, "own feed not read");
  follows[A.pk] = [];
  for (const missing of ["inbox", "blocklist"]) {
    a.logs.loadedLogs.delete(`${missing}/${A.pk}`);
    a.net.get = async () => {
      throw new Error("timeout");
    };
    assert.equal(a.presenceSettled(), false, missing);
    await settle();
    assert.equal(a.presenceSettled(), false, `${missing}: a timeout is not an answer`);
    a.logs.loadedLogs.add(`${missing}/${A.pk}`);
  }
  a.net.get = real;
  assert.deepEqual(a.pushed.filter((id: string) => id.startsWith("log:")), []);
});

test("presence client: who is eligible, and each reason to be out replaces the key", async () => {
  const block = (owner: Person, target: string): LogEntry => ({ author: owner.pk, id: "b1", ts: 1, body: JSON.stringify({ type: "block", target, on: true }), sig: "x" });
  type Pair = ReturnType<typeof pair>;
  const outs: Record<string, (p: Pair) => void> = {
    "I unfollowed": ({ A, follows }) => (follows[A.pk] = []),
    "they unfollowed me": ({ B, follows }) => (follows[B.pk] = []),
    "I blocked": ({ A, B, a }) => a.logs.save(`blocklist/${A.pk}`, [block(A, B.pk)]),
    "they blocked me": ({ A, B, a }) => a.logs.save(`blocklist/${B.pk}`, [block(B, A.pk)]),
    "I hid them": ({ B }) => safeStorage.setItem("radica_hidden_users", JSON.stringify([B.pk])),
    "I removed the chat": ({ A, B, a }) => a.removeChatPeer(A.pk, B.pk),
  };
  for (const [name, out] of Object.entries(outs)) {
    const p = pair();
    assert.equal(p.a.presenceStanding(p.B.pk), "yes", name);
    await p.a.setPresenceOn(true);
    await until(`${name}: key given`, () => recOf(p.A.pk).given[p.B.pk] === true, [p.a]);
    const old = recOf(p.A.pk).seed;
    out(p);
    assert.equal(p.a.presenceStanding(p.B.pk), "no", name);
    const n = p.a.pushed.length;
    await p.a.presence.tick();
    await settle();
    assert.notEqual(recOf(p.A.pk).seed, old, name);
    assert.deepEqual(recOf(p.A.pk).given, {}, name);
    const sent = p.a.pushed.slice(n).filter((id: string) => id !== `log:inbox/${p.A.pk}`); // removing a chat is noted in my own inbox
    assert.deepEqual(sent, [`log:presence/${presenceKeyOf(recOf(p.A.pk).seed)}`], `${name}: only a beat of the new key`);
    safeStorage.removeItem("radica_hidden_users");
  }

  const { A, B, a, follows } = pair();
  assert.equal(a.presenceStanding(A.pk), "no", "Notes");
  follows[B.pk] = undefined;
  assert.equal(a.presenceStanding(B.pk), "unknown", "their feed not read yet");
  follows[B.pk] = [A.pk];
  safeStorage.setItem(`freenet_chat_peers_${A.pk}`, "[]");
  assert.equal(a.presenceStanding(B.pk), "unknown", "not in the list is not removed");
});

test("presence client: a feed that does not answer or does not exist is asked for again", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  const { B, a, follows } = pair();
  const asked: string[] = [];
  a.refresh = async (pk: string) => void asked.push(pk);
  a.refreshLog = async () => {};
  follows[B.pk] = undefined;
  a.presenceStanding(B.pk);
  a.presenceStanding(B.pk);
  assert.deepEqual(asked, [B.pk], "once");
  t.mock.timers.tick(60_000);
  a.presenceStanding(B.pk);
  assert.equal(asked.length, 2, "no answer: every minute");
  follows[B.pk] = []; // "no such feed" follows nobody, but may appear later
  assert.equal(a.presenceStanding(B.pk), "no");
  t.mock.timers.tick(LIVE_RECHECK_MS);
  a.presenceStanding(B.pk);
  assert.equal(asked.length, 3);
  a.net.liveAge = () => 0;
  t.mock.timers.tick(LIVE_RECHECK_MS);
  a.presenceStanding(B.pk);
  assert.equal(asked.length, 3, "subscribed: changes arrive by themselves");
});

test("presence client: two devices of one person take two slots, and either one shows them online", async () => {
  const { A, B, net, a, b, follows } = pair();
  await a.setPresenceOn(true);
  await until("first device", () => recOf(A.pk).given[B.pk] === true, [a]);
  const first = recOf(A.pk);
  safeStorage.removeItem(PRESENCE_KEY_PREFIX + A.pk); // the other device starts with nothing
  const a2 = client(A, net, follows);
  await a2.setPresenceOn(true);
  await until("second device", () => recOf(A.pk).given[B.pk] === true, [a2]);
  const second = recOf(A.pk);
  assert.notEqual(second.slot, first.slot);
  assert.equal(Object.values(net.get(`log:inbox/${B.pk}`)!.entries).filter((e) => e.body.includes("presence_key")).length, 2);
  await b.setPresenceOn(true);
  await until("B sees A", () => b.isPeerOnline(A.pk), [b]);
  a2.presence.setOn(false); // the second device says goodbye, the first one still beats
  await settle();
  const log = `log:presence/${presenceKeyOf(second.seed)}`;
  await b.presence.changed(log.slice("log:presence/".length), { state: JSON.stringify(net.get(log)) });
  assert.equal(b.isPeerOnline(A.pk), true);
  const other = `log:presence/${presenceKeyOf(first.seed)}`;
  const off = beatEntry(first.seed, false, Date.now() + 5);
  net.set(other, { entries: { [`${off.author}:${off.id}`]: off } });
  await b.presence.changed(off.author, { state: JSON.stringify(net.get(other)) });
  assert.equal(b.isPeerOnline(A.pk), false);
});

test("presence client: off for everyone who signs in until they switch it on, and never without a persona", async () => {
  const [A, B] = [person(), person()];
  const c = new FreenetClient() as any;
  assert.equal(c.presenceOn(), false);
  await assert.rejects(c.setPresenceOn(true));
  c.setIdentity(A.identity);
  assert.equal(c.presenceOn(), false);
  await c.setPresenceOn(true);
  assert.equal(c.presenceOn(), true);
  assert.equal(c.presenceSettled(), false, "the node has not given back what it kept");
  c.setIdentity(B.identity);
  assert.equal(c.presenceOn(), false, "per persona");
  assert.equal(safeStorage.getItem(PRESENCE_KEY_PREFIX + B.pk), null);
  c.setIdentity(A.identity);
  assert.equal(c.presenceOn(), true);
});
