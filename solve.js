// Fast drop-in for makefun-diff 1.0.0.
//
// Returns exactly makefun-diff's patch for every input, but computes it with
// a tight Myers search over interned line ids: one Int32Array V-row per edit
// depth, no per-step object allocation, and a V-trace backtrack that replays
// the forward greedy's own choice (deletion wins a tie) at every depth.
//
// The rules it reproduces, exactly as makefun-diff states them:
//  - lines are cut after every '\n'; a last line without one is a line too;
//  - the longest common prefix is kept, then the longest common suffix;
//  - between them Myers's greedy search runs, diagonal by diagonal, keeping
//    on each diagonal the path furthest into the old text, the deletion when
//    both reach the same point, never moving past either text's end;
//  - the patch lists deletions before insertions in each change run, shows
//    up to 3 kept lines before and after a run, and merges runs at most 6
//    kept lines apart into one hunk; a line without a trailing newline is
//    written with one and followed by a '%' line.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's lines, each with its '\n' (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = new Array(parts.length);
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
}

/** A line as the patch writes it: its op, the line, a newline, and '%' on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/**
 * The edit runs of the middle slices ai[a0 .. a0+N), bi[b0 .. b0+M), as
 * [{kind, count}] in order. ai/bi hold interned line ids, so equality is an
 * integer compare. Runs alternate between KEEP and one edit kind; consecutive
 * same-kind runs are merged.
 */
function myersRuns(ai, bi, a0, b0, N, M) {
  // --- forward greedy search, one V-row per depth, kept for the backtrack.
  // trace[d] is an Int32Array of length 2d+1; trace[d][k+d] is the old lines
  // consumed on diagonal k after d edits and its snake, or -1 for no path.
  const trace = [];
  let prev = new Int32Array(1);
  let x = 0;
  while (ai[a0 + x] === bi[b0 + x]) x++;
  prev[0] = x;
  trace.push(prev);
  if (x >= N && x >= M) return [];
  let D = -1;
  for (let d = 1; d <= N + M; d++) {
    const cur = new Int32Array(2 * d + 1);
    let done = false;
    let k = -d;
    for (let j = 0; j <= 2 * d; j += 2, k += 2) {
      const vd = j >= 2 ? prev[j - 2] : -1; // furthest old consumed on k-1 at d-1
      const vu = j <= 2 * d - 2 ? prev[j] : -1; // furthest old consumed on k+1 at d-1
      // A move past the end of either text is no candidate (-2); the
      // deletion wins when it reaches at least as far into the old text.
      const byDel = vd >= 0 && vd < N ? vd : -2;
      const byIns = vu >= 0 && vu - 1 - k < M ? vu - 1 : -2;
      if (byDel === -2 && byIns === -2) {
        cur[j] = -1;
        continue;
      }
      let xx = byDel >= byIns ? vd + 1 : vu;
      let y = xx - k;
      while (ai[a0 + xx] === bi[b0 + y]) {
        xx++;
        y++;
      }
      cur[j] = xx;
      if (xx >= N && y >= M) {
        D = d;
        done = true;
        break;
      }
    }
    if (done) break;
    trace.push(cur);
    prev = cur;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // --- backtrack from (N, M) at depth D. At each depth the edit is the one
  // the forward search chose on that diagonal, recomputed from trace[d-1]
  // with the same candidacy and tie-break; the kept run before it is the
  // snake from the post-edit point to the current point.
  let cx = N;
  let cy = M;
  const rev = [];
  for (let d = D; d >= 1; d--) {
    const pv = trace[d - 1];
    const off = d - 1;
    const k = cx - cy;
    const vd = k - 1 >= -off && k - 1 <= off ? pv[k - 1 + off] : -1;
    const vu = k + 1 >= -off && k + 1 <= off ? pv[k + 1 + off] : -1;
    const canDel = vd >= 0 && vd < N;
    const canIns = vu >= 0 && vu - 1 - k < M;
    const byDel = canDel ? vd : -2;
    const byIns = canIns ? vu - 1 : -2;
    if (byDel >= byIns) {
      const keep = cx - (vd + 1);
      if (keep < 0) throw new Error('makefun-diff: backtrack mismatch');
      if (keep > 0) rev.push({ kind: KEEP, count: keep });
      rev.push({ kind: DELETE, count: 1 });
      cx = vd;
      cy = vd - (k - 1);
    } else {
      const keep = cx - vu;
      if (keep < 0) throw new Error('makefun-diff: backtrack mismatch');
      if (keep > 0) rev.push({ kind: KEEP, count: keep });
      rev.push({ kind: INSERT, count: 1 });
      cx = vu;
      cy = vu - (k + 1);
    }
  }
  if (cx > 0) rev.push({ kind: KEEP, count: cx });

  // Reverse into forward order, merging consecutive runs of one kind (two
  // edits of one kind with no kept line between them are one run).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line once, so the search compares small integers.
  // Each array carries one extra cell past its middle, holding a sentinel
  // (-1 on the old side, -2 on the new) that no line id ever equals, so a
  // snake stops at the middle's end without a bounds check. The sentinels
  // are written only after the prefix/suffix scans below have finished.
  const ids = new Map();
  let nextId = 0;
  const ai = new Int32Array(n + 1);
  const bi = new Int32Array(m + 1);
  for (let i = 0; i < n; i++) {
    let id = ids.get(a[i]);
    if (id === undefined) {
      id = nextId++;
      ids.set(a[i], id);
    }
    ai[i] = id;
  }
  for (let i = 0; i < m; i++) {
    let id = ids.get(b[i]);
    if (id === undefined) {
      id = nextId++;
      ids.set(b[i], id);
    }
    bi[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;

  // Sentinels at the middle's ends (see above): the search never reads past
  // them, and the patch builder below reads the string arrays, not these.
  ai[prefix + N] = -1;
  bi[prefix + M] = -2;

  let runs;
  if (N === 0 && M === 0) {
    runs = [];
  } else if (N === 0) {
    runs = [{ kind: INSERT, count: M }];
  } else if (M === 0) {
    runs = [{ kind: DELETE, count: N }];
  } else if (!sharesLine(ai, bi, prefix, N, prefix, M)) {
    // No line of the middle appears in both texts: every line is deleted
    // and every line inserted, and the patch groups them into one change
    // run either way, so the order Myers picks between them is immaterial.
    runs = [
      { kind: DELETE, count: N },
      { kind: INSERT, count: M },
    ];
  } else {
    runs = myersRuns(ai, bi, prefix, prefix, N, M);
  }

  const all = [];
  if (prefix > 0) all.push({ kind: KEEP, count: prefix });
  for (const r of runs) {
    const last = all[all.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else all.push({ kind: r.kind, count: r.count });
  }
  if (suffix > 0) {
    const last = all[all.length - 1];
    if (last !== undefined && last.kind === KEEP) last.count += suffix;
    else all.push({ kind: KEEP, count: suffix });
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of all) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at]));
  }
  return out.join('');
}

/** True when some line id of ai[a0 .. a0+N) also appears in bi[b0 .. b0+M). */
function sharesLine(ai, bi, a0, N, b0, M) {
  const seen = new Set();
  for (let i = 0; i < N; i++) seen.add(ai[a0 + i]);
  for (let j = 0; j < M; j++) {
    if (seen.has(bi[b0 + j])) return true;
  }
  return false;
}
