// Makes ui/legacy-snapshot.json (git-ignored: people's records stay out of the public repository): the fixed copy of the old-format public records that feed v5 / log v4 refuse
// (TASK-154, docs/MIGRATION_RUNBOOK.md). It sends only GET requests to your own node: it never signs or publishes.
//   npm run legacy:snapshot                       read the old contracts and write the file (before publishing v5 / v4)
//   npm run legacy:pack                           make ui/dist-legacy, what `npm run legacy:publish` / `legacy:update` publish
//   npm run legacy:snapshot -- --prune            only take out who asked for removal since
//   … --remove <pubkey>                           also take out everything of this person (repeatable, with either)
// Needs: npm ci --ignore-scripts --prefix attester && npm ci --ignore-scripts --prefix ui
// Prints totals only. FREENET_WS changes the node address.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { blake3 } from "@noble/hashes/blake3.js";
import { logOwner, MAX_LOG_BODY_BYTES, MAX_LOG_ID_BYTES, survivesStrictVerify } from "../../shared/legacyFilter.js";
import { formatCommentSignatureMessage, formatLikeSignatureMessage, formatLogEntryMessage, hexToBytes, verifyAuthorSignature } from "../src/crypto.ts";
import { crossRejected, isMissing } from "../src/getErrors.ts";
import { CURRENT, legacyFor } from "../src/legacy.ts";
import { belongsTo, foldLegacyRemoved, removedWith, snapshotBody, SNAPSHOT_LOGS } from "../src/legacySnapshot.ts";
import { compactLog, foldBlocklist, foldReports } from "../src/logfold.ts";
import { AI_REPORTERS, RADICA_MAINTAINER } from "../src/types.ts";
import { appPath, RADICA_APP_PATH, toBase58 } from "../src/whoiam.ts";

const HEX64 = /^[0-9a-f]{64}$/;
const MAX_COMMENT_BYTES = 4_000; // contract/src/lib.rs
const bytes = (s) => Buffer.byteLength(s, "utf8");
const isTime = (n, now) => Number.isSafeInteger(n) && n >= 0 && n <= now;
/** Only the known fields: nothing else a record may carry gets published. */
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, o[k]]));
const clean = (o, keys) => ({ ...pick(o, keys), ...(o.cert ? { cert: pick(o.cert, ["base", "challenge", "ts", "sig"]) } : {}) });
/** Old format, and one the current contracts would not refuse for another reason. */
const isOld = (r) => !!r && typeof r === "object" && (r.v === undefined || r.v === null) && typeof r.sig === "string" && survivesStrictVerify(r);

/**
 * The entries of log `name` that go into the copy. `reported`: targets the maintainer reported (`has("<author>:<id>")`);
 * `postsOf(author)`: the posts (`has(id)`) in that person's feed, undefined when it was not read.
 */
export async function captureLog(name, entries, { now, reported = new Map(), postsOf = () => undefined }) {
  // the checks come before `compactLog`, or a newer entry they refuse would take the good one with it
  const usable = {};
  for (const [k, e] of Object.entries(entries)) {
    if (!e || typeof e !== "object" || typeof e.id !== "string" || typeof e.body !== "string" || k !== `${e.author}:${e.id}` || !isTime(e.ts, now)) continue;
    if (e.v === undefined || e.v === null) {
      if (!isOld(e) || !HEX64.test(e.author) || !e.id || bytes(e.id) > MAX_LOG_ID_BYTES || bytes(e.body) > MAX_LOG_BODY_BYTES) continue;
      if (!(await verifyAuthorSignature(formatLogEntryMessage(name, e.author, e.id, e.ts, e.body), e.sig, e.author, e.cert ?? undefined))) continue;
    }
    usable[k] = e; // a newer one in the current format moves by itself, and still replaces the old one
  }
  const out = [];
  for (const [k, e] of Object.entries(compactLog(name, usable))) {
    if (!isOld(e) || e.author === logOwner(name)) continue; // log v4 keeps the owner's own old entries
    const b = snapshotBody(e);
    if (!b || reported.has(k)) continue;
    if (name === "reports" && !AI_REPORTERS.includes(e.author)) continue;
    if (name === "supporter-receipts" && b.type !== "receipt") continue;
    if (name === "post-edits") {
      if (b.type !== "edit" || reported.has(`${e.author}:${b.post}`)) continue;
      if (postsOf(e.author)?.has(b.post) === false) continue; // the edit quotes a deleted post
    }
    if (name.startsWith("reactions/") && b.postId && postsOf(logOwner(name))?.has(b.postId) === false) continue;
    out.push(clean(e, ["author", "id", "ts", "body", "sig"]));
  }
  return out;
}

