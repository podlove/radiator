// PROTOTYPE, throwaway. A: the whole outline is ONE ProseMirror document. The
// browser owns everything below the container, LiveView only talks to it.
import * as R from "./rules.js";
import { createView, lineOf, caretOf, insertRemote, landAt, toggle, editLink, TextSelection, Decoration, DecorationSet, Plugin, schema } from "./pm.js";
import { dragging, commandMenu, h, MOD } from "./ui.js";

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
  constructor(core, el) {
    this.core = core;
    this.mount = h("div", {});
    el.append(this.mount);
    this.bubble = h("div", { class: "op-bubble", hidden: true },
      ...[["B", "strong", "B"], ["I", "em", "I"], ["S", "strike", "⇧X"], ["‹›", "code", "E"]].map(([label, name, key]) =>
        h("button", { type: "button", class: `op-b-${name}`, title: `${MOD}${key}`, onmousedown: (e) => (e.preventDefault(), toggle(this.view, name)) }, label)),
      h("button", { type: "button", title: `${MOD}K`, onmousedown: (e) => (e.preventDefault(), editLink(this.view)) }, "Link"));
    document.body.append(this.bubble);

    this.view = createView({
      mount: this.mount,
      doc: schema.nodes.doc.create(null, this.lines()),
      core,
      links: "icon", // tried as "card" in v1; a click like in B felt better
      rowEl: (id) => this.rowEl(id),
      cross: (dir, x) => this.cross(dir, x),
      nodeViews: { line: (node) => new LineView(node) },
      plugins: [new Plugin({ props: { decorations: (state) => this.decorate(state) } })],
      attributes: { class: "op-doc", spellcheck: "false" },
      onUpdate: () => this.placeBubble(),
    });
    this.onFocus = (e) => {
      if (e.type === "focusout" && e.relatedTarget?.closest?.(".op-pop")) return;
      this.focused = e.type === "focusin";
      this.refresh();
    };
    this.mount.addEventListener("focusin", this.onFocus);
    this.mount.addEventListener("focusout", this.onFocus);
    dragging(core, this.mount, { indent: 26, left: 44, onClick: (id, anchor) => commandMenu(core, this, id, anchor) });
  }

  destroy() {
    this.view.destroy();
    this.bubble.remove();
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
    return DecorationSet.create(state.doc, out);
  }

  refresh() { this.view && this.view.dispatch(this.view.state.tr.setMeta("core", true)); }
  focus() { this.view.focus(); }
  press(key) { this.view.press(key); }
  current() { return caretOf(this.view.state)?.id; }

  start(id) {
    let found = null;
    this.view.state.doc.forEach((line, offset) => line.attrs.id === id && (found = { start: offset + 1, end: offset + 1 + line.content.size }));
    return found;
  }

  // Replaces only the lines that differ, so the rest of the page stays untouched.
  sync(focus) {
    const old = this.view.state.doc, lines = this.lines(), tr = this.view.state.tr;
    let a = 0, z = 0;
    while (a < lines.length && a < old.childCount && lines[a].eq(old.child(a))) a++;
    while (z < lines.length - a && z < old.childCount - a && lines[lines.length - 1 - z].eq(old.child(old.childCount - 1 - z))) z++;
    let from = 0, to = old.content.size;
    for (let i = 0; i < a; i++) from += old.child(i).nodeSize;
    for (let i = 0; i < z; i++) to -= old.child(old.childCount - 1 - i).nodeSize;
    if (from !== to || lines.length !== old.childCount) tr.replaceWith(from, to, lines.slice(a, lines.length - z));
    tr.setMeta("core", true).setMeta("addToHistory", false);
    if (focus) {
      let offset = 0;
      tr.doc.forEach((line, at) => line.attrs.id === focus.id && (offset = at + 1 + Math.min(focus.pos, line.content.size)));
      if (offset) tr.setSelection(TextSelection.create(tr.doc, offset)).scrollIntoView();
    }
    this.view.dispatch(tr);
    if (focus) this.view.focus();
  }

  remote(id, pos, runs) {
    const at = this.start(id);
    if (at) insertRemote(this.view, at.start + pos, runs);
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
