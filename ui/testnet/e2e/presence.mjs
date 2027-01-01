// TASK-172: the online dot between two apps on one testnet node. A signs in as Alice, B as Bob (the seed makes them
// follow each other; neither has a blocklist, which must not hold the dot back). Both switch "Show when I'm online" on
// from the inbox ⋮ menu and each sees the other's dot, in the chat list and in the chat's header. B switches off: its dot
// leaves A, and B sees none. B on again and A unfollows Bob: Alice's dot leaves B. A follows Bob again: Alice's new key
// reaches B and the dot is back.
//   npm run app:testnet-headless -- --fresh --b --no-fedlink --script ui/testnet/e2e/presence.mjs
import { clickWhere, ensureDm, log, openConversation, sendDm, showChats, signInViaMock, signedInName, sleep, until, waitForDm } from "./lib.mjs";

const ALICE = "Alice (testnet)";
const BOB = "Bob (testnet)";
// a first dot needs the other's feed, a beat, the key in the inbox and then a read of the beat; each is retried every minute
const FIRST_MS = 240_000;
// a dot expires 150 s after the last beat, plus one 10 s tick
const GONE_MS = 165_000;

export default async (h) => {
  const pages = { A: await h.page("A"), B: await h.page("B") };
  await until("B connected to the node", () => pages.B.eval(`document.body.innerText.includes("Your node is online") && !document.body.innerText.includes("Connecting to Node")`), 60_000);
  await signInViaMock(h, "A", ALICE);
  await signInViaMock(h, "B", BOB);
  const [a, b] = [await signedInName(h, "A"), await signedInName(h, "B")];
  if (a !== ALICE || b !== BOB) throw new Error(`signed in as A=${a}, B=${b}`);

  /** The dots of `w` for `peer`: `{ row, header }`, null where the row or the header is not theirs. */
  const dots = (w, peer) =>
    pages[w].eval(`(() => {
      const row = [...document.querySelectorAll(".rm-conv-item")].find((e) => e.innerText.includes(${JSON.stringify(peer)}));
      const mine = document.getElementById("rm-header-title")?.textContent?.trim() === ${JSON.stringify(peer)};
      return { row: row ? !!row.querySelector(".rm-online-dot") : null, header: mine ? !!document.querySelector("#rm-header-peer-trigger .rm-online-dot") : null };
    })()`);
  const dotIs = async (w, peer, want, ms) => {
    const t0 = Date.now();
    let last;
    await until(`${w}: ${peer}'s dot ${want ? "shown" : "gone"}`, async () => {
      last = await dots(w, peer);
      return last.row === want && last.header === want;
    }, ms, 1000).catch((e) => {
      throw new Error(`${e.message}; last ${JSON.stringify(last)}`);
    });
    log(`${w}: ${peer}'s dot ${want ? "shown" : "gone"} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  };
  const switched = (w) => pages[w].eval(`document.getElementById("rm-btn-presence")?.getAttribute("aria-checked") ?? null`);
  const setSwitch = async (w, want) => {
    await showChats(h, w);
    await pages[w].clickElement(`[data-menu="rm-inbox-menu"]`);
    await until(`${w}: inbox menu`, () => pages[w].eval(`!!document.getElementById("rm-btn-presence")?.offsetParent`), 10_000);
    const was = await switched(w);
    if (was !== String(!want)) throw new Error(`${w}: the switch is ${was} before it is turned ${want ? "on" : "off"}`);
    await pages[w].clickElement("#rm-btn-presence");
    await until(`${w}: switch ${want ? "on" : "off"}`, async () => (await switched(w)) === String(want), 10_000);
    await h.screenshot(w, `${w}-switch-${want ? "on" : "off"}`);
    await pages[w].eval(`document.querySelector('[data-menu="rm-inbox-menu"]').click()`); // the menu stays open on purpose
    log(`${w}: switch ${want ? "on" : "off"}`);
  };

  // a conversation both sides list
  await ensureDm(h, "A", BOB);
  await sleep(5000); // B's device key must have reached A (two-users.mjs)
  const hello = `are you there, Bob ${new Date().toISOString().slice(11, 19)}`;
  await sendDm(h, "A", hello);
  await waitForDm(h, "B", ALICE, hello);
  if (!(await openConversation(h, "B", ALICE))) throw new Error("B: no conversation with Alice");

  // A alone on: nobody sees anything (it works both ways)
  await setSwitch("A", true);
  await sleep(20_000);
  for (const [w, peer] of [["A", BOB], ["B", ALICE]]) {
    const d = await dots(w, peer);
    if (d.row !== false || d.header !== false) throw new Error(`${w}: ${JSON.stringify(d)} for ${peer} while B's switch is off`);
  }
  await setSwitch("B", true);
  await Promise.all([dotIs("A", BOB, true, FIRST_MS), dotIs("B", ALICE, true, FIRST_MS)]);
  await h.screenshot("screen", "both-online");

  // the key is not a chat message
  for (const [w, peer] of [["A", BOB], ["B", ALICE]]) {
    const row = await pages[w].eval(`[...document.querySelectorAll(".rm-conv-item")].find((e) => e.innerText.includes(${JSON.stringify(peer)}))?.innerText ?? ""`);
    if (!row.includes("are you there")) throw new Error(`${w}: the preview is not the last message: ${row}`);
  }

  await setSwitch("B", false);
  await Promise.all([dotIs("B", ALICE, false, 10_000), dotIs("A", BOB, false, GONE_MS)]);
  await h.screenshot("A", "a-bob-offline");

  await setSwitch("B", true);
  await Promise.all([dotIs("A", BOB, true, FIRST_MS), dotIs("B", ALICE, true, FIRST_MS)]);

  // A unfollows Bob from his profile
  await pages.A.clickElement("#rail-home-btn").catch(() => {});
  const author = `[...document.querySelectorAll(".author-clickable")].find((e) => e.textContent.trim() === ${JSON.stringify(BOB)} && e.offsetParent)`;
  await until("A: Bob in the feed", () => pages.A.eval(`!!${author}`), 60_000);
  const label = () => pages.A.eval(`document.getElementById("uview-follow-btn")?.offsetParent ? document.getElementById("uview-follow-btn").textContent.trim() : null`);
  await until("A: Bob's profile", async () => {
    if (await label()) return true;
    await clickWhere(h, "A", author).catch(() => {});
    await sleep(1500);
    return label();
  }, 30_000);
  const press = async (from, to) => {
    if ((await label()) !== from) throw new Error(`A: the button says "${await label()}", not "${from}"`);
    await pages.A.clickElement("#uview-follow-btn");
    await until(`A: ${to}`, async () => (await label()) === to, 30_000);
    log(`A: ${from} -> ${to}`);
  };
  await press("Following", "Follow");
  await dotIs("B", ALICE, false, GONE_MS);
  await h.screenshot("B", "b-alice-unfollowed");

  await press("Follow", "Following"); // also leaves the seed's follows as they were for the next steps
  await dotIs("B", ALICE, true, FIRST_MS);
  await h.screenshot("B", "b-alice-back");
  await pages.A.eval(`document.getElementById("uview-close-btn")?.click()`);
};