/** The comments and likes of `owner`'s feed that go into the copy, by post. `shared`: post ids found in more than one feed. */
export async function captureFeed(feed, owner, { now, reported = new Map(), shared = new Set() }) {
  const out = {};
  for (const [id, post] of Object.entries(feed.posts ?? {})) {
    if (!post || id.includes(":") || feed.deleted?.[id]) continue; // the old messages join their fields with ":"
    const comments = {};
    if (!shared.has(id) && !reported.has(`${owner}:${id}`)) // an old comment's signature does not name the feed
      for (const [k, c] of Object.entries(post.comments ?? {})) {
        if (!isOld(c) || typeof c.id !== "string" || typeof c.text !== "string" || k !== `${c.author}:${c.id}`) continue;
        if (!HEX64.test(c.author) || c.post_id !== id || c.id.includes(":") || reported.has(k)) continue;
        if (!isTime(c.timestamp, now) || bytes(c.id) > MAX_LOG_ID_BYTES || bytes(c.text) > MAX_COMMENT_BYTES) continue;
        if (!(await verifyAuthorSignature(formatCommentSignatureMessage(c.id, id, c.author, c.text, c.timestamp), c.sig, c.author, c.cert ?? undefined))) continue;
        comments[k] = clean(c, ["id", "post_id", "author", "text", "timestamp", "sig"]);
      }
    const likes = {};
    for (const [liker, l] of Object.entries(post.likes ?? {})) {
      if (!isOld(l) || !HEX64.test(liker) || typeof l.liked !== "boolean" || !isTime(l.ts, now)) continue;
      if (!(await verifyAuthorSignature(formatLikeSignatureMessage(owner, id, liker, l.liked, l.ts), l.sig, liker, l.cert ?? undefined))) continue;
      likes[liker] = clean(l, ["liked", "ts", "sig"]);
    }
    if (Object.keys(comments).length || Object.keys(likes).length) out[id] = { comments, likes };
  }
  return out;
}

/** The copy without the authors who `asked` (their post edits and running of communities stay) and without anything of
 *  those in `remove`; of the `blocked` only the running of communities stays, or anyone could take theirs over. Others'
 *  likes on the comments of all these go too, as they name them. */
export function pruneFile(file, asked, remove = new Set(), blocked = new Set()) {
  const gone = new Set([...asked, ...remove, ...blocked]);
  const goes = (name, e) =>
    [...remove].some((pk) => belongsTo(name, e, pk)) ||
    [...asked].some((pk) => removedWith(name, e, pk)) ||
    [...blocked].some((pk) => (name === "communities" ? removedWith : belongsTo)(name, e, pk)) ||
    (name.startsWith("reactions/") && gone.has(String(snapshotBody(e)?.commentKey).split(":")[0]));
  const logs = {};
  for (const [name, entries] of Object.entries(file.logs)) {
    const kept = entries.filter((e) => !goes(name, e));
    if (kept.length) logs[name] = kept;
  }
  const feeds = {};
  for (const [owner, posts] of Object.entries(file.feeds))
    for (const [id, p] of Object.entries(posts)) {
      const comments = Object.fromEntries(Object.entries(p.comments ?? {}).filter(([, c]) => !gone.has(c.author)));
      const likes = Object.fromEntries(Object.entries(p.likes ?? {}).filter(([liker]) => !gone.has(liker)));
      if (Object.keys(comments).length || Object.keys(likes).length) (feeds[owner] ??= {})[id] = { comments, likes };
    }
  return { ...file, logs, feeds };
}

/** The file's text, the same for the same records whatever order they came in. */
export function serialize(file) {
  const keyOf = (e) => `${e.author}:${e.id}`;
  const logs = Object.fromEntries(Object.entries(file.logs).map(([n, es]) => [n, [...es].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1))]));
  const sorted = (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
  return `${JSON.stringify({ ...file, logs }, sorted, 1)}\n`;
}

/** Whether a sign-in certificate names no more than the signer's own computer (their node at a loopback address). */
function namesNoNode(cert) {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(cert.base).hostname);
  } catch {
    return false;
  }
}

/** What gets published of the copy: `legacy.json` for Radica with the signatures, and the sign-in certificates that a Viso
 *  signature is checked with, so anyone can check who wrote a record; without a certificate that names a person's node. And `liliput.json` with only what Liliput shows. */
