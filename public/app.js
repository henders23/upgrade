const app = document.getElementById("app");
const barinfo = document.getElementById("barinfo");
const toastEl = document.getElementById("toast");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const words = (t) => (String(t || "").trim().match(/\S+/g) || []).length;
const SAVE = "upgrade-session";
const LEVELS = { 1: "Level 1: foundations", 2: "Level 2: core ideas", 3: "Level 3: building blocks", 4: "Level 4: applying the law", 5: "Level 5: advanced" };

let ws = null;
let state = null;
let screen = sessionStorage.getItem("upgrade-intro") ? "home" : "intro";
let subjects = [];
let offset = 0;
let rendered = "";
let draftTimer = null;
let retry = 0;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.hidden = true), 4000);
}

function saved() {
  try { return JSON.parse(localStorage.getItem(SAVE)); } catch { return null; }
}

// ---------- connection ----------
function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    const s = saved();
    if (s) send({ t: "rejoin", ...s });
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.t === "joined") {
      localStorage.setItem(SAVE, JSON.stringify({ code: msg.code, playerId: msg.playerId, token: msg.token }));
      screen = "game";
    } else if (msg.t === "gone") {
      localStorage.removeItem(SAVE);
      state = null;
      if (screen === "game") screen = "home";
      render();
    } else if (msg.t === "state") {
      state = msg.state;
      offset = state.now - Date.now();
      screen = "game";
      render();
    } else if (msg.t === "error") {
      toast(msg.message);
    }
  };
  ws.onclose = () => {
    retry = Math.min(retry + 1, 6);
    setTimeout(connect, 500 * retry);
  };
}
function send(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  else toast("Reconnecting. Try again in a moment.");
}

// ---------- timer ----------
setInterval(() => {
  document.querySelectorAll("[data-deadline]").forEach((el) => {
    const left = Math.max(0, Math.round((+el.dataset.deadline - (Date.now() + offset)) / 1000));
    el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    el.classList.toggle("low", left <= 30);
  });
}, 250);

// ---------- render ----------
function render() {
  if (screen === "intro") return intro();
  if (screen === "home" || !state) return home();
  const p = state.phase;
  barinfo.innerHTML = `<span>Room <b>${esc(state.code)}</b></span><span>${esc(state.subject.name)}</span>${state.you ? `<span><span class="dot" style="background:${esc(state.you.color)}"></span>${esc(state.you.name)}</span>` : ""}`;
  const key = `${p}|${state.round}`;
  const full = key !== rendered;
  rendered = key;
  if (p === "lobby") return lobby();
  if (p === "choosing") return choosing();
  if (p === "revising") return full ? revising() : revisingUpdate();
  if (p === "voting") return voting();
  if (p === "reveal") return reveal();
}

function intro() {
  barinfo.innerHTML = "";
  rendered = "";
  app.innerHTML = `<section class="band wrap"><div class="intro">
    <div>
      <h1>Can you beat the machine?</h1>
      <p style="font-size:19px;margin-top:12px">Upgrade is a writing game for small groups. Everyone gets the same paragraph written by AI. It sounds smooth, but it says very little. Your job is to turn it into real writing for your subject.</p>
      <ol class="steps">
        <li><b>Choose.</b> Pick your subject. One player is chosen at random to pick a concept.</li>
        <li><b>Upgrade.</b> Everyone gets the same AI paragraph and the same two sources. Choose one upgrade (add evidence, cite the sources, fix the hedging, or sharpen the claim) and rewrite the paragraph before the timer ends.</li>
        <li><b>Vote.</b> Read every version without names. The untouched AI paragraph is hidden among them. Choose your first and second favourites, and say which upgrade made the difference.</li>
        <li><b>Reveal.</b> See who wrote what and what each person changed. Did anyone lose to the machine?</li>
        <li><b>Talk.</b> What did the best version add that the AI could not?</li>
      </ol>
      <button class="go" id="play">Let's play</button>
    </div>
    <div class="demo" aria-hidden="true">
      <div class="slip"><span class="tag">AI</span>The rule of law is a very important concept in modern legal systems. Many scholars have discussed this idea over the years…</div>
      <div class="slip"><span class="tag">1</span>For Dicey (1885), the rule of law meant that no one is above the law and everyone answers to the ordinary courts…</div>
      <div class="slip"><span class="tag">2</span><del>Many scholars have discussed this idea</del> <ins>Bingham (2010) set out eight principles</ins>…</div>
    </div>
  </div></section>`;
  document.getElementById("play").onclick = () => {
    sessionStorage.setItem("upgrade-intro", "1");
    screen = "home";
    render();
  };
}

