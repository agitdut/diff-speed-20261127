// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// It returns, for one case's input { old, new }, exactly the patch
// makefun-diff 1.0.0 returns: the common prefix of lines is kept, then the
// common suffix of the lines left; between them Myers's greedy search runs
// from the first lines, keeping on each diagonal the path reaching furthest
// into the old text and, when a deletion and an insertion reach the same
// point, the deletion's, never moving past either text's end, pruning no edge
// diagonal, and following every run of lines equal in both as far as it goes;
// the first path to reach both ends is the script. The patch then lists the
// change runs with up to 3 kept lines before and after each, two runs at most
// 6 kept lines apart sharing a hunk, deletions before insertions inside a run,
// and a "%" line after a line that ends its text with no newline.
//
// The speed comes from running that same search without the reference's
// per-step object allocation: lines are interned to small integers once, the
// furthest reach per diagonal lives in Int32Arrays, the path is rebuilt
// afterwards by walking the saved per-depth rows back down with the same
// tie-break, and the patch is rendered from the rebuilt runs. No step of the
// search is skipped, reordered or approximated, so the answer is identical.
//
// Lines are compared as integers, but only after interning: two lines share
// an id exactly when they are the same code units, newline or its absence
// included, which is the reference's notion of line equality.

const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * A text's lines, each keeping its "\n" (the last one without, when the text
 * does not end in one), with each line's interned id beside it. The empty
 * text has no lines; "\n" has one, an empty line.
 */
function tokenize(text, intern) {
  const lines = [];
  const ids = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) break;
    const line = text.slice(start, nl + 1);
    lines.push(line);
    ids.push(intern(line));
    start = nl + 1;
  }
  if (start < text.length) {
    const line = text.slice(start);
    lines.push(line);
    ids.push(intern(line));
  }
  return { lines, ids };
}

/**
 * The runs of the edit script of id slice `a` into id slice `b`:
 * [{ kind, count }], in order, kinds '=' kept, '-' deleted, '+' inserted.
 *
 * The search is Myers's greedy search with make.fun's tie-break, run over
 * integer ids. Positions are counts of lines consumed: X old lines and
 * Y new lines, on diagonal k = X - Y. rows[d] holds, per diagonal k from -d
 * to d in steps of 2 at index (k + d) / 2, the furthest X a path of d edits
 * reaches after following its run of equal lines; UNDEF where no path
 * reached. The first (d, k) whose furthest point consumed both slices ends
 * the search, exactly as the reference returns the first path to reach both
 * ends. The runs are then rebuilt by walking the saved rows back down: at
 * each depth the predecessor is recomputed from the row below with the same
 * validity checks and the same tie-break, the snake after the edit is
 * unwound into kept lines, and the edit itself is one deleted or inserted
 * line. Reversing that walk gives the script in order.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  // Rows hold X (old lines consumed, 0 to n). When n fits in 16 bits the
  // rows are Uint16Arrays with 65535 as UNDEF, halving the snapshot memory
  // the backtrack keeps (about D^2/2 entries) and its fill cost; otherwise
  // Int32Arrays with -1. X never reaches the sentinel either way.
  const Row = n <= 65534 ? Uint16Array : Int32Array;
  const UNDEF = n <= 65534 ? 65535 : -1;
  const rows = [];

  // d = 0: the snake from (0, 0), following equal lines as far as they go.
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  const row0 = new Row(1);
  row0[0] = x;
  rows.push(row0);
  if (x >= n && y >= m) return x > 0 ? [{ kind: KEEP, count: x }] : [];

  let D = 0;
  let K = 0;
  let found = false;
  for (let d = 1; d <= n + m && !found; d++) {
    const row = new Row(d + 1);
    row.fill(UNDEF);
    const prev = rows[d - 1];
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      // A deletion comes from diagonal k - 1, index j - 1 of the row below:
      // it consumes one more old line, so it needs one left to consume.
      // (Candidates are plain numbers here, -1 for none: a valid X is never
      // negative, while the row's own UNDEF marker, 65535 in a Uint16 row,
      // would outrank every valid X and must never reach this comparison.)
      let xDel = -1;
      if (j > 0) {
        const xp = prev[j - 1];
        if (xp !== UNDEF && xp < n) xDel = xp + 1;
      }
      // An insertion comes from diagonal k + 1, index j of the row below:
      // it consumes one more new line, so it needs one left to consume.
      let xIns = -1;
      if (j < d) {
        const xp = prev[j];
        if (xp !== UNDEF && xp - (k + 1) < m) xIns = xp;
      }
      if (xDel === -1 && xIns === -1) continue;
      // The tie-break: the deletion wins when both reach the same point.
      let xx = xDel >= xIns ? xDel : xIns;
      let yy = xx - k;
      // Follow every run of lines equal in both as far as it goes.
      while (xx < n && yy < m && a[xx] === b[yy]) {
        xx++;
        yy++;
      }
      row[j] = xx;
      if (xx >= n && yy >= m) {
        D = d;
        K = k;
        found = true;
        break;
      }
    }
    rows.push(row);
  }
  if (!found) throw new Error('diff-speed: the search ended without reaching both ends');

  // Walk the saved rows back down, undoing one edit per depth.
  const ops = [];
  let cx = n;
  let ck = K;
  for (let d = D; d >= 1; d--) {
    const prev = rows[d - 1];
    const j = (ck + d) >> 1;
    let xDel = -1;
    if (j > 0) {
      const xp = prev[j - 1];
      if (xp !== UNDEF && xp < n) xDel = xp + 1;
    }
    let xIns = -1;
    if (j < d) {
      const xp = prev[j];
      if (xp !== UNDEF && xp - (ck + 1) < m) xIns = xp;
    }
    if (xDel >= xIns) {
      // A deletion: the snake after it kept cx - xDel lines, then one old line went.
      const xPrev = prev[j - 1];
      for (let t = xDel; t < cx; t++) ops.push(KEEP);
      ops.push(DELETE);
      cx = xPrev;
      ck = ck - 1;
    } else {
      // An insertion: the snake after it kept cx - xIns lines, then one new line came in.
      const xPrev = prev[j];
      for (let t = xIns; t < cx; t++) ops.push(KEEP);
      ops.push(INSERT);
      cx = xPrev;
      ck = ck + 1;
    }
  }
  // The d = 0 snake, from (0, 0) to the furthest point of the first row.
  for (let t = 0; t < cx; t++) ops.push(KEEP);
  ops.reverse();

  // Merge consecutive lines of one kind into runs.
  const runs = [];
  for (const kind of ops) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count++;
    else runs.push({ kind, count: 1 });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input: the patch of { old, new }, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  const interned = new Map();
  const intern = (line) => {
    let id = interned.get(line);
    if (id === undefined) {
      id = interned.size;
      interned.set(line, id);
    }
    return id;
  };
  const ta = tokenize(input.old, intern);
  const tb = tokenize(input.new, intern);
  const a = ta.lines;
  const b = tb.lines;
  const ai = ta.ids;
  const bi = tb.ids;
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(ai.slice(prefix, n - suffix), bi.slice(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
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

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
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
