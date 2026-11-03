// Is a judge's "evidence" really a quote from the artifact?

const PLACEHOLDERS = new Set(['', 'n/a', 'na', 'none', 'null', 'nil', 'tbd', 'todo', '-', '--', 'see above', 'see reason', 'as above', 'same', 'yes', 'no']);

/** A quote shorter than this proves nothing: single words appear in any text. */
export const MIN_QUOTE = 12;

/** Typographic quote marks as their ASCII counterparts. */
function asciiQuotes(text: string): string {
  return text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟«»]/g, '"');
}

/**
 * Collapse whitespace, quote marks and Markdown emphasis so a quote matches the artifact
 * even when the judge re-wrapped it or quoted the rendered text: `**never** calls` and
 * `[the docs](url)` read as "never calls" and "the docs".
 */
export function normalize(text: string): string {
  return asciiQuotes(text)
    .replace(/!?\[([^[\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Fragments the judge put in quotes or backticks, longest first. A single quote counts as a
 * quote mark only at a word boundary, so the apostrophes in "author's" or "isn't" do not
 * open or close a fragment.
 */
export function quotedFragments(evidence: string): string[] {
  const out: string[] = [];
  const re = /"([^"]+)"|`([^`]+)`|(?<![\p{L}\p{N}])'((?:[^']|(?<=[\p{L}\p{N}])'(?=[\p{L}\p{N}]))+)'(?![\p{L}\p{N}])/gu;
  let m: RegExpExecArray | null;
  const text = asciiQuotes(evidence);
  while ((m = re.exec(text)) !== null) out.push((m[1] ?? m[2] ?? m[3]).trim());
  return out.filter(Boolean).sort((x, y) => y.length - x.length);
}

/** A quote shortened with "..." or "…" (also "[...]"): its parts, in order. */
function ellipsisParts(normalized: string): string[] {
  return normalized
    .split(/\s*(?:\[\s*(?:\.{3}|…)\s*\]|\(\s*(?:\.{3}|…)\s*\)|\.{3,}|…)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Is the normalized quote in the normalized text? A quote with an ellipsis matches when its
 * parts appear in order and the longest part alone is long enough to be specific.
 */
function findQuote(quote: string, text: string): boolean {
  if (text.includes(quote)) return true;
  const parts = ellipsisParts(quote);
  if (parts.length < 2 || Math.max(...parts.map((p) => p.length)) < MIN_QUOTE) return false;
  let from = 0;
  for (const p of parts) {
    const at = text.indexOf(p, from);
    if (at === -1) return false;
    from = at + p.length;
  }
  return true;
}

export interface EvidenceCheck {
  ok: boolean;
  why: string;
}

/**
 * Evidence counts only when it quotes the artifact: a quoted fragment of at least
 * MIN_QUOTE characters that is found in the text (a fragment shortened with an ellipsis
 * counts when its parts appear in order). A line number alone, a placeholder,
 * an opinion, a quote from another file or a quote too short to be specific does not
 * count, so it cannot reopen a criterion that passed.
 */
export function checkEvidence(evidence: string | undefined, artifact: string): EvidenceCheck {
  const raw = (evidence ?? '').trim();
  if (PLACEHOLDERS.has(raw.toLowerCase())) return { ok: false, why: 'no evidence given' };

  const text = normalize(artifact);
  const fragments = quotedFragments(raw);
  const candidates = fragments.length ? fragments : [raw];
  let longEnough = 0;
  for (const f of candidates) {
    const n = normalize(f);
    if (n.length < MIN_QUOTE) continue;
    longEnough++;
    if (findQuote(n, text)) {
      // When the whole evidence is in the artifact, show all of it, not just the backticked fragment that matched first.
      const shown = fragments.length && text.includes(normalize(raw)) ? raw : f;
      const clipped = shown.length > 120 ? `${shown.slice(0, 60)} ... ${shown.slice(-55)}` : shown;
      return { ok: true, why: `quote found in the artifact: "${clipped}"` };
    }
  }
  if (longEnough === 0) return { ok: false, why: `no quote of at least ${MIN_QUOTE} characters; a line number or a single word is not evidence` };
  return { ok: false, why: fragments.length ? 'quoted text not found in the artifact' : 'evidence text not found in the artifact' };
}
