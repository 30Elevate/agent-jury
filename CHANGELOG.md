# Changelog

## 0.2.1 - 2026-12-02

No change to the CLI or the skill.

- README and `AGENTS.md` say "the Claude desktop app (Cowork)" where they said "Cowork", to match how Anthropic's plugin documentation names it now.
- Plugin icon: a clean 512 px render, 246 KB instead of 831 KB.

## 0.2.0 - 2026-11-03

Fixes to what the CLI accepts and checks, no change to the commands or the three rules.

- `prompt` saves a copy of the artifact for each judge (`round-N/artifact-A.txt`, `artifact-B.txt`), and `record` checks the judge's quotes and computes the hash on that copy. Before, `record` read the file as it was at recording time, so a fix applied between `prompt` and `record` made a real quote look invented. `record` says when the file changed in between.
- Quotes: an apostrophe (author's, isn't) no longer counts as a quote mark; a quote matches the artifact through Markdown emphasis and links (`**never** calls`, `[the docs](url)`); a quote shortened with `...` or `…` matches when its parts appear in order and the longest part has at least 12 characters.
- Replies: UTF-16 (what Windows PowerShell 5.1 writes with `>`) and UTF-8 with a byte order mark are read correctly; a PASS without a `reason` is accepted with a warning instead of rejecting the whole reply; two JSON objects without code fences (a schema echo, then the answer) no longer fail.
- Clearer errors: a damaged run file names the file; a stray argument (`record demo reply.json`) is an error that suggests `--file`; a missing reply file says so.
- `prompt --path-only` no longer tells the judge both "do not open files" and "read the file": it reads the one named file and nothing else.
- The judge prompt states the 12-character minimum for a quote. The paste-in judge block in `USE-ANYWHERE.md` now matches the CLI prompt (no tools, judge B and DISPUTED, the minimum quote, disputed criteria), and a test fails when the two drift apart.
- The "Next:" hints and `--help` show the command the way you started the CLI: `agent-jury` after a global install, `node <path>/cli.ts` from a skill folder or a clone.
- `--version`. One version in `package.json`, the plugin manifest, the CLI and this file, checked by `npm run sync:check`.
- Release: no longer `private` in `package.json`; CI adds macOS, the current Node release and a strict TypeScript check (`tsconfig.json`; TypeScript is installed in CI only, the package still has no dependencies).
- Tests for `--path-only`, `--dir`, `--rounds` limits, quotes, encodings, a file changed between `prompt` and `record`, damaged run files, the skill's copy of the CLI run on its own, and a replay of the recorded run in `examples/convergence` through today's code.
- Skill: when the draft already exists, the rubric is written from the brief, not from the draft; a rubric the host wrote waits for the user's yes; `optional` notes are not applied during the loop; one status line after every `merge`.
- README: the `status` command, `record`'s exit codes, where `npx skills add` puts the skill (`.agents/skills/agent-jury/`, linked into each agent's folder) and its `skills-lock.json`; the merge table shows only the cases the CLI can reach.

## 0.1.0 - 2026-10-12

First release.

- CLI (`init`, `prompt`, `record`, `merge`, `status`) in TypeScript with no dependencies, running on Node's native TypeScript support (Node 22.18 or newer).
- The three rules in code and tests: anti-ratchet (`record` looks for each objection's quote in the artifact and blocks a new objection it cannot find on a criterion that passed before), the reviewer's boundary (style goes to `optional`, never blocks), and the deterministic merge of two independent judges with `DISPUTED` for a human.
- Each fix is tied to the criterion it belongs to (`criteria[].fix`).
- Judge B is accepted only after judge A has passed in the current round; `merge` warns when the artifact changed between the two.
- Run state keeps paths relative to the project folder, so a run folder can be shared.
- Skill for Claude Code, Cowork and any agent that reads Agent Skills (`npx skills add 30Elevate/agent-jury`), self-contained with the CLI inside the skill folder.
- `USE-ANYWHERE.md`: the same protocol for assistants without a shell.
- Example rubrics for text, code and design.
- A recorded run showing the loop converging with the rule and drifting without it.