export function publishable(file) {
  const map = (o, f) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, f(v)]));
  const bare = ({ cert, ...r }) => (cert && namesNoNode(cert) ? { ...r, cert } : r);
  const posts = (comment, like) => map(file.feeds, (ps) => map(ps, (p) => ({ comments: map(p.comments, comment), likes: map(p.likes, like) })));
  return {
    "legacy.json": { v: file.v, made: file.made, logs: map(file.logs, (es) => es.map(bare)), feeds: posts(bare, bare) },
    "liliput.json": { feeds: posts(({ author, text, timestamp }) => ({ author, text, timestamp }), ({ liked, ts }) => ({ liked, ts })) },
  };
}

function pack(from) {
  const file = JSON.parse(readFileSync(from, "utf8"));
  if (file.v !== 1 || !file.logs?.communities?.length) throw new Error("ui/legacy-snapshot.json is not a filled copy: run npm run legacy:snapshot first.");
  const out = new URL("../dist-legacy/", import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, data] of Object.entries(publishable(file))) writeFileSync(new URL(name, out), JSON.stringify(data));
  writeFileSync(new URL("index.html", out), "<!doctype html><meta charset=utf-8><title>Radica: old records</title><p>Old public records Radica shows, read only.</p>\n");
  printTotals(file);
  console.log(`Ready to publish: ${fileURLToPath(out)}`);
}

/** Thrown when the node gave no answer for a contract, which says nothing about whether it exists. */
class NoAnswer extends Error {}

/**
 * `read(id, hashes)`: the state of `feed:<pubkey>` or `log:<name>` under the first of the builds `hashes` that holds
 * something, null when none does. Throws `NoAnswer` after 3 tries, and anything else when the node itself is gone.
 */
export function reader(net) {
  let api;
  let dialing;
  const connected = async () => {
    if (!api || api.closed) api = await (dialing ??= net.connect().finally(() => (dialing = undefined)));
    return api;
  };
  const ask = async (hash, params) => {
    const instance = toBase58(blake3(Uint8Array.from([...hexToBytes(hash), ...params])));
    for (let i = 0; i < 3; i++) {
      const on = await connected();
      try {
        return await net.getAt(on, hash, params);
      } catch (e) {
        if (isMissing(e) && !crossRejected(e, instance)) return null; // another contract's error can land here
      }
    }
    throw new NoAnswer("no answer");
  };
  return async (id, hashes = legacyFor(id)) => {
    const params = id.startsWith("feed:") ? net.feedParams(id.slice(5)) : net.paramsOf(id.slice(4));
    for (const hash of hashes) {
      const raw = await ask(hash, params);
      const state = raw?.length ? JSON.parse(new TextDecoder().decode(raw)) : null;
      if (state && (id.startsWith("feed:") || Object.keys(state.entries ?? {}).length)) return state;
    }
    return null;
  };
}

/** Read everything the copy needs through `read`. Shared logs must all answer; people's feeds and reactions are counted when they do not. */
export async function capture(read, { now = Date.now(), remove = [], progress = () => {} } = {}) {
  const must = async (name) => {
    try {
      return (await read(`log:${name}`))?.entries ?? {};
    } catch (e) {
      throw e instanceof NoAnswer ? new Error(`The node did not answer for the "${name}" log. Try again later.`) : e;
    }
  };
  const blocklist = Object.values(await must(`blocklist/${RADICA_MAINTAINER}`));
  if (!blocklist.length) throw new Error("Could not read the maintainer's blocklist.");
  const reported = foldReports(blocklist, RADICA_MAINTAINER);
  const shared = Object.fromEntries(await Promise.all(["people", "handles", ...SNAPSHOT_LOGS].map(async (n) => [n, await must(n)])));
  progress("shared logs read");

  const people = [...new Set(Object.values(shared).flatMap((es) => Object.values(es).map((e) => e?.author)))].filter((a) => HEX64.test(a));
  const feeds = new Map(); // only what is needed of each: whole feeds hold images
  const reactions = new Map();
  const missed = { feeds: 0, reactions: 0 };
  const queue = [...people];
  let done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let who; (who = queue.pop()); ) {
      const tryRead = (id, kind) => read(id).catch((e) => {
        if (!(e instanceof NoAnswer)) throw e;
        missed[kind]++;
        return undefined;
      });
      const feed = await tryRead(`feed:${who}`, "feeds");
      if (feed)
        feeds.set(who, {
          posts: Object.fromEntries(Object.entries(feed.posts ?? {}).filter(([id, p]) => p && !feed.deleted?.[id]).map(([id, p]) => [id, { comments: p.comments, likes: p.likes }])),
          deleted: feed.deleted ?? {},
        });
      else if (feed === null) missed.feeds++; // not on the network now: its posts are unknown, not deleted
      const log = await tryRead(`log:reactions/${who}`, "reactions");
      if (log) reactions.set(who, log.entries);
      if (++done % 10 === 0 || done === people.length) progress(`${done}/${people.length} people read`);
    }
  }));

  const seen = new Set();
  const twice = new Set();
  for (const f of feeds.values()) for (const id of new Set([...Object.keys(f.posts), ...Object.keys(f.deleted)])) (seen.has(id) ? twice : seen).add(id);
  const ids = new Map([...feeds].map(([who, f]) => [who, new Set(Object.keys(f.posts))]));
  const ctx = { now, reported, shared: twice, postsOf: (who) => ids.get(who) };

  const file = { v: 1, made: now, logs: {}, feeds: {} };
  for (const name of SNAPSHOT_LOGS) file.logs[name] = await captureLog(name, shared[name], ctx);
  for (const [who, entries] of reactions) file.logs[`reactions/${who}`] = await captureLog(`reactions/${who}`, entries, ctx);
  for (const [who, feed] of feeds) file.feeds[who] = await captureFeed(feed, who, ctx);

  // who already asked under the new contracts (only when they are published): not lost by capturing again
  const asked = foldLegacyRemoved(Object.values(shared["post-edits"]));
  let askedNew = true;
  try {
    for (const pk of foldLegacyRemoved(Object.values((await read("log:post-edits", [CURRENT.log]))?.entries ?? {}))) asked.add(pk);
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    askedNew = false;
  }
  return { file: pruneFile(file, asked, new Set(remove), new Set(foldBlocklist(blocklist, RADICA_MAINTAINER))), people: people.length, missed, askedNew };
}

