// Room state for one game of Upgrade. Pure logic: no sockets, no timers.
// The server calls these methods and broadcasts view(playerId) to each player.
//
// A round: one player picks a concept. Everyone gets the same generic AI draft
// and two sources, picks one upgrade goal, and revises the draft. Then the
// revisions and the untouched AI draft are shown anonymously; each player
// votes for a first and second choice and says which upgrade made the
// difference. The reveal shows authors, goals, votes and each revision's changes.

import { randomBytes } from "node:crypto";
import { diff, changed } from "./diff.js";

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;
export const MIN_CHANGED = 6; // words added or removed before a revision counts
export const GOALS = {
  evidence: { label: "Add evidence", hint: "Bring in specific facts, cases or findings from the two sources." },
  citation: { label: "Cite the sources", hint: "Name the sources in the text so a reader can check every claim." },
  hedging: { label: "Fix the hedging", hint: "Be firm where the sources are firm and careful only where they are not." },
  claim: { label: "Sharpen the claim", hint: "Replace vague statements with one precise point a reader could disagree with." },
};
const COLORS = ["#2f6fdf", "#d9822b", "#2a9d8f", "#9b5de5", "#c8102e", "#6a994e", "#b5838d", "#3d5a80"];
const MAX_TEXT = 1500;

export const words = (t) => (String(t || "").trim().match(/\S+/g) || []).length;
const id = (n = 6) => randomBytes(n).toString("base64url");

function shuffle(a, rand) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

export function makeCode(rand = Math.random) {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from({ length: 4 }, () => letters[Math.floor(rand() * letters.length)]).join("");
}

export class Game {
  constructor({ code, subject, now = Date.now, rand = Math.random }) {
    this.code = code;
    this.subject = subject;
    this.now = now;
    this.rand = rand;
    this.players = [];
    this.hostId = null;
    this.phase = "lobby";
    this.settings = { writeMinutes: 5, voteMinutes: 3 };
    this.round = 0;
    this.chooserId = null;
    this.chosenBy = new Set();
    this.concept = null;
    this.deadline = null;
    this.lineup = [];
    this.votes = {}; // playerId -> { first, second, goals: { entryId: goal } }
    this.locked = new Set();
    this.results = null;
    this.touched = now();
  }

