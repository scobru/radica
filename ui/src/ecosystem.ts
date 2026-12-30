// The Freenet apps Radica works with, and how to support its development: a quiet footer in the right panel, a
// card on the Updates page and the Support Radica page. Apps with a known site key open on the reader's own node; the others on their repository.
import type { IconName } from "./icons.ts";
import appList from "./apps.json" with { type: "json" };
import { ORTO_SITE } from "./orto.ts";
import { VISO_KEY } from "./whoiam.ts";
import { escapeHtml as esc } from "./html.ts";
import { msg, t } from "./i18n.ts";

export const SUPPORT_URL = "https://buymeacoffee.com/scobru";
export const DONATE_URL = "https://scobru.github.io/radica/donate/";
export const CLOVER_SEARCH_SITE = "933fpshxJ83kA3CAPRqLqqPJge1bbdbZtqLwDAfZsEvN";
export { ORTO_SITE };

export type AppGroup = "communication" | "media" | "tools" | "identity";
export type AppFilter = "all" | "pinned" | "node" | "builtin";

export interface CustomAppRecord {
  id: string;
  name: string;
  what: string;
  key: string;
}

export interface EcosystemApp {
  name: string;
  what: string;
  /** Site key on Freenet (opens on the reader's node), when known. */
  key?: string;
  /** Repository, used when there is no site key. */
  repo: string;
  /** Project author or maintainer */
  author?: string;
  /** App relationship: 'integrated' (connected directly in Radica) or 'affiliated' (autonomous sister / companion dApp) */
  category?: "integrated" | "affiliated";
  /** Functional launcher category */
  group?: AppGroup;
  /** Existing SVG icon name from icons.ts */
  icon?: IconName;
  /** Built-in Radica rail button ID when the app also has an integrated in-app view */
  builtInBtn?: string;
  /** User-added custom Freenet site */
  custom?: boolean;
  /** Generic, function-first heading shown ONLY in the Apps launcher grid (e.g. "Mail" for Freenet Mail), with `name`
   *  (the actual product) shown underneath it there. Everywhere else (search, footer, tests) still uses `name`. */
  launcherLabel?: string;
  /** Query string (no leading `?`, e.g. "app=calendar") placed before the hash when opening on the node. */
  query?: string;
  /** Web address of an app that runs on the open web, outside Freenet (used when there is no site key). */
  web?: string;
}

/** An entry of apps.json, a copy of github.com/scobru/radica-apps (sync-apps.yml): change it there, never here. */
interface ListedApp extends Pick<EcosystemApp, "name" | "key" | "author" | "web"> {
  id: string;
  group: AppGroup;
  label?: string;
  what?: string;
  repo?: string;
}

const GROUP_ICON: Record<AppGroup, IconName> = { communication: "messageSquare", media: "image", tools: "layers", identity: "shield" };

/** What only Radica knows about a listed app, by its `id`. An app not here is `affiliated`, with its group's icon. */
const RADICA_EXTRAS: Record<string, Partial<EcosystemApp>> = {
  "freenet-mail": { category: "integrated", icon: "messageCircle", builtInBtn: "open-mail-btn" },
  viso: { category: "integrated", key: VISO_KEY }, // the testnet build has its own Viso
  freetunes: { category: "integrated", icon: "music", builtInBtn: "open-music-btn" },
  spore: { icon: "radio" },
  freepolls: { category: "integrated", icon: "barChart2" },
  freenames: { category: "integrated", icon: "globe" },
  delta: { category: "integrated", icon: "fileText" },
  orto: { category: "integrated", icon: "calendar" },
  asocial: { category: "integrated", icon: "smile" },
  "fishermans-horizon": { category: "integrated", icon: "bookmark" },
  freehole: { category: "integrated", icon: "share2" },
  freetree: { category: "integrated", icon: "link" },
  hive: { icon: "folder" },
  atlas: { icon: "globe" },
  folio: { category: "integrated", icon: "fileText" },
  "clover-search": { icon: "search" },
  "clover-reader": { icon: "radio" },
  "fedlink-portal": { icon: "userCheck" },
  fedlink: { icon: "share2" },
  maplesyrup: { icon: "share2" },
  liliput: { icon: "home" },
};

