import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(import.meta.dirname, '..');
const CLI = join(repo, 'src', 'cli.ts');
const SKILL_CLI = join(repo, 'skills', 'agent-jury', 'scripts', 'cli.ts');

function run(cwd: string, args: string[], opts: { stdin?: string; cli?: string } = {}) {
  const r = spawnSync(process.execPath, [opts.cli ?? CLI, ...args], { cwd, input: opts.stdin ?? '', encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const RUBRIC = '# Demo\n- facts: every number matches the source\n- plain: no undefined acronyms\n';
const DRAFT = '# Draft\n\nVersion 2.0 ships in 2026 for every user.\n';

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'agent-jury-input-'));
  writeFileSync(join(dir, 'rubric.md'), RUBRIC);
  writeFileSync(join(dir, 'draft.md'), DRAFT);
  return dir;
}

function reply(round: number, judge: 'A' | 'B', facts: { result: 'PASS' | 'FAIL'; evidence?: string } = { result: 'PASS' }) {
  return JSON.stringify({
    round,
    judge,
    criteria: [
      { id: 'facts', result: facts.result, reason: 'facts reason', evidence: facts.evidence, fix: facts.result === 'FAIL' ? 'fix the year' : undefined },
      { id: 'plain', result: 'PASS', reason: 'plain reason' },
    ],
    optional: [],
  });
}

