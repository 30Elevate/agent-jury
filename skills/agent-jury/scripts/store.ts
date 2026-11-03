import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { STATE_VERSION } from './types.ts';
import type { FinalVerdict, JudgeId, JudgeVerdict, MergeResult, RunState } from './types.ts';

export const DIR_NAME = '.agent-jury';

const RUN_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
/** Names Windows reserves for devices; a folder with one of them breaks on older systems. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function assertRunName(name: string): void {
  if (!RUN_NAME.test(name) || name.includes('..')) throw new Error(`Run name "${name}" must be letters, digits, ".", "_" or "-" (max 64).`);
  if (RESERVED.test(name)) throw new Error(`Run name "${name}" is reserved on Windows. Pick another name.`);
}

export function runDir(base: string, run: string): string {
  assertRunName(run);
  return join(resolve(base), DIR_NAME, run);
}

function roundDir(base: string, run: string, round: number): string {
  return join(runDir(base, run), `round-${round}`);
}

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readText(path)) as T;
  } catch (err) {
    throw new Error(`${path} is not valid JSON (${(err as Error).message}). The run folder is damaged; start a new run.`);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Write to a temporary file, then rename: a crash never leaves a half-written file behind. */
function writeAtomic(path: string, text: string): void {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, path);
}

function writeJson(path: string, value: unknown): void {
  writeAtomic(path, JSON.stringify(value, null, 2) + '\n');
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function statePath(base: string, run: string): string {
  return join(runDir(base, run), 'state.json');
}

export function runExists(base: string, run: string): boolean {
  return existsSync(statePath(base, run));
}

export function loadState(base: string, run: string): RunState {
  const p = statePath(base, run);
  if (!existsSync(p)) throw new Error(`No run "${run}" in ${join(resolve(base), DIR_NAME)}. Create it with: init ${run} --rubric <file> --artifact <file>`);
  const state = readJson<Partial<RunState>>(p);
  if (!isRecord(state)) throw new Error(`${p} is not a run state. The run folder is damaged; start a new run.`);
  if (state.version !== STATE_VERSION) {
    throw new Error(`${p} has state version ${String(state.version)}; this CLI reads version ${STATE_VERSION}. Start a new run.`);
  }
  for (const field of ['name', 'rubric', 'artifactPath', 'maxRounds', 'round', 'rounds'] as const) {
    if (state[field] === undefined) throw new Error(`${p} is missing "${field}". Start a new run.`);
  }
  return state as RunState;
}

export function saveState(base: string, state: RunState): void {
  writeJson(statePath(base, state.name), state);
}

export function judgePath(base: string, run: string, round: number, judge: JudgeId, raw = false): string {
  return join(roundDir(base, run, round), `judge-${judge}${raw ? '.raw' : ''}.json`);
}

export function saveJudge(base: string, run: string, round: number, judge: JudgeId, raw: unknown, adjusted: JudgeVerdict): void {
  writeJson(judgePath(base, run, round, judge, true), raw);
  writeJson(judgePath(base, run, round, judge), adjusted);
}

/** Remove a recorded judge (used when judge A is re-recorded after judge B: B's verdict is stale). */
export function removeJudge(base: string, run: string, round: number, judge: JudgeId): boolean {
  let removed = false;
  for (const raw of [false, true]) {
    const p = judgePath(base, run, round, judge, raw);
    if (existsSync(p)) {
      rmSync(p);
      removed = true;
    }
  }
  return removed;
}

export function loadJudge(base: string, run: string, round: number, judge: JudgeId): JudgeVerdict | undefined {
  const p = judgePath(base, run, round, judge);
  if (!existsSync(p)) return undefined;
  const v = readJson<JudgeVerdict>(p);
  if (!isRecord(v) || !Array.isArray(v.criteria) || !Array.isArray(v.optional) || (v.verdict !== 'PASS' && v.verdict !== 'NEEDS_WORK')) {
    throw new Error(`${p} is not a judge verdict written by this CLI. Record judge ${judge} again, or start a new run.`);
  }
  return v;
}

export function mergePath(base: string, run: string, round: number): string {
  return join(roundDir(base, run, round), 'merge.json');
}

export function saveMerge(base: string, run: string, result: MergeResult): void {
  writeJson(mergePath(base, run, result.round), result);
}

export function loadMerge(base: string, run: string, round: number): MergeResult | undefined {
  const p = mergePath(base, run, round);
  if (!existsSync(p)) return undefined;
  const m = readJson<MergeResult>(p);
  if (!isRecord(m) || !Array.isArray(m.criteria)) throw new Error(`${p} is not a merge result written by this CLI. The run folder is damaged; start a new run.`);
  return m;
}

export function saveFinal(base: string, run: string, value: FinalVerdict): void {
  writeJson(join(runDir(base, run), 'verdict.json'), value);
}

/** The copy of the artifact that `prompt` gave a judge; `record` checks the evidence against it. */
export function snapshotPath(base: string, run: string, round: number, judge: JudgeId): string {
  return join(roundDir(base, run, round), `artifact-${judge}.txt`);
}

export function saveSnapshot(base: string, run: string, round: number, judge: JudgeId, text: string): void {
  writeAtomic(snapshotPath(base, run, round, judge), text);
}

export function loadSnapshot(base: string, run: string, round: number, judge: JudgeId): string | undefined {
  const p = snapshotPath(base, run, round, judge);
  return existsSync(p) ? readText(p) : undefined;
}

/**
 * Bytes to text: UTF-8 (with or without a byte order mark) or UTF-16. Windows PowerShell 5.1
 * writes UTF-16 with a byte order mark when you redirect output with ">", so a saved judge
 * reply or rubric can arrive that way.
 */
export function decodeText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1)));
    return swapped.swap16().toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString('utf8');
  // No byte order mark: UTF-16LE text that is mostly ASCII has a zero in every other byte.
  const sample = buf.subarray(0, Math.min(buf.length, 512) & ~1);
  if (sample.length >= 4) {
    let oddZeros = 0;
    for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) oddZeros++;
    if (oddZeros >= (sample.length / 2) * 0.6) return buf.subarray(0, buf.length & ~1).toString('utf16le');
  }
  return buf.toString('utf8');
}

export function readText(path: string): string {
  return decodeText(readFileSync(path));
}
