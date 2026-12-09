// Manual probe for TASK-081 req 5: which GET shape makes a Freenet node KEEP a contract's state it only fetched?
// NOT part of `npm test`, never run by the bot. Run it once by hand on a node you own, from attester/:
//
//   node scripts/ft-seed-probe.js list                         # read only: print the 4 chunk ids it would use
//   node scripts/ft-seed-probe.js fetch --data-dir <node dir>  # GET one chunk per shape, snapshot the node's data dir
//   (restart the node with NO network: peers unreachable, so only what it holds on disk can answer)
//   node scripts/ft-seed-probe.js verify                       # plain GET of the same 4 ids, 10 s each -> the table
//
// The 4 shapes are GetRequest(key, fetchContract, subscribe) = (false,false) (true,false) (false,true) (true,true),
// each on a chunk of a different live FreeTunes release (oldest first, so they are least likely held already).
// "held" = the verify GET answers with the state while the node is offline. The store columns (files/bytes added in
// --data-dir during the fetch GET) are a hint only: other node activity adds noise. Notes: shapes with subscribe=true
// leave a real subscription on your node (4 small chunks at most); a chunk the node already held before the fetch
// answers "held" for any shape and tells nothing (the store columns then show +0).
// Env: FREENET_WS (default ws://127.0.0.1:7509/v1/contract/command), FT_DIRECTORY (default: the FreeTunes directory).
// State between steps: ./ft-seed-probe.json (override with --out). Paste the printed table under TASK-081 `## Reality check`.
import { readFile, writeFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { ContractKey, FreenetWsApi, GetRequest } from "@freenetorg/freenet-stdlib";

const env = process.env;
const WS = env.FREENET_WS || "ws://127.0.0.1:7509/v1/contract/command";
const DIRECTORY = env.FT_DIRECTORY || "EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr";
const ID_RE = /^[1-9A-HJ-NP-Za-km-z]{43,44}$/; // base58 contract instance id, as ui/src/freetunes.ts
const SHAPES = [[false, false], [true, false], [false, true], [true, true]];
const [cmd, ...rest] = process.argv.slice(2);
const opt = (name, dflt) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : dflt);
const OUT = opt("--out", "ft-seed-probe.json");

const timed = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${ms} ms`)), ms))]);

function connect() {
  return timed(new Promise((resolve, reject) => {
    const api = new FreenetWsApi(new URL(WS), {
      onContractPut() {}, onContractGet() {}, onContractUpdate() {}, onContractUpdateNotification() {},
      onContractNotFound() {}, onDelegateResponse() {},
      onErr: (e) => console.error("[freenet]", e?.cause ?? e),
      onOpen: () => resolve(api),
      onClose: () => reject(new Error("Freenet WebSocket closed")),
    }, "");
  }), 15_000);
}

/** State of `id` under the given shape (the call is what is being probed): its bytes, or throws. */
async function get(api, id, code, sub, ms = 45_000) {
  return (await timed(api.get(new GetRequest(ContractKey.fromInstanceId(id), code, sub)), ms)).state;
}

/** Chunk ids of a release state (cover + audio slices), same fields as ui/src/freetunes.ts parseRelease. */
function chunkIds(stateText) {
  try {
    const m = JSON.parse(JSON.parse(stateText).meta_json);
    if (m.deleted) return [];
    const ids = [m.cover?.addr, ...(m.tracks ?? []).flatMap((t) => (t.chunks ?? []).map((c) => c.a))];
    return [...new Set(ids.filter((x) => typeof x === "string" && ID_RE.test(x)))];
  } catch {
    return [];
  }
}

const text = (state) => new TextDecoder().decode(Uint8Array.from(state));

/** 4 chunk ids from 4 different live releases (oldest first), read with the plain shape the attester already uses. */
async function pick(api) {
  const dir = JSON.parse(text(await get(api, DIRECTORY, false, false)));
  const live = Object.entries(dir.entries ?? {}).filter(([, e]) => e && !e.removed).sort((a, b) => a[1].ts - b[1].ts);
  const picked = [];
  for (const [instance] of live) {
    if (picked.length === 4) break;
    try {
      const ids = chunkIds(text(await get(api, instance, false, false)));
      if (ids.length) picked.push({ release: instance, id: ids[ids.length - 1] }); // the last slice: rarely the one a player opened
    } catch (e) {
      console.error(`skip release ${instance}: ${e.message}`);
    }
  }
  if (picked.length < 4) throw new Error(`only ${picked.length} usable releases in the directory, need 4`);
  return picked;
}

/** { files, bytes } under `dir`: a cheap fingerprint of the node's store (its layout is not assumed). */
async function snap(dir) {
  let files = 0, bytes = 0;
  const walk = async (d) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else { files++; bytes += (await stat(p).catch(() => ({ size: 0 }))).size; }
    }
  };
  if (dir) await walk(dir);
  return { files, bytes };
}

const shapeName = ([c, s]) => `code=${c} sub=${s}`;

async function main() {
  if (!["list", "fetch", "verify"].includes(cmd)) {
    console.log("usage: node scripts/ft-seed-probe.js list | fetch [--data-dir DIR] | verify   (see the header of this file)");
    process.exit(2);
  }
  const api = await connect();
  if (cmd === "list") {
    for (const [i, p] of (await pick(api)).entries()) console.log(`${shapeName(SHAPES[i])}  chunk ${p.id}  (release ${p.release})`);
  } else if (cmd === "fetch") {
    const dataDir = opt("--data-dir", "");
    if (!dataDir) console.error("no --data-dir: the store columns will be empty, only the verify step decides");
    const rows = [];
    for (const [i, p] of (await pick(api)).entries()) {
      const before = await snap(dataDir);
      let bytes = null, err = null;
      try { bytes = (await get(api, p.id, ...SHAPES[i])).length; } catch (e) { err = e.message; }
      await new Promise((r) => setTimeout(r, 3000)); // let the node write
      const after = await snap(dataDir);
      const row = { ...p, shape: SHAPES[i], bytes, err, files: after.files - before.files, storeBytes: after.bytes - before.bytes };
      rows.push(row);
      console.log(`fetched ${shapeName(row.shape)} ${p.id}: ${err ?? bytes + " B"}, store +${row.files} files +${row.storeBytes} B`);
    }
    await writeFile(OUT, JSON.stringify(rows, null, 1));
    console.log(`\nwritten ${OUT}. Now restart the node with no network, then: node scripts/ft-seed-probe.js verify`);
  } else {
    const rows = JSON.parse(await readFile(OUT, "utf8"));
    console.log("shape".padEnd(20), "fetched".padEnd(10), "store +files".padEnd(13), "store +B".padEnd(10), "held offline");
    for (const r of rows) {
      let held;
      try { held = `YES (${(await get(api, r.id, false, false, 10_000)).length} B)`; } catch (e) { held = `no (${e.message})`; }
      console.log(shapeName(r.shape).padEnd(20), String(r.err ? "failed" : r.bytes + " B").padEnd(10), String(r.files).padEnd(13), String(r.storeBytes).padEnd(10), held);
    }
    console.log("\nset SEED_CODE / SEED_SUBSCRIBE in main.js to the cheapest shape marked YES; if none is YES, no GET keeps the state.");
  }
}

main().then(() => process.exit(0), (e) => { console.error(e.message ?? e); process.exit(1); });
