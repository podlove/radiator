// PROTOTYPE, throwaway. The way of a command, now with other people: collect
// typing, send one command at a time, wait for the answer, and move everything
// that is not confirmed yet over the changes of the others.
import * as R from "./rules.js";
import * as X from "./transform.js";
import { settings, change as changeSettings, log, status } from "./settings.js";

// How long typing is collected: [pause, at the latest], in ms.
const TIMING = { key: [0, 0], pause: [400, 1000], leave: [Infinity, Infinity] };
const MOVES = ["indent", "outdent", "move_up", "move_down", "move"];

export class Core {
  constructor({ hook, rows, number, me, people, ghost }) {
    Object.assign(this, { hook, number, me, ghost, busy: false });
    this.base = rows; // what the server has, as of this.number
    this.rows = rows; // what this browser shows: base plus everything not confirmed
    this.queue = [];
    this.inflight = this.batch = null;
    this.held = [];
    this.waiting = [];
    this.people = people;
    this.online = settings.online;
    this.foldKey = `outline-prototype-folds-${hook.el.dataset.episode}`;
    this.folds = new Set(JSON.parse(localStorage.getItem(this.foldKey) || "[]"));
    this.onSettings = () => this.settingsChanged();
    this.onUnload = (e) => {
      if (!this.pending().length) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("outline:settings", this.onSettings);
    window.addEventListener("beforeunload", this.onUnload);
  }

  destroy() {
    clearTimeout(this.timer);
    this.closeBatch();
    this.pump();
    window.removeEventListener("outline:settings", this.onSettings);
    window.removeEventListener("beforeunload", this.onUnload);
  }

  pending() { return [this.inflight, ...this.queue, this.batch].filter(Boolean); }

  // -- Folding: only here, the server knows nothing about it --

  setFold(id, folded) {
    folded ? this.folds.add(id) : this.folds.delete(id);
    localStorage.setItem(this.foldKey, JSON.stringify([...this.folds]));
    this.view.refresh();
  }

  toggleFold(id) { this.setFold(id, !this.folds.has(id)); }

  reveal(id) {
    const rows = this.rows;
    for (let i = R.parentIndex(rows, R.find(rows, id)); i >= 0; i = R.parentIndex(rows, i))
      if (this.folds.has(rows[i].id)) this.setFold(rows[i].id, false);
  }

  // -- Typing --

  type(id, op) {
    if (!this.rows.length) {
      const cmd = { type: "insert", id, parent: null, prev: null, runs: op[3] };
      this.rows = R.apply([], cmd).rows;
      this.queue.push({ cmd, before: { id, pos: 0 } });
      return this.pump();
    }
    this.rows = R.apply(this.rows, { type: "text", id, ops: [op] }).rows ?? this.rows;
    if (this.batch && this.batch.cmd.id !== id) this.closeBatch();
    this.batch ??= { cmd: { type: "text", id, ops: [] }, since: Date.now(), before: { id, pos: op[1] } };
    addOp(this.batch.cmd.ops, op);
    this.schedule();
    this.status();
  }

  schedule() {
    clearTimeout(this.timer);
    const [pause, latest] = TIMING[settings.save] || TIMING.pause;
    if (!this.batch || pause === Infinity) return;
    const wait = Math.max(0, Math.min(pause, latest - (Date.now() - this.batch.since)));
    this.timer = setTimeout(() => {
      if (this.batch) this.batch.due = true;
      this.pump();
    }, wait);
  }

  // The cursor left the node, or the editor: typing in it goes out now.
  left() {
    if (!this.batch) return;
    this.batch.due = true;
    this.pump();
  }

  closeBatch() {
    if (this.batch) this.queue.push(this.batch);
    this.batch = null;
  }

  // -- Everything else, shown at once --

  run(cmd, now = { id: cmd.id, pos: 0 }) {
    this.closeBatch();
    const focus = R.focusAfter(cmd, this.rows, now);
    const result = R.apply(this.rows, cmd);
    if (result.error) return this.collab.notice(result.error);
    if (result.nothing) return;
    this.rows = result.rows;
    if (focus) this.reveal(focus.id);
    this.view.sync(focus && { id: focus.id, from: focus.pos, to: focus.pos, focus: true });
    this.queue.push({ cmd, before: now });
    this.pump();
  }

  // Deleting asks first if there is something below, or somebody else is in there.
  remove(id, anchor) {
    const i = R.find(this.rows, id);
    if (i < 0) return;
    const ids = X.subtree(this.rows, id);
    const inside = this.others().filter((p) => p.at && ids.includes(p.at.id)).map((p) => p.name);
    const go = () => this.run({ type: "delete", id }, { id, pos: 0 });
    const below = R.kids(this.rows, i);
    below || inside.length ? this.collab.confirmDelete(anchor, below, inside, go, () => this.view.focus()) : go();
  }

  others() { return this.people.filter((p) => p.key !== this.me); }

  hold(event) { event.preventDefault(); }
  release() { this.busy = false; }

  // -- To the server and back --

  pump() {
    if (!this.inflight && settings.online && !this.loading) {
      if (!this.queue.length && this.batch?.due) this.closeBatch();
      const item = this.queue.shift();
      if (item) {
        this.inflight = item;
        this.send("command", { cmd: item.cmd, seen: this.number }, (reply, ms) => this.answer(item, reply, ms));
      }
    }
    this.status();
  }

  // The simulated network: half the delay there, half back.
  send(event, payload, done) {
    const half = settings.delay / 2, start = performance.now();
    setTimeout(() => this.hook.pushEventTo(this.hook.el, event, payload, (reply) =>
      setTimeout(() => done(reply, performance.now() - start), half)), half);
  }

  answer(item, reply, ms) {
    // What the server applied before ours and this browser has not seen yet.
    for (const change of reply.missed || []) if (change.number > this.number) this.absorb(change, { quiet: true });
    this.inflight = null;
    // Not saved, and somebody else's change is already here: that state is newer.
    if (reply.number >= this.number) Object.assign(this, { number: reply.number, base: reply.rows });
    log({ number: reply.number, cmd: item.cmd, status: reply.status, ms: Math.round(ms), reason: reply.reason });

    const before = this.rows, caret = this.view.caret();
    if (reply.status === "conflict") this.conflict(item, reply, before);
    const lost = this.rebuild();
    if (reply.status === "refused") {
      lost.unshift(...(item.cmd.type === "text" ? [written(item.cmd)] : []));
      this.collab.notice(reply.reason, lost.join(" ").trim());
    }
    if (JSON.stringify(before) !== JSON.stringify(this.rows)) {
      if (reply.status === "saved" && !reply.missed?.length) log({ note: "Browser und Server waren verschieden, Stand vom Server übernommen" });
      this.view.sync(caret && this.rows.some((r) => r.id === caret.id) ? caret : item.before && { id: item.before.id, from: item.before.pos, to: item.before.pos });
    }
    // Changes of others that came while ours had no number yet.
    const waiting = this.waiting.sort((a, b) => a.number - b.number);
    this.waiting = [];
    waiting.forEach((c) => this.arrive(c));
    this.pump();
  }

  // Shows the server's state with everything not confirmed on top. Text of
  // commands that no longer fit is returned, so that it is not lost silently.
  rebuild() {
    const lost = [];
    let rows = this.base;
    for (const item of this.pending()) {
      if (item.doomed) continue;
      const result = R.apply(rows, item.cmd);
      if (result.rows) rows = result.rows;
      else if (!result.nothing) {
        item.dead = true;
        if (item.cmd.type === "text") lost.push(written(item.cmd));
      }
    }
    this.queue = this.queue.filter((i) => !i.dead);
    if (this.batch?.dead) this.batch = null;
    this.rows = rows;
    return lost;
  }

  // Both versions at the node; the person decides. Later typing in that node
  // goes into the same offer, so that there is one message and not five.
  conflict(item, reply, before) {
    const id = item.cmd.id, mine = item.mine || before.find((r) => r.id === id)?.runs || [];
    const same = (i) => i.cmd.id === id && ["text", "split"].includes(i.cmd.type);
    this.queue = this.queue.filter((i) => !same(i));
    if (this.batch && same(this.batch)) this.batch = null;
    this.collab.offer({ ...reply, id, mine, where: item.where, actions: this.actions(reply, id, mine) });
  }

  actions(reply, id, mine) {
    const runsNow = () => this.rows.find((r) => r.id === id)?.runs || [];
    if (reply.kind === "text") return [
      ["So lassen", () => {}],
      ["Meine Fassung nehmen", () => this.run({ type: "text", id, ops: [["replace", 0, R.len(runsNow()), mine]] }, { id, pos: R.len(mine) }), "op-primary"],
      ["Beide behalten", () => this.run({ type: "insert", id: crypto.randomUUID(), parent: null, prev: id, runs: mine })],
    ];
    if (reply.kind === "deleted") return [
      ...(reply.restore ? [["Wieder einfügen", () => this.run({ type: "insert", id: crypto.randomUUID(), parent: null, prev: null, ...reply.restore, runs: mine }), "op-primary"]] : []),
      ["In die Inbox", () => this.send("inbox", { runs: mine }, (r) => this.collab.notice(`In der Inbox gespeichert. Dort liegen jetzt ${r.count}.`))],
      ["Verwerfen", () => {}],
    ];
    return [
      ["Trotzdem löschen", () => this.run({ type: "delete", id, force: true }), "op-danger"],
      ["Abbrechen", () => {}],
    ];
  }

  // -- Everybody else --

  incoming(msg) {
    if (msg.type === "people") {
      // Same way as the changes, so that a cursor never runs ahead of the text.
      if (!settings.online) return;
      return setTimeout(() => {
        this.people = msg.people;
        this.collab.people();
      }, settings.delay / 2);
    }
    if (msg.type === "reset") return this.reset(msg.rows, msg.number);
    if (msg.type !== "change") return;
    if (!settings.online) return; // not connected: this message never arrives
    if (settings.drop) {
      changeSettings({ drop: false });
      return log({ note: `Nachricht #${msg.change.number} verloren` });
    }
    setTimeout(() => this.arrive(msg.change), settings.delay / 2);
  }

  arrive(change) {
    // My own change is not sent to me: while it waits for its number, a jump is no gap.
    if (this.loading || (this.inflight && change.number > this.number + 1)) return this.waiting.push(change);
    if (change.number <= this.number) return;
    if (change.number > this.number + 1) {
      log({ note: `Nach #${this.number} kam #${change.number}: fehlende Änderungen werden nachgeladen` });
      return this.catchUp();
    }
    this.absorb(change);
    this.pump();
  }

  // Somebody else's change: everything not confirmed moves over it, the cursor follows.
  absorb(change, { quiet = false } = {}) {
    const caret = this.view.caret(), before = this.rows, settled = [];
    let y = change;
    for (const item of this.pending()) {
      const r = X.over(item.cmd, y);
      if (r.ok) item.cmd = r.ok;
      else if (r.nothing) {
        if (item !== this.inflight) item.dead = true;
      } else {
        // The text as I wrote it, before the change takes it away.
        item.mine = before.find((row) => row.id === item.cmd.id)?.runs;
        // If the node is gone, the offer shows below the node that stood before it.
        const at = R.find(before, item.cmd.id);
        item.where = before.slice(0, Math.max(at, 0)).reverse().find((row) => change.after.some((a) => a.id === row.id))?.id;
        // On the way already: the server says the same in a moment. Not sent yet: settled here.
        if (item === this.inflight) item.doomed = r;
        else (item.dead = true), settled.push([item, r]);
        continue;
      }
      y = X.pass(y, item.cmd);
    }
    this.number = Math.max(this.number, change.number);
    this.base = change.after;
    this.rebuild();
    const moved = mapCaret(caret, y.cmd, before, this.rows);
    this.view.sync(moved);
    if (!quiet) this.collab.changed(change, caret, moved);
    for (const [item, r] of settled) {
      log({ note: `${describeShort(item.cmd)} passt nicht mehr zu #${change.number}, nicht gesendet` });
      if (r.conflict) {
        const id = item.cmd.id, node = this.base.find((row) => row.id === id);
        this.conflict(item, { kind: r.conflict, by: change.by.name, theirs: node?.runs, restore: r.conflict === "deleted" && restore(change.before, this.base, id) }, before);
      } else this.collab.notice(reasonText(r.refused, change.by.name), item.cmd.type === "text" ? written(item.cmd) : "");
    }
    // A conflict also takes later typing in that node into its offer.
    if (settled.length) {
      this.rebuild();
      this.view.sync(this.view.caret());
    }
  }

  catchUp() {
    this.loading = true;
    this.send("since", { seen: this.number }, (reply) => {
      this.loading = false;
      if (reply.me) this.me = reply.me;
      if (reply.reload) this.reset(reply.rows, reply.number);
      else reply.changes.forEach((c) => c.number > this.number && this.absorb(c, { quiet: true }));
      if (reply.changes?.length) log({ note: `${reply.changes.length} Änderungen nachgeladen` });
      const waiting = this.waiting;
      this.waiting = [];
      waiting.forEach((c) => this.arrive(c));
      this.pump();
    });
  }

  reset(rows, number) {
    Object.assign(this, { base: rows, rows, number, queue: [], inflight: null, batch: null });
    this.view.sync(null);
    this.collab.reset();
    this.status();
  }

  settingsChanged() {
    if (settings.online && !this.online) this.catchUp();
    this.online = settings.online;
    this.schedule();
    this.pump();
  }

  // Where I am, for the others. Positions as this browser sees them.
  presence() {
    const caret = this.view.focused ? this.view.caret() : null;
    const typing = !!this.batch;
    const key = JSON.stringify([caret, typing]);
    if (key === this.sentPresence || !settings.online) return;
    clearTimeout(this.presenceTimer);
    this.presenceTimer = setTimeout(() => {
      this.sentPresence = key;
      this.hook.pushEventTo(this.hook.el, "presence", { at: caret, typing });
    }, 60);
  }

  status() {
    const waiting = this.pending().length;
    status({ waiting });
    this.collab?.connection({ online: settings.online, waiting });
    this.presence();
  }
}

// Where my cursor goes when somebody else's change lands. y is in this browser's
// positions. Typing follows the text: after a split behind the split point it
// goes into the new node, after a merge into the node that is left.
export function mapCaret(caret, y, before, after) {
  if (!caret) return null;
  const { id } = caret, size = (k) => R.len(before.find((r) => r.id === k)?.runs || []);
  const both = (fn) => ({ ...caret, from: fn(caret.from), to: fn(caret.to) });
  if (y.type === "text" && y.id === id) return both((p) => X.mapAll(p, y.ops, -1));
  if (y.type === "split" && y.id === id) {
    if (y.from === 0 && size(id) - (y.to - y.from) > 0) return both((p) => Math.max(p - y.to, 0));
    if (caret.from > y.to) return { id: y.new_id, from: caret.from - y.to, to: Math.max(caret.to - y.to, 0), followed: true };
    return both((p) => (p > y.from ? y.from : p));
  }
  if (y.type === "merge" && y.lower === id && X.survivor(before, y.upper, y.lower) === y.upper)
    return { id: y.upper, from: caret.from + size(y.upper), to: caret.to + size(y.upper), followed: true };
  if (y.type === "merge" && y.upper === id && X.survivor(before, y.upper, y.lower) === y.lower) return { ...caret, id: y.lower, followed: true };
  if (y.type === "delete" && X.subtree(before, y.id).includes(id)) {
    const i = R.find(before, y.id), next = before.slice(0, i).reverse().find((r) => after.some((a) => a.id === r.id)) || after[0];
    return next ? { id: next.id, from: R.len(next.runs), to: R.len(next.runs), lost: true } : null;
  }
  return caret;
}

export const touchesMe = (change, caret) =>
  caret && MOVES.includes(change.cmd.type) && X.subtree(change.before, change.cmd.id).includes(caret.id);

// The same as restore/3 and reason/2 in shared.ex.
function restore(before, rows, id) {
  const i = R.find(before, id);
  if (i < 0) return null;
  const level = before[i].level, prev = before.slice(0, i).reverse().find((r) => r.level <= level);
  const exists = (r) => rows.some((x) => x.id === r.id);
  if (prev && prev.level === level && exists(prev)) return { prev: prev.id };
  if (prev && prev.level < level && exists(prev)) return { parent: prev.id };
  return prev ? null : {};
}

function reasonText(why, by) {
  return {
    moved: `${by} hat diesen Node gerade verschoben.`,
    gone: `${by} hat diesen Node gerade gelöscht.`,
    target: `${by} hat das Ziel gerade verschoben oder gelöscht. Der Node bleibt, wo er war.`,
  }[why] || `${by} hat hier gerade etwas geändert. Bitte noch einmal.`;
}

const describeShort = (cmd) => ({ text: "Getippter Text", split: "Enter", merge: "Zusammenführen", delete: "Löschen", insert: "Neuer Node" })[cmd.type] || "Verschieben";

const written = (cmd) => (cmd.ops || []).map((op) => (op[0] === "replace" ? R.text(op[3]) : "")).join("");

// "a", "b", "c" typed in a row become one op.
function addOp(ops, op) {
  const last = ops[ops.length - 1];
  if (last?.[0] === "replace" && op[0] === "replace") {
    const tail = last[1] + R.len(last[3]);
    if (op[1] === tail && op[2] === tail) {
      last[3] = R.normalize([...last[3].map((r) => [...r]), ...op[3].map((r) => [...r])]);
      return;
    }
  }
  ops.push(op);
}
