# Upgrade

A classroom writing game for international foundation students. Everyone gets the same paragraph written by AI: fluent, but generic, with no sources, vague claims and the same hedging everywhere. Each player chooses one upgrade and rewrites it into real disciplinary writing. Then the room votes blind, with the untouched AI paragraph hidden in the line-up.

There is no live AI and no API key. The AI paragraphs were written once, in advance, and are stored in `content/`. Students are the judges. Players need no accounts: the host creates a room and the others join with a four-letter code.

## How a round plays

1. **Choose.** A random player picks a concept. Concepts are ordered by level, from simpler to harder.
2. **Upgrade.** Everyone sees the same AI paragraph and the same two sources. Each player chooses one upgrade (add evidence, cite the sources, fix the hedging, sharpen the claim) and rewrites the paragraph within the time limit, in 110 words or fewer. A version counts only if the player chose an upgrade and changed at least 6 words.
3. **Vote.** Every version and the untouched AI paragraph appear without names. Each player picks a 1st and 2nd choice and can say which upgrade made the difference for any version, or mark it as the untouched AI.
4. **Reveal.** Versions are ranked by votes. Each revision is marked up against the AI paragraph: added words in green, cut words struck through. The table shows who beat the AI and who lost to it.

Scoring: 2 points for each 1st-choice vote and 1 for each 2nd. 1 point for each upgrade named correctly, including spotting the untouched AI.

## Content

`content/subjects.json` lists the subjects. A subject is playable once it has its own file, such as `content/law.json`. Every concept needs two sources and a stored `draft`. The `weak` list names the upgrades each draft most needs. Law has 30 concepts, which reuse the concepts and sources from Imposter. The drafts should be checked by a teacher before use.

## Run it

```
npm install
npm start        # http://localhost:3000
npm test
```

Node 20 or later. `render.yaml` deploys it as a free Render web service.
