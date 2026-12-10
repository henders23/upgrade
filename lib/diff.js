// Word-level diff between the AI draft and a student's revision.
// Returns segments [{ type: "same" | "add" | "del", text }] for the reveal.

const tokens = (s) => String(s || "").trim().match(/\S+/g) || [];
const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function diff(a, b) {
  const x = tokens(a), y = tokens(b);
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i][j] = norm(x[i]) === norm(y[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  const push = (type, w) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += " " + w;
    else out.push({ type, text: w });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (norm(x[i]) === norm(y[j])) { push("same", y[j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) push("del", x[i++]);
    else push("add", y[j++]);
  }
  while (i < n) push("del", x[i++]);
  while (j < m) push("add", y[j++]);
  return smooth(out);
}

// A heavy rewrite leaves stray one- or two-word matches ("the", "is") between
// changes, which makes the mark-up hard to read. Fold those into the change, so
// each edit reads as one struck phrase followed by one added phrase.
function smooth(segs) {
  const changedSeg = (s) => s && s.type !== "same";
  let work = segs;
  for (let k = 1; k < work.length - 1; k++) {
    const s = work[k];
    if (s.type === "same" && tokens(s.text).length <= 2 && changedSeg(work[k - 1]) && changedSeg(work[k + 1])) {
      work = [...work.slice(0, k), { type: "del", text: s.text }, { type: "add", text: s.text }, ...work.slice(k + 1)];
    }
  }
  const out = [];
  let dels = [], adds = [];
  const flush = () => {
    if (dels.length) out.push({ type: "del", text: dels.join(" ") });
    if (adds.length) out.push({ type: "add", text: adds.join(" ") });
    dels = [];
    adds = [];
  };
  for (const s of work) {
    if (s.type === "del") dels.push(s.text);
    else if (s.type === "add") adds.push(s.text);
    else {
      flush();
      out.push(s);
    }
  }
  flush();
  return out;
}

// How many words were added or removed.
export function changed(a, b) {
  return diff(a, b).filter((s) => s.type !== "same").reduce((k, s) => k + tokens(s.text).length, 0);
}
