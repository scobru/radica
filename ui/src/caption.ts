// A post caption as HTML: text is escaped, links become anchors, #tags clickable filters, and inline Markdown is styled.
import { t } from "./i18n.ts";
import { mediaRef } from "./media.ts";
import { escapeHtml as escape } from "./html.ts";
import { heavyUrl } from "./heavyAssets.ts";
import { nodeOrigin } from "./nodeAddress.ts";
import { maskProfanity } from "./moderation.ts";
import { FREETUNES_SITE } from "./freetunes.ts";
import { parseFreenameUri, getResolvedFreename, nameHref } from "./freenames.ts";
import { parseEventLine } from "./events.ts";
import { parseCommentReply } from "./commentThread.ts";

// hashtags are found in the raw text: after escaping, "&#60;" would look like the tag "#60"
const TAG_RE = /#([a-zA-Z0-9_\u00C0-\u017F]+)/g;
/** A mention is "@" and the persona's hex key; it shows as "@Name" (old clients show the key). */
export const MENTION_RE = /@([0-9a-f]{64})(?![0-9a-f])/g;
const TOKEN_RE = new RegExp(`${TAG_RE.source}|${MENTION_RE.source}`, "g");
export type NameOf = (pubkey: string) => string;
const keyName: NameOf = (pk) => pk.slice(0, 8);
// River writes a mention as "@[Name](rv:<member id>)"
const RIVER_MENTION_RE = /@\[([^\]\n]{1,64})\]\(rv:[0-9A-Za-z]+\)/g;

/** The personas a text mentions, once each. */
export const mentionsIn = (t: string): string[] => [...new Set(Array.from(t.matchAll(MENTION_RE), (m) => m[1]))];
/** The text with each mention as "@Name" (for notifications and excerpts), River's "@[Name](rv:id)" included. */
export const plainMentions = (t: string, nameOf: NameOf = keyName): string =>
  t.replace(MENTION_RE, (_, pk) => `@${nameOf(pk)}`)
   .replace(RIVER_MENTION_RE, (_, name) => `@${name}`)
   .replace(/(?<![@!])\[([^\]\r\n]{1,256})\][ \t\r\n]*\([^)\s]+\)/g, "$1");

const mention = (pk: string, nameOf: NameOf) =>
  `<span class="mention author-clickable" data-author="${pk}" title="${t("Persona: {key}", { key: pk })}">@${escape(nameOf(pk))}</span>`;