async function home() {
  barinfo.innerHTML = "";
  rendered = "";
  if (!subjects.length) {
    try { subjects = await (await fetch("/api/subjects")).json(); } catch { subjects = [{ id: "law", name: "Law", ready: true }]; }
  }
  const codeFromUrl = (location.hash.match(/^#([A-Za-z]{4})$/) || [])[1] || "";
  app.innerHTML = `<section class="band wrap"><div class="split">
    <div class="card stack">
      <h2>Start a new game</h2>
      <p class="muted">You'll be the host. Share the room code with your group.</p>
      <div><label for="cname">Your name</label><input id="cname" maxlength="24" autocomplete="nickname"></div>
      <div><label for="csubject">Your subject</label><select id="csubject">${subjects.map((s) => `<option value="${esc(s.id)}" ${s.ready ? "" : "disabled"}>${esc(s.name)}${s.ready ? "" : " (coming soon)"}</option>`).join("")}</select></div>
      <button class="go" id="create">Create a room</button>
    </div>
    <div class="card stack">
      <h2>Join a game</h2>
      <p class="muted">Ask your host for the four-letter code.</p>
      <div><label for="jcode">Room code</label><input id="jcode" maxlength="4" autocapitalize="characters" value="${esc(codeFromUrl)}" style="text-transform:uppercase;letter-spacing:.15em"></div>
      <div><label for="jname">Your name</label><input id="jname" maxlength="24" autocomplete="nickname"></div>
      <button class="ink" id="join">Join</button>
    </div>
  </div><p class="small muted" style="margin-top:16px"><a href="#" id="again">How to play</a></p></section>`;
  document.getElementById("create").onclick = () => send({ t: "create", name: document.getElementById("cname").value, subject: document.getElementById("csubject").value });
  document.getElementById("join").onclick = () => send({ t: "join", code: document.getElementById("jcode").value, name: document.getElementById("jname").value });
  document.getElementById("again").onclick = (e) => { e.preventDefault(); screen = "intro"; render(); };
}

function playersHtml(extra = () => "") {
  return `<div class="players">${state.players.map((p) => `<div class="player ${p.connected ? "" : "off"}" style="--c:${esc(p.color)}"><b><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)}${p.id === state.you?.id ? " (you)" : ""}</b><span class="small muted">${p.id === state.hostId ? "Host" : p.connected ? "Ready" : "Disconnected"}</span>${extra(p)}</div>`).join("")}</div>`;
}

function lobby() {
  const host = state.you?.isHost;
  app.innerHTML = `<section class="band wall"><div class="wrap">${playersHtml()}</div></section>
  <section class="band wrap"><div class="split">
    <div class="stack">
      <p class="muted">Room code</p><div class="code">${esc(state.code)}</div>
      <p>Players join at <b>${esc(location.host)}</b> with this code. Two to eight players. Four works well.</p>
      ${host ? `<button class="go" id="start" ${state.players.filter((p) => p.connected).length < 2 ? "disabled" : ""}>Start the game</button>` : `<p class="muted">Waiting for the host to start.</p>`}
      <p><button id="leave">Leave room</button></p>
    </div>
    <div class="card stack"><h3>Settings</h3>
      <div><label for="wm">Upgrade time</label><select id="wm" ${host ? "" : "disabled"}>${[3, 4, 5, 6, 8].map((m) => `<option value="${m}" ${state.settings.writeMinutes === m ? "selected" : ""}>${m} minutes</option>`).join("")}</select></div>
      <div><label for="vm">Voting time</label><select id="vm" ${host ? "" : "disabled"}>${[2, 3, 4, 5].map((m) => `<option value="${m}" ${state.settings.voteMinutes === m ? "selected" : ""}>${m} minutes</option>`).join("")}</select></div>
      <p class="small muted">${esc(state.subject.name)}: one AI paragraph and two sources each round. Revisions up to ${state.subject.maxWords} words.</p>
    </div>
  </div></section>`;
  if (host) {
    document.getElementById("start").onclick = () => send({ t: "start" });
    document.getElementById("wm").onchange = (e) => send({ t: "settings", writeMinutes: +e.target.value });
    document.getElementById("vm").onchange = (e) => send({ t: "settings", voteMinutes: +e.target.value });
  }
  document.getElementById("leave").onclick = leave;
}

