// PROTOTYPE, throwaway. The whole outline is ONE ProseMirror document (variant A
// of #665). The browser owns everything below the container, LiveView only talks
// to it. What the variants of #666 show about the others is in collab.js.
import * as R from "./rules.js";
import { createView, lineOf, caretOf, landAt, toggle, editLink, TextSelection, Decoration, DecorationSet, Plugin, schema } from "./pm.js";
import { dragging, commandMenu, h, MOD } from "./ui.js";
import { Collab } from "./collab.js";

class LineView {
  constructor(node) {
    this.contentDOM = h("div", { class: "op-text" });
    this.gutter = h("span", { class: "op-gutter", contenteditable: "false" },
      h("button", { type: "button", tabindex: "-1", class: "op-fold", "data-fold": true, "aria-label": "Auf- und zuklappen" }),
      h("span", { class: "op-bullet", "data-handle": true, title: "Ziehen zum Verschieben, Klick für mehr" }));
    this.dom = h("div", {}, this.gutter, this.contentDOM);
    this.update(node);
  }
  update(node) {
    if (node.type.name !== "line") return false;
    this.dom.dataset.row = node.attrs.id;
    this.dom.style.setProperty("--level", node.attrs.level);
    return true;
  }
  stopEvent(event) { return this.gutter.contains(event.target); }
  ignoreMutation(m) { return m.type !== "selection" && !this.contentDOM.contains(m.target); }
}

export class OneDocument {
  constructor(core, el, variant) {
    this.core = core;
    this.el = el;
    this.mount = h("div", { class: "op-mount" });
    el.append(this.mount);
    this.collab = core.collab = new Collab(core, this, el, variant);
    this.bubble = h("div", { class: "op-bubble", hidden: true },
      ...[["B", "strong", "B"], ["I", "em", "I"], ["S", "strike", "⇧X"], ["‹›", "code", "E"]].map(([label, name, key]) =>
        h("button", { type: "button", class: `op-b-${name}`, title: `${MOD}${key}`, onmousedown: (e) => (e.preventDefault(), toggle(this.view, name)) }, label)),
      h("button", { type: "button", title: `${MOD}K`, onmousedown: (e) => (e.preventDefault(), editLink(this.view)) }, "Link"));
    document.body.append(this.bubble);

    this.view = createView({
      mount: this.mount,
      doc: schema.nodes.doc.create(null, this.lines()),
      core,
      links: "icon",
      rowEl: (id) => this.rowEl(id),
      cross: (dir, x) => this.cross(dir, x),
      nodeViews: { line: (node) => new LineView(node) },
      plugins: [new Plugin({ props: { decorations: (state) => DecorationSet.create(state.doc, [...this.decorate(state), ...this.collab.decorations(state)]) } })],
      attributes: { class: "op-doc", spellcheck: "false" },
      onUpdate: () => this.updated(),
    });
    this.onFocus = (e) => {
      if (e.type === "focusout" && e.relatedTarget?.closest?.(".op-pop")) return;
      this.focused = e.type === "focusin";
      if (!this.focused) core.left();
      this.refresh();
    };
    this.mount.addEventListener("focusin", this.onFocus);
    this.mount.addEventListener("focusout", this.onFocus);
    dragging(core, this.mount, { indent: 26, left: 44, onClick: (id, anchor) => commandMenu(core, this, id, anchor) });
    this.collab.draw();
  }

  destroy() {
    this.view.destroy();
    this.bubble.remove();
    this.collab.destroy();
  }

  // After every transaction: the bubble, where I am for the others, and whether I left a node.
  updated() {
    this.placeBubble();
    const id = this.caret()?.id;
    if (this.lastId && id !== this.lastId) this.core.left();
    this.lastId = id;
    this.core.presence();
    this.collab.draw();
  }

  lines() {
    const { rows, ghost } = this.core;
    return (rows.length ? rows : [{ id: ghost, level: 0, runs: [] }]).map(lineOf);
  }

  rowEl(id) { return this.mount.querySelector(`[data-row="${id}"]`); }

