import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRubric, slug } from '../src/rubric.ts';
import { extractJson, NO_REASON, validateVerdict } from '../src/verdict.ts';
import { checkEvidence, quotedFragments } from '../src/evidence.ts';
import { decodeText } from '../src/store.ts';
import { rubric } from './helpers.ts';

test('parseRubric: title, explicit ids, slug ids, prose ignored', () => {
  const r = parseRubric(`# Landing copy\n\nSome intro.\n\n- hook: The first sentence names the reader's problem.\n* The call to action says what happens next.\n3. \`no-jargon\`: No undefined acronyms.\n`);
  assert.equal(r.title, 'Landing copy');
  assert.deepEqual(
    r.criteria.map((c) => c.id),
    ['hook', 'the-call-to-action-says-what-happens-next', 'no-jargon'],
  );
});

test('parseRubric: duplicate id, empty rubric and an item with no usable id are errors', () => {
  assert.throws(() => parseRubric('- a: one\n- a: two'), /two criteria/);
  assert.throws(() => parseRubric('# Only a title'), /no criteria/);
  assert.throws(() => parseRubric('- 你好'), /Cannot make an id/);
});

test('slug strips diacritics and punctuation', () => {
  assert.equal(slug('Pełne zdania, bez żargonu!'), 'pelne-zdania-bez-zargonu');
});

