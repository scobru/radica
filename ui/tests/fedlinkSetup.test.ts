// Run with: npm test
// TASK-132: the config for your own fedlink bridge (bridge-fedlink/, scripts/fedlink-setup.mjs) follows the code: the
// app path, the directory log id, the keys the testnet's bridge runs with; setup against a fake admin API.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { productionDirectoryId, setupFedlink } from "../scripts/fedlink-setup.mjs";
import { fedlinkToml } from "../scripts/testnet-lib.mjs";
import { DEFAULT_FEDLINK_BRIDGE } from "../src/fedlinkConfig.ts";
import { RADICA_APP_PATH } from "../src/whoiam.ts";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const DIRECTORY = "C1YAvpMCrMzAwKYdzFyaVF5nZTuGF1Y2nt1kgXPGgUP2"; // what the default bridge mirrors (TASK-148, log.wasm v4)

test("the directory log id is the one the default bridge mirrors, and the guide names it", () => {
  assert.equal(productionDirectoryId(), DIRECTORY, "log.wasm changed: update this id, docs/SELF-HOSTING.md and every bridge's source");
  assert.ok(read("docs/SELF-HOSTING.md").includes(DIRECTORY));
});

test("fedlink.toml.example: Radica's app path, loopback admin, only keys known to work, not the default bridge", () => {
  const toml = read("bridge-fedlink/fedlink.toml.example");
  const keys = (s: string) => [...s.matchAll(/^([a-z_]+) = /gm)].map((m) => m[1]);
  const testnet = keys(fedlinkToml({ ports: { bridge: 1, admin: 2 }, nodePort: 3, database: "d", portal: "p", radicaKey: "Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw" }));
  assert.deepEqual(keys(toml).filter((k) => !testnet.includes(k)), ["admin_ui"]); // the testnet runs without the admin UI
  assert.deepEqual(testnet.filter((k) => !keys(toml).includes(k)), ["poll_secs", "debug"]); // testnet only
  assert.ok(toml.includes(`client_apps = ["${RADICA_APP_PATH}"]`));
  assert.match(toml, /^admin_bind = "127\.0\.0\.1:8081"$/m);
  assert.ok(!toml.includes(DEFAULT_FEDLINK_BRIDGE.domain));
  assert.doesNotMatch(read("bridge-fedlink/Caddyfile.example"), /reverse_proxy .*8081/);
});

test("setupFedlink adds the source once, moves a stale one, refuses a bridge without a portal", async (t) => {
  let sources: { config: { name: string; contract: string; enabled: boolean } }[] = [];
  let portal: object | null = { settings: { mode: "manual" } };
  const writes: string[] = [];
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET") return void res.end(JSON.stringify({ domain: "fedlink.example.com", bridge_key: "KEY", sources, portal }));
    let body = "";
    for await (const c of req) body += c;
    writes.push(`${req.method} ${req.url}`);
    sources = [{ config: JSON.parse(body) }];
    res.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;

  assert.deepEqual(await setupFedlink(port), { domain: "fedlink.example.com", key: "KEY", directory: DIRECTORY, source: "created", mode: "manual" });
  assert.equal((await setupFedlink(port)).source, "unchanged");
  sources[0].config.contract = "stale";
  assert.equal((await setupFedlink(port)).source, "updated");
  assert.deepEqual(writes, ["POST /api/sources", "PUT /api/sources/radica"]);
  portal = null;
  await assert.rejects(setupFedlink(port), /no portal/);
});
