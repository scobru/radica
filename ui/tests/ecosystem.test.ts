import test from "node:test";
import assert from "node:assert/strict";
import {
  ECOSYSTEM,
  LAUNCHER_APPS,
  ecosystemFooter,
  ecosystemCard,
  SUPPORT_URL,
  DONATE_URL,
  hiveRepoUrl, supportPageHtml,
  ORTO_SITE,
  hrefOf,
  appId,
  normalizeSiteKey,
  customRecordToApp,
  filterLauncherApps,
  ORTO_MINI_APPS,
  CLOVER_SEARCH_SITE,
} from "../src/ecosystem.ts";
import appList from "../src/apps.json" with { type: "json" };
import { ASOCIAL_SITE } from "../src/asocial.ts";
import { DELTA_WEB } from "../src/delta.ts";
import { FH_SITE } from "../src/fh.ts";
import { FREENAMES_KEY } from "../src/freenames.ts";
import { FREENET_MAIL_CONTAINER_KEY } from "../src/freenetMail.ts";
import { FREEPOLLS_SITE } from "../src/freepolls.ts";
import { FREETREE_SITE } from "../src/freetree.ts";
import { FREETUNES_SITE } from "../src/freetunes.ts";
import { GHOSTKEYS_VAULT } from "../src/ghostkey.ts";
import { RADICA_APP_PATH, VISO_KEY } from "../src/whoiam.ts";
import { FREEHOLE_SITE } from "../src/wormhole.ts";

// apps.json is synced from scobru/radica-apps: test rules and Radica's own keys here, never values the list owns.
const listed = appList.apps as { id: string; name: string; group: string; key?: string }[];

test("ecosystem: the keys Radica's own code uses are those of the shared list", () => {
  const own: Record<string, string> = {
    radica: RADICA_APP_PATH.split("/")[4],
    "freenet-mail": FREENET_MAIL_CONTAINER_KEY,
    viso: VISO_KEY,
    freetunes: FREETUNES_SITE,
    freepolls: FREEPOLLS_SITE,
    freenames: FREENAMES_KEY,
    delta: DELTA_WEB,
    orto: ORTO_SITE,
    asocial: ASOCIAL_SITE,
    "fishermans-horizon": FH_SITE,
    freehole: FREEHOLE_SITE,
    freetree: FREETREE_SITE,
    "clover-search": CLOVER_SEARCH_SITE,
    "ghostkey-vault": GHOSTKEYS_VAULT,
  };
  for (const [id, key] of Object.entries(own)) assert.equal(listed.find((a) => a.id === id)?.key, key, id);
});

test("ecosystem: every listed app but Radica, in list order, with unique ids", () => {
  assert.deepEqual(ECOSYSTEM.map((a) => a.name), listed.filter((a) => a.id !== "radica").map((a) => a.name));
  assert.ok(!ECOSYSTEM.some((a) => a.key === RADICA_APP_PATH.split("/")[4]));
  const ids = ECOSYSTEM.map(appId);
  assert.equal(new Set(ids).size, ids.length);
});

test("ecosystem: an app Radica does not know needs no code change", async () => {
  const icons = { communication: "messageSquare", media: "image", tools: "layers", identity: "shield" };
  const groups = Object.keys(icons) as (keyof typeof icons)[];
  const before = listed.length;
  listed.push(...groups.map((group) => ({ id: `new-${group}`, name: `New ${group}`, group })));
  listed.push({ id: "new-full", name: "Full", label: "Short", what: "does it", group: "tools", key: "K", repo: "https://r", author: "by x" } as (typeof listed)[number]);
  try {
    // the query loads ecosystem.ts again, over the same (extended) list
    const fresh = (await import("../src/ecosystem.ts?extended")) as typeof import("../src/ecosystem.ts");
    // deepEqual on whole entries: no id, label or undefined fields left over
    assert.deepStrictEqual(fresh.ECOSYSTEM.slice(-5), [
      ...groups.map((group) => ({ name: `New ${group}`, what: "Freenet app", repo: "", category: "affiliated", group, icon: icons[group] })),
      { name: "Full", launcherLabel: "Short", what: "does it", key: "K", repo: "https://r", author: "by x", category: "affiliated", group: "tools", icon: "layers" },
    ]);
  } finally {
    listed.length = before;
  }
});

