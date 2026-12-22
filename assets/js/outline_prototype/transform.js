// PROTOTYPE, throwaway. The same rules as transform.ex: moves a command over a
// change that was applied first. The browser needs them for what it has not sent
// yet, or sent but not heard back about, when somebody else's change arrives.
import { len } from "./rules.js";

const MOVES = ["indent", "outdent", "move_up", "move_down", "move"];

// over(x, change) → { ok: cmd } | { nothing: true } | { conflict: kind } | { refused: why }
export function over(x, { cmd: y, before: rows, after: later }) {
  if (x.type === "text") {
    if (y.type === "text" && y.id === x.id) {
      const r = opsOver(x.ops, y.ops);
      if (!r) return { conflict: "text" };
      return r.xs.length ? { ok: { ...x, ops: r.xs } } : { nothing: true };
    }
    if (y.type === "split" && y.id === x.id) return textOverSplit(x, y, rows);
    if (y.type === "merge") return { ok: followMerge(x, y, rows, shiftOps) };
    if (y.type === "delete" && subtree(rows, y.id).includes(x.id)) return { conflict: "deleted" };
    return { ok: x };
  }
  if (x.type === "split") {
    if (y.type === "text" && y.id === x.id) {
      const from = mapAll(x.from, y.ops, 1);
      const to = x.to === x.from ? from : Math.max(from, mapAll(x.to, y.ops, -1));
      return { ok: { ...x, from, to } };
    }
    if (y.type === "split" && y.id === x.id) return splitOverSplit(x, y, rows);
    if (y.type === "merge") return { ok: followMerge(x, y, rows, (c, by) => ({ ...c, from: c.from + by, to: c.to + by })) };
    if (y.type === "delete" && subtree(rows, y.id).includes(x.id)) return { refused: "gone" };
    return { ok: x };
  }
  if (x.type === "merge") {
    if (deleted(y, rows, x.upper) || deleted(y, rows, x.lower)) return { refused: "gone" };
    if (y.type === "merge" && y.upper === x.upper && y.lower === x.lower) return { nothing: true };
    return { ok: x };
  }
  if (MOVES.includes(x.type)) {
    if (deleted(y, rows, x.id)) return { refused: "gone" };
    if (y.type === x.type && y.id === x.id && y.parent === x.parent && y.prev === x.prev) return { nothing: true };
    if (MOVES.includes(y.type) && y.id === x.id) return { refused: "moved" };
    if (x.type === "move" && [x.parent, x.prev].some((t) => t && (deleted(y, rows, t) || (MOVES.includes(y.type) && y.id === t))))
      return { refused: "target" };
    return { ok: x };
  }
  if (x.type === "delete") {
    if (deleted(y, rows, x.id)) return { nothing: true };
    if (x.force) return { ok: x };
    if (touches(y, rows, later, x.id)) return { conflict: "changed" };
    return { ok: x };
  }
  if (x.type === "insert" && [x.parent, x.prev].some((t) => t && deleted(y, rows, t))) return { refused: "gone" };
  if (x.type === "links" && deleted(y, rows, x.id)) return { refused: "gone" };
  return { ok: x };
}

// The change, moved over a command of ours that this browser applied first.
export function pass(change, x) {
  const y = change.cmd;
  let moved = y;
  if (y.type === "text" && x.type === "text" && x.id === y.id) moved = opsOver(x.ops, y.ops) ? { ...y, ops: opsOver(x.ops, y.ops).ys } : y;
  else if (y.type === "text" || y.type === "split") moved = over(y, { cmd: x, before: change.before, after: change.after }).ok || y;
  return { ...change, cmd: moved };
}

// -- Text against text --

export function opsOver(xs, ys) {
  const done = [];
  for (let x of xs) {
    const out = [];
    for (const y of ys) {
      if (!x) { out.push(y); continue; }
      const p = pair(x, y);
      if (!p) return null;
      x = p[0];
      if (p[1]) out.push(p[1]);
    }
    if (x) done.push(x);
    ys = out;
  }
  return { xs: done, ys };
}