export const ECOSYSTEM: EcosystemApp[] = (appList.apps as ListedApp[])
  .filter((a) => a.id !== "radica")
  .map(({ id, label, ...app }) => ({
    what: msg("Freenet app"),
    repo: "",
    category: "affiliated",
    icon: GROUP_ICON[app.group],
    ...app,
    ...(label && { launcherLabel: label }),
    ...RADICA_EXTRAS[id],
  }));

export const RADICA_BUILTIN_APPS: EcosystemApp[] = [
  {
    name: msg("Moments"),
    what: msg("photo & video moments gallery + vertical Reels player (Instagram-style)"),
    repo: "https://github.com/scobru/radica",
    author: msg("Radica built-in"),
    category: "integrated",
    group: "media",
    icon: "image",
    builtInBtn: "open-media-btn",
  },
  {
    name: msg("Communities"),
    what: msg("decentralized r/forums, threads, voting & community hubs (Reddit-style)"),
    repo: "https://github.com/scobru/radica",
    author: msg("Radica built-in"),
    category: "integrated",
    group: "communication",
    icon: "users",
    builtInBtn: "open-communities-btn",
  },
  {
    name: msg("Articles"),
    what: msg("long-form Markdown articles & decentralized newsletters inside Radica"),
    repo: "https://github.com/scobru/radica",
    author: msg("Radica built-in"),
    category: "integrated",
    group: "media",
    icon: "fileText",
    builtInBtn: "open-articles-btn",
  },
  {
    name: msg("Chat"),
    what: msg("end-to-end encrypted DMs, Secret Chats, native private groups & broadcast channels"),
    repo: "https://github.com/scobru/radica",
    author: msg("Radica built-in"),
    category: "integrated",
    group: "communication",
    icon: "messageSquare",
    builtInBtn: "open-chat-btn",
  },
];

/** Orto parts that open alone via `?app=` (same identity and data as full Orto). Launcher only, not in ECOSYSTEM. */
const orto = (part: string, query: string, icon: IconName, what: string): EcosystemApp => ({
  name: `Orto ${part}`, launcherLabel: part, what, query, key: ORTO_SITE, repo: "https://github.com/scobru/orto", author: "by @scobru", category: "integrated", group: "tools", icon,
});
export const ORTO_MINI_APPS: EcosystemApp[] = [
  orto(msg("Notes"), "app=notes", "edit", msg("Orto's notes on their own; same sign-in and data as Orto")),
  orto(msg("Calendar"), "app=calendar", "calendar", msg("Orto's calendar on its own; same sign-in and data as Orto")),
  orto(msg("Tasks"), "app=tasks", "check", msg("Orto's tasks on their own; same sign-in and data as Orto")),
  orto(msg("Contacts"), "app=contacts", "users", msg("Orto's contacts on their own; same sign-in and data as Orto")),
  orto(msg("Files"), "app=files", "folder", msg("Orto's files and photos on their own; same sign-in and data as Orto")),
  orto(msg("Secrets"), "app=secrets", "lock", msg("Orto's secrets vault on its own; same sign-in and data as Orto")),
];

export const LAUNCHER_APPS: EcosystemApp[] = [
  ...RADICA_BUILTIN_APPS,
  ...ECOSYSTEM.flatMap((a) => (a.key === ORTO_SITE && !a.query ? [a, ...ORTO_MINI_APPS] : [a])),
];

export const hrefOf = (app: EcosystemApp, origin: string): string =>
  app.key ? `${origin}/v1/contract/web/${app.key}/${app.query ? `?${app.query}` : ""}#/` : app.web || app.repo;

/** Radica's repository on Hive, git on Freenet: hive.yml sends master there after each merge. */
export const hiveRepoUrl = (origin: string): string =>
  `${origin}/v1/contract/web/AqiX61ZEVgTVWudkbTqDv8w57vsQ24ZhjytEGVwzas7A/#/h/icvZq595xrAvFFG96KJXtYoMNNyQyBG741cb6c7Dry7/radica/`;