  decorate(state) {
    const { rows, folds } = this.core, out = [], hidden = R.hiddenIds(rows, folds);
    const { from, to } = state.selection;
    const index = new Map(rows.map((r, i) => [r.id, i]));
    state.doc.forEach((line, offset) => {
      const i = index.get(line.attrs.id), below = i === undefined ? 0 : R.kids(rows, i);
      const current = this.focused && from >= offset && from <= offset + line.nodeSize;
      const spans = from < offset + line.nodeSize && to > offset && !state.selection.empty && !caretOf(state);
      const cls = ["op-row", below && "has-kids", below && folds.has(line.attrs.id) && "is-folded", hidden.has(line.attrs.id) && "is-hidden",
        current && "is-current", spans && "is-spanned", i === undefined && !line.content.size && "is-ghost"].filter(Boolean).join(" ");
      out.push(Decoration.node(offset, offset + line.nodeSize, { class: cls }));
      if (current) return;
      let at = offset + 1, rest = null, more = 0;
      line.forEach((n) => {
        if (n.type.name === "br") { rest ??= at; more++; }
        at += n.nodeSize;
      });
      if (rest === null) return;
      out.push(Decoration.inline(rest, at, { class: "op-rest" }));
      out.push(Decoration.widget(rest, () => h("span", { class: "op-more", title: `${more} weitere Zeilen` }, "…"), { side: -1, key: `more${more}` }));
    });
    return out;
  }

  refresh() { this.view && this.view.dispatch(this.view.state.tr.setMeta("core", true)); }
  focus() { this.view.focus(); }
  press(key) { this.view.press(key); }
  current() { return caretOf(this.view.state)?.id; }
  caret() { return this.view ? caretOf(this.view.state) : null; }

  start(id) {
    let found = null;
    this.view.state.doc.forEach((line, offset) => line.attrs.id === id && (found = { start: offset + 1, end: offset + 1 + line.content.size }));
    return found;
  }

  // Brings the document to core.rows with the smallest possible step, so that
  // the undo history and everything around stays. at: {id, from, to} for the cursor.
  sync(at) {
    const state = this.view.state, old = state.doc;
    const doc = schema.nodes.doc.create(null, this.lines());
    const tr = state.tr.setMeta("core", true).setMeta("addToHistory", false);
    const start = old.content.findDiffStart(doc.content);
    if (start != null) {
      let { a, b } = old.content.findDiffEnd(doc.content);
      const overlap = start - Math.min(a, b);
      if (overlap > 0) { a += overlap; b += overlap; }
      tr.replace(start, a, doc.slice(start, b));
    }
    const line = at && this.lineIn(tr.doc, at.id);
    if (line) {
      const clamp = (p) => line.start + Math.max(0, Math.min(p, line.size));
      tr.setSelection(TextSelection.create(tr.doc, clamp(at.from), clamp(at.to ?? at.from)));
      if (at.focus) tr.scrollIntoView();
    } else if (start != null) {
      const sel = state.selection;
      tr.setSelection(TextSelection.between(tr.doc.resolve(tr.mapping.map(sel.anchor, -1)), tr.doc.resolve(tr.mapping.map(sel.head, -1))));
    }
    this.view.dispatch(tr);
    if (at?.focus) this.view.focus();
  }

  lineIn(doc, id) {
    let found = null;
    doc.forEach((line, offset) => line.attrs.id === id && (found = { start: offset + 1, size: line.content.size }));
    return found;
  }

  cross(dir, x) {
    const rows = this.core.rows, hidden = R.hiddenIds(rows, this.core.folds), back = dir === "up" || dir === "left";
    const visible = rows.filter((r) => !hidden.has(r.id));
    const next = visible[visible.findIndex((r) => r.id === this.current()) + (back ? -1 : 1)];
    if (!next) return false;
    const { start, end } = this.start(next.id);
    if (x === undefined) {
      this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, back ? end : start)).scrollIntoView());
    } else landAt(this.view, start, end, dir, x);
    return true;
  }

  placeBubble() {
    const { from, to, empty } = this.view.state.selection;
    this.bubble.hidden = empty || !caretOf(this.view.state);
    if (this.bubble.hidden) return;
    const a = this.view.coordsAtPos(from), b = this.view.coordsAtPos(to);
    const width = this.bubble.offsetWidth;
    this.bubble.style.left = `${Math.max(8, (a.left + (b.top === a.top ? b.left : a.left)) / 2 - width / 2)}px`;
    this.bubble.style.top = `${a.top - 40}px`;
  }
}
