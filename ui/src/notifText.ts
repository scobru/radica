import { msg, t } from "./i18n.ts";

// The sentences notifications are stored and sent with, always in English (freenet.ts, privateRooms.ts, notifTrust.ts,
// events.ts, fediFeed.ts, mailGlue.ts, moderationPolicy.ts, main.ts). Order matters: the longer form before the shorter.
const SENTENCES = [
  msg("sent a message in an encrypted Private Room"),
  msg("posted an update in a Broadcast Channel"),
  msg("sent you an encrypted direct message"),
  msg("sent you a secret chat message"),
  msg("sent you a message"),
  msg("sent you an encrypted post-quantum mail"),
  msg("invited you to an encrypted Private Room"),
  msg("liked your post."),
  msg("liked your comment"),
  msg("commented"),
  msg("replied to a post you commented on"),
  msg("mentioned you"),
  msg("reposted your post"),
  msg("started following your persona."),
  msg("liked your post on the fediverse"),
  msg("boosted your post on the fediverse"),
  msg("followed you on the fediverse"),
  msg("replied to your post on the fediverse"),
  msg("mentioned you on the fediverse"),
  msg("Event starts in {n} min"),
  msg("reported your post in {room}"),
  msg("reported your post"),
  msg("reported {who}'s post in {room}"),
  msg("reported {who}'s fediverse post"),
  msg("reported {who}'s post"),
  msg("removed their own post (already moderated)"),
  msg("removed {who}'s fediverse post (already moderated)"),
  msg("removed {who}'s post (already moderated)"),
  msg("dismissed the report on their own post (already moderated)"),
  msg("dismissed the report on {who}'s fediverse post (already moderated)"),
  msg("dismissed the report on {who}'s post (already moderated)"),
  msg("banned {who} (already moderated)"),
];

const HOLES: Record<string, string> = { n: "\\d+", room: "r/\\w+", who: "(?:@|https?://).+" };
const PATTERNS = SENTENCES.map((en) => {
  const source = en.replace(/[.()]/g, "\\$&").replace(/\{(\w+)\}/g, (_, k: string) => `(?<${k}>${HOLES[k]})`);
  return { en, re: new RegExp(`^${source}$`, "s") };
});

/** A notification's text in the interface language. What it quotes, and any text Radica did not write, stays as it is. */
export function notifLabel(text: string): string {
  const [, head, quoted] = /^(.*?)(?:: ("[^]*"|\([^]*\)))?$/s.exec(text)!;
  for (const { en, re } of PATTERNS) {
    const m = re.exec(head);
    if (!m) continue;
    const label = t(en, m.groups);
    if (!quoted) return label;
    const warning = /^\(content warning: ([^]*)\)$/.exec(quoted)?.[1];
    return `${label}: ${warning === undefined ? quoted : t("(content warning: {text})", { text: warning })}`;
  }
  return text;
}