const CODE_BLOCK_RE = /(```(?:[a-zA-Z0-9_#-]+)?\r?\n?[\s\S]*?```)/g;
const QUOTE_BLOCK_RE = /(?:^|\n)((?:(?:&#62;|>)[ \t]*[^\n]+(?:\r?\n|$))+)/g;

/** Inline and block Markdown on escaped text: code blocks, blockquotes, inline `code`, **bold**, *italic* / _italic_, ~~strike~~. */
export const md = (h: string): string =>
  h.split(CODE_BLOCK_RE).map((block, bIdx) => {
    if (bIdx % 2 === 1) {
      const inner = block
        .replace(/^```(?:[a-zA-Z0-9_#-]+)?\r?\n?/, "")
        .replace(/\r?\n?```$/, "");
      return `<pre class="chat-pre"><code>${inner}</code></pre>`;
    }
    return block.split(/(`[^`\n]+`)/).map((part, i) => {
      if (i % 2 === 1) {
        return `<code>${part.slice(1, -1)}</code>`;
      }
      return part
        // "# Title" to "### Title" at the start of a line (a #tag has no space after the #, and is not touched)
        .replace(/^(#{1,3})[ \t]+(\S[^\n]*)$/gm, (_, h: string, t: string) => `<strong class="md-h md-h${h.length}">${t.trimEnd()}</strong>`)
        .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<strong>$1</strong>")
        .replace(/~~(?=\S)([^~\n]*?\S)~~/g, "<del>$1</del>")
        .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1<em>$2</em>")
        .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1<em>$2</em>")
        .replace(QUOTE_BLOCK_RE, (match, qb) => {
          const lines = qb
            .trimEnd()
            .split(/\r?\n/)
            .map((line: string) => line.replace(/^(?:&#62;|>)[ \t]?/, ""))
            .join("\n");
          const prefix = match.startsWith("\n") ? "\n" : "";
          const suffix = match.endsWith("\n") ? "\n" : "";
          return `${prefix}<blockquote class="chat-quote">${lines}</blockquote>${suffix}`;
        });
    }).join("");
  }).join("");

/** Bad words shown as asterisks: the reader's setting, on unless they turn it off. */
let maskBadWords = true;
export const setMaskBadWords = (on: boolean): void => void (maskBadWords = on);
export const maskText = (t: string): string => (maskBadWords ? maskProfanity(t) : t);
const escMd = (t: string) => md(escape(maskText(t)));
const withTags = (nameOf: NameOf) => (s: string) => {
  let out = "";
  let last = 0;
  for (const m of s.matchAll(TOKEN_RE)) {
    out += escMd(s.slice(last, m.index!));
    out += m[1] !== undefined
      ? `<span class="hashtag clickable-hashtag" data-tag="${m[1]}" title="${t("Filter by #{tag}", { tag: m[1] })}">#${m[1]}</span>`
      : mention(m[2], nameOf);
    last = m.index! + m[0].length;
  }
  return out + escMd(s.slice(last));
};

export { nodeOrigin };

// a contract link, from `freenet:<id>[/path]` or any node's `/v1/contract/web/<id>[/path]` (absolute or relative)
const CONTRACT_RE = /^(?:freenet:|(?:https?:\/\/[^/\s]+)?\/v[12]\/contract\/(?:web\/)?)([1-9A-HJ-NP-Za-km-z]{8,})\/?([^\s]*)$/;
const short = (id: string) => (id.length > 12 ? `${id.slice(0, 6)}\u2026${id.slice(-4)}` : id);

// Markdown links: [label](url), with optional spaces/newlines between ] and (
// Excludes @[Name](rv:...) (River mentions) and ![alt](url) (images) via negative lookbehind
const MD_LINK_RE = /(?<![@!])\[([^\]\r\n]{1,256})\][ \t\r\n]*\(([^)\s]+)\)/;
// Raw URLs: web links, freenet: links (contract IDs or FreeNames), fn: links, bare room/River invite fragments, bare FreeTunes release routes, or relative node contract paths
const RAW_URL_RE = /(?:https?:\/\/|freenet:[1-9A-HJ-NP-Za-km-z]{8,}|freenet:(?:\/\/)?[a-z0-9-]+\/[a-z0-9-@]+|freenet:(?:\/\/)?[0-9a-f]{64}\/[a-z0-9-@]+|fn:[a-z0-9-@]+|spore:(?:radio:)?[a-zA-Z0-9_-]{3,64}|\/v[12]\/contract\/(?:web\/)?[1-9A-HJ-NP-Za-km-z]{8,}|#[a-zA-Z0-9_=&%+-]*(?:join_room|river_invite)=|#\/r\/[1-9A-HJ-NP-Za-km-z]+\.[0-9a-f]{96,})[^\s<>"']*/;
const LINK_RE = new RegExp(`(${MD_LINK_RE.source})|(${RAW_URL_RE.source})`, "g");
const TRAILING_PUNCT = /[.,;:!?)\]]+$/;

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) {
    return false;
  }
  if (/(?:^|[#&])auth_state=/i.test(trimmed)) {
    return false;
  }
  return /^(?:https?:\/\/|freenet:|fn:|spore:|\/v[12]\/contract\/|\/|#|mailto:)/i.test(trimmed);
}

// a web link shows its host and path, without the scheme, cut when long
const webLabel = (url: string) => {
  const bare = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return bare.length > 42 ? bare.slice(0, 41) + "\u2026" : bare;
};

// a FreeTunes release page: "#/r/<release id>.<its parameters, 96+ hex>", optionally "/<track number>"
const FREETUNES_RE = /^#\/r\/[1-9A-HJ-NP-Za-km-z]+\.[0-9a-f]{96,}(?:\/(\d+))?$/;
/** A contract link's path, short: app routes carry long keys nobody reads. */
const pathLabel = (path: string) => {
  const ft = FREETUNES_RE.exec(path);
  if (ft) return ft[1] ? `\u266A ${t("track {n}", { n: Number(ft[1]) + 1 })}` : `\u266A ${t("release")}`;
  return path.length > 24 ? path.slice(0, 20) + "\u2026" : path;
};

/** Where a link goes and what it shows: FreeNames links resolve to their target contract; raw contracts open on the reader's node. */
function resolve(
  url: string,
  customLabel?: string,
  nameOf: NameOf = keyName,
  contextText?: string
): {
  href: string;
  label: string;
  isFreename?: boolean;
  fnName?: string;
  subpath?: string;
  isResolved?: boolean;
  isInvite?: boolean;
  title?: string;
} {
  const INVITE_RE = /(?:[?#&]invitation=|[#&]river_invite=|[#&]join_room=)/i;
  if (INVITE_RE.test(url)) {
    const isChannel =
      /(?:[#&?](?:chan=1|is_channel=(?:true|1)|is_chan=1))/i.test(url) ||
      /(?:channel|canale)/i.test(url) ||
      (contextText ? /(?:channel|canale)/i.test(contextText) : false);
    let roomName: string | undefined;
    try {
      const rawParams = url.includes("#") ? url.slice(url.indexOf("#") + 1) : (url.includes("?") ? url.slice(url.indexOf("?") + 1) : "");
      const p = new URLSearchParams(rawParams);
      const n = p.get("name");
      if (n) roomName = decodeURIComponent(n);
    } catch {}
    const m = CONTRACT_RE.exec(url);
    const href = m ? `${nodeOrigin()}/v1/contract/web/${m[1]}/${m[2]}` : (url.startsWith("/") ? `${nodeOrigin()}${url}` : url);
    const defaultLabel = isChannel
      ? (roomName ? `\u{1F4E2} ${roomName}` : `\u{1F4E2} ${t("Broadcast Channel")}`)
      : (roomName ? `\u{1F4AC} ${roomName}` : `\u{1F4AC} ${t("Chat Room")}`);
    const defaultTitle = isChannel
      ? (roomName ? t(`Join "{name}" broadcast channel on Radica`, { name: roomName }) : t("Join broadcast channel on Radica"))
      : (roomName ? t(`Join "{name}" chat room on Radica`, { name: roomName }) : t("Join chat room on Radica"));
    return {
      href,
      label: customLabel ?? defaultLabel,
      isInvite: true,
      title: defaultTitle,
    };
  }

  const fn = parseFreenameUri(url);
  if (fn) {
    const origin = nodeOrigin();
    const hit = getResolvedFreename(fn.canonical);
    const target = hit?.target;
    const cleanSub = fn.subpath.replace(/^\//, "");
    const href = target ? `${origin}/v1/contract/web/${target}/${cleanSub}` : nameHref(origin, fn.canonical);
    const label =
      customLabel ??
      (url.toLowerCase().startsWith("fn:")
        ? `fn:${fn.canonical}`
        : `freenet:${fn.canonical}${fn.subpath ? "/" + pathLabel(cleanSub) : ""}`);
    const title = target ? `FreeNames: ${fn.canonical} → ${target}` : `FreeNames: ${fn.canonical}`;
    return {
      href,
      label,
      isFreename: true,
      fnName: fn.canonical,
      subpath: fn.subpath,
      isResolved: Boolean(target),
      title,
    };
  }

  const m = CONTRACT_RE.exec(url);
  if (!m) {
    if (url.startsWith("#/r/")) {
      return { href: `${nodeOrigin()}/v1/contract/web/${FREETUNES_SITE}/${url}`, label: customLabel ?? pathLabel(url) };
    }
    let href = url;
    if (url.startsWith("/")) {
      href = `${nodeOrigin()}${url}`;
    }
    const plainUserRef = /#(?:user|wall)=([0-9a-f]{64})/.exec(url);
    if (plainUserRef && !customLabel) {
      return { href, label: `\u21AA ${t("{name}'s Wall", { name: nameOf(plainUserRef[1]) })}` };
    }
    const plainGhRef = /#(?:greenhouse(?:&seed=([^&\s]+))?|seed=([^&\s]+))/.exec(url);
    if (plainGhRef && !customLabel) {
      return { href, label: plainGhRef[1] || plainGhRef[2] ? `\u21AA ${t("Greenhouse proposal")}` : `\u21AA Greenhouse` };
    }
    return { href, label: customLabel ?? webLabel(url) };
  }
  const [, id, path] = m;
  // a Radica permalink: who wrote the post says more than a contract id
  const ref = /#post=[^&\s]+(?:&author=([0-9a-f]{64}))?/.exec(path);
  if (ref && !customLabel) return { href: `${nodeOrigin()}/v1/contract/web/${id}/${path}`, label: ref[1] ? `\u21AA ${t("post by {name}", { name: nameOf(ref[1]) })}` : `\u21AA ${t("Radica post")}` };
  const userRef = /#(?:user|wall)=([0-9a-f]{64})/.exec(path);
  if (userRef && !customLabel) {
    return { href: `${nodeOrigin()}/v1/contract/web/${id}/${path}`, label: `\u21AA ${t("{name}'s Wall", { name: nameOf(userRef[1]) })}` };
  }
  const ghRef = /#(?:greenhouse(?:&seed=([^&\s]+))?|seed=([^&\s]+))/.exec(path);
  if (ghRef && !customLabel) {
    return { href: `${nodeOrigin()}/v1/contract/web/${id}/${path}`, label: ghRef[1] || ghRef[2] ? `\u21AA ${t("Greenhouse proposal")}` : `\u21AA Greenhouse` };
  }
  return {
    href: `${nodeOrigin()}/v1/contract/web/${id}/${path}`,
    label: customLabel ?? `freenet:${short(id)}${path ? "/" + pathLabel(path) : ""}`,
  };
}

/** Links as anchors; the text around them goes through `text` (escaping, and for captions also #tags). */
function render(caption: string, text: (t: string) => string, nameOf: NameOf = keyName): string {
  let out = "";
  let last = 0;
  for (const m of caption.matchAll(LINK_RE)) {
    const start = m.index!;
    if (m[1] !== undefined) {
      const full = m[1];
      const label = m[2];
      const url = m[3];
      if (!isSafeUrl(url)) {
        out += text(caption.slice(last, start + full.length));
        last = start + full.length;
        continue;
      }
      out += text(caption.slice(last, start));
      const res = resolve(url, label, nameOf, caption);
      const fnAttr = res.isFreename
        ? ` class="post-link fn-link" data-freenames="${escape(res.fnName!)}" data-subpath="${escape(res.subpath || "")}"${res.isResolved ? ' data-resolved="true"' : ""}`
        : res.isInvite
        ? ` class="post-link channel-invite-pill"`
        : ` class="post-link"`;
      const titleAttr = res.title ? ` title="${escape(res.title)}"` : ` title="${escape(res.href)}"`;
      out += `<a${fnAttr} href="${escape(res.href)}" target="_blank" rel="noopener noreferrer nofollow"${titleAttr}>${escMd(res.label)}</a>`;
      last = start + full.length;
    } else if (m[4] !== undefined) {
      const raw = m[4];
      const trail = TRAILING_PUNCT.exec(raw)?.[0] ?? ""; // "see https://x.org." must not link the full stop
      const url = raw.slice(0, raw.length - trail.length);
      out += text(caption.slice(last, start));
      const res = resolve(url, undefined, nameOf, caption);
      const fnAttr = res.isFreename
        ? ` class="post-link fn-link" data-freenames="${escape(res.fnName!)}" data-subpath="${escape(res.subpath || "")}"${res.isResolved ? ' data-resolved="true"' : ""}`
        : res.isInvite
        ? ` class="post-link channel-invite-pill"`
        : ` class="post-link"`;
      const titleAttr = res.title ? ` title="${escape(res.title)}"` : (res.isFreename && res.title ? ` title="${escape(res.title)}"` : "");
      out += `<a${fnAttr} href="${escape(res.href)}" target="_blank" rel="noopener noreferrer nofollow"${titleAttr}>${escape(res.label)}</a>${escape(trail)}`;
      last = start + raw.length;
    }
  }
  return out + text(caption.slice(last));
}

export const renderCaption = (caption: string, nameOf: NameOf = keyName): string => render(caption, withTags(nameOf), nameOf);
const MD_IMG_RE = /!\[([^\]]*)\]\(((?:radica-media:[0-9a-f]{64}|https?:\/\/[^\s)]+|data:image\/[^\s)]+|blob:[^\s)]+|\.?\/?gifs\/[^\s)]+))\)/gi;
const STANDALONE_MEDIA_RE = /(?:^|\s)(radica-media:[0-9a-f]{64}|https?:\/\/[^\s<>"']+\.(?:gif|png|jpe?g|webp)(?:\?[^\s<>"']*)?|\.?\/?gifs\/[^\s<>"']+)(?=\s|$)/gi;
const safeUrl = (u: string) => (/^(data:image\/|https?:\/\/|blob:|\.?\/?gifs\/)/i.test(u) ? escape(heavyUrl(u)) : "");

export function extractCommentMedia(text: string): { cleanText: string; media: { alt: string; url: string }[] } {
  const media: { alt: string; url: string }[] = [];
  MD_IMG_RE.lastIndex = 0;
  let clean = (text || "").replace(MD_IMG_RE, (_, alt, url) => {
    media.push({ alt: String(alt || "").trim(), url: String(url || "").trim() });
    return "";
  });

  if (media.length === 0) {
    STANDALONE_MEDIA_RE.lastIndex = 0;
    clean = clean.replace(STANDALONE_MEDIA_RE, (match, url) => {
      media.push({ alt: t("Media"), url: String(url || "").trim() });
      return match.startsWith(" ") ? " " : "";
    });
  }

  return { cleanText: clean.replace(/[ \t]+/g, " ").trim(), media };
}

/** A comment: escaped, with links, #tags, mentions, Markdown, and embedded image/GIF support. */
export function renderComment(text: string, nameOf: NameOf = keyName): string {
  const { cleanText, media } = extractCommentMedia(parseCommentReply(text).text);
  const textHtml = cleanText ? renderCaption(cleanText, nameOf) : "";

  const mediaHtml = media
    .map((item) => {
      const h = mediaRef(item.url);
      const attr = h ? `data-media="${h}"` : `src="${safeUrl(item.url)}"`;
      if (!attr || attr === 'src=""') return "";
      return `<div class="comment-media"><img ${attr} alt="${escape(item.alt || t("Comment media"))}" loading="lazy" class="comment-img" /></div>`;
    })
    .join("");

  if (textHtml && mediaHtml) {
    return `${textHtml} ${mediaHtml}`;
  }
  return textHtml || mediaHtml;
}

const chatText = (t: string) =>
  t.split(RIVER_MENTION_RE).map((part, i) => (i % 2 ? `<span class="mention">@${escape(part)}</span>` : escMd(part))).join("");
/** Chat text: escaped, with links and River mentions but no hashtag filters. */
export const linkify = (text: string): string => render(text, chatText);

const CHAT_TOKEN_RE = new RegExp(`${RIVER_MENTION_RE.source}|${MENTION_RE.source}`, "g");
const richChatText = (nameOf: NameOf) => (t: string) => {
  let out = "";
  let last = 0;
  for (const m of t.matchAll(CHAT_TOKEN_RE)) {
    out += escMd(t.slice(last, m.index!));
    out += m[1] !== undefined ? `<span class="mention">@${escape(m[1])}</span>` : mention(m[2], nameOf);
    last = m.index! + m[0].length;
  }
  return out + escMd(t.slice(last));
};
/** Chat text for the Messenger view: links, River mentions, Radica mentions (@key as @Name) and inline Markdown; no hashtag filters. */
export const renderChatText = (text: string, nameOf: NameOf = keyName): string => render(text, richChatText(nameOf), nameOf);

/** A post: its caption, and a card for its first web link, whose URL leaves the text when alone on its line or at the end. */
export function renderPost(caption: string, nameOf: NameOf = keyName): { html: string; card: string } {
  caption = parseEventLine(caption).text; // the event line is data (end, zone, capacity), shown by the event card
  const card = linkCard(caption);
  if (!card) return { html: renderCaption(caption, nameOf), card };
  const url = /href="([^"]+)"/.exec(card)![1].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  let text = caption.split("\n").filter((l) => l.trim() !== url).join("\n").trim();
  // the space before it: the address may also be the tail of a longer one ("https://r.org/?u=https://x.org")
  if (text.endsWith(url) && /\s/.test(text.at(-url.length - 1) ?? "")) text = text.slice(0, -url.length).trimEnd();
  return { html: renderCaption(text, nameOf), card };
}

