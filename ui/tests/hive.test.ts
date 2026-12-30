// Run with: npm test
// TASK-170: reading Hive's pull request list (ui/scripts/hive-pulls.mjs) and the missing-key stop of hive.sh.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { issueFor, parsePulls } from "../scripts/hive-pulls.mjs";
import { rewriteUpgradeHeaders } from "../scripts/wss-bridge.mjs";

const LIST = `# Issues and pull requests of owner/radica

0 open issues and 1 open pull request; 1 in all. Showing all pull requests: 1.

- \`ea1fa5e99116\` pull request · open · **Send Radica<->Telegram images (and stickers!)** · Cyber Circuit · 5XXEEu… · 2026-12-30
- \`aaaaaaaaaaaa\` pull request · merged · **Done** · Ana · 7J1fJe… · 2026-12-29
- \`bbbbbbbbbbbb\` issue · open · **A bug** · Ana · 7J1fJe… · 2026-12-29
`;

test("parsePulls keeps only open pull requests", () => {
  assert.deepEqual(parsePulls(LIST), [
    { id: "ea1fa5e99116", title: "Send Radica<->Telegram images (and stickers!)", by: "Cyber Circuit · 5XXEEu… · 2026-12-30" },
  ]);
  assert.deepEqual(parsePulls("0 open issues and 0 open pull requests; 0 in all."), []);
});

test("issueFor keeps a stranger's words inside a code span", () => {
  const { title, body } = issueFor({ id: "ea1fa5e99116", title: "` @scobru [x](https://evil.example)", by: "Eve" }, "owner/radica");
  assert.equal(title, "Hive pull request ea1fa5e99116");
  assert.ok(body.includes("- Title: `' @scobru [x](https://evil.example)`\n"));
});

test("the bridge adds the user token to the request, with or without a query", () => {
  const line = (target: string) =>
    rewriteUpgradeHeaders(`GET ${target} HTTP/1.1\r\nHost: a\r\n\r\n`, "up.example", "t&1").headers.toString("latin1").split("\r\n")[0];
  assert.equal(line("/ws?a=b"), "GET /ws?a=b&userToken=t%261 HTTP/1.1");
  assert.equal(line("/ws"), "GET /ws?userToken=t%261 HTTP/1.1");
});

test("hive.sh push stops without the key, before any download", { skip: process.platform === "win32" }, () => {
  const run = spawnSync("bash", [fileURLToPath(new URL("../scripts/hive.sh", import.meta.url)), "push"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GATEWAY: "wss://127.0.0.1:1", HIVE_REPO: "owner/radica" },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /HIVE_DEVICE_KEY is missing/);
});