test('extractJson: fenced block, bare JSON, prose around braces, second fenced block', () => {
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```\nthanks'), { a: 1 });
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Verdict below. {"a":1} End.'), { a: 1 });
  assert.deepEqual(extractJson('```md\nnot json\n```\n\n```json\n{"b":2}\n```'), { b: 2 });
  assert.throws(() => extractJson('no json here'), /No JSON/);
});

const ok = {
  round: 1,
  judge: 'A',
  verdict: 'PASS',
  criteria: [
    { id: 'correct', result: 'PASS', reason: 'ok' },
    { id: 'complete', result: 'PASS', reason: 'ok' },
    { id: 'clear', result: 'PASS', reason: 'ok' },
  ],
  optional: ['could be shorter'],
};

test('validateVerdict: accepts a complete verdict and keeps optional notes', () => {
  const { verdict, warnings } = validateVerdict(ok, rubric, { round: 1, judge: 'A' });
  assert.equal(verdict.verdict, 'PASS');
  assert.deepEqual(verdict.optional, ['could be shorter']);
  assert.deepEqual(warnings, []);
});

test('validateVerdict: verdict is derived from criteria, with a warning when the judge disagrees with itself', () => {
  const input = { ...ok, criteria: [{ ...ok.criteria[0], result: 'FAIL', fix: 'change the date' }, ...ok.criteria.slice(1)] };
  const { verdict, warnings } = validateVerdict(input, rubric, { round: 1, judge: 'A' });
  assert.equal(verdict.verdict, 'NEEDS_WORK');
  assert.equal(verdict.criteria[0].fix, 'change the date');
  assert.ok(warnings.some((w) => w.includes('criteria say NEEDS_WORK')));
});

test('validateVerdict: normalizes round, judge, id and result casing', () => {
  const input = { round: '1', judge: ' a ', criteria: ok.criteria.map((c) => ({ ...c, id: c.id.toUpperCase(), result: 'pass' })) };
  const { verdict } = validateVerdict(input, rubric, { round: 1, judge: 'A' });
  assert.equal(verdict.verdict, 'PASS');
  assert.deepEqual(verdict.criteria.map((c) => c.id), ['correct', 'complete', 'clear']);
});

test('validateVerdict: rejects wrong round, wrong judge, unknown or missing criteria, bad result, a FAIL without a reason', () => {
  assert.throws(() => validateVerdict({ ...ok, round: 2 }, rubric, { round: 1, judge: 'A' }), /round 2/);
  assert.throws(() => validateVerdict(ok, rubric, { round: 1, judge: 'B' }), /judge "A"/);
  assert.throws(() => validateVerdict({ ...ok, criteria: [...ok.criteria, { id: 'extra', result: 'PASS', reason: 'x' }] }, rubric, { round: 1, judge: 'A' }), /not in the rubric/);
  assert.throws(() => validateVerdict({ ...ok, criteria: ok.criteria.slice(1) }, rubric, { round: 1, judge: 'A' }), /did not assess: correct/);
  assert.throws(() => validateVerdict({ ...ok, criteria: [{ ...ok.criteria[0], result: 'MAYBE' }, ...ok.criteria.slice(1)] }, rubric, { round: 1, judge: 'A' }), /PASS or FAIL/);
  assert.throws(() => validateVerdict({ ...ok, criteria: [{ ...ok.criteria[0], result: 'FAIL', reason: '' }, ...ok.criteria.slice(1)] }, rubric, { round: 1, judge: 'A' }), /FAIL needs a "reason"/);
});

test('validateVerdict: a PASS without a reason is accepted with a warning, not rejected', () => {
  const { reason: _drop, ...noReason } = ok.criteria[0];
  const { verdict, warnings } = validateVerdict({ ...ok, criteria: [noReason, { ...ok.criteria[1], reason: '  ' }, ok.criteria[2]] }, rubric, { round: 1, judge: 'A' });
  assert.equal(verdict.verdict, 'PASS');
  assert.equal(verdict.criteria[0].reason, NO_REASON);
  assert.equal(verdict.criteria[1].reason, NO_REASON);
  assert.equal(warnings.filter((w) => w.includes('passed without a "reason"')).length, 2);
});

test('validateVerdict: a FAIL without a fix warns; a top-level "fixes" list becomes optional notes; non-string fields warn', () => {
  const input = {
    ...ok,
    criteria: [{ ...ok.criteria[0], result: 'FAIL', evidence: ['a', 'b'] }, { ...ok.criteria[1], fix: 42 }, ok.criteria[2]],
    fixes: ['unpinned'],
  };
  const { verdict, warnings } = validateVerdict(input, rubric, { round: 1, judge: 'A' });
  assert.ok(warnings.some((w) => w.includes('failed without a "fix"')));
  assert.ok(warnings.some((w) => w.includes('Top-level "fixes"')));
  assert.ok(warnings.some((w) => w.includes('criteria[complete].fix')));
  assert.equal(verdict.criteria[0].evidence, 'a | b');
  assert.ok(verdict.optional.includes('[unpinned fix] unpinned'));
});

test('checkEvidence: a specific quote found in the artifact counts; line numbers, short words, placeholders, opinions and foreign quotes do not', () => {
  const artifact = 'Line one.\nVersion 2.0 ships in 2026.\nSee the "Install" section.\n';
  assert.equal(checkEvidence('"ships in 2026"', artifact).ok, true);
  assert.equal(checkEvidence('the text says “Version 2.0   ships” twice', artifact).ok, true);
  assert.equal(checkEvidence('Version 2.0 ships in 2026.', artifact).ok, true);
  assert.equal(checkEvidence('"Version 2.0 ships" (line 2)', artifact).ok, true);
  // a line number alone, or a made-up quote with a real line number, proves nothing
  assert.equal(checkEvidence('line 2', artifact).ok, false);
  assert.equal(checkEvidence('"ships in 2099" (line 2)', artifact).ok, false);
  // single words and short fragments appear in any text
  assert.equal(checkEvidence('"2026"', artifact).ok, false);
  assert.equal(checkEvidence('"Install"', artifact).ok, false);
  assert.match(checkEvidence('"Install"', artifact).why, /at least 12/);
  assert.equal(checkEvidence('ships', artifact).ok, false);
  assert.equal(checkEvidence('n/a', artifact).ok, false);
  assert.equal(checkEvidence(undefined, artifact).ok, false);
  assert.equal(checkEvidence('it reads badly', artifact).ok, false);
  assert.equal(checkEvidence('"ships in 2025"', artifact).ok, false);
  // CRLF artifacts and quotes that span a line break still match
  assert.equal(checkEvidence('"one.\nVersion 2.0"', artifact.replaceAll('\n', '\r\n')).ok, true);
});

test('extractJson prefers the block that holds criteria; escape codes and non-string ids are handled', () => {
  const echoed = '```json\n{"round": 1, "judge": "A", "note": "schema echo"}\n```\n\n```json\n{"round": 1, "criteria": []}\n```';
  assert.deepEqual(extractJson(echoed), { round: 1, criteria: [] });
  const esc = { ...ok, criteria: [{ ...ok.criteria[0], reason: '\u001b[31mred\u001b[0m ok' }, ...ok.criteria.slice(1)] };
  assert.equal(validateVerdict(esc, rubric, { round: 1, judge: 'A' }).verdict.criteria[0].reason, 'red ok');
  assert.throws(() => validateVerdict({ ...ok, criteria: [{ ...ok.criteria[0], id: ['correct'] }, ...ok.criteria.slice(1)] }, rubric, { round: 1, judge: 'A' }), /string "id"/);
  assert.throws(() => validateVerdict({ ...ok, criteria: [{ ...ok.criteria[0], result: 'FAIL', reason: { x: 1 } }, ...ok.criteria.slice(1)] }, rubric, { round: 1, judge: 'A' }), /reason/);
});

test('extractJson: two bare objects without code fences (schema echo, then the answer)', () => {
  const answer = { round: 1, judge: 'A', criteria: [{ id: 'a', result: 'PASS', reason: 'uses {braces} and "quotes" in a string' }] };
  const text = `Schema: {"round": 1, "judge": "A", "note": "echo"}\n\nAnswer:\n${JSON.stringify(answer, null, 2)}\nDone.`;
  assert.deepEqual(extractJson(text), answer);
  // an unparsable echo of the schema in front of the answer
  assert.deepEqual(extractJson(`{ "round": <number>, "criteria": [...] }\n${JSON.stringify(answer)}`), answer);
});

test('quotedFragments: apostrophes are not quote marks; single quotes at word boundaries are', () => {
  assert.deepEqual(quotedFragments(`The author's claim "requires Node 20 or newer" isn't true`), ['requires Node 20 or newer']);
  assert.deepEqual(quotedFragments('The author’s claim “requires Node 20” isn’t true'), ['requires Node 20']);
  assert.deepEqual(quotedFragments(`it says 'the judge's reply is final' here`), ["the judge's reply is final"]);
  assert.deepEqual(quotedFragments(`doesn't, can't, won't`), []);
});