  // ---- players ----
  addPlayer(name) {
    if (this.phase !== "lobby") throw new Error("This game has already started. Ask the host to wait for the next round.");
    if (this.players.length >= MAX_PLAYERS) throw new Error("This room is full.");
    const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 24);
    if (!clean) throw new Error("Type your name first.");
    if (this.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) throw new Error("Someone in this room already has that name.");
    const p = { id: id(), token: id(12), name: clean, color: COLORS[this.players.length % COLORS.length], connected: true, draft: "", goal: null, submitted: false };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    this.touched = this.now();
    return p;
  }

  player(pid) {
    return this.players.find((p) => p.id === pid);
  }

  live() {
    return this.players.filter((p) => p.connected);
  }

  setConnected(pid, connected) {
    const p = this.player(pid);
    if (!p) return;
    p.connected = connected;
    if (!connected && pid === this.hostId) {
      const next = this.players.find((q) => q.connected);
      if (next) this.hostId = next.id;
    }
    if (!connected && this.phase === "choosing" && pid === this.chooserId && this.live().length) {
      this.chosenBy.delete(pid);
      this.startChoosing();
    }
  }

  removePlayer(pid) {
    if (this.phase !== "lobby") return this.setConnected(pid, false);
    this.players = this.players.filter((p) => p.id !== pid);
    if (this.hostId === pid) this.hostId = this.players[0]?.id || null;
  }

  requireHost(pid) {
    if (pid !== this.hostId) throw new Error("Only the host can do that.");
  }

  // ---- lobby ----
  setSettings(pid, { writeMinutes, voteMinutes }) {
    this.requireHost(pid);
    if (this.phase !== "lobby") throw new Error("Settings can only change in the lobby.");
    const ok = (v, lo, hi) => Number.isFinite(+v) && +v >= lo && +v <= hi;
    if (writeMinutes !== undefined && ok(writeMinutes, 2, 15)) this.settings.writeMinutes = +writeMinutes;
    if (voteMinutes !== undefined && ok(voteMinutes, 2, 10)) this.settings.voteMinutes = +voteMinutes;
  }

  start(pid) {
    this.requireHost(pid);
    if (this.phase !== "lobby") throw new Error("The game has already started.");
    if (this.live().length < MIN_PLAYERS) throw new Error(`You need at least ${MIN_PLAYERS} players.`);
    this.startChoosing();
  }

  startChoosing() {
    const live = this.live();
    let pool = live.filter((p) => !this.chosenBy.has(p.id));
    if (!pool.length) {
      this.chosenBy.clear();
      pool = live;
    }
    const chooser = pool[Math.floor(this.rand() * pool.length)];
    this.chooserId = chooser.id;
    this.chosenBy.add(chooser.id);
    this.phase = "choosing";
    this.concept = null;
    this.deadline = null;
  }

  choose(pid, conceptId) {
    if (this.phase !== "choosing") throw new Error("It isn't time to choose a concept.");
    if (pid !== this.chooserId) throw new Error("Another player is choosing this round.");
    const c = this.subject.concepts.find((x) => x.id === conceptId);
    if (!c) throw new Error("That concept isn't on the list.");
    this.concept = c;
    this.round += 1;
    this.phase = "revising";
    this.deadline = this.now() + this.settings.writeMinutes * 60_000;
    for (const p of this.players) {
      p.draft = c.draft;
      p.goal = null;
      p.submitted = false;
    }
    this.lineup = [];
    this.votes = {};
    this.locked = new Set();
    this.results = null;
  }

  // ---- revising ----
  setGoal(pid, goal) {
    if (this.phase !== "revising") throw new Error("Revising time is over.");
    const p = this.player(pid);
    if (!p || p.submitted) return;
    if (!GOALS[goal]) throw new Error("Choose one of the four upgrades.");
    p.goal = goal;
  }

  draft(pid, text) {
    if (this.phase !== "revising") return;
    const p = this.player(pid);
    if (!p || p.submitted) return;
    p.draft = String(text || "").slice(0, MAX_TEXT);
  }

  counts(p) {
    return !!p.goal && changed(this.concept.draft, p.draft) >= MIN_CHANGED && words(p.draft) >= 20;
  }

  submit(pid, text) {
    if (this.phase !== "revising") throw new Error("Revising time is over.");
    const p = this.player(pid);
    if (!p) return;
    if (text !== undefined) p.draft = String(text).slice(0, MAX_TEXT);
    if (!p.goal) throw new Error("Choose your upgrade goal first.");
    const max = this.subject.maxWords || 110;
    if (words(p.draft) > max) throw new Error(`Cut it to ${max} words or fewer.`);
    if (changed(this.concept.draft, p.draft) < MIN_CHANGED) throw new Error("Change more of the draft before you submit.");
    p.submitted = true;
    if (this.live().every((q) => q.submitted)) this.endRevising();
  }

  endRevising() {
    if (this.phase !== "revising") return;
    const max = this.subject.maxWords || 110;
    const entries = this.players
      .filter((p) => this.counts(p))
      .map((p) => ({ kind: "student", authorId: p.id, goal: p.goal, text: (p.draft.trim().match(/\S+/g) || []).slice(0, max).join(" ") }));
    entries.push({ kind: "ai", text: this.concept.draft });
    this.lineup = shuffle(entries, this.rand).map((e, i) => ({ ...e, id: "e" + (i + 1), label: i + 1 }));
    this.phase = "voting";
    this.deadline = this.now() + this.settings.voteMinutes * 60_000;
  }

  // ---- voting ----
  vote(pid, { place, entryId }) {
    if (this.phase !== "voting") throw new Error("Voting time is over.");
    if (this.locked.has(pid)) throw new Error("You have already locked in your votes.");
    if (!["first", "second"].includes(place)) throw new Error("Choose first or second.");
    const v = (this.votes[pid] ||= { first: null, second: null, goals: {} });
    if (entryId === null) {
      v[place] = null;
      return;
    }
    const e = this.lineup.find((x) => x.id === entryId);
    if (!e) throw new Error("That text isn't in the line-up.");
    if (e.authorId === pid) throw new Error("You can't vote for your own.");
    const other = place === "first" ? "second" : "first";
    if (v[other] === entryId) v[other] = null;
    v[place] = entryId;
  }

  guessGoal(pid, entryId, goal) {
    if (this.phase !== "voting") throw new Error("Voting time is over.");
    if (this.locked.has(pid)) throw new Error("You have already locked in your votes.");
    const e = this.lineup.find((x) => x.id === entryId);
    if (!e) throw new Error("That text isn't in the line-up.");
    if (e.authorId === pid) throw new Error("That one is yours.");
    if (goal !== null && goal !== "none" && !GOALS[goal]) throw new Error("Choose one of the four upgrades.");
    const v = (this.votes[pid] ||= { first: null, second: null, goals: {} });
    if (goal === null) delete v.goals[entryId];
    else v.goals[entryId] = goal;
  }

  lock(pid) {
    if (this.phase !== "voting") return;
    const v = this.votes[pid];
    if (!v?.first) throw new Error("Choose your first choice before you lock in.");
    this.locked.add(pid);
    if (this.live().every((p) => this.locked.has(p.id))) this.endVoting();
  }

  endVoting() {
    if (this.phase !== "voting") return;
    const tally = Object.fromEntries(this.lineup.map((e) => [e.id, { first: 0, second: 0, points: 0 }]));
    for (const v of Object.values(this.votes)) {
      if (v.first && tally[v.first]) { tally[v.first].first++; tally[v.first].points += 2; }
      if (v.second && tally[v.second]) { tally[v.second].second++; tally[v.second].points += 1; }
    }
    const truth = (e) => (e.kind === "ai" ? "none" : e.goal);
    const ranked = [...this.lineup].sort((a, b) => tally[b.id].points - tally[a.id].points);
    const rank = Object.fromEntries(ranked.map((e) => [e.id, 1 + ranked.filter((x) => tally[x.id].points > tally[e.id].points).length]));
    const ai = this.lineup.find((e) => e.kind === "ai");
    const scores = this.players.map((p) => {
      const mine = this.lineup.find((e) => e.authorId === p.id);
      const goals = this.votes[p.id]?.goals || {};
      let spotted = 0;
      for (const [eid, g] of Object.entries(goals)) {
        const e = this.lineup.find((x) => x.id === eid);
        if (e && truth(e) === g) spotted++;
      }
      const votePoints = mine ? tally[mine.id].points : 0;
      return { playerId: p.id, votePoints, spotted, points: votePoints + spotted, wrote: !!mine, beatAI: !!mine && tally[mine.id].points > tally[ai.id].points };
    });
    this.results = { tally, rank, scores, aiRank: rank[ai.id], entries: this.lineup.length };
    this.phase = "reveal";
    this.deadline = null;
  }

  nextRound(pid) {
    this.requireHost(pid);
    if (this.phase !== "reveal") return;
    this.startChoosing();
  }

  tick() {
    if (!this.deadline || this.now() < this.deadline) return false;
    if (this.phase === "revising") {
      this.endRevising();
      return true;
    }
    if (this.phase === "voting") {
      this.endVoting();
      return true;
    }
    return false;
  }

  // ---- what one player may see ----
  view(pid) {
    const me = this.player(pid);
    const show = this.phase === "reveal";
    const v = {
      code: this.code,
      subject: { id: this.subject.id, name: this.subject.name, maxWords: this.subject.maxWords || 110 },
      goals: GOALS,
      minChanged: MIN_CHANGED,
      phase: this.phase,
      round: this.round,
      settings: this.settings,
      now: this.now(),
      deadline: this.deadline,
      you: me ? { id: me.id, name: me.name, color: me.color, isHost: me.id === this.hostId, isChooser: me.id === this.chooserId } : null,
      hostId: this.hostId,
      chooserId: this.chooserId,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        connected: p.connected,
        changed: this.phase === "revising" ? changed(this.concept.draft, p.draft) : undefined,
        submitted: p.submitted,
        locked: this.locked.has(p.id),
      })),
    };
    if (this.phase === "choosing") {
      v.concepts = this.subject.concepts.map((c) => ({ id: c.id, title: c.title, level: c.level, gloss: c.gloss }));
    }
    if (this.concept) {
      v.concept = { id: this.concept.id, title: this.concept.title, level: this.concept.level, sources: this.concept.sources, draft: this.concept.draft };
    }
    if (this.phase === "revising" && me) {
      v.draft = me.draft;
      v.goal = me.goal;
    }
    if (["voting", "reveal"].includes(this.phase)) {
      v.lineup = this.lineup.map((e) => {
        const out = { id: e.id, label: e.label, text: e.text, mine: e.authorId === pid };
        if (show) {
          out.kind = e.kind;
          out.authorId = e.authorId;
          out.goal = e.goal || null;
          out.diff = e.kind === "student" ? diff(this.concept.draft, e.text) : null;
          out.votes = Object.fromEntries(this.players.filter((p) => this.votes[p.id]).map((p) => {
            const pv = this.votes[p.id];
            return [p.id, { place: pv.first === e.id ? "first" : pv.second === e.id ? "second" : null, goal: pv.goals[e.id] || null }];
          }));
        }
        return out;
      });
      v.yourVotes = this.votes[pid] || { first: null, second: null, goals: {} };
      v.locked = this.locked.has(pid);
    }
    if (show) v.results = this.results;
    return v;
  }
}