// [x over y, y over x]. At an insert at the same spot x stays in front.
export function pair(x, y) {
  if (x[0] === "replace" && y[0] === "replace") {
    const [, f, t, a] = x, [, f2, t2, b] = y;
    const dx = len(a) - (t - f), dy = len(b) - (t2 - f2);
    if (f === f2 && t === t2 && t > f && JSON.stringify(a) === JSON.stringify(b)) return [null, null];
    if (f === t && f2 === t2) return f <= f2 ? [x, shift(y, dx)] : [shift(x, dy), y];
    if (f === t && f <= f2) return [x, shift(y, dx)];
    if (f === t && f >= t2) return [shift(x, dy), y];
    if (f2 === t2 && f2 <= f) return [shift(x, dy), y];
    if (f2 === t2 && f2 >= t) return [x, shift(y, dx)];
    if (t <= f2) return [x, shift(y, dx)];
    if (t2 <= f) return [shift(x, dy), y];
    return null;
  }
  if (x[0] === "mark" && y[0] === "replace") {
    const f = map(x[1], y, 1), t = map(x[2], y, -1);
    return [t > f ? ["mark", f, t, x[3], x[4]] : null, y];
  }
  if (x[0] === "replace" && y[0] === "mark") {
    const f = map(y[1], x, 1), t = map(y[2], x, -1);
    return [x, t > f ? ["mark", f, t, y[3], y[4]] : null];
  }
  return [x, y];
}

// Where pos is after op. assoc -1 stays in front of text inserted at pos.
export function map(pos, op, assoc) {
  if (op[0] !== "replace") return pos;
  const [, f, t, b] = op, added = len(b);
  if (pos < f) return pos;
  if (pos > t) return pos + added - (t - f);
  if (f === t) return assoc < 0 ? pos : pos + added;
  if (pos === f) return f;
  if (pos === t) return f + added;
  return assoc < 0 ? f : f + added;
}
export const mapAll = (pos, ops, assoc) => ops.reduce((p, op) => map(p, op, assoc), pos);

const shift = (op, by) => (op[0] === "replace" ? ["replace", op[1] + by, op[2] + by, op[3]] : ["mark", op[1] + by, op[2] + by, op[3], op[4]]);
const shiftOps = (x, by) => ({ ...x, ops: x.ops.map((op) => shift(op, by)) });

// -- Text against structure --

function textOverSplit(x, y, rows) {
  const size = len(row(rows, y.id).runs);
  const r = opsOver(x.ops, y.to > y.from ? [["replace", y.from, y.to, []]] : []);
  if (!r) return { conflict: "text" };
  if (!r.xs.length) return { nothing: true };
  if (y.from === 0 && size - (y.to - y.from) > 0) return { ok: { ...x, ops: r.xs } };
  const sides = new Set(r.xs.map((op) => (op[2] <= y.from ? "first" : op[1] >= y.from ? "second" : "both")));
  if (sides.size === 1 && sides.has("first")) return { ok: { ...x, ops: r.xs } };
  if (sides.size === 1 && sides.has("second")) return { ok: { ...x, id: y.new_id, ops: r.xs.map((op) => shift(op, -y.from)) } };
  return { conflict: "text" };
}

function followMerge(x, y, rows, move) {
  const up = row(rows, y.upper);
  if (x.id === y.lower && survivor(rows, y.upper, y.lower) === y.upper) return move({ ...x, id: y.upper }, len(up.runs));
  if (x.id === y.upper && survivor(rows, y.upper, y.lower) === y.lower) return { ...x, id: y.lower };
  return x;
}

export function survivor(rows, upper, lower) {
  const up = row(rows, upper), low = row(rows, lower);
  return up && low && !up.runs.length && low.runs.length && low.level <= up.level ? lower : upper;
}

function splitOverSplit(x, y, rows) {
  const size = len(row(rows, y.id).runs);
  if (y.from === 0 && size - (y.to - y.from) > 0) return { ok: { ...x, from: Math.max(x.from - y.to, 0), to: Math.max(x.to - y.to, 0) } };
  if (x.from >= y.to) return { ok: { ...x, id: y.new_id, from: x.from - y.to, to: x.to - y.to } };
  if (x.to <= y.from) return { ok: x };
  return { refused: "changed" };
}

// -- Structure --

function touches(y, before, later, id) {
  const below = subtree(before, id), now = subtree(later || [], id);
  if (now.some((k) => !below.includes(k))) return true;
  return y.type !== "move" && [y.id, y.upper, y.lower].some((k) => k && below.includes(k));
}

const deleted = (y, rows, id) => y.type === "delete" && subtree(rows, y.id).includes(id);

export function subtree(rows, id) {
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) return [];
  let j = i + 1;
  while (j < rows.length && rows[j].level > rows[i].level) j++;
  return rows.slice(i, j).map((r) => r.id);
}

const row = (rows, id) => rows.find((r) => r.id === id);
