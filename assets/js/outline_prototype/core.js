// PROTOTYPE, throwaway. The way of a command: collect typing, one command at a
// time, wait for the answer, put somebody else's typing below unsent typing.
import * as R from "./rules.js";
import { settings, log, status } from "./settings.js";
import { notice, confirmDelete } from "./ui.js";

const PAUSE = 400, AT_LATEST = 1000;
const HELD = ["Enter", "Backspace", "Delete", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

export class Core {
  // serverDriven: the server renders the rows, so every structural change waits.
  constructor({ hook, rows, number, serverDriven = false }) {
    Object.assign(this, { hook, serverDriven, number, busy: false });
    if (!serverDriven) this.rows = rows;
    this.queue = [];
    this.inflight = this.batch = null;
    this.held = [];
    this.ghost = hook.el.dataset.ghost;
    this.foldKey = `outline-prototype-folds-${hook.el.dataset.episode}`;
    this.folds = new Set(JSON.parse(localStorage.getItem(this.foldKey) || "[]"));
    this.onSettings = () => this.pump();
    window.addEventListener("outline:settings", this.onSettings);
  }

  destroy() {
    clearTimeout(this.timer);
    this.closeBatch();
    this.pump();
    window.removeEventListener("outline:settings", this.onSettings);
  }

  get waits() { return this.serverDriven || settings.mode === "wait"; }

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
    if (!this.serverDriven && !this.rows.length) {
      const cmd = { type: "insert", id, parent: null, prev: null, runs: op[3] };
      this.rows = R.apply([], cmd).rows;
      this.queue.push({ cmd, before: { id, pos: 0 } });
      return this.pump();
    }
    if (!this.serverDriven) this.rows = R.apply(this.rows, { type: "text", id, ops: [op] }).rows;
    if (this.batch && this.batch.cmd.id !== id) this.closeBatch();
    this.batch ??= { cmd: { type: "text", id, ops: [] }, since: Date.now(), before: { id, pos: op[1] } };
    addOp(this.batch.cmd.ops, op);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.batch) this.batch.due = true;
      this.pump();
    }, Math.max(0, Math.min(PAUSE, AT_LATEST - (Date.now() - this.batch.since))));
    this.status();
  }

  closeBatch() {
    if (this.batch) this.queue.push(this.batch);
    this.batch = null;
  }

  // -- Everything else --

  run(cmd, now = { id: cmd.id, pos: 0 }) {
    if (this.busy) return;
    if (this.waits && !settings.online) return notice("Ohne Verbindung geht gerade nur Tippen.");
    this.closeBatch();
    const focus = R.focusAfter(cmd, this.rows, now);
    if (this.waits) {
      this.busy = true;
      this.queue.push({ cmd, before: now, focus });
    } else {
      const result = R.apply(this.rows, cmd);
      if (result.error) return notice(result.error);
      if (result.nothing) return;
      this.rows = result.rows;
      if (focus) this.reveal(focus.id);
      this.view.sync(focus);
      this.queue.push({ cmd, before: now });
    }
    this.pump();
  }

  remove(id, anchor) {
    const i = R.find(this.rows, id);
    if (i < 0) return;
    const below = R.kids(this.rows, i);
    const go = () => this.run({ type: "delete", id }, { id, pos: 0 });
    below ? confirmDelete(anchor, below, go, () => this.view.focus()) : go();
  }

  // Keys pressed while the screen waits for an answer are not lost.
  hold(event) {
    const plain = !event.metaKey && !event.ctrlKey;
    if (plain && (event.key.length === 1 || HELD.includes(event.key)))
      this.held.push({ key: event.key, shiftKey: event.shiftKey, altKey: event.altKey });
    event.preventDefault();
  }

  release() {
    this.busy = false;
    while (this.held.length && !this.busy) {
      const next = this.held.shift();
      next.run ? next.run() : this.view.press(next);
    }
  }

  // -- To the server and back --

  pump() {
    if (!this.inflight && settings.online) {
      if (!this.queue.length && this.batch?.due) this.closeBatch();
      const item = this.queue.shift();
      if (item) {
        this.inflight = item;
        const payload = { cmd: item.cmd, seen: this.number };
        const start = performance.now();
        const out = this.serverDriven ? settings.delay : settings.delay / 2;
        setTimeout(() => {
          this.hook.pushEventTo(this.hook.el, "command", payload, (reply) =>
            setTimeout(() => this.answer(item, reply, performance.now() - start), settings.delay - out));
        }, out);
      }
    }
    this.status();
  }

  answer(item, reply, ms) {
    this.inflight = null;
    this.number = Math.max(this.number, reply.number);
    log({ number: reply.number, cmd: item.cmd, status: reply.status, ms: Math.round(ms), rows: reply.rows.length });

    if (reply.status === "refused") this.refused(item, reply);
    else if (item.focus !== undefined) {
      if (!this.serverDriven) this.rows = reply.rows;
      if (item.focus) this.reveal(item.focus.id);
      this.view.sync(item.focus);
      this.release();
    } else if (!this.serverDriven && !this.queue.length && !this.batch) {
      const equal = JSON.stringify(reply.rows) === JSON.stringify(this.rows);
      if (!equal) {
        log({ note: "Browser und Server waren verschieden, Stand vom Server übernommen" });
        this.rows = reply.rows;
        this.view.sync();
      }
    }
    this.pump();
  }

  refused(item, reply) {
    const pending = [...this.queue, this.batch].filter(Boolean);
    const lost = item.cmd.type === "text" ? [written(item.cmd)] : [];
    this.queue = [];
    this.batch = null;
    if (!this.serverDriven) {
      this.rows = reply.rows;
      for (const next of pending) {
        const result = R.apply(this.rows, next.cmd);
        if (result.rows) {
          this.rows = result.rows;
          this.queue.push(next);
        } else if (next.cmd.type === "text") lost.push(written(next.cmd));
      }
    } else this.queue = pending;
    this.held.length && lost.push(this.held.filter((k) => k.key?.length === 1).map((k) => k.key).join(""));
    this.held = [];
    this.view.sync(item.before);
    this.release();
    notice(reply.reason, lost.join("").trim());
  }

  // Somebody else typed. The place is given for the text the server has; what is
  // not confirmed yet comes after it.
  remote({ number, id, pos, runs }) {
    setTimeout(() => {
      this.number = Math.max(this.number, number);
      const n = R.len(runs);
      for (const item of [this.inflight, ...this.queue, this.batch].filter(Boolean)) {
        const { cmd } = item;
        if (cmd.id !== id) continue;
        if (cmd.type === "text") {
          const [ops, q] = R.rebase(cmd.ops, pos, n);
          item.cmd = { ...cmd, ops };
          pos = q;
        } else if (cmd.type === "split") {
          if (pos <= cmd.from) item.cmd = { ...cmd, from: cmd.from + n, to: cmd.to + n };
          else {
            id = cmd.new_id;
            pos -= cmd.to;
          }
        }
      }
      if (!this.serverDriven) this.rows = R.apply(this.rows, { type: "text", id, ops: [["replace", pos, pos, runs]] }).rows ?? this.rows;
      this.view.remote(id, pos, runs);
    }, this.serverDriven ? 0 : settings.delay / 2);
  }

  status() {
    const waiting = this.queue.length + (this.batch ? 1 : 0) + (this.inflight ? 1 : 0);
    status({ waiting, busy: this.busy });
  }
}

const written = (cmd) => cmd.ops.map((op) => (op[0] === "replace" ? R.text(op[3]) : "")).join("");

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
