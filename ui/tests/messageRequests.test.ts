import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCEPTED, AUTO_PASS_CAP, RECHECK_MS, REQUEST_LEVELS, RETRY_MS, createMessageRequests, dmFilterKey, mergeDmFilter, parseDmFilter,
  type DmFilter, type MessageRequestsDeps,
} from "../src/messageRequests.ts";
import { STAGES } from "../src/linfa.ts";

const pk = (n: number) => n.toString(16).padStart(64, "0");
const ME = pk(0xfff), OTHER_ME = pk(0xffe);
const ANN = pk(1), BEN = pk(2), CAT = pk(3);
const [SEEDLING, SAPLING, YOUNG, TREE] = [1, 2, 3, 4];

/** A stranger has a stored chat unless taken out of `chats`; `linfa` is what their plant shows, null when it cannot be read. */
function setup(init: Partial<DmFilter> | null = { min: SAPLING }) {
  const s = {
    me: ME as string | null,
    now: 1_000_000,
    followed: new Set<string>(),
    written: new Set<string>(),
    chats: new Set([ANN, BEN, CAT, ME]),
    linfa: new Map<string, number | null>(),
    asked: [] as string[],
    passes: 0,
    writes: 0,
    map: new Map<string, string>(),
  };
  if (init) s.map.set(dmFilterKey(ME), JSON.stringify({ passed: {}, ...init }));
  const deps: MessageRequestsDeps = {
    store: { getItem: (k) => s.map.get(k) ?? null, setItem: (k, v) => (s.writes++, void s.map.set(k, v)) },
    me: () => s.me,
    isFollowed: (p) => s.followed.has(p),
    hasWritten: (p) => s.written.has(p),
    hasConversation: (p) => s.chats.has(p),
    linfaTotal: async (p) => (s.asked.push(p), s.linfa.has(p) ? s.linfa.get(p)! : 0),
    onPass: () => void s.passes++,
    now: () => s.now,
  };
  return { s, deps, r: createMessageRequests(deps), stored: () => parseDmFilter(s.map.get(dmFilterKey(ME)) ?? null) };
}
/** A linfaTotal answered by hand. */
function held(deps: MessageRequestsDeps, asked: string[]) {
  const answers: ((v: number | null) => void)[] = [];
  deps.linfaTotal = (p) => (asked.push(p), new Promise((res) => answers.push(res)));
  return answers;
}
const tick = () => new Promise((r) => setImmediate(r));

test("requests: the levels are the first stages, and an accepted person is above every stage", () => {
  assert.deepEqual([...REQUEST_LEVELS], [0, 1, 2, 3, 4]);
  assert.deepEqual(REQUEST_LEVELS.map((l) => STAGES[l].at), [0, 1, 12, 40, 120]);
  assert.ok(ACCEPTED > STAGES.length - 1);
});

test("requests: Off until chosen, and Off again brings everybody back without forgetting who was accepted", () => {
  const { r, stored } = setup(null);
  assert.equal(r.level(), 0);
  assert.equal(r.isRequest(ANN), false);
  r.setLevel(SEEDLING);
  assert.equal(r.isRequest(ANN), true);
  r.accept(BEN);
  r.setLevel(0);
  assert.equal(r.isRequest(ANN), false);
  assert.deepEqual(stored(), { min: 0, passed: { [BEN]: ACCEPTED } });
  for (const bad of [5, -1, 1.5, NaN]) r.setLevel(bad);
  assert.equal(r.level(), 0);
});

test("requests: each reason of its own lets a person through", () => {
  for (const reason of ["followed", "written"] as const) {
    const { s, r } = setup();
    assert.equal(r.isRequest(ANN), true);
    s[reason].add(ANN);
    assert.equal(r.isRequest(ANN), false, reason);
    assert.equal(r.isRequest(BEN), true, "only that person");
  }
  const { r } = setup();
  r.accept(ANN);
  assert.equal(r.isRequest(ANN), false);
});

test("requests: my notes, a chat I have only opened, and a page without a persona are never requests", () => {
  const { s, r } = setup();
  assert.equal(r.isRequest(ME), false);
  s.chats.delete(ANN);
  assert.equal(r.isRequest(ANN), false);
  s.me = null;
  assert.equal(r.level(), 0);
  assert.equal(r.isRequest(BEN), false);
  r.setLevel(TREE);
  r.accept(BEN);
  assert.equal(s.writes, 0);
});

