// Orto blog integration (github.com/scobru/orto) for Radica.
// An Orto blog is one public contract (orto_vault.wasm) of its owner's 32-byte key, the "blog key" in base58; for a Viso
// persona that is the Radica pubkey. Links are #blog=<key>[/<post id>]; older #fblog=<payload> links carry the post itself.
import type { ContractKey } from "@freenetorg/freenet-stdlib";
import { keyOf } from "./contractKey.ts";
import { bytesToHex, fromBase58, hexToBytes, toBase58 } from "./crypto.ts";
import { escapeHtml as escape } from "./html.ts";
import { nodeOrigin } from "./nodeAddress.ts";
import { t, tn, uiLocale } from "./i18n.ts";

export const ORTO_SITE = "9eBjDkH6ZXA6ehUyWBBjT6Xg4tQE4ALZjSsgXERds4yZ";
export const ORTO_PATH = `/v1/contract/web/${ORTO_SITE}/`;
export const ORTO_VAULT_CODE_HASH = "9dc54994277db1a9add692c946bdbcb0d212e373c60b3c38b5e9a584c6a6ecee";

export interface OrtoPost {
  id: string;
  title: string;
  content: string;
  tags?: string[] | string;
  author?: string;
  authorAlias?: string;
  createdAt?: number;
}

export interface OrtoBlog {
  title: string;
  posts: OrtoPost[];
  /** The blog key in base58; none for a single `#fblog=` post. */
  key?: string;
}

export interface OrtoBlogAddress {
  hex: string;
  key: string;
  postId?: string;
}