test('prompt --path-only: no artifact text and no contradiction about reading files', () => {
  const dir = project();
  assert.equal(run(dir, ['init', 'p', '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
  const r = run(dir, ['prompt', 'p', '--path-only']);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /Version 2\.0 ships/);
  assert.match(r.out, /## Artifact: draft\.md/);
  assert.match(r.out, /read the one file named under "Artifact" below, and nothing else/);
  assert.match(r.out, /Read this file, and only this file, before judging/);
  assert.doesNotMatch(r.out, /Everything you need is in this message/);
  // the full prompt keeps the no-tools rule
  assert.match(run(dir, ['prompt', 'p']).out, /Everything you need is in this message: do not open files, run commands or use tools/);
});

test('--dir: a run made from another folder; an artifact outside the base folder is stored as an absolute path', () => {
  const base = project();
  const elsewhere = mkdtempSync(join(tmpdir(), 'agent-jury-cwd-'));
  const outside = join(elsewhere, 'outside.md');
  writeFileSync(outside, DRAFT);
  let r = run(elsewhere, ['init', 'd', '--dir', base, '--rubric', join(base, 'rubric.md'), '--artifact', join(base, 'draft.md')]);
  assert.equal(r.code, 0, r.err);
  let state = JSON.parse(readFileSync(join(base, '.agent-jury', 'd', 'state.json'), 'utf8'));
  assert.equal(state.artifactPath, 'draft.md');
  assert.equal(state.rubricPath, 'rubric.md');
  r = run(elsewhere, ['prompt', 'd', '--dir', base]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Version 2\.0 ships in 2026/);
  assert.equal(run(elsewhere, ['status', 'd']).code, 1);

  r = run(base, ['init', 'out', '--rubric', 'rubric.md', '--artifact', outside]);
  assert.equal(r.code, 0, r.err);
  state = JSON.parse(readFileSync(join(base, '.agent-jury', 'out', 'state.json'), 'utf8'));
  assert.equal(state.artifactPath, resolve(outside));
});

test('--rounds outside 1-10 or not a whole number is refused', () => {
  const dir = project();
  for (const bad of ['0', '11', '2.5', 'three', '-1']) {
    const r = run(dir, ['init', `r${bad.replace(/[^a-z0-9]/g, '')}`, '--rubric', 'rubric.md', '--artifact', 'draft.md', `--rounds=${bad}`]);
    assert.equal(r.code, 1, `--rounds ${bad}`);
    assert.match(r.err, /--rounds must be a whole number from 1 to 10/);
  }
  assert.equal(run(dir, ['init', 'r10', '--rubric', 'rubric.md', '--artifact', 'draft.md', '--rounds', '10']).code, 0);
});

test('the artifact changes between prompt and record: the evidence is checked against the version the judge saw', () => {
  const dir = project();
  assert.equal(run(dir, ['init', 's', '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
  assert.equal(run(dir, ['prompt', 's']).code, 0);
  const copy = join(dir, '.agent-jury', 's', 'round-1', 'artifact-A.txt');
  assert.equal(readFileSync(copy, 'utf8'), DRAFT);
  // the author fixes the year before the reply is recorded
  writeFileSync(join(dir, 'draft.md'), DRAFT.replace('2026', '2027'));
  const r = run(dir, ['record', 's', '--judge', 'A'], { stdin: reply(1, 'A', { result: 'FAIL', evidence: '"Version 2.0 ships in 2026"' }) });
  assert.equal(r.code, 2, r.err);
  assert.match(r.out, /facts: evidence verified/);
  assert.match(r.err, /draft\.md changed after the prompt was made/);
  const judge = JSON.parse(readFileSync(join(dir, '.agent-jury', 's', 'round-1', 'judge-A.json'), 'utf8'));
  assert.equal(judge.criteria[0].evidenceVerified, true);

  // without a prompt from the CLI, record falls back to the current file and says so
  assert.equal(run(dir, ['init', 'nocopy', '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
  const n = run(dir, ['record', 'nocopy', '--judge', 'A'], { stdin: reply(1, 'A') });
  assert.equal(n.code, 0, n.err);
  assert.match(n.err, /no copy of the artifact/);
});

test('a reply saved as UTF-16 (Windows PowerShell 5.1 ">") or UTF-8 with a byte order mark is read correctly', () => {
  const dir = project();
  const text = '```json\n' + reply(1, 'A', { result: 'FAIL', evidence: '„Version 2.0 ships in 2026” – zażółć' }) + '\n```\n';
  writeFileSync(join(dir, 'utf16.json'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  writeFileSync(join(dir, 'bom.json'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]));
  for (const [name, file] of [['u16', 'utf16.json'], ['bom', 'bom.json']]) {
    assert.equal(run(dir, ['init', name, '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
    const r = run(dir, ['record', name, '--judge', 'A', '--file', file]);
    assert.equal(r.code, 2, `${file}: ${r.err}`);
    assert.match(r.out, /facts: evidence verified/);
    assert.doesNotMatch(r.err, /replacement characters/);
    const raw = JSON.parse(readFileSync(join(dir, '.agent-jury', name, 'round-1', 'judge-A.raw.json'), 'utf8'));
    assert.match(raw.criteria[0].evidence, /zażółć/);
  }
  // a missing reply file is a clear error, not a stack trace
  const m = run(dir, ['record', 'bom', '--judge', 'A', '--file', 'nope.json']);
  assert.equal(m.code, 1);
  assert.match(m.err, /Reply file not found/);
});

test('a damaged run folder gives an error that names the file', () => {
  const dir = project();
  assert.equal(run(dir, ['init', 'bad', '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
  const runDir = join(dir, '.agent-jury', 'bad');
  const statePath = join(runDir, 'state.json');
  const good = readFileSync(statePath, 'utf8');

  writeFileSync(statePath, '{ "version": 1, "name": ');
  let r = run(dir, ['status', 'bad']);
  assert.equal(r.code, 1);
  assert.match(r.err, /state\.json is not valid JSON/);
  assert.doesNotMatch(r.err, /at JSON\.parse/);

  writeFileSync(statePath, good);
  assert.equal(run(dir, ['record', 'bad', '--judge', 'A'], { stdin: reply(1, 'A') }).code, 0);
  const judgePath = join(runDir, 'round-1', 'judge-A.json');
  writeFileSync(judgePath, 'not json');
  r = run(dir, ['merge', 'bad']);
  assert.equal(r.code, 1);
  assert.match(r.err, /judge-A\.json is not valid JSON/);

  writeFileSync(judgePath, JSON.stringify({ round: 1, judge: 'A', verdict: 'PASS' }));
  r = run(dir, ['merge', 'bad']);
  assert.equal(r.code, 1);
  assert.match(r.err, /judge-A\.json is not a judge verdict written by this CLI/);

  mkdirSync(join(runDir, 'round-1'), { recursive: true });
  writeFileSync(join(runDir, 'round-1', 'merge.json'), '[]');
  writeFileSync(statePath, JSON.stringify({ ...JSON.parse(good), round: 2 }));
  r = run(dir, ['prompt', 'bad']);
  assert.equal(r.code, 1);
  assert.match(r.err, /merge\.json is not a merge result/);
});

test('--version, a stray argument, and "Next:" hints in the form the CLI was started', () => {
  const dir = project();
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  let r = run(dir, ['--version']);
  assert.equal(r.code, 0);
  assert.equal(r.out.trim(), pkg.version);
  assert.match(run(dir, ['--help']).out, new RegExp(`version ${pkg.version.replaceAll('.', '\\.')}`));

  assert.equal(run(dir, ['init', 'h', '--rubric', 'rubric.md', '--artifact', 'draft.md']).code, 0);
  r = run(dir, ['record', 'h', 'reply.json', '--judge', 'A']);
  assert.equal(r.code, 1);
  assert.match(r.err, /Unexpected argument "reply\.json".*use --file reply\.json/);

  // started as `node <path>/cli.ts`: the hints say so, not `agent-jury`
  const local = mkdtempSync(join(tmpdir(), 'agent-jury-hint-'));
  writeFileSync(join(local, 'rubric.md'), RUBRIC);
  writeFileSync(join(local, 'draft.md'), DRAFT);
  const tool = join(local, 'tool');
  mkdirSync(tool);
  for (const f of ['cli.ts', 'evidence.ts', 'merge.ts', 'prompt.ts', 'ratchet.ts', 'rubric.ts', 'store.ts', 'types.ts', 'verdict.ts']) {
    writeFileSync(join(tool, f), readFileSync(join(repo, 'src', f)));
  }
  writeFileSync(join(tool, 'package.json'), '{ "type": "module" }\n');
  r = run(local, ['init', 'n', '--rubric', 'rubric.md', '--artifact', 'draft.md'], { cli: join(tool, 'cli.ts') });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Next: node tool\/cli\.ts prompt n/);
  r = run(local, ['status', 'missing'], { cli: join(tool, 'cli.ts') });
  assert.match(r.err, /Create it with: node tool\/cli\.ts init missing/);
});

test('the copy of the CLI inside the skill folder runs on its own', () => {
  const dir = project();
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  let r = run(dir, ['--help'], { cli: SKILL_CLI });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /agent-jury - a review loop that ends/);
  assert.equal(run(dir, ['--version'], { cli: SKILL_CLI }).out.trim(), pkg.version);
  assert.equal(run(dir, ['init', 'k', '--rubric', 'rubric.md', '--artifact', 'draft.md'], { cli: SKILL_CLI }).code, 0);
  assert.equal(run(dir, ['prompt', 'k'], { cli: SKILL_CLI }).code, 0);
  assert.equal(run(dir, ['record', 'k', '--judge', 'A'], { stdin: reply(1, 'A'), cli: SKILL_CLI }).code, 0);
  r = run(dir, ['merge', 'k'], { cli: SKILL_CLI });
  assert.equal(r.code, 5, r.out + r.err);
});