test("ecosystem: a link opens the node, else the website, else the repository; websites are marked", () => {
  const origin = "http://127.0.0.1:7509";
  const app = { name: "X", what: "", repo: "https://repo", category: "affiliated", group: "tools", icon: "globe" } as const;
  assert.equal(hrefOf({ ...app, key: "K", web: "https://web" }, origin), `${origin}/v1/contract/web/K/#/`);
  assert.equal(hrefOf({ ...app, web: "https://web" }, origin), "https://web");
  assert.equal(hrefOf(app, origin), "https://repo");

  const rows = ecosystemCard(origin).match(/<li>.*?<\/li>/g)!;
  assert.equal(rows.length, ECOSYSTEM.length);
  ECOSYSTEM.forEach((a, i) => {
    assert.equal(rows[i].includes("Outside Freenet"), !!a.web, a.name);
    assert.equal(rows[i].includes("Affiliated App"), a.category === "affiliated", a.name);
  });
});

test("ecosystem: links use nodeOrigin for known contracts and repos for others", () => {
  const origin = "http://127.0.0.1:7509";
  const footer = ecosystemFooter(origin);
  assert.ok(footer.includes(`${origin}/v1/contract/web/`));
  assert.ok(footer.includes(`${origin}/v1/contract/web/${ORTO_SITE}/#/`));
  assert.ok(footer.includes(SUPPORT_URL));
  assert.ok(footer.includes("Support Radica"));
  assert.ok(footer.includes("data-open-support"), "Become a Supporter opens the Support page");
  assert.ok(!footer.includes(DONATE_URL), "the footer no longer links out to the donate page");

  const card = ecosystemCard(origin);
  assert.ok(card.includes("Works with"));
  assert.ok(!card.includes("Buy me a coffee"), "support moved to its own page");
  assert.ok(!card.includes("eco-support-box"));
  assert.ok(!card.includes("eco-open-identity-support-btn"));
  assert.ok(card.includes(ORTO_SITE));
});

test("ecosystem launcher: normalizeSiteKey validates bare keys and contract URLs", () => {
  const sampleKey = "9eBjDkH6ZXA6ehUyWBBjT6Xg4tQE4ALZjSsgXERds4yZ";
  assert.equal(normalizeSiteKey(sampleKey), sampleKey);
  assert.equal(normalizeSiteKey(`http://127.0.0.1:7509/v1/contract/web/${sampleKey}/#/`), sampleKey);
  assert.equal(normalizeSiteKey("too-short"), "");
  assert.equal(normalizeSiteKey("invalid 0OIl spaces"), "");
});

test("ecosystem launcher: filterLauncherApps filters by tab/query, sorts pinned first, and converts custom records", () => {
  const origin = "http://127.0.0.1:7509";
  const custom = customRecordToApp({
    id: "CustomKey123456789ABCDEFGHJKLMNPQR",
    name: "Delta Mirror",
    what: "Custom Freenet wiki",
    key: "CustomKey123456789ABCDEFGHJKLMNPQR",
  });
  assert.equal(hrefOf(custom, origin), `${origin}/v1/contract/web/CustomKey123456789ABCDEFGHJKLMNPQR/#/`);
  assert.equal(custom.custom, true);

  const combined = [...ECOSYSTEM, custom];
  const pinned = new Set([appId(custom)]);
  const allPinnedFirst = filterLauncherApps(combined, { filter: "all", pinned });
  assert.equal(allPinnedFirst[0].name, "Delta Mirror");

  const onlyPinned = filterLauncherApps(combined, { filter: "pinned", pinned });
  assert.deepEqual(onlyPinned.map((a) => a.name), ["Delta Mirror"]);

  const builtIns = filterLauncherApps(LAUNCHER_APPS, { filter: "builtin" });
  assert.ok(builtIns.some((a) => a.name === "Moments" && a.builtInBtn === "open-media-btn"));
  assert.ok(builtIns.some((a) => a.name === "Communities" && a.builtInBtn === "open-communities-btn"));
  assert.ok(builtIns.some((a) => a.name === "Articles"));
  assert.ok(builtIns.some((a) => a.name === "Chat" && a.builtInBtn === "open-chat-btn"));
  assert.ok(builtIns.every((a) => a.builtInBtn));
  assert.ok(builtIns.some((a) => a.key === FREENET_MAIL_CONTAINER_KEY && a.builtInBtn === "open-mail-btn"));
  assert.ok(builtIns.some((a) => a.key === FREETUNES_SITE && a.builtInBtn === "open-music-btn"));

  const onNode = filterLauncherApps(combined, { filter: "node", query: FREEHOLE_SITE });
  assert.deepEqual(onNode.map((a) => a.key), [FREEHOLE_SITE]);
});