function printTotals(file) {
  const rows = {};
  const add = (k, n) => (rows[k] = (rows[k] ?? 0) + n);
  for (const [name, es] of Object.entries(file.logs)) add(name.split("/")[0], es.length); // never the key after "/"
  for (const posts of Object.values(file.feeds))
    for (const p of Object.values(posts)) {
      add("comments", Object.keys(p.comments).length);
      add("likes", Object.keys(p.likes).length);
    }
  console.table(rows);
  console.log(`TOTAL  ${Object.values(rows).reduce((a, n) => a + n, 0)} records in the copy`);
}

async function main() {
  const { values } = parseArgs({ options: { pack: { type: "boolean" }, prune: { type: "boolean" }, remove: { type: "string", multiple: true } } });
  const remove = (values.remove ?? []).map((k) => k.toLowerCase());
  if (remove.some((k) => !HEX64.test(k))) throw new Error("--remove takes a public key: 64 hex digits.");
  if (appPath() !== RADICA_APP_PATH) throw new Error("Unset RADICA_WEB_URL: the copy is of the published Radica only.");
  const target = new URL("../legacy-snapshot.json", import.meta.url);
  if (values.pack) {
    if (values.prune || remove.length) throw new Error("--pack goes alone: run --prune or --remove first, then npm run legacy:pack.");
    return pack(target);
  }
  const { openLogs } = await import("../../attester/src/freenetLog.js");
  const wasm = (f) => fileURLToPath(new URL(`../src/wasm/${f}`, import.meta.url));
  const nodeWs = process.env.FREENET_WS || "ws://127.0.0.1:7509/v1/contract/command";
  const net = await openLogs({ nodeWs, app: RADICA_APP_PATH, logWasm: wasm("log.wasm"), feedWasm: wasm("contract.wasm"), timeoutMs: 20_000, log: () => {} });
  const connect = net.connect;
  const read = reader({ ...net, connect: () => connect().catch(() => { throw new Error(`Cannot reach the Freenet node at ${nodeWs}: is it running?`); }) });

  let file;
  if (values.prune) {
    const log = await read("log:post-edits", [CURRENT.log]).catch((e) => { if (e instanceof NoAnswer) return null; throw e; });
    if (!log) throw new Error("Could not read the removal requests (the new post-edits log).");
    file = pruneFile(JSON.parse(readFileSync(target, "utf8")), foldLegacyRemoved(Object.values(log.entries)), new Set(remove));
  } else {
    const r = await capture(read, { remove, progress: (s) => console.error(s) });
    file = r.file;
    console.log(`NOT REACHED  ${r.missed.feeds} of ${r.people} feeds, ${r.missed.reactions} of ${r.people} reaction logs (some may never have existed)`);
    if (!r.askedNew) console.log("NOT CHECKED  removal requests under the new contracts: expected while those are not published");
  }
  writeFileSync(target, serialize(file));
  printTotals(file);
  console.log(`Written: ${fileURLToPath(target)}`);
}

// realpathSync: on Windows the two spellings of the path can differ
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)))
  main().then(() => process.exit(0), (e) => {
    console.error(`${e.message}\nNothing was written.`);
    process.exit(1);
  });
