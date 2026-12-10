import { test } from "node:test";
import assert from "node:assert/strict";
import { Game, MIN_CHANGED } from "../lib/game.js";
import { diff, changed } from "../lib/diff.js";
import { loadSubjects } from "../lib/content.js";

const DRAFT = "The rule of law is a very important concept. Many scholars have discussed this idea over the years and it is often seen as a key part of democracy.";
const subject = {
  id: "law",
  name: "Law",
  maxWords: 110,
  concepts: [
    { id: "a", level: 1, title: "Alpha", gloss: "g", sources: [{ name: "S1", text: "t1" }, { name: "S2", text: "t2" }], draft: DRAFT },
    { id: "b", level: 2, title: "Beta", gloss: "g", sources: [{ name: "S1", text: "t1" }, { name: "S2", text: "t2" }], draft: DRAFT },
  ],
};
const upgraded = (tag) => DRAFT.replace("Many scholars have discussed this idea over the years", `Dicey (1885) argued that no one is above the law, ${tag}`);

function setup(n = 4) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms) => (t += ms) };
  let r = 0.37;
  const g = new Game({ code: "TEST", subject, now: clock.now, rand: () => ((r = (r * 9301 + 49297) % 233280 / 233280), r) });
  const ps = Array.from({ length: n }, (_, i) => g.addPlayer("P" + i));
  return { g, ps, clock };
}

test("diff marks added and removed words", () => {
  const d = diff("the cat sat on it", "the black cat sat on");
  assert.deepEqual(d, [{ type: "same", text: "the" }, { type: "add", text: "black" }, { type: "same", text: "cat sat on" }, { type: "del", text: "it" }]);
  // Stray one-word matches inside a rewrite fold into one cut and one addition.
  assert.deepEqual(diff("x is very important here", "y is central here"), [{ type: "del", text: "x is very important" }, { type: "add", text: "y is central" }, { type: "same", text: "here" }]);
  assert.equal(changed("a b c", "a b c"), 0);
  assert.equal(changed("a b c", "A b, c."), 0);
});

test("choosing a concept starts revising with the AI draft prefilled", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  assert.equal(g.view(ps[1].id).concepts.length, 2);
  g.choose(g.chooserId, "a");
  assert.equal(g.phase, "revising");
  const v = g.view(ps[1].id);
  assert.equal(v.draft, DRAFT);
  assert.equal(v.concept.sources.length, 2);
  assert.equal(v.concepts, undefined);
});

test("submitting needs a goal, enough changes and the word limit", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  g.choose(g.chooserId, "a");
  assert.throws(() => g.submit(ps[0].id, upgraded("x")), /upgrade goal/);
  assert.throws(() => g.setGoal(ps[0].id, "magic"), /four upgrades/);
  g.setGoal(ps[0].id, "evidence");
  assert.throws(() => g.submit(ps[0].id, DRAFT + " Indeed."), /Change more/);
  assert.throws(() => g.submit(ps[0].id, "word ".repeat(120)), /110 words/);
  g.submit(ps[0].id, upgraded("x"));
  assert.ok(g.player(ps[0].id).submitted);
  assert.ok(changed(DRAFT, upgraded("x")) >= MIN_CHANGED);
});

