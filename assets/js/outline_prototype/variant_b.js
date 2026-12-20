// PROTOTYPE, throwaway. B: LiveView renders the rows and the server is in charge
// of the structure. One ProseMirror editor travels to the node with the cursor.
import * as R from "./rules.js";
import { createView, lineOf, runsOf, caretOf, insertRemote, landAt, toggle, editLink, TextSelection, schema } from "./pm.js";
import { dragging } from "./ui.js";

export class TravellingEditor {
  constructor(core, el) {
    Object.assign(this, { core, el });
    const self = this;
    // The rows are what LiveView last rendered, plus the text being typed.
    Object.defineProperty(core, "rows", { get: () => self.read() });

    el.addEventListener("mousedown", (e) => this.mousedown(e));
    el.querySelector(".op-toolbar").addEventListener("mousedown", (e) => {
      e.preventDefault();
      const action = e.target.closest("[data-act]")?.dataset.act;
      if (!action || !this.view) return;
      this.view.perform(action);
    });
    dragging(core, el.querySelector(".op-rows"), { indent: 28, left: 44, onClick: (id) => this.open(id, Infinity) });
    this.patched();
  }

  destroy() { this.close(); }

  read() {
    const typing = this.view && this.view.state.doc.firstChild.content.size > 0;
    const rows = [...this.el.querySelectorAll("[data-row]")].filter((row) => !row.classList.contains("is-ghost") || typing);
    return rows.map((row) => ({
      id: row.dataset.row,
      level: Number(row.dataset.level),
      runs: this.view && this.id === row.dataset.row ? runsOf(this.view.state.doc.firstChild.content) : JSON.parse(row.dataset.runs),
    }));
  }

  rowEl(id) { return this.el.querySelector(`[data-row="${id}"]`); }

  // After every patch from LiveView: put back what only the browser knows.
  patched() {
    const rows = this.core.rows, hidden = R.hiddenIds(rows, this.core.folds);
    rows.forEach((row, i) => {
      const el = this.rowEl(row.id), below = R.kids(rows, i);
      el.classList.toggle("has-kids", below > 0);
      el.classList.toggle("is-folded", below > 0 && this.core.folds.has(row.id));
      el.classList.toggle("is-hidden", hidden.has(row.id));
      el.dataset.below = below;
    });
    if (this.view && !this.view.dom.isConnected) this.close();
  }
  refresh() { this.patched(); }

  open(id, pos) {
    const el = this.rowEl(id);
    if (!el) return;
    if (this.id !== id || !this.view) {
      this.close();
      this.id = id;
      const runs = JSON.parse(el.dataset.runs);
      this.view = createView({
        mount: el.querySelector(".op-host"),
        doc: schema.nodes.doc.create(null, lineOf({ id, level: 0, runs })),
        core: this.core,
        links: "icon",
        rowEl: (rowId) => this.rowEl(rowId),
        cross: (dir, x) => this.cross(dir, x),
        attributes: { class: "op-text", spellcheck: "false" },
        onUpdate: () => this.mirror(),
      });
      this.view.dom.addEventListener("blur", (e) => {
        if (e.relatedTarget?.closest?.(".op-pop") || this.core.busy) return;
        this.close();
      });
    }
    const size = this.view.state.doc.firstChild.content.size;
    this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, 1 + Math.min(pos, size))));
    this.view.focus();
    el.scrollIntoView({ block: "nearest" });
  }

  // Keeps the text LiveView rendered up to date, or it would jump back on leaving.
  mirror() {
    const row = this.rowEl(this.id);
    if (!row) return;
    row.dataset.runs = JSON.stringify(runsOf(this.view.state.doc.firstChild.content));
  }

  close() {
    if (!this.view) return;
    const view = this.view, row = this.rowEl(this.id), runs = runsOf(view.state.doc.firstChild.content);
    this.view = this.id = null;
    this.core.closeBatch();
    this.core.pump();
    view.destroy();
    if (row) {
      const text = row.querySelector("[data-static]");
      if (text.textContent !== R.text(runs)) text.textContent = R.text(runs).split("\n")[0];
    }
  }

  mousedown(e) {
    const row = e.target.closest("[data-row]");
    if (!row || e.button !== 0 || e.target.closest("[data-fold],[data-handle],a,.op-host")) return;
    e.preventDefault();
    if (this.core.busy) return;
    this.open(row.dataset.row, 0);
    const at = (event) => this.view?.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    const anchor = at(e);
    const select = (head) => {
      if (anchor === undefined || head === undefined) return;
      const doc = this.view.state.doc, clamp = (p) => Math.max(1, Math.min(p, doc.content.size - 1));
      this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(doc, clamp(anchor), clamp(head))));
    };
    if (anchor === undefined) return this.open(row.dataset.row, Infinity);
    select(anchor);
    const move = (event) => select(at(event));
    addEventListener("mousemove", move);
    addEventListener("mouseup", () => removeEventListener("mousemove", move), { once: true });
  }

  focus() { this.view?.focus(); }
  press(key) { this.view?.press(key); }
  current() { return this.id; }

  sync(focus) {
    this.patched();
    if (!focus) return;
    if (this.id === focus.id) {
      // A refused or merged text: take what the server has.
      const runs = this.rowEl(focus.id)?.querySelector("[data-static]").dataset.saved;
      if (runs && runs !== JSON.stringify(runsOf(this.view.state.doc.firstChild.content))) {
        this.view.destroy();
        this.view = null;
        this.rowEl(focus.id).dataset.runs = runs;
      }
    }
    this.open(focus.id, focus.pos);
  }

  remote(id, pos, runs) { if (this.id === id) insertRemote(this.view, 1 + pos, runs); }

  cross(dir, x) {
    const rows = this.core.rows, hidden = R.hiddenIds(rows, this.core.folds), back = dir === "up" || dir === "left";
    const visible = rows.filter((r) => !hidden.has(r.id));
    const next = visible[visible.findIndex((r) => r.id === this.id) + (back ? -1 : 1)];
    if (!next) return false;
    this.open(next.id, back ? Infinity : 0);
    if (x !== undefined) landAt(this.view, 1, 1 + this.view.state.doc.firstChild.content.size, dir, x);
    return true;
  }
}
