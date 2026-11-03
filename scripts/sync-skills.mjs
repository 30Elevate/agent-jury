// Copies the source files into the skill folder, so the skill works when it is
// installed on its own (npx skills add, Codex and Gemini CLI copy only the skill
// directory, not the whole repo).
//
// Edit the files at the repo root, never the copies under skills/agent-jury/.
//   node scripts/sync-skills.mjs          write the copies
//   node scripts/sync-skills.mjs --check  exit 1 if any copy is out of date or the versions differ

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// [source at repo root, destination inside the skill]. A folder copies every file in it (one level).
const MAP = [
  ['src', 'skills/agent-jury/scripts'],
  ['examples/convergence/README.md', 'skills/agent-jury/references/convergence-example.md'],
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.includes('--check');
const rel = (p) => relative(root, p).replaceAll('\\', '/');
// Line endings do not count as a difference (Git on Windows may convert them).
const text = (p) => readFileSync(p, 'utf8').replaceAll('\r\n', '\n');

const pairs = MAP.flatMap(([src, dest]) => {
  const from = join(root, src);
  if (!existsSync(from)) return [];
  if (!statSync(from).isDirectory()) return [[from, join(root, dest)]];
  return readdirSync(from)
    .filter((f) => statSync(join(from, f)).isFile())
    .map((f) => [join(from, f), join(root, dest, f)]);
});

const problems = [];
for (const [from, to] of pairs) {
  if (existsSync(to) && text(to) === text(from)) continue;
  if (check) {
    problems.push(`${rel(to)} (out of date)`);
  } else {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text(from), 'utf8');
    console.log(`wrote ${rel(to)}`);
  }
}

// One version everywhere: package.json, the plugin manifest, the CLI's --version and the
// newest CHANGELOG entry. Copying cannot fix a mismatch, so both modes report it.
const versions = {
  'package.json': JSON.parse(text(join(root, 'package.json'))).version,
  '.claude-plugin/plugin.json': JSON.parse(text(join(root, '.claude-plugin/plugin.json'))).version,
  'src/cli.ts (VERSION)': /export const VERSION = '([^']+)'/.exec(text(join(root, 'src/cli.ts')))?.[1],
  'CHANGELOG.md (newest entry)': /^## (\S+)/m.exec(text(join(root, 'CHANGELOG.md')))?.[1],
};
const versionMismatch = new Set(Object.values(versions)).size !== 1;
if (versionMismatch) {
  console.error('Versions differ:\n' + Object.entries(versions).map(([file, v]) => `  ${file}: ${v ?? '(not found)'}`).join('\n'));
}

if (check) {
  if (problems.length) {
    console.error('Copies out of date:\n  ' + problems.join('\n  ') + '\nRun: node scripts/sync-skills.mjs');
  }
  if (problems.length || versionMismatch) process.exit(1);
  console.log(`All ${pairs.length} copies are up to date. Version ${versions['package.json']} everywhere.`);
} else if (versionMismatch) {
  process.exit(1);
}