/** Keyed on the contract key; `?query` only when set, so the Organizer card and saved pins keep their id. */
export function appId(app: Pick<EcosystemApp, "name" | "key" | "query">): string {
  if (app.key && app.query) return `${app.key}?${app.query}`;
  return app.key || app.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Accepts a bare Base58 contract key or a `/v1/contract/web/<key>` URL and returns the normalized key, or `""` if invalid. */
export function normalizeSiteKey(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return "";
  const urlMatch = s.match(/\/v1\/contract\/web\/([1-9A-HJ-NP-Za-km-z]{16,80})/);
  if (urlMatch) return urlMatch[1];
  return /^[1-9A-HJ-NP-Za-km-z]{16,80}$/.test(s) ? s : "";
}

export function customRecordToApp(rec: CustomAppRecord): EcosystemApp {
  return {
    name: rec.name,
    what: rec.what || t("Custom Freenet site"),
    key: rec.key,
    repo: "",
    author: t("Custom"),
    category: "affiliated",
    group: "tools",
    icon: "globe",
    custom: true,
  };
}

export function filterLauncherApps(
  apps: EcosystemApp[],
  opts: { query?: string; filter?: AppFilter; pinned?: Set<string> } = {}
): EcosystemApp[] {
  const q = (opts.query || "").trim().toLowerCase();
  const filter = opts.filter || "all";
  const pinned = opts.pinned || new Set<string>();
  const filtered = apps.filter((a) => {
    if (filter === "pinned" && !pinned.has(appId(a))) return false;
    if (filter === "node" && !a.key) return false;
    if (filter === "builtin" && !a.builtInBtn) return false;
    if (!q) return true;
    // the English and the text on screen
    return [a.name, a.launcherLabel, a.what, a.author, a.key].some((s) => !!s && (s.toLowerCase().includes(q) || t(s).toLowerCase().includes(q)));
  });
  return filtered.sort((a, b) => Number(pinned.has(appId(b))) - Number(pinned.has(appId(a))));
}
/** An app's author as shown: "by @name" is a sentence, the rest are fixed labels. */
export const appAuthor = (author: string): string => (author.startsWith("by ") ? t("by {name}", { name: author.slice(3) }) : t(author));

const link = (href: string, label: string, cls: string, title = "") =>
  `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ""}>${esc(label)}</a>`;

/** One quiet line under the right panel: the apps, then the support links. */
export function ecosystemFooter(origin: string): string {
  const apps = ECOSYSTEM.map((a) => link(hrefOf(a, origin), a.name, "eco-link", t(a.what))).join(`<span aria-hidden="true"> · </span>`);
  return `<div>${t("Built on Freenet with {apps}", { apps })}</div><div><button type="button" class="eco-link eco-supporter" data-open-support>${t("🌱 Become a Supporter")}</button> <span aria-hidden="true">·</span> ${link(SUPPORT_URL, `\u2615 ${t("Support Radica (Coffee)")}`, "eco-link eco-support")}</div>`;
}

/** The longer version for the Updates page: what each app does. */
export function ecosystemCard(origin: string): string {
  const rows = ECOSYSTEM.map((a) => {
    const isScobru = a.author === "by @scobru";
    const badgeCls = isScobru ? "eco-author-badge eco-author-scobru" : "eco-author-badge";
    const authorBadge = a.author ? `<span class="${badgeCls}">${esc(appAuthor(a.author))}</span>` : "";
    const typeBadge = a.category === "affiliated"
      ? `<span class="eco-type-badge eco-type-affiliated" title="${t("Autonomous sovereign dApp in the Freenet ecosystem")}">${t("Affiliated App")}</span>`
      : "";
    const webBadge = a.web ? `<span class="eco-type-badge eco-type-web" title="${t("Runs on the open web, not on Freenet: the site sees your IP address like any website")}">${t("Outside Freenet")}</span>` : "";
    return `<li>${link(hrefOf(a, origin), a.name, "eco-name")}${authorBadge}${typeBadge}${webBadge} <span class="eco-what">${esc(t(a.what))}</span></li>`;
  }).join("");
  return `
    <div class="eco-apps-box">
      <h4>${t("Works with &amp; Affiliated Apps")}</h4>
      <p class="eco-note">${t("Radica connects seamlessly with these decentralized apps on Freenet, alongside affiliated sovereign desktop and companion dApps created by Radica's creator (@scobru) and community contributors:")}</p>
      <ul class="eco-list">${rows}</ul>
    </div>
  `;
}

/** The Support Radica page: why, where the money goes, how, what you get, transparency. Static text, no amounts. */
export function supportPageHtml(origin: string): string {
  return `
    <section class="support-why">
      <h4>${t("Why support Radica")}</h4>
      <p>${t("Radica has no ads, sells no data and has no company behind it. It is open source and maintained independently. Your support is what keeps it going.")}</p>
    </section>
    <section class="support-costs">
      <h4>${t("Where the money goes")}</h4>
      <p>${t("Only real running costs:")}</p>
      <ul>
        <li>${t("<b>Development time</b> on Radica and its companion apps.")}</li>
        <li>${t("<b>A server (VPS)</b> that runs a Freenet node and the attester bot, which checks donations and activates Supporter badges.")}</li>
        <li>${t("<b>A libp2p-rtc relay</b> we run to help devices communicate in <b>libp2p</b> calls.")}</li>
        <li>${t("<b>An AI subscription (OpenRouter)</b> behind the moderation helper <b>🌱 The Gardener</b>.")}</li>
        <li>${t("<b>Viso PoH</b>, the service that makes the anonymous zero-knowledge proofs behind the <b>Verified GitHub</b> and <b>Verified Google</b> badges.")}</li>
      </ul>
    </section>
    <section class="support-how">
      <h4>${t("How to support")}</h4>
      <p class="testnet-note">${t("⚠️ <b>In testing.</b> Donations run on a test network (Base Sepolia, free test USDC) for now: badges and receipts made now may be reset when Radica moves to Base mainnet.")}</p>
      <p>${t("<b>🌱 USDC on Base.</b> Donate in USDC on Base and get a zero-knowledge proof. It gives you the Supporter badge without revealing which wallet paid.")}</p>
      <p>${link(DONATE_URL, t("🌱 Donate on Base and get a proof"), "btn-primary btn-sm eco-donate-btn")}</p>
      <p>${t("<b>☕ Buy me a coffee.</b> A quick card donation, no badge.")}</p>
      <p>${link(SUPPORT_URL, `\u2615 ${t("Buy me a coffee")}`, "btn-secondary btn-sm eco-support-btn")}</p>
    </section>
    <section class="support-perks">
      <h4>${t("What you get")}</h4>
      <ul>
        <li>${t("The <b>✨ Supporter badge</b> on your profile.")}</li>
        <li>${t("A vote in the <b>🌱 Greenhouse</b>.")}</li>
        <li>${t("Instant trust: no anti-bot waiting time.")}</li>
      </ul>
      <p>${t("A donation is a gift, not a purchase. It is not refundable.")}</p>
    </section>
    <section class="support-transparency">
      <h4>${t("Transparency")}</h4>
      <ul>
        <li>${t("Donations go through a contract nobody can change.")}</li>
        <li>${t("The attester never learns which wallet paid.")}</li>
        <li>${t("Every badge claim is written to a public log.")}</li>
        <li>${t("All the code is on {link}.", { link: `${link("https://github.com/scobru/radica", "GitHub", "eco-link")} / ${link(hiveRepoUrl(origin), "Hive", "eco-link")}` })}</li>
      </ul>
    </section>
    <section class="support-redeem">
      <h4>${t("Already donated?")}</h4>
      <p>${t("Paste your proof in Identity: the badge is tied to your key.")}</p>
      <button type="button" class="btn-secondary btn-sm" id="support-open-identity-btn">${t("Open Identity to paste the proof")}</button>
    </section>
  `;
}