function leave() {
  send({ t: "leave" });
  localStorage.removeItem(SAVE);
  state = null;
  screen = "home";
  render();
}

function choosing() {
  const chooser = state.players.find((p) => p.id === state.chooserId);
  if (!state.you?.isChooser) {
    app.innerHTML = `<section class="band wrap narrow stack"><p class="muted">Round ${state.round + 1}</p><h2><span class="dot" style="background:${esc(chooser?.color)}"></span>${esc(chooser?.name)} is choosing a concept<span class="think"></span></h2><p>When they choose, everyone gets the same AI paragraph and two sources, and the timer starts.</p></section>`;
    return;
  }
  const byLevel = {};
  state.concepts.forEach((c) => (byLevel[c.level] ||= []).push(c));
  app.innerHTML = `<section class="band wrap"><p class="muted">Round ${state.round + 1}</p><h2>You were picked to choose the concept</h2><p>Everyone will upgrade the AI paragraph about the concept you choose. The list goes from simpler to harder ideas.</p>
  <div class="levels">${Object.keys(byLevel).sort().map((l) => `<section><h3>${esc(LEVELS[l] || "Level " + l)}</h3><div class="concepts">${byLevel[l].map((c) => `<button class="concept" data-c="${esc(c.id)}"><b>${esc(c.title)}</b><span>${esc(c.gloss)}</span></button>`).join("")}</div></section>`).join("")}</div></section>`;
  app.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => send({ t: "choose", conceptId: b.dataset.c })));
}

function sourcesHtml(c) {
  return `<ul class="facts">${c.sources.map((s) => `<li><b>${esc(s.name)}</b><br>${esc(s.text)}</li>`).join("")}</ul>`;
}

function othersHtml() {
  return state.players.filter((p) => p.id !== state.you?.id).map((p) => `<div style="--c:${esc(p.color)};margin:10px 0"><span class="dot" style="background:${esc(p.color)}"></span>${esc(p.name)} <span class="small muted">${p.submitted ? "submitted" : `${p.changed ?? 0} words changed`}</span><div class="bar2"><i style="width:${p.submitted ? 100 : Math.min(100, Math.round(((p.changed || 0) / 40) * 100))}%"></i></div></div>`).join("");
}

function goalsHtml(selected, disabled) {
  return `<div class="goals" role="radiogroup" aria-label="Your upgrade">${Object.entries(state.goals).map(([k, g]) => `<button class="goal" role="radio" data-goal="${k}" aria-checked="${selected === k}" ${disabled ? "disabled" : ""}><b>${esc(g.label)}</b><span>${esc(g.hint)}</span></button>`).join("")}</div>`;
}

function revising() {
  const c = state.concept;
  const me = state.players.find((p) => p.id === state.you?.id);
  const done = me?.submitted;
  app.innerHTML = `<section class="band wrap"><div class="split">
    <div class="stack">
      <p class="muted">${esc(state.subject.name)} · ${esc(c.title)}</p>
      <h2>Upgrade this AI paragraph into real ${esc(state.subject.name.toLowerCase())} writing</h2>
      <div class="card ai"><h3>The AI paragraph</h3><p class="serif">${esc(c.draft)}</p></div>
      <div><label>1. Choose your upgrade</label>${goalsHtml(state.goal, done)}</div>
      <div><label for="w">2. Rewrite the paragraph</label><textarea id="w" ${done ? "disabled" : ""}>${esc(state.draft || "")}</textarea>
      <div class="row between"><span class="small muted" id="wc"></span><span class="row"><button id="reset" ${done ? "disabled" : ""}>Start again</button><button class="go" id="sub" ${done ? "disabled" : ""}>${done ? "Submitted" : "Submit"}</button></span></div></div>
    </div>
    <div class="stack">
      <div class="card"><p class="small muted">Time left</p><div class="timer" data-deadline="${state.deadline}">--:--</div><p class="small muted">When time is up, your version goes into the line-up if you chose an upgrade and changed at least ${state.minChanged} words.</p></div>
      <div class="card"><h3>Your two sources</h3>${sourcesHtml(c)}</div>
      <div class="card"><h3>Other players</h3><div id="others">${othersHtml()}</div><p class="small muted">Only the number of words changed is shared while you work.</p></div>
    </div>
  </div></section>`;
  const w = document.getElementById("w"), wc = document.getElementById("wc");
  const max = state.subject.maxWords;
  const upd = () => { const n = words(w.value); wc.textContent = `${n} of ${max} words`; wc.classList.toggle("over", n > max); };
  upd();
  const sync = () => { clearTimeout(draftTimer); draftTimer = setTimeout(() => send({ t: "draft", text: w.value }), 600); };
  w.oninput = () => { upd(); sync(); };
  document.getElementById("reset").onclick = () => { w.value = c.draft; upd(); sync(); };
  app.querySelectorAll("[data-goal]").forEach((b) => (b.onclick = () => {
    send({ t: "goal", goal: b.dataset.goal });
    app.querySelectorAll("[data-goal]").forEach((x) => x.setAttribute("aria-checked", x === b));
  }));
  document.getElementById("sub").onclick = () => send({ t: "submit", text: w.value });
}