export function decodeB64u(str: string): string {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeB64u(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Clean Markdown to a plain-text excerpt for preview cards. */
export function cleanExcerpt(md: string, maxLength = 160): string {
  if (!md) return "";
  const plain = md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s+/gm, "")
    .replace(/[*_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > maxLength ? plain.slice(0, maxLength - 1) + "…" : plain;
}

export const defaultNodeOrigin = nodeOrigin;

const BLOG_LINK = /[#&]\/?blog=([^/&#\s]+)(?:\/([^&#\s]*))?/i;

/** A blog address from what the user pastes: a `#blog=<key>[/<post id>]` link or a bare blog key (base58 or hex). */
export function ortoBlogKey(input: string): OrtoBlogAddress | null {
  const s = input.trim();
  const link = BLOG_LINK.exec(s);
  const typed = link ? link[1] : s;
  let bytes: Uint8Array;
  if (/^[0-9a-f]{64}$/i.test(typed)) bytes = hexToBytes(typed.toLowerCase());
  else if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(typed)) bytes = fromBase58(typed);
  else return null;
  if (bytes.length !== 32) return null;
  let postId = link?.[2];
  try {
    postId = postId && decodeURIComponent(postId);
  } catch {} // a bad escape stays as typed
  return { hex: bytesToHex(bytes), key: toBase58(bytes), ...(postId ? { postId } : {}) };
}

/** The two contracts a blog can live in: published by a Viso persona in Orto, or by a plain Orto key. */
export function ortoBlogKeys(hex: string): [ContractKey, ContractKey] {
  const text = new TextEncoder();
  const plain = new Uint8Array([...hexToBytes(hex), ...text.encode("orto-public-blog")]);
  return [
    keyOf(ORTO_VAULT_CODE_HASH, new Uint8Array([...plain, ...text.encode(ORTO_PATH)])),
    keyOf(ORTO_VAULT_CODE_HASH, plain),
  ];
}

/** Read a blog from the first of its two contracts that has posts. Null when neither has any. */
export async function readOrtoBlog(
  hex: string,
  getRaw: (k: ContractKey) => Promise<Uint8Array | null>
): Promise<OrtoBlog | null> {
  try {
    const posts = await Promise.any(
      ortoBlogKeys(hex).map(async (k) => {
        const raw = await getRaw(k);
        const found = raw ? parseOrtoVaultPosts(raw) : [];
        if (!found.length) throw new Error("no posts");
        return found;
      })
    );
    const key = toBase58(hexToBytes(hex));
    const alias = posts[0].authorAlias;
    return { title: alias && !alias.startsWith("fn_") ? alias : key.slice(0, 10), posts, key };
  } catch {
    return null;
  }
}

/** Parse public blog posts from an Orto vault state JSON. */
export function parseOrtoVaultPosts(stateBytes: Uint8Array): OrtoPost[] {
  try {
    const json = JSON.parse(new TextDecoder().decode(stateBytes));
    const records = json?.records;
    if (!records || typeof records !== "object") return [];
    const posts: OrtoPost[] = [];
    for (const [k, r] of Object.entries<any>(records)) {
      if (!k.startsWith("posts:") || r.deleted) continue;
      try {
        const p = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
        if (typeof p?.title === "string") {
          const authorAlias = p.authorAlias ? String(p.authorAlias) : undefined;
          posts.push({
            id: String(p.id || k.slice(6)),
            title: p.title,
            content: typeof p.content === "string" ? p.content : "",
            tags: p.tags,
            author: authorAlias || String(p.author || t("Author")),
            authorAlias,
            createdAt: Number(p.createdAt) || Number(r.updated_at) || 0,
          });
        }
      } catch {}
    }
    return posts.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

/** A blog, or one of its posts, in Orto's own web app. */
export const ortoBlogHref = (origin: string, key: string, postId?: string): string =>
  `${origin}${ORTO_PATH}#blog=${key}${postId ? `/${encodeURIComponent(postId)}` : ""}`;

/** The older link that carries the whole post (`#fblog=`), for a post that came from one. */
export function ortoPostHref(origin: string, post: OrtoPost): string {
  const data = {
    id: post.id,
    title: post.title,
    content: post.content,
    tags: post.tags,
    author: post.authorAlias || post.author || t("Author"),
    createdAt: post.createdAt,
  };
  const payload = encodeB64u(JSON.stringify(data));
  return `${origin}/v1/contract/web/${ORTO_SITE}/#fblog=${payload}`;
}

const TRAILING_PUNCT = /[.,;:!?)\]]+$/;

export type OrtoUri = { post?: OrtoPost; blog?: OrtoBlogAddress; isOrtoSite?: boolean; rawUrl: string };

/** Parse an Orto blog URI or hash from what the user posts. */
export function parseOrtoUri(input: string): OrtoUri | null {
  const s = input.trim();
  const fblogMatch = s.match(/(?:^|[#&])\/?fblog=([A-Za-z0-9_-]+)/);
  if (fblogMatch) {
    const rawPayload = fblogMatch[1];
    try {
      const data = JSON.parse(decodeB64u(rawPayload));
      if (data && typeof data === "object") {
        return {
          post: {
            id: String(data.id || "post"),
            title: String(data.title || "Untitled"),
            content: String(data.content || ""),
            tags: data.tags,
            author: String(data.author || data.authorAlias || t("Author")),
            createdAt: Number(data.createdAt) || 0,
          },
          rawUrl: s,
        };
      }
    } catch {}
  }
  // Links only: a bare ORTO_SITE is itself a well-formed blog key.
  const blog = BLOG_LINK.test(s) ? ortoBlogKey(s) : null;
  if (blog) return { blog, rawUrl: s };
  if (s.includes(ORTO_SITE)) {
    return { isOrtoSite: true, rawUrl: s };
  }
  return null;
}

/** Detect an Orto blog link in a caption. */
export function ortoInCaption(caption: string): OrtoUri | null {
  // Matches #fblog=... and #blog=... links or Orto contract web links
  const re = /(?:https?:\/\/[^\s<>"']+|freenet:[^\s<>"']+|\/v[12]\/contract\/[^\s<>"']*)?(?:#\/?fblog=[A-Za-z0-9_-]+|[#&]\/?blog=[A-Za-z0-9]{32,64}(?:\/[^\s<>"'&#]*)?|9eBjDkH6ZXA6ehUyWBBjT6Xg4tQE4ALZjSsgXERds4yZ[^\s<>"']*)/gi;
  const m = re.exec(caption);
  if (!m) return null;
  const cleaned = m[0].replace(TRAILING_PUNCT, "");
  return parseOrtoUri(cleaned);
}

/** The inside of a `#blog=` card. All texts are escaped here. */
function blogCardBody(c: { site?: string; title: string; href: string; excerpt?: string; meta?: string }): string {
  return (
    `<div class="blog-embed-card">` +
      `<div class="blog-embed-head">` +
        `<span class="blog-badge orto-badge">&#x1F331; ${t("Orto Blog")}</span>` +
        (c.site ? `<span class="blog-embed-sitename">${escape(c.site)}</span>` : "") +
      `</div>` +
      `<a class="blog-embed-title post-link" href="${escape(c.href)}" target="_blank" rel="noopener noreferrer">${escape(c.title)}</a>` +
      (c.excerpt ? `<p class="blog-embed-excerpt">${escape(c.excerpt)}</p>` : "") +
      `<div class="blog-embed-footer">` +
        (c.meta ? `<span class="blog-embed-meta">${escape(c.meta)}</span>` : "") +
        `<a class="blog-embed-btn btn-secondary btn-sm post-link" href="${escape(c.href)}" target="_blank" rel="noopener noreferrer">${t("Read on {app}", { app: "Orto" })} &nearr;</a>` +
      `</div>` +
    `</div>`
  );
}

/** Render an embedded Orto blog preview card if the caption contains an Orto blog link. */
export function ortoCard(caption: string, origin = defaultNodeOrigin()): string {
  const match = ortoInCaption(caption);
  if (!match) return "";

  if (match.post) {
    const p = match.post;
    const href = ortoPostHref(origin, p);
    const excerpt = cleanExcerpt(p.content, 180);
    const dateStr = p.createdAt ? new Date(p.createdAt).toLocaleDateString(uiLocale()) : "";
    const tagsStr = p.tags ? (Array.isArray(p.tags) ? p.tags.join(", ") : String(p.tags)) : "";

    return (
      `<div class="orto-card blog-post-card">` +
        `<div class="blog-embed-card">` +
          `<div class="blog-embed-head">` +
            `<span class="blog-badge orto-badge">&#x1F331; ${t("Orto Blog")}</span>` +
            `<span class="blog-embed-sitename">${t("{name}'s Blog", { name: escape(p.author || t("Author")) })}</span>` +
          `</div>` +
          `<a class="blog-embed-title post-link" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(p.title || t("Untitled"))}</a>` +
          (excerpt ? `<p class="blog-embed-excerpt">${escape(excerpt)}</p>` : "") +
          `<div class="blog-embed-footer">` +
            `<span class="blog-embed-meta">${escape(dateStr)}${tagsStr ? ` &middot; #${escape(tagsStr)}` : ""}</span>` +
            `<a class="blog-embed-btn btn-secondary btn-sm post-link" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${t("Read on {app}", { app: "Orto" })} &nearr;</a>` +
          `</div>` +
        `</div>` +
      `</div>`
    );
  }

  if (match.blog) {
    const { hex, key, postId } = match.blog;
    return (
      `<div class="orto-card blog-post-card" data-blog="${hex}" data-post="${escape(postId ?? "")}">` +
        blogCardBody({ title: postId ? t("Post on Orto") : t("Blog on Orto"), href: ortoBlogHref(origin, key, postId) }) +
      `</div>`
    );
  }

  if (match.isOrtoSite) {
    const href = `${origin}/v1/contract/web/${ORTO_SITE}/#/`;
    return (
      `<div class="orto-card blog-post-card">` +
        `<div class="blog-embed-card">` +
          `<div class="blog-embed-head">` +
            `<span class="blog-badge orto-badge">&#x1F331; Orto</span>` +
          `</div>` +
          `<a class="blog-embed-title post-link" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${t("Orto Workspace &amp; Blog")}</a>` +
          `<p class="blog-embed-excerpt">${t("Encrypted notes, tasks, calendar, bookmarks, and public blog on Freenet.")}</p>` +
          `<div class="blog-embed-footer">` +
            `<a class="blog-embed-btn btn-secondary btn-sm post-link" href="${escape(href)}" target="_blank" rel="noopener noreferrer">${t("Open Orto")} &nearr;</a>` +
          `</div>` +
        `</div>` +
      `</div>`
    );
  }

  return "";
}

/** Fill `#blog=` cards from Freenet. A hidden author's blog is not read, and a missing one stays the plain link it is. */
export function fillOrto(
  root: ParentNode,
  freenet: { ortoBlogAt: (hex: string) => Promise<OrtoBlog | null> },
  { mask, hidden }: { mask: (text: string) => string; hidden: (pubkey: string) => boolean }
): void {
  const origin = defaultNodeOrigin();
  root.querySelectorAll<HTMLElement>(".orto-card[data-blog]:not([data-state])").forEach((card) => {
    const at = ortoBlogKey(card.dataset.blog ?? "");
    if (!at || hidden(at.hex)) return;
    card.dataset.state = "loading";
    void freenet.ortoBlogAt(at.hex).then((blog) => {
      card.dataset.state = blog ? "ready" : "missing";
      if (!blog) return;
      const post = blog.posts.find((p) => p.id === card.dataset.post);
      card.innerHTML = post
        ? blogCardBody({
            site: mask(blog.title),
            title: mask(post.title || t("Untitled")),
            href: ortoBlogHref(origin, at.key, post.id),
            excerpt: mask(cleanExcerpt(post.content, 180)),
            meta: post.createdAt ? new Date(post.createdAt).toLocaleDateString(uiLocale()) : "",
          })
        : blogCardBody({
            title: mask(blog.title),
            href: ortoBlogHref(origin, at.key),
            meta: tn(blog.posts.length, "{n} post", "{n} posts"),
          });
    });
  });
}