test('checkEvidence: apostrophes around a quote, Markdown in the artifact, and a quote shortened with an ellipsis', () => {
  const artifact = 'agent-jury requires Node 22.18 or newer.\n\nIt **never calls a model** on its own. See [the protocol](docs/protocol.md) for the rules.\n\nThe CLI has five commands: init, prompt, record, merge and status.\n';
  // apostrophes before and after the quoted fragment
  assert.equal(checkEvidence(`The author's claim "requires Node 22.18 or newer" isn't backed by the draft`, artifact).ok, true);
  assert.equal(checkEvidence(`The author's claim "requires Node 20 or newer" isn't true`, artifact).ok, false);
  // the judge quoted the rendered text, the artifact has Markdown
  assert.equal(checkEvidence('"It never calls a model on its own"', artifact).ok, true);
  assert.equal(checkEvidence('"See the protocol for the rules"', artifact).ok, true);
  // ellipsis: parts in order, the longest part long enough on its own
  assert.equal(checkEvidence('"requires Node 22.18 ... five commands"', artifact).ok, true);
  assert.equal(checkEvidence('"requires Node 22.18 … five commands"', artifact).ok, true);
  assert.equal(checkEvidence('"five commands ... requires Node 22.18"', artifact).ok, false);
  assert.equal(checkEvidence('"requires Node 22.18 ... six commands"', artifact).ok, false);
  assert.equal(checkEvidence('"Node ... model ... init"', artifact).ok, false);
});

test('decodeText: UTF-8, UTF-8 with a byte order mark, UTF-16LE and UTF-16BE (with and without a mark)', () => {
  const text = '{"reason": "Zażółć gęślą jaźń"}';
  const le = Buffer.from(text, 'utf16le');
  assert.equal(decodeText(Buffer.from(text, 'utf8')), text);
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])), text);
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), le])), text);
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(le).swap16()])), text);
  assert.equal(decodeText(le), text);
});