function revisingUpdate() {
  const o = document.getElementById("others");
  if (o) o.innerHTML = othersHtml();
  app.querySelectorAll("[data-goal]").forEach((x) => x.setAttribute("aria-checked", x.dataset.goal === state.goal));
  const me = state.players.find((p) => p.id === state.you?.id);
  if (me?.submitted) {
    app.querySelectorAll("#w,#reset,[data-goal]").forEach((el) => (el.disabled = true));
    const b = document.getElementById("sub");
    if (b) { b.disabled = true; b.textContent = "Submitted"; }
  }
}

function voting() {
  const yv = state.yourVotes;
  const keep = window.scrollY;
  const goalChoices = [...Object.entries(state.goals).map(([k, g]) => [k, g.label]), ["none", "Untouched AI"]];
  app.innerHTML = `<section class="band wrap row between"><div><h2>Which version is best?</h2><p class="muted">One of these is the untouched AI paragraph. Choose your <b>1st</b> and <b>2nd</b> favourites. Then, for any version, say which upgrade made the difference, or spot the AI. Yours is marked.</p></div><div class="card" style="padding:10px 16px"><span class="small muted">Time left</span> <span class="timer" style="font-size:34px" data-deadline="${state.deadline}">--:--</span></div></section>
  <section class="band wall"><div class="wrap grid">${state.lineup.map((e) => {
    const place = yv.first === e.id ? "1st" : yv.second === e.id ? "2nd" : "";
    return `<article class="slip ${e.mine ? "mine" : ""}"><span class="tag">${e.label}</span>${place ? `<span class="stamp ok">${place}</span>` : ""}<p>${esc(e.text)}</p>${e.mine ? `<div class="foot">Yours</div>` : `<div class="foot"><div class="chips"><button class="chip pub" data-place="first" data-e="${e.id}" aria-pressed="${yv.first === e.id}" ${state.locked ? "disabled" : ""}>1st</button><button class="chip pub" data-place="second" data-e="${e.id}" aria-pressed="${yv.second === e.id}" ${state.locked ? "disabled" : ""}>2nd</button></div><label class="small" for="g-${e.id}" style="margin-top:8px">What made the difference?</label><select id="g-${e.id}" data-ge="${e.id}" ${state.locked ? "disabled" : ""}><option value="">Not sure</option>${goalChoices.map(([k, l]) => `<option value="${k}" ${yv.goals?.[e.id] === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>`}</article>`;
  }).join("")}</div></section>
  <section class="band wrap row"><button class="go" id="lock" ${state.locked || !yv.first ? "disabled" : ""}>${state.locked ? "Locked in" : "Lock in my votes"}</button><span class="small muted">${state.players.filter((p) => p.locked).length} of ${state.players.length} players locked in</span></section>`;
  window.scrollTo(0, keep);
  app.querySelectorAll("[data-place]").forEach((b) => (b.onclick = () => {
    const on = b.getAttribute("aria-pressed") === "true";
    send({ t: "vote", place: b.dataset.place, entryId: on ? null : b.dataset.e });
  }));
  app.querySelectorAll("[data-ge]").forEach((s) => (s.onchange = () => send({ t: "guessGoal", entryId: s.dataset.ge, goal: s.value || null })));
  document.getElementById("lock").onclick = () => send({ t: "lock" });
}

const pname = (id) => state.players.find((p) => p.id === id);
const goalLabel = (k) => (k === "none" ? "Untouched AI" : state.goals[k]?.label || k);

function diffHtml(segs) {
  return segs.map((s) => (s.type === "same" ? esc(s.text) : s.type === "add" ? `<ins>${esc(s.text)}</ins>` : `<del>${esc(s.text)}</del>`)).join(" ");
}

function revealCards() {
  const r = state.results;
  const sorted = [...state.lineup].sort((a, b) => r.rank[a.id] - r.rank[b.id]);
  return sorted.map((e) => {
    const t = r.tally[e.id];
    const author = pname(e.authorId);
    const isAI = e.kind === "ai";
    const truth = isAI ? "none" : e.goal;
    const stamp = `<span class="stamp ${isAI ? "" : "ok"}">#${r.rank[e.id]} · ${t.points} pts</span>`;
    const who = isAI ? `<b>The untouched AI paragraph</b>` : `<span class="dot" style="background:${esc(author?.color)}"></span><b>${esc(author?.name)}</b>${e.mine ? " (you)" : ""} · upgrade: <b>${esc(goalLabel(e.goal))}</b>`;
    const lines = state.players.filter((p) => p.id !== e.authorId).map((p) => {
      const v = e.votes?.[p.id];
      if (!v || (!v.place && !v.goal)) return "";
      const bits = [v.place === "first" ? "1st" : v.place === "second" ? "2nd" : "", v.goal ? goalLabel(v.goal) + (v.goal === truth ? " ✓" : "") : ""].filter(Boolean).join(" · ");
      return `<span class="tagline"><span class="dot" style="background:${esc(p.color)}"></span>${esc(bits)}</span>`;
    }).join("");
    const body = isAI ? `<p>${esc(e.text)}</p>` : `<p class="diff">${diffHtml(e.diff)}</p>`;
    return `<article class="slip ${e.mine ? "mine" : ""} ${isAI ? "aislip" : ""}"><span class="tag">${e.label}</span>${stamp}${body}<div class="foot">${who}<div style="margin-top:6px">${lines}</div></div></article>`;
  }).join("");
}

