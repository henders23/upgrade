// Loads subjects from content/. content/subjects.json lists every subject the
// game offers; a subject is playable once it has its own file, e.g. content/law.json,
// where every concept has two sources and a stored AI draft.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

export const playable = (c) => (c.sources || []).length === 2 && !!c.draft;

export function loadSubjects(dir) {
  const index = JSON.parse(readFileSync(path.join(dir, "subjects.json"), "utf8"));
  const byId = {};
  const list = [];
  for (const s of index) {
    const file = path.join(dir, `${s.id}.json`);
    let subject = { ...s, ready: false, concepts: [] };
    if (existsSync(file)) {
      const data = JSON.parse(readFileSync(file, "utf8"));
      const concepts = (data.concepts || []).filter(playable);
      subject = { ...s, ...data, concepts, ready: concepts.length > 0 };
    }
    byId[s.id] = subject;
    list.push({ id: s.id, name: s.name, ready: subject.ready });
  }
  return { byId, list };
}
