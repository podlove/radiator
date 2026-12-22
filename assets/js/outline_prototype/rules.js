// PROTOTYPE, throwaway. The same rules as tree.ex, for variants that do not wait
// for the server. Rows are in screen order: {id, level, runs: [[text, marks]]}.

export const text = (runs) => runs.map(([t]) => t).join("");
export const len = (runs) => runs.reduce((n, [t]) => n + t.length, 0);
const same = (a, b) => a.length === b.length && a.every((m, i) => m === b[i]);
const isLink = (m) => m.startsWith("link:");

export function normalize(runs) {
  const out = [];
  for (const [t, marks] of runs) {
    if (!t) continue;
    const last = out[out.length - 1];
    if (last && same(last[1], marks)) last[0] += t;
    else out.push([t, marks]);
  }
  return out;
}

export function slice(runs, from, to = Infinity) {
  let start = 0;
  const out = [];
  for (const [t, marks] of runs) {
    const part = t.slice(Math.max(from - start, 0), Math.max(to - start, 0));
    if (part) out.push([part, marks]);
    start += t.length;
  }
  return out;
}

export const replace = (runs, from, to, add) =>
  normalize([...slice(runs, 0, from), ...add, ...slice(runs, to)]);

export function applyOp(runs, [kind, from, to, arg, on]) {
  if (kind === "replace") return replace(runs, from, to, arg);
  const middle = slice(runs, from, to).map(([t, marks]) => {
    const rest = marks.filter((m) => m !== arg && !(isLink(arg) && isLink(m)));
    return [t, on ? [...rest, arg].sort() : rest];
  });
  return replace(runs, from, to, middle);
}

// Somebody else inserted n units at q of the same node before these ops.
export function rebase(ops, q, n) {
  const out = [];
  for (const [kind, from, to, arg, on] of ops) {
    if (kind === "mark") {
      out.push([kind, q <= from ? from + n : from, q < to ? to + n : to, arg, on]);
      continue;
    }
    const added = len(arg);
    if (q <= from) out.push([kind, from + n, to + n, arg]);
    else if (q >= to) {
      out.push([kind, from, to, arg]);
      q += added - (to - from);
    } else {
      out.push([kind, from, q, arg], [kind, from + added + n, from + added + n + to - q, []]);
      q = from + added;
    }
  }
  return [out, q];
}

export const find = (rows, id) => rows.findIndex((r) => r.id === id);
export function end(rows, i) {
  let j = i + 1;
  while (j < rows.length && rows[j].level > rows[i].level) j++;
  return j;
}
export const kids = (rows, i) => end(rows, i) - i - 1;
export function parentIndex(rows, i) {
  let j = i - 1;
  while (j >= 0 && rows[j].level >= rows[i].level) j--;
  return j;
}
function prevSibling(rows, i) {
  for (let j = i - 1; j >= 0 && rows[j].level >= rows[i].level; j--)
    if (rows[j].level === rows[i].level) return j;
  return -1;
}
const shift = (rows, by) => rows.map((r) => ({ ...r, level: r.level + by }));
const splice = (rows, i, n, ...add) => {
  const copy = rows.slice();
  copy.splice(i, n, ...add);
  return copy;
};
const NOTHING = { nothing: true };
const gone = { error: "Diesen Node gibt es nicht mehr." };

function place(rows, parent, prev) {
  if (!parent && !prev) return [0, 0];
  const i = find(rows, prev || parent);
  if (i < 0) return null;
  return prev ? [end(rows, i), rows[i].level] : [i + 1, rows[i].level + 1];
}

// Which of the two nodes survives a merge, and where the cursor goes.
export function survivor(rows, upper, lower) {
  const u = rows[find(rows, upper)], l = rows[find(rows, lower)];
  const lowerWins = !u.runs.length && l.runs.length && l.level <= u.level;
  return { id: lowerWins ? lower : upper, pos: len(u.runs) };
}

