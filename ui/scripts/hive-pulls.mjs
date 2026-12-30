// Opens a GitHub issue for each open pull request on Hive that has none yet. Run by hive.sh, which puts Hive's git
// helper on PATH: `hive-pulls.mjs <owner>/<name>`. With DRY_RUN set it only prints them.
import { execFileSync, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** The open pull requests in the text of the helper's `issues` tool, one per line: "- `id` pull request · open · **title** · author · key · date". */
export function parsePulls(text) {
  return [...text.matchAll(/^- `([0-9a-f]{12})` pull request · open · \*\*(.*)\*\* · (.*)$/gm)].map(([, id, title, by]) => ({ id, title, by }));
}

/** Anyone can open a pull request on Hive, so its words go in a code span: no mentions, links or HTML. */
const plain = (s) => `\`${s.replace(/`/g, "'")}\``;

export function issueFor({ id, title, by }, repo) {
  return {
    title: `Hive pull request ${id}`,
    body: `A pull request was opened on Radica's Hive repository.\n\n- Title: ${plain(title)}\n- By: ${plain(by)}\n\n` +
      `Open it from the Pull requests tab: http://127.0.0.1:7509/v1/contract/web/AqiX61ZEVgTVWudkbTqDv8w57vsQ24ZhjytEGVwzas7A/#/h/${repo}/\n`,
  };
}

/** Calls one tool of `git hive mcp` and returns its text. */
function callHive(name, args) {
  return new Promise((resolve, reject) => {
    const { GH_TOKEN, ...env } = process.env; // the helper has no use for it
    const child = spawn("git", ["hive", "mcp"], { env, stdio: ["pipe", "pipe", "inherit"], timeout: 120_000 });
    const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
    child.on("error", reject);
    child.on("close", () => reject(new Error("git hive mcp closed without an answer")));
    createInterface({ input: child.stdout }).on("line", (line) => {
      const m = JSON.parse(line);
      if (m.id === 1) {
        send({ method: "notifications/initialized" });
        send({ id: 2, method: "tools/call", params: { name, arguments: args } });
      } else if (m.id === 2) {
        child.stdin.end();
        const text = m.result?.content?.[0]?.text;
        if (m.error || m.result?.isError || !text) reject(new Error(`Hive: ${m.error?.message ?? text ?? "empty answer"}`));
        else resolve(text);
      }
    });
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "radica-ci", version: "1" } } });
  });
}

const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8" }).trim();

async function main(repo) {
  // shortcut: reads the newest 100 open pull requests, page with `offset` if Hive ever holds more
  const text = await callHive("issues", { repo, state: "open", kind: "pull", limit: 100 });
  const pulls = parsePulls(text);
  const count = Number(/(\d+) open pull request/.exec(text)?.[1]);
  // a changed text format must fail the run, not hide pull requests
  if (!(pulls.length >= Math.min(count, 100))) throw new Error(`Cannot read Hive's list:\n${text}`);
  console.log(`${pulls.length} open on Hive`);
  const issues = `repos/${process.env.GITHUB_REPOSITORY}/issues`;
  // only the workflow's own issues count: anyone can open one with the same title to hide a pull request
  const known = gh("--paginate", `${issues}?creator=github-actions%5Bbot%5D&state=all&per_page=100`, "--jq", ".[].title").split("\n");
  for (const pull of pulls) {
    const { title, body } = issueFor(pull, repo);
    if (process.env.DRY_RUN) {
      console.log(`${title}\n${body}`);
      continue;
    }
    if (!known.includes(title)) console.log(gh(issues, "-f", `title=${title}`, "-f", `body=${body}`, "--jq", ".html_url"));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