test("a full round: AI draft hidden in the line-up, votes scored, reveal shows diffs", () => {
  const { g, ps } = setup();
  g.start(ps[0].id);
  g.choose(g.chooserId, "a");
  const goals = ["evidence", "citation", "hedging", "claim"];
  ps.forEach((p, i) => { g.setGoal(p.id, goals[i]); g.submit(p.id, upgraded("version " + i)); });
  assert.equal(g.phase, "voting");
  assert.equal(g.lineup.length, 5);
  assert.equal(g.lineup.filter((e) => e.kind === "ai").length, 1);
  const v = g.view(ps[0].id);
  assert.ok(v.lineup.every((e) => e.authorId === undefined && e.kind === undefined && e.goal === undefined));

  const mine = (p) => g.lineup.find((e) => e.authorId === p.id);
  const ai = g.lineup.find((e) => e.kind === "ai");
  assert.throws(() => g.vote(ps[0].id, { place: "first", entryId: mine(ps[0]).id }), /own/);
  assert.throws(() => g.lock(ps[1].id), /first choice/);
  // P1..P3 put P0 first; P1 and P2 put the AI second; P3 puts P1 second.
  ps.slice(1).forEach((p) => g.vote(p.id, { place: "first", entryId: mine(ps[0]).id }));
  g.vote(ps[1].id, { place: "second", entryId: ai.id });
  g.vote(ps[2].id, { place: "second", entryId: ai.id });
  g.vote(ps[3].id, { place: "second", entryId: mine(ps[1]).id });
  g.vote(ps[0].id, { place: "first", entryId: mine(ps[2]).id });
  // Picking the same text for 2nd moves it out of 1st.
  g.vote(ps[0].id, { place: "second", entryId: mine(ps[2]).id });
  assert.equal(g.votes[ps[0].id].first, null);
  g.vote(ps[0].id, { place: "first", entryId: mine(ps[3]).id });
  // Goal guesses: P1 names P0's goal; P2 spots the AI.
  g.guessGoal(ps[1].id, mine(ps[0]).id, "evidence");
  g.guessGoal(ps[2].id, ai.id, "none");
  g.guessGoal(ps[3].id, mine(ps[0]).id, "claim");
  ps.forEach((p) => g.lock(p.id));
  assert.equal(g.phase, "reveal");

  const s = Object.fromEntries(g.results.scores.map((r) => [r.playerId, r]));
  assert.equal(s[ps[0].id].votePoints, 6);
  assert.equal(s[ps[0].id].beatAI, true);
  assert.equal(s[ps[1].id].votePoints, 1);
  assert.equal(s[ps[1].id].spotted, 1);
  assert.equal(s[ps[1].id].beatAI, false);
  assert.equal(s[ps[2].id].spotted, 1);
  assert.equal(s[ps[3].id].spotted, 0);
  assert.equal(g.results.rank[mine(ps[0]).id], 1);
  assert.equal(g.results.aiRank, 2);
  const rv = g.view(ps[0].id);
  const top = rv.lineup.find((e) => e.id === mine(ps[0]).id);
  assert.equal(top.goal, "evidence");
  assert.ok(top.diff.some((d) => d.type === "add") && top.diff.some((d) => d.type === "del"));
  assert.equal(rv.lineup.find((e) => e.kind === "ai").diff, null);
});

test("deadlines move the game on and drop versions that don't count", () => {
  const { g, ps, clock } = setup(3);
  g.start(ps[0].id);
  g.choose(g.chooserId, "a");
  g.setGoal(ps[0].id, "claim");
  g.draft(ps[0].id, upgraded("late"));
  g.draft(ps[1].id, upgraded("no goal"));
  clock.advance(5 * 60_000 + 1);
  assert.equal(g.tick(), true);
  assert.equal(g.phase, "voting");
  assert.equal(g.lineup.filter((e) => e.kind === "student").length, 1);
  clock.advance(3 * 60_000 + 1);
  g.tick();
  assert.equal(g.phase, "reveal");
});

test("the chooser rotates before anyone chooses twice", () => {
  const { g, ps } = setup(3);
  g.start(ps[0].id);
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    seen.add(g.chooserId);
    g.choose(g.chooserId, "a");
    g.endRevising();
    g.endVoting();
    g.nextRound(g.hostId);
  }
  assert.equal(seen.size, 3);
});

test("host passes on when the host disconnects", () => {
  const { g, ps } = setup(3);
  g.setConnected(ps[0].id, false);
  assert.equal(g.hostId, ps[1].id);
});

test("law content: 30 concepts in level order, two sources and an AI draft each", () => {
  const { byId } = loadSubjects(new URL("../content", import.meta.url).pathname);
  const law = byId.law;
  assert.equal(law.concepts.length, 30);
  const levels = law.concepts.map((c) => c.level);
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  for (const c of law.concepts) {
    assert.equal(c.sources.length, 2, c.id);
    const n = c.draft.split(/\s+/).length;
    assert.ok(n >= 50 && n <= 90, `${c.id}: ${n} words`);
    for (const s of c.sources) assert.ok(!c.draft.includes(s.name), `${c.id} draft names a source`);
  }
});
