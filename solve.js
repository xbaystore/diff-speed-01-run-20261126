// A faster drop-in for makefun-diff 1.0.0: the same patch, byte for byte, computed with flat
// typed arrays instead of a linked list of path objects per search step.
//
// The rule matched exactly (the house baseline's header states it): a text is cut after every
// "\n" (a "\r" stays part of its line; a last line without one is a line too, and lines are equal
// only as whole code units, newline included). The longest common prefix of the lines is kept,
// then the longest common suffix of the rest. Between them Myers's greedy search runs from the
// first lines: for d = 0, 1, 2, ... and each diagonal k = x - y, the furthest point a path of d
// edits reaches on k extends the (d-1)-path on k-1 by a deletion or the one on k+1 by an
// insertion, whichever reaches further into the old text, the deletion on a tie; no move past
// either text's end is a candidate and no edge diagonal is pruned; from the chosen point the
// path follows every run of lines equal in both texts as far as it goes. The first path to reach
// both ends is the edit script. The patch prints a header line with the line counts, hunk count
// and deleted/inserted totals, then each hunk with up to 3 kept lines of context (two change
// runs at most 6 kept lines apart share a hunk), each run's deletions before its insertions, and
// a "%" line after any line that ends its text without a newline.
//
// Where the speed comes from: the two texts' lines are interned to small integers once, so every
// equality test in the search is an integer compare on Int32Arrays; the search keeps, per level
// d, one flat Int32Array of the furthest old position per diagonal (no path objects, no
// per-step allocation beyond the level's own row); and the winning path is recovered by walking
// the stored rows backwards, re-deriving each level's choice from the row before it by the same
// furthest-into-the-old-text rule. Nothing is cached between calls: each run interns afresh.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * A text's lines and their ids in one pass: each line with its "\n" (the last one without, when
 * the text does not end in one), and each distinct line one small integer in the id space the
 * map carries, so equal lines compare as ints everywhere in the search.
 */
function tokenize(text, ids) {
  const parts = text.split('\n');
  const lines = [];
  const lineIds = new Int32Array(parts.length);
  const last = parts.length - 1;
  let n = 0;
  for (let i = 0; i < last; i++) {
    const line = parts[i] + '\n';
    lines.push(line);
    let id = ids.get(line);
    if (id === undefined) { id = ids.size; ids.set(line, id); }
    lineIds[n++] = id;
  }
  if (parts[last] !== '') {
    lines.push(parts[last]);
    let id = ids.get(parts[last]);
    if (id === undefined) { id = ids.size; ids.set(parts[last], id); }
    lineIds[n++] = id;
  }
  return [lines, lineIds.subarray(0, n)];
}

/**
 * The edit runs of the middle slices A (old line ids) and B (new line ids): [{ kind, count }]
 * in order, by the header's search. One Int32Array row per level d, its diagonal k at index
 * k + d; a row entry is the furthest old position (last old line consumed, -1 for none) a
 * d-edit path reaches on that diagonal, or -2 where no path reaches it.
 */
function editRuns(A, B) {
  const n = A.length;
  const m = B.length;
  const rows = [];
  // Level 0: the path at diagonal 0, extended over its opening run of equal lines.
  let oldPos = -1;
  let newPos = -1;
  while (oldPos + 1 < n && newPos + 1 < m && A[oldPos + 1] === B[newPos + 1]) { oldPos++; newPos++; }
  let prev = new Int32Array(1);
  prev[0] = oldPos;
  rows.push(prev);
  let foundD = 0;
  let foundK = 0;
  if (oldPos + 1 < n || newPos + 1 < m) {
    let done = false;
    for (let d = 1; !done; d++) {
      const cur = new Int32Array(2 * d + 1);
      // The deletion candidate extends the (d-1)-path on diagonal k-1; the insertion candidate
      // the one on k+1. A candidate counts only when its path exists and the move stays inside
      // its text, exactly as the reference has it. The two edge diagonals have one candidate
      // each; the interior loop walks both rows by running index.
      { // k = -d: insertion only, from prev's diagonal -d+1 (its index 0)
        const v = prev[0];
        if (v !== -2 && v + d < m) {
          let x = v;
          let y = x + d;
          while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
          cur[0] = x;
          if (x + 1 >= n && y + 1 >= m) { foundD = d; foundK = -d; done = true; }
        } else cur[0] = -2;
      }
      for (let k = -d + 2, pi = 0, ci = 2; !done && k <= d - 2; k += 2, pi += 2, ci += 2) {
        const vDel = prev[pi];
        const vIns = prev[pi + 2];
        const delOk = vDel !== -2 && vDel + 1 < n;
        const insOk = vIns !== -2 && vIns - k < m;
        if (!delOk && !insOk) { cur[ci] = -2; continue; }
        let x = delOk && (!insOk || vDel + 1 >= vIns) ? vDel + 1 : vIns;
        let y = x - k;
        while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
        cur[ci] = x;
        if (x + 1 >= n && y + 1 >= m) { foundD = d; foundK = k; done = true; }
      }
      if (!done) { // k = d: deletion only, from prev's last diagonal
        const v = prev[2 * d - 2];
        if (v !== -2 && v + 1 < n) {
          let x = v + 1;
          let y = x - d;
          while (x + 1 < n && y + 1 < m && A[x + 1] === B[y + 1]) { x++; y++; }
          cur[2 * d] = x;
          if (x + 1 >= n && y + 1 >= m) { foundD = d; foundK = d; done = true; }
        } else cur[2 * d] = -2;
      }
      rows.push(cur);
      prev = cur;
    }
  }
  // Walk the stored rows backwards from the winning endpoint, re-deriving each level's choice
  // from the row before it by the same rule, and collect the segments in reverse.
  const rev = []; // flat [kind, count] pairs, last segment first
  let d = foundD;
  let k = foundK;
  let x = rows[d][k + d];
  while (d > 0) {
    const pv = rows[d - 1];
    let delOk = false;
    let insOk = false;
    let byDel = 0;
    let byIns = 0;
    let prevDel = 0;
    let prevIns = 0;
    if (k > -d) {
      const v = pv[k + d - 2];
      if (v !== -2 && v + 1 < n) { delOk = true; byDel = v + 1; prevDel = v; }
    }
    if (k < d) {
      const v = pv[k + d];
      if (v !== -2 && v - k < m) { insOk = true; byIns = v; prevIns = v; }
    }
    if (delOk && (!insOk || byDel >= byIns)) {
      const snake = x - prevDel - 1;
      if (snake > 0) rev.push(KEEP, snake);
      rev.push(DELETE, 1);
      x = prevDel;
      k -= 1;
    } else {
      const snake = x - prevIns;
      if (snake > 0) rev.push(KEEP, snake);
      rev.push(INSERT, 1);
      x = prevIns;
      k += 1;
    }
    d--;
  }
  if (x + 1 > 0) rev.push(KEEP, x + 1);
  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === kind) lastRun.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on its own line when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's patch of input.old into input.new (the header's rule). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  if (input.old === input.new) {
    const t = input.old;
    const count = t === '' ? 0 : t.split('\n').length - (t.endsWith('\n') ? 1 : 0);
    return `${FORMAT} old=${count} new=${count} hunks=0 deleted=0 inserted=0\n`;
  }
  const ids = new Map();
  const [a, ai] = tokenize(input.old, ids);
  const [b, bi] = tokenize(input.new, ids);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(ai.subarray(prefix, n - suffix), bi.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
