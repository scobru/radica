// Run with: npm test
// TASK-141: which Orto blog a profile shows. The real `FreenetClient` without network (loader hooks as in dmWakeup.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { encodeB64u, ortoBlogKeys, ORTO_SITE } from "../src/orto.ts";
import { hexToBytes, toBase58 } from "../src/crypto.ts";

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
const { FreenetClient } = await import("../src/freenet.ts");

const PERSONA = "a".repeat(64);
const OTHER = "b".repeat(64);
const OTHER_KEY = toBase58(hexToBytes(OTHER));

/** A client on a network that holds one blog each for `blogs`; `setAddress` is what PERSONA put in Edit Profile. */
function client(...blogs: string[]) {
  const c = new FreenetClient() as any;
  let entries: object[] = [];
  c.logEntries = (name: string) => (name === `orto/${PERSONA}` ? entries : []);
  const held = new Map<string, string>();
  const publish = (hex: string) => held.set(ortoBlogKeys(hex)[0].encode(), hex);
  blogs.forEach(publish);
  let reads = 0;
  c.net.getRaw = async (k: { encode(): string }) => {
    reads++;
    const hex = held.get(k.encode());
    return hex ? new TextEncoder().encode(JSON.stringify({ records: { "posts:1": { data: JSON.stringify({ id: "1", title: hex }) } } })) : null;
  };
  const setAddress = (url: unknown) => (entries = [{ author: PERSONA, id: "x", ts: 1, sig: "s", body: JSON.stringify({ type: "blog", url }) }]);
  const shown = async () => (await c.ortoBlog(PERSONA))?.posts[0].title ?? null;
  return { c, publish, setAddress, shown, reads: () => reads };
}

test("a profile shows the blog at the address its owner set, else the persona's own", async () => {
  const { c, setAddress, shown } = client(PERSONA, OTHER);
  assert.equal(await shown(), PERSONA, "no address");
  const fblog = `#fblog=${encodeB64u(JSON.stringify({ id: "p", title: "One post" }))}`;
  for (const [url, title] of [
    [`http://127.0.0.1:7509/v1/contract/web/${ORTO_SITE}/#blog=${OTHER_KEY}`, OTHER], // each a change of address in one session
    [`https://orto.example/blog/scobru`, PERSONA],
    [` ${OTHER_KEY} `, OTHER],
    [fblog, "One post"],
    [`#blog=${OTHER_KEY}/1`, OTHER],
  ]) {
    setAddress(url);
    assert.equal(c.ortoBlogOf(PERSONA), url.trim(), "Edit Profile shows it as typed");
    assert.equal(await shown(), title, url);
  }
  for (const url of ["javascript:alert(1)", "data:text/html,x", "not a key", 5]) {
    setAddress(url);
    assert.equal(c.ortoBlogOf(PERSONA), null, String(url));
    assert.equal(await shown(), PERSONA, String(url));
  }
});

test("a chosen blog without posts shows nothing, not the persona's; it is read again next time, a found one is not", async () => {
  const { publish, setAddress, shown, reads } = client(PERSONA);
  setAddress(OTHER_KEY);
  assert.equal(await shown(), null);
  publish(OTHER);
  assert.equal(await shown(), OTHER);
  const before = reads();
  assert.equal(await shown(), OTHER);
  assert.equal(reads(), before);
});
