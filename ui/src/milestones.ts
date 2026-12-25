// Community milestones, an easter egg (five quick clicks on the "Radica" title). Counted from what this node sees:
// there is no central counter on Freenet, which is the point.
import { likers, type Post } from "./types.ts";
import { msg, t, uiLang } from "./i18n.ts";

export type Metric = "posts" | "communities" | "people" | "comments" | "likes" | "hosted";
export type Counts = Record<Metric, number>;
export interface Milestone { id: string; metric: Metric; at: number; text: string }

export const METRIC_LABELS: Record<Metric, string> = { posts: msg("posts"), communities: msg("communities"), people: msg("people"), comments: msg("replies"), likes: msg("likes"), hosted: msg("feeds your node keeps alive") };

/** Each metric's series: the first threshold, then every power of ten after it, without end. */
const FIRST: Record<Metric, number> = { posts: 100, communities: 10, people: 10, comments: 100, likes: 100, hosted: 10 };

const WRITTEN: Record<string, string> = {
  "posts-100": msg("100 posts. No server, no owner, no off switch."),
  "posts-1000": msg("1,000 posts, and not one of them sits on a company's disk."),
  "posts-10000": msg("10,000 posts. A library nobody can burn."),
  "communities-10": msg("10 communities. Nobody can shut a room down."),
  "communities-100": msg("100 communities, and no admin above their moderators."),
  "people-10": msg("10 people, zero accounts, zero data sold."),
  "people-100": msg("100 people who hold their own keys, and their own voice."),
  "people-1000": msg("1,000 people. A crowd no one can deplatform."),
  "comments-100": msg("100 replies. Every word signed, none censored."),
  "comments-1000": msg("1,000 replies, and no algorithm deciding who hears them."),
  "likes-100": msg("100 likes counted by peers, not by an algorithm."),
  "likes-1000": msg("1,000 likes. Attention you give, not attention sold."),
  // the only personal one: what this node holds for the others, the network is made of nodes like it
  "hosted-10": msg("Your node keeps 10 people's feeds alive. You are the network, not its product."),
  "hosted-100": msg("100 feeds live on your node. Shut a server down? There is none: there is you."),
};

// past the written ones, a line from this pool (the same one for the same milestone, on every node)
const POOL = [
  msg("Still no server. Still no owner."),
  msg("Grown from the roots up, not handed down."),
  msg("Nobody's permission was asked."),
  msg("Every one of them signed, none of them for sale."),
  msg("No off switch, no landlord, no algorithm."),
  msg("Owned by the people who wrote it."),
];

const milestone = (metric: Metric, at: number): Milestone => {
  const id = `${metric}-${at}`;
  const text = WRITTEN[id] ? t(WRITTEN[id]) : `${at.toLocaleString(uiLang())} ${t(METRIC_LABELS[metric])}. ${t(POOL[Math.round(Math.log10(at)) % POOL.length])}`;
  return { id, metric, at, text };
};

export function countsOf(posts: Post[], communities: number, people: number, totalPosts = posts.length, hosted = 0): Counts {
  let comments = 0;
  let likes = 0;
  for (const p of posts) {
    comments += Object.values(p.comments ?? {}).filter((c) => c.text !== "").length; // an empty one was taken back
    likes += likers(p).length;
  }
  return { posts: Math.max(totalPosts, posts.length), communities, people, comments, likes, hosted };
}

const METRICS = Object.keys(METRIC_LABELS) as Metric[];

/** Every milestone reached, oldest threshold first. */
export function reached(c: Counts): Milestone[] {
  const out: Milestone[] = [];
  for (const k of METRICS) for (let at = FIRST[k]; at <= c[k]; at *= 10) out.push(milestone(k, at));
  return out;
}

/** Per metric, the next milestone: shown with its progress; the ones after it stay "???". */
export function nextUp(c: Counts): Milestone[] {
  return METRICS.map((k) => {
    let at = FIRST[k];
    while (at <= c[k]) at *= 10;
    return milestone(k, at);
  });
}