test("requests: only real keys are accepted, once, and never myself", () => {
  const { s, r, stored } = setup();
  for (const bad of ["", "__proto__", ANN.slice(1), ANN.toUpperCase().replace(/0/g, "F"), ME]) r.accept(bad);
  assert.deepEqual(stored().passed, {});
  r.accept(ANN);
  const writes = s.writes;
  r.accept(ANN);
  assert.equal(s.writes, writes, "nothing is written again");
});

test("requests: the level is reached exactly at the stage's points, and who is below is not stored", async () => {
  const { s, r, stored } = setup();
  s.linfa.set(ANN, STAGES[SAPLING].at - 0.5).set(BEN, STAGES[SAPLING].at);
  await r.check([ANN, BEN]);
  assert.equal(r.isRequest(ANN), true);
  assert.equal(r.isRequest(BEN), false);
  assert.deepEqual(stored().passed, { [BEN]: SAPLING });
  assert.equal(s.passes, 1);
});

test("requests: raising the level asks for more, lowering it lets in who had passed, and an accepted person stays", async () => {
  const { s, r } = setup();
  s.linfa.set(ANN, 50); // a young tree
  await r.check([ANN]);
  r.accept(BEN);
  r.setLevel(YOUNG);
  assert.equal(r.isRequest(ANN), false, "the stage reached is kept, not the level asked");
  r.setLevel(TREE);
  assert.equal(r.isRequest(ANN), true);
  assert.equal(r.isRequest(BEN), false);
  s.linfa.set(ANN, 120);
  await r.check([ANN]);
  assert.equal(r.isRequest(ANN), false, "a new level is worked out at once, not after RECHECK_MS");
  r.setLevel(SEEDLING);
  assert.equal(r.isRequest(ANN), false);
});

test("requests: who passed stays passed when the node holds fewer posts, also after a restart", async () => {
  const { s, deps, r } = setup();
  s.linfa.set(ANN, 12);
  await r.check([ANN]);
  s.linfa.set(ANN, 0);
  const again = createMessageRequests(deps);
  s.now += RECHECK_MS;
  await again.check([ANN]);
  assert.equal(again.isRequest(ANN), false);
  assert.deepEqual(s.asked, [ANN], "not worked out again");
});

test("requests: following or having written is kept once seen, in one write, and never asks for a feed", async () => {
  const { s, r, stored } = setup();
  s.followed.add(ANN);
  s.written.add(BEN);
  await r.check([ANN, BEN]);
  assert.equal(s.writes, 1);
  assert.deepEqual(s.asked, []);
  s.followed.clear(); // unfollowed
  s.written.clear(); // disappearing messages
  assert.equal(r.isRequest(ANN), false);
  assert.equal(r.isRequest(BEN), false);
  assert.deepEqual(stored().passed, { [ANN]: ACCEPTED, [BEN]: ACCEPTED });
});

test("requests: Off checks and stores nothing", async () => {
  const { s, r } = setup({ min: 0 });
  s.followed.add(ANN);
  await r.check([ANN, BEN]);
  assert.deepEqual([s.asked, s.writes], [[], 0]);
});

test("requests: past the cap a pass lasts for the session only, and accepting is still stored", async () => {
  const passed = Object.fromEntries(Array.from({ length: AUTO_PASS_CAP }, (_, i) => [pk(1000 + i), SAPLING]));
  const { s, deps, r, stored } = setup({ min: SAPLING, passed });
  s.linfa.set(ANN, 12);
  await r.check([ANN]);
  assert.equal(r.isRequest(ANN), false);
  assert.equal(s.passes, 1);
  assert.equal(ANN in stored().passed, false);
  assert.equal(createMessageRequests(deps).isRequest(ANN), true, "another session works it out again");
  r.accept(BEN);
  assert.equal(stored().passed[BEN], ACCEPTED);
  const known = pk(1000);
  r.setLevel(YOUNG);
  s.chats.add(known);
  s.linfa.set(known, 40);
  await r.check([known]);
  assert.equal(stored().passed[known], YOUNG, "somebody already stored still moves up");
});

test("requests: a feed that cannot be read, or fails, leaves the chat waiting and is tried again sooner", async () => {
  for (const fail of [async () => null, async () => { throw new Error("offline"); }]) {
    const { s, deps, r } = setup();
    let calls = 0;
    deps.linfaTotal = () => (calls++, fail());
    await r.check([ANN]);
    assert.equal(r.isRequest(ANN), true);
    s.now += RETRY_MS - 1;
    await r.check([ANN]);
    assert.equal(calls, 1);
    s.now += 1;
    deps.linfaTotal = async () => (calls++, 12);
    await r.check([ANN]);
    assert.equal(calls, 2);
    assert.equal(r.isRequest(ANN), false);
  }
});