const MD_LINK_RE_G = new RegExp(MD_LINK_RE.source, "g");
const RAW_URL_RE_G = new RegExp(RAW_URL_RE.source, "g");

/** A card for the first web link of a post (site and a call to open it): Freenet's CSP allows no embeds or previews. */
export function linkCard(caption: string): string {
  // Markdown links are inline links with explicit labels; only standalone raw web links get an external card preview.
  const withoutMd = parseEventLine(caption).text.replace(MD_LINK_RE_G, "");
  for (const m of withoutMd.matchAll(RAW_URL_RE_G)) {
    const url = m[0].replace(TRAILING_PUNCT, "");
    if (CONTRACT_RE.test(url) || !/^https?:\/\//.test(url)) continue;
    let host: string;
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    const video = /(^|\.)(youtube\.com|youtu\.be)$/.test(host);
    return `<a class="link-card" href="${escape(url)}" target="_blank" rel="noopener noreferrer nofollow"><span class="link-card-icon" aria-hidden="true">${video ? "\u25B6" : "\u2197"}</span><span class="link-card-text"><span class="link-card-host">${escape(host)}</span><span class="link-card-title">${video ? t("Watch on YouTube") : t("Open link")}</span></span></a>`;
  }
  return "";
}

/** The hashtags of a text, as written, repeats included. A `#` inside a link is no hashtag. */
export const hashtagsIn = (text: string): string[] => Array.from(text.replace(LINK_RE, " ").matchAll(TAG_RE), (m) => m[1]);

// invite parameters, 64-hex keys and hashes, and Radica's own `radica-…:` references
const DATA_TOKEN_RE = /(?:join_room|river_invite|invitation|auth_state)=|[0-9a-f]{64}|radica-[a-z-]+:/i;
/** A caption as one line of plain text, without links or data tokens: an invite link carries the room key, so no part of one may stay. */
export const plainCaption = (text: string, nameOf: NameOf = keyName): string =>
  plainMentions(text.replace(MD_IMG_RE, " "), nameOf)
    .replace(LINK_RE, " ")
    .split(/\s+/)
    .filter((word) => word && !DATA_TOKEN_RE.test(word))
    .join(" ");

/**
 * The hashtags most used in `posts` over the last `days`, counted by distinct authors (one account repeating a tag
 * cannot push it), with at least two authors each. Case-insensitive; shown as first written.
 */
export function trendingTags(posts: { author: string; caption: string; timestamp: number }[], now = Date.now(), max = 8, days = 7): string[] {
  const authors = new Map<string, { tag: string; who: Set<string> }>();
  for (const p of posts) {
    if (now - p.timestamp > days * 86_400_000) continue;
    for (const tag of hashtagsIn(p.caption || "")) {
      const k = tag.toLowerCase();
      const e = authors.get(k) ?? { tag, who: new Set<string>() };
      e.who.add(p.author);
      authors.set(k, e);
    }
  }
  return [...authors.values()].filter((e) => e.who.size >= 2).sort((a, b) => b.who.size - a.who.size).slice(0, max).map((e) => e.tag);
}