function scoresHtml() {
  const rows = [...state.results.scores].sort((a, b) => b.points - a.points);
  return `<table><thead><tr><th>Player</th><th class="n">Votes</th><th class="n">Upgrades spotted</th><th class="n">Points</th></tr></thead><tbody>${rows.map((r) => { const p = pname(r.playerId); return `<tr><td><span class="dot" style="background:${esc(p?.color)}"></span>${esc(p?.name)}${r.playerId === state.you?.id ? " (you)" : ""}${r.wrote && !r.beatAI ? ` <span class="small muted">· lost to the AI</span>` : ""}</td><td class="n">${r.votePoints}</td><td class="n">${r.spotted}</td><td class="n">${r.points}</td></tr>`; }).join("")}</tbody></table>`;
}

function reveal() {
  const host = state.you?.isHost;
  const r = state.results;
  const beat = r.scores.filter((s) => s.wrote && s.beatAI).length, wrote = r.scores.filter((s) => s.wrote).length;
  app.innerHTML = `<section class="band wrap"><h2>The reveal</h2><p class="muted">Versions are ranked by votes. <ins>Green</ins> words were added and <del>struck</del> words were cut from the AI paragraph. The untouched AI paragraph came <b>#${r.aiRank} of ${r.entries}</b>. ${wrote ? `${beat} of ${wrote} upgrades beat it.` : ""}</p></section>
  <section class="band wall"><div class="wrap grid">${revealCards()}</div></section>
  <section class="band wrap"><div class="split"><div class="card"><h3>This round</h3>${scoresHtml()}<p class="small muted">2 points for each 1st-choice vote and 1 for each 2nd. 1 point for each upgrade you named correctly, including spotting the untouched AI.</p></div>
  <div class="card stack"><h3>Talk about it</h3>
    <ol class="steps">
      <li>Look at the winning version. What does it say that the AI paragraph never said?</li>
      <li>Find one sentence that the AI wrote and nobody changed. Why did it survive? Should it have?</li>
      <li>If you used AI for a draft in your own work, which of the four upgrades would it need most?</li>
    </ol>
    ${host ? `<button class="go" id="next">Next round</button>` : `<p class="muted small">The host starts the next round.</p>`}
  </div></div></section>`;
  if (host) document.getElementById("next").onclick = () => send({ t: "next" });
}

document.getElementById("brand").onclick = (e) => {
  e.preventDefault();
  if (!state) { screen = "intro"; render(); }
};

render();
connect();