test("ecosystem launcher: Orto mini-apps open one part of Orto with ?app= and keep distinct ids", () => {
  const origin = "http://127.0.0.1:7509";
  const cal = ORTO_MINI_APPS.find((a) => a.name === "Orto Calendar")!;
  assert.equal(hrefOf(cal, origin), `${origin}/v1/contract/web/${ORTO_SITE}/?app=calendar#/`);
  assert.deepEqual(ORTO_MINI_APPS.map((a) => a.launcherLabel), ["Notes", "Calendar", "Tasks", "Contacts", "Files", "Secrets"]);
  for (const a of ORTO_MINI_APPS) {
    assert.equal(a.key, ORTO_SITE);
    assert.equal(a.author, "by @scobru");
    assert.equal(hrefOf(a, origin), `${origin}/v1/contract/web/${ORTO_SITE}/?${a.query}#/`);
  }

  // Organizer card unchanged: same URL and id, so saved pins still work.
  const organizer = ECOSYSTEM.find((a) => a.key === ORTO_SITE)!;
  assert.equal(organizer.query, undefined);
  assert.equal(appId(organizer), ORTO_SITE);
  assert.equal(hrefOf(organizer, origin), `${origin}/v1/contract/web/${ORTO_SITE}/#/`);

  const ids = LAUNCHER_APPS.map(appId);
  assert.equal(new Set(ids).size, ids.length, "appId unique across LAUNCHER_APPS");

  const at = LAUNCHER_APPS.indexOf(organizer);
  assert.deepEqual(LAUNCHER_APPS.slice(at + 1, at + 1 + ORTO_MINI_APPS.length), ORTO_MINI_APPS);
  assert.equal(LAUNCHER_APPS.filter((a) => a.key === ORTO_SITE).length, 7);
  assert.ok(!ECOSYSTEM.some((a) => a.query));
  assert.ok(!ecosystemFooter(origin).includes("?app="));

  assert.ok(filterLauncherApps(LAUNCHER_APPS, { query: "calendar" }).some((a) => a.name === "Orto Calendar"));

  const pinned = new Set([appId(cal)]);
  assert.deepEqual(filterLauncherApps(LAUNCHER_APPS, { filter: "pinned", pinned }).map((a) => a.name), ["Orto Calendar"]);
  // Pinning the Organizer pins only the Organizer, not its mini-apps.
  assert.deepEqual(filterLauncherApps(LAUNCHER_APPS, { filter: "pinned", pinned: new Set([ORTO_SITE]) }).map((a) => a.name), [organizer.name]);
});

test("support page: why, real costs, how, perks, transparency, Identity button", () => {
  const html = supportPageHtml("http://n:1");
  for (const s of [DONATE_URL, SUPPORT_URL, "https://github.com/scobru/radica", hiveRepoUrl("http://n:1"), "no ads", "open source",
    "Freenet node", "attester", "libp2p-rtc relay", "OpenRouter", "The Gardener", "Viso PoH", "Verified GitHub", "Verified Google", "Development time", "companion apps",
    "testnet-note", "Base Sepolia", "zero-knowledge", "Supporter badge", "Greenhouse", "Instant trust",
    "not a purchase", "not refundable", "public log", 'id="support-open-identity-btn"']) {
    assert.ok(html.includes(s), `missing: ${s}`);
  }
  assert.ok(!html.includes("Matrix"), "the Matrix bridge is not a listed cost");
  assert.doesNotMatch(html, /\$\s?\d|\d\s?(USD|EUR|€)/, "no amounts");
  assert.equal((html.match(/target="_blank"/g) || []).length, 4, "donate, coffee, GitHub, Hive open outside");
  assert.equal(supportPageHtml("http://n:1"), html, "static: same text every call");
});