test("requests: a person below the level is not asked about again for a while", async () => {
  const { s, r } = setup();
  await r.check([ANN]);
  s.now += RECHECK_MS - 1;
  await r.check([ANN]);
  assert.equal(s.asked.length, 1);
  s.now += 1;
  await r.check([ANN]);
  assert.equal(s.asked.length, 2);
});

test("requests: one person at a time, and calls made meanwhile join the same run", async () => {
  const { s, deps, r } = setup();
  const answers = held(deps, s.asked);
  const first = r.check([ANN, BEN]);
  const second = r.check([ANN, BEN, CAT]);
  await tick();
  assert.deepEqual(s.asked, [ANN]);
  for (const next of [[ANN, BEN], [ANN, BEN, CAT]]) {
    answers.shift()!(0);
    await tick();
    assert.deepEqual(s.asked, next);
  }
  answers.shift()!(12);
  await Promise.all([first, second]);
  assert.equal(r.isRequest(CAT), false);
});

test("requests: a result for a level or a persona that changed meanwhile is not used", async () => {
  const level = setup();
  let answers = held(level.deps, level.s.asked);
  let run = level.r.check([ANN]);
  level.r.setLevel(TREE);
  answers.shift()!(12);
  await tick();
  assert.deepEqual(level.stored().passed, {});
  assert.deepEqual(level.s.asked, [ANN, ANN], "asked again for the new level");
  answers.shift()!(12);
  await run;
  assert.equal(level.r.isRequest(ANN), true);

  const persona = setup();
  answers = held(persona.deps, persona.s.asked);
  run = persona.r.check([ANN, BEN]);
  persona.s.me = OTHER_ME;
  answers.shift()!(500);
  await run;
  assert.equal(persona.s.writes, 0);
  assert.equal(persona.s.passes, 0);
  assert.deepEqual(persona.s.asked, [ANN]);
});

test("requests: somebody accepted while their level is worked out keeps the higher pass", async () => {
  const { s, deps, r, stored } = setup();
  const answers = held(deps, s.asked);
  const run = r.check([ANN]);
  r.accept(ANN);
  answers.shift()!(12);
  await run;
  assert.equal(stored().passed[ANN], ACCEPTED);
  assert.equal(s.passes, 0);
});

test("requests: a stored key that is damaged reads as Off, and its valid part is kept", () => {
  for (const raw of [null, "", "{nope", "null", "[]", "7", '"x"', '{"min":"2"}', '{"min":9,"passed":null}', '{"passed":5}'])
    assert.deepEqual(parseDmFilter(raw), { passed: {} }, String(raw));
  const raw = `{"min":2,"extra":1,"passed":{"${ANN}":3,"${BEN}":0,"${CAT}":${ACCEPTED + 1},"${pk(4)}":1.5,"${pk(5)}":"2","__proto__":2,"short":2}}`;
  assert.deepEqual(parseDmFilter(raw), { min: 2, passed: { [ANN]: 3 } });
  const { s, r } = setup();
  s.map.set(dmFilterKey(ME), "{nope");
  assert.equal(r.isRequest(ANN), false);
});

test("requests: merging keeps this device's level, even Off, the highest pass of each person, and the cap", () => {
  const merge = (a: unknown, b: unknown) => JSON.parse(mergeDmFilter(a === null ? null : JSON.stringify(a), b === null ? null : JSON.stringify(b)));
  assert.deepEqual(merge({ min: 0, passed: { [ANN]: 1, [BEN]: ACCEPTED } }, { min: 3, passed: { [ANN]: 2, [BEN]: 1, [CAT]: 4 } }), {
    min: 0, passed: { [ANN]: 2, [BEN]: ACCEPTED, [CAT]: 4 },
  });
  assert.equal(merge({ passed: {} }, { min: 3, passed: {} }).min, 3, "never chosen here: the backup's choice comes back");
  assert.equal("min" in merge(null, null), false);
  const many = (from: number) => Object.fromEntries(Array.from({ length: AUTO_PASS_CAP }, (_, i) => [pk(from + i), 1]));
  const out = merge({ passed: many(1000) }, { passed: { ...many(5000), [ANN]: ACCEPTED } }).passed;
  assert.equal(Object.keys(out).length, AUTO_PASS_CAP + 1);
  assert.equal(out[ANN], ACCEPTED);
  assert.ok(pk(1000) in out, "this device's come first");
});