export function apply(rows, cmd) {
  if (cmd.type === "insert") {
    const at = place(rows, cmd.parent, cmd.prev);
    return at ? { rows: splice(rows, at[0], 0, { id: cmd.id, level: at[1], runs: normalize(cmd.runs) }) } : gone;
  }
  if (cmd.type === "merge") {
    const u = find(rows, cmd.upper), l = find(rows, cmd.lower);
    if (u < 0 || l < 0) return gone;
    if (l !== u + 1) return { error: "Dazwischen steht inzwischen ein anderer Node." };
    if (survivor(rows, cmd.upper, cmd.lower).id === cmd.lower) return { rows: splice(rows, u, 1) };
    const below = shift(rows.slice(l + 1, end(rows, l)), rows[u].level - rows[l].level);
    const merged = { ...rows[u], runs: normalize([...rows[u].runs, ...rows[l].runs]) };
    return { rows: splice(rows, u, below.length + 2, merged, ...below) };
  }

  const i = find(rows, cmd.id);
  if (i < 0) return gone;
  const row = rows[i], stop = end(rows, i);

  switch (cmd.type) {
    case "text":
      return { rows: splice(rows, i, 1, { ...row, runs: cmd.ops.reduce(applyOp, row.runs) }) };
    case "split": {
      const rest = replace(row.runs, cmd.from, cmd.to, []);
      if (cmd.from === 0 && rest.length)
        return { rows: splice(rows, i, 1, { id: cmd.new_id, level: row.level, runs: [] }, { ...row, runs: rest }) };
      const level = !cmd.folded && stop > i + 1 ? row.level + 1 : row.level;
      const left = splice(rows, i, 1, { ...row, runs: slice(rest, 0, cmd.from) });
      return { rows: splice(left, cmd.folded ? stop : i + 1, 0, { id: cmd.new_id, level, runs: slice(rest, cmd.from) }) };
    }
    case "indent":
      if (i === 0 || rows[i - 1].level < row.level) return NOTHING;
      return { rows: splice(rows, i, stop - i, ...shift(rows.slice(i, stop), 1)) };
    case "outdent":
      if (row.level === 0) return NOTHING;
      return { rows: splice(rows, i, stop - i, ...shift(rows.slice(i, stop), -1)) };
    case "move_up": {
      const p = prevSibling(rows, i);
      return p < 0 ? NOTHING : { rows: splice(rows, p, stop - p, ...rows.slice(i, stop), ...rows.slice(p, i)) };
    }
    case "move_down": {
      if (stop >= rows.length || rows[stop].level !== row.level) return NOTHING;
      const next = end(rows, stop);
      return { rows: splice(rows, i, next - i, ...rows.slice(stop, next), ...rows.slice(i, stop)) };
    }
    case "move": {
      const rest = splice(rows, i, stop - i);
      const at = place(rest, cmd.parent, cmd.prev);
      if (!at) return gone;
      const result = splice(rest, at[0], 0, ...shift(rows.slice(i, stop), at[1] - row.level));
      const unchanged = result.every((r, k) => r.id === rows[k].id && r.level === rows[k].level);
      return unchanged ? NOTHING : { rows: result };
    }
    case "delete":
      return { rows: splice(rows, i, stop - i) };
    case "links": {
      const fill = !row.runs.length;
      const list = fill ? splice(rows, i, 1, { ...row, runs: [[cmd.links[0].url, []]] }) : rows;
      const level = !cmd.folded && stop > i + 1 ? row.level + 1 : row.level;
      const add = cmd.links.slice(fill ? 1 : 0).map(({ id, url }) => ({ id, level, runs: [[url, []]] }));
      return { rows: splice(list, cmd.folded ? stop : i + 1, 0, ...add) };
    }
  }
}

// -- What a key means, the same in all variants --

export function hiddenIds(rows, folds) {
  const hidden = new Set();
  rows.forEach((row, i) => {
    if (folds.has(row.id)) for (let j = i + 1; j < end(rows, i); j++) hidden.add(rows[j].id);
  });
  return hidden;
}

export function decide(key, { rows, folds, id, from, to }) {
  const i = find(rows, id);
  if (i < 0) return null;
  const size = len(rows[i].runs), caret = from === to;
  const folded = folds.has(id) && kids(rows, i) > 0;

  switch (key) {
    case "split":
      return { cmd: { type: "split", id, new_id: crypto.randomUUID(), from, to, folded } };
    case "merge_prev": {
      if (!caret || from !== 0) return null;
      if (i === 0) return { handled: true };
      // The line above may be folded, or hidden below something folded.
      const hidden = hiddenIds(rows, folds);
      let above = i - 1;
      while (hidden.has(rows[above].id)) above--;
      if (above !== i - 1) return { unfold: rows[above].id };
      return { cmd: { type: "merge", upper: rows[i - 1].id, lower: id } };
    }
    case "merge_next":
      if (!caret || from !== size) return null;
      if (i === rows.length - 1) return { handled: true };
      if (folded) return { unfold: id };
      return { cmd: { type: "merge", upper: id, lower: rows[i + 1].id } };
    default:
      return { cmd: { type: key, id } };
  }
}

export function focusAfter(cmd, rows, now) {
  if (cmd.type === "split") {
    const rest = len(rows[find(rows, cmd.id)].runs) - (cmd.to - cmd.from);
    return { id: cmd.from === 0 && rest > 0 ? cmd.id : cmd.new_id, pos: 0 };
  }
  if (cmd.type === "merge") return survivor(rows, cmd.upper, cmd.lower);
  if (cmd.type === "delete") {
    const i = find(rows, cmd.id), next = rows[i - 1] || rows[end(rows, i)];
    return next && { id: next.id, pos: i > 0 ? len(next.runs) : 0 };
  }
  if (cmd.type === "links") {
    const last = cmd.links[cmd.links.length - 1];
    const fill = !rows[find(rows, cmd.id)].runs.length && cmd.links.length === 1;
    return { id: fill ? cmd.id : last.id, pos: last.url.length };
  }
  return now;
}
