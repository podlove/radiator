// PROTOTYPE, throwaway. What the variants of #666 show about the others. All
// three show everybody's cursor and selection; they differ in what comes on top:
//   a, in the margin: initials next to the bullet, conflicts below the node, notices at the bottom
//   b, live: names at the cursors, notices and conflicts at the node
//   c, sidebar: who is where, what needs a decision and what happened, next to the outline
import { h, button, popover, closePopover, notice as toast } from "./ui.js";
import { Decoration, caretOf, runsDOM } from "./pm.js";
import * as R from "./rules.js";
import { touchesMe } from "./core.js";

const SAVE = { a: "pause", b: "key", c: "leave" };
export const defaultSave = (variant) => SAVE[variant] || "pause";

export class Collab {
  constructor(core, editor, el, variant) {
    Object.assign(this, { core, editor, el, variant });
    this.offers = [];
    this.feed = [];
    this.flashes = new Map(); // node id → { until, text }
    this.layer = h("div", { class: "op-layer" });
    this.banner = h("div", { class: "op-banner", role: "status", hidden: true });
    el.prepend(this.banner);
    el.append(this.layer);
    if (variant === "a") el.prepend((this.strip = h("div", { class: "op-strip" })));
    if (variant === "c") {
      this.side = h("aside", { class: "op-side" });
      document.body.append(this.side);
      document.body.classList.add("op-has-side");
    }
    this.onResize = () => this.draw();
    window.addEventListener("resize", this.onResize);
    this.ticker = setInterval(() => this.tick(), 400);
    this.render();
  }

  destroy() {
    clearInterval(this.ticker);
    window.removeEventListener("resize", this.onResize);
    this.side?.remove();
    document.body.classList.remove("op-has-side");
  }

  // -- Decorations in the text: selections, occupied nodes, open conflicts --

  decorations(state) {
    const out = [], lines = lineMap(state.doc), mine = caretOf(state);
    for (const p of this.core.others()) {
      const l = p.at && lines.get(p.at.id);
      if (!l) continue;
      const from = l.start + clamp(p.at.from, l.size), to = l.start + clamp(p.at.to, l.size);
      if (to > from) {
        // Text somebody has selected may be replaced or deleted any moment.
        const risky = mine && mine.id === p.at.id && mine.from <= p.at.to && mine.to >= p.at.from;
        out.push(Decoration.inline(from, to, { class: `op-remote-sel${risky ? " is-risky" : ""}`, style: `--who:${p.color}` }));
      }
      if (this.variant === "c") out.push(Decoration.node(l.offset, l.end, { class: "is-occupied", style: `--who:${p.color}` }));
    }
    for (const o of this.offers) {
      const l = lines.get(o.anchor);
      if (!l) continue;
      if (o.anchor === o.id) out.push(Decoration.node(l.offset, l.end, { class: "has-offer" }));
      if (this.variant === "a")
        out.push(Decoration.widget(l.end, () => this.offerBox(o, "op-offer-inline"), { side: -1, key: `offer-${o.key}-${R.text(this.now(o))}`, ignoreSelection: true, stopEvent: () => true }));
    }
    for (const [id] of this.flashes) {
      const l = lines.get(id);
      if (l) out.push(Decoration.node(l.offset, l.end, { class: "is-flashed" }));
    }
    return out;
  }

  // -- Drawn over the text: cursors, names, initials, notices and conflicts at the node --

  draw() {
    const view = this.editor.view;
    if (!view) return;
    const box = this.el.getBoundingClientRect(), lines = lineMap(view.state.doc), parts = [];
    const at = (pos) => {
      const c = view.coordsAtPos(pos);
      return { left: c.left - box.left, top: c.top - box.top, height: c.bottom - c.top };
    };
    const row = (id) => {
      const el = this.editor.rowEl(id);
      if (!el || el.classList.contains("is-hidden")) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left - box.left, top: r.top - box.top, right: r.right - box.left, height: r.height };
    };
    const inNode = new Map();
    for (const p of this.core.others()) {
      const l = p.at && lines.get(p.at.id), r = l && row(p.at.id);
      if (!r) continue;
      const c = at(l.start + clamp(p.at.to, l.size));
      const flag = this.variant === "a" ? [] : [h("span", { class: "op-rc-name" }, p.typing && this.variant === "b" ? `${p.name} …` : p.name)];
      parts.push(h("div", { class: `op-rc${p.typing ? " is-typing" : ""}`, style: `left:${c.left}px;top:${c.top}px;height:${c.height}px;--who:${p.color}`, title: p.name }, ...flag));
      const n = inNode.get(p.at.id) || 0;
      inNode.set(p.at.id, n + 1);
      if (this.variant === "a")
        parts.push(h("span", { class: `op-avatar${p.typing ? " is-typing" : ""}`, style: `left:${r.left - 6 - n * 18}px;top:${r.top + 2}px;--who:${p.color}`, title: `${p.name}${p.typing ? " schreibt" : " ist hier"}` }, p.name[0]));
      if (this.variant === "c" && p.typing) {
        const end = at(l.start + l.size);
        parts.push(h("span", { class: "op-typing", style: `left:${end.left + 10}px;top:${end.top}px;--who:${p.color}` }, `${p.name} schreibt …`));
      }
    }
    if (this.variant === "b") {
      // Next to the end of the text; under the node if there is no room.
      const beside = (id, width) => {
        const l = lines.get(id), r = row(id);
        if (!l || !r) return null;
        const end = at(l.start + l.size), first = at(l.start);
        return end.left + 16 + width <= box.width + 150 ? { left: end.left + 16, top: end.top - 2 } : { left: first.left, top: r.top + r.height + 4 };
      };
      for (const [id, f] of this.flashes) {
        const p = f.text && beside(id, 272);
        if (p) parts.push(h("span", { class: "op-at-node", style: `left:${p.left}px;top:${p.top}px` }, f.text));
      }
      for (const o of this.offers) {
        const p = beside(o.anchor, 304);
        if (p) {
          const card = this.offerBox(o, "op-offer-card");
          card.style.cssText = `left:${p.left}px;top:${p.top}px`;
          parts.push(card);
        }
      }
    }
    this.layer.replaceChildren(...parts);
  }

  // -- Panels --

  render() {
    const others = this.core.others();
    if (this.strip) {
      this.strip.hidden = !others.length;
      this.strip.replaceChildren(h("span", { class: "op-strip-label" }, "Mit dir hier:"), ...others.map((p) =>
        h("button", { type: "button", class: "op-strip-person", style: `--who:${p.color}`, onclick: () => p.at && this.jump(p.at.id) },
          h("span", { class: "op-dot" }, p.name[0]), p.name)));
    }
    if (this.side) {
      const where = (p) => (p.at ? `in „${snippet(this.core.rows, p.at.id)}“` : "schaut zu");
      this.side.replaceChildren(
        h("h3", {}, "Im Outline"),
        h("ul", { class: "op-side-people" }, h("li", {}, h("span", { class: "op-dot", style: `--who:#888` }, "D"), "Du"),
          ...others.map((p) => h("li", { style: `--who:${p.color}`, onclick: () => p.at && this.jump(p.at.id) },
            h("span", { class: "op-dot" }, p.name[0]), h("span", {}, p.name, h("small", {}, p.typing ? `schreibt ${where(p)}` : where(p)))))),
        ...(this.offers.length ? [h("h3", {}, `Zu klären (${this.offers.length})`), ...this.offers.map((o) => this.offerBox(o, "op-offer-side"))] : []),
        h("h3", {}, "Verlauf"),
        this.feed.length ? h("ol", { class: "op-feed" }, ...this.feed.map((f) => h("li", { style: `--who:${f.color}`, onclick: () => f.id && this.jump(f.id) }, f.text, h("time", {}, ago(f.at)))))
          : h("p", { class: "op-side-empty" }, "Noch nichts passiert."));
    }
  }

  people() {
    this.render();
    this.editor.refresh();
    this.draw();
  }

  // -- What happened --

  changed(change, before, after) {
    const by = change.by.name, cmd = change.cmd;
    if (after?.lost) this.tell(`${by} hat den Node gelöscht, in dem du warst.`, after.id);
    else if (touchesMe(change, before)) this.tell(`${by} hat den Node verschoben, in dem du bist.`, before.id);
    else if (after?.followed) this.tell(`${by} hat den Node ${cmd.type === "split" ? "geteilt" : "mit einem anderen zusammengeführt"}. Dein Cursor ist mitgegangen.`, after.id);
    if (cmd.type !== "text") this.flash(cmd.new_id || cmd.id || cmd.upper);
    if (this.variant === "c") this.log(change);
  }

  // A notice about the node I am in, where this variant shows it.
  tell(text, id) {
    if (this.variant === "a") toast(text);
    else if (this.variant === "b") this.flash(id, text, 4000);
    else {
      this.flash(id);
      this.feed.unshift({ text, color: "#f2a33a", id, at: Date.now() });
      this.render();
    }
  }

  notice(text, lost) { toast(text, lost); }

  flash(id, text, ms = 1500) {
    if (!id) return;
    const old = this.flashes.get(id);
    this.flashes.set(id, { until: Math.max(Date.now() + ms, old?.until || 0), text: text ?? old?.text });
    this.editor.refresh();
    this.draw();
  }

  tick() {
    const now = Date.now();
    let changed = false;
    for (const [id, f] of this.flashes) if (f.until < now) (this.flashes.delete(id), (changed = true));
    if (changed) {
      this.editor.refresh();
      this.draw();
    }
    if (this.side && this.feed.length) this.render();
  }

  log(change) {
    const { cmd, by } = change, rows = cmd.type === "delete" ? change.before : change.after;
    const id = cmd.new_id || cmd.id || cmd.upper, what = `„${snippet(cmd.type === "split" ? change.before : rows, cmd.type === "split" ? cmd.id : id)}“`;
    const text = {
      text: `${by.name} schreibt in ${what}`, split: `${by.name} hat ${what} geteilt`, merge: `${by.name} hat zwei Nodes zusammengeführt`,
      delete: `${by.name} hat ${what} gelöscht`, insert: `${by.name} hat ${what} hinzugefügt`, links: `${by.name} hat Links eingefügt`,
    }[cmd.type] || `${by.name} hat ${what} verschoben`;
    // One line per person and node: typing on updates it and brings it to the top.
    const key = `${by.key}:${cmd.type}:${cmd.id}`;
    this.feed = this.feed.filter((f) => f.key !== key);
    this.feed.unshift({ key, text, color: by.color, id: cmd.type === "delete" ? null : id, at: Date.now() });
    this.feed.length = Math.min(this.feed.length, 12);
    this.render();
  }

  jump(id) {
    this.core.reveal(id);
    this.editor.rowEl(id)?.scrollIntoView({ block: "center", behavior: "smooth" });
    this.flash(id);
  }

  // -- Conflicts: both versions at the node, the person decides --

  offer(o) {
    const rows = this.core.rows, here = (id) => id && rows.some((r) => r.id === id);
    // A deleted node has no place any more: the offer goes where it was.
    const anchor = here(o.id) ? o.id : [o.where, o.restore?.prev, o.restore?.parent, this.editor.caret()?.id, rows[0]?.id].find(here);
    this.offers = this.offers.filter((x) => x.id !== o.id);
    this.offers.push({ ...o, anchor, key: crypto.randomUUID() });
    this.render();
    this.editor.refresh();
    this.draw();
    if (this.variant === "c" && anchor) this.jump(anchor);
  }

  // What the node says now: the others may still be typing.
  now(o) { return this.core.rows.find((r) => r.id === o.id)?.runs || o.theirs || []; }

  offerBox(o, cls) {
    const title = {
      text: `${o.by} hat diesen Text gerade auch geändert.`,
      deleted: `${o.by} hat den Node gelöscht, in dem du geschrieben hast.`,
      changed: `${o.by} hat diesen Node oder etwas darunter gerade geändert. Trotzdem löschen?`,
    }[o.kind];
    const version = (label, runs) => h("div", { class: "op-version" }, h("small", {}, label), h("div", { class: "op-version-text" }, runsDOM(runs)));
    return h("div", { class: `op-offer ${cls}`, contenteditable: "false" },
      h("strong", {}, title),
      ...(o.kind === "text" ? [version("Jetzt im Outline", this.now(o)), version("Deine Fassung", o.mine)] : []),
      ...(o.kind === "deleted" ? [version("Dein Text", o.mine)] : []),
      h("div", { class: "op-pop-row" }, ...o.actions.map(([label, go, kind]) => button(label, () => {
        this.offers = this.offers.filter((x) => x.key !== o.key);
        this.render();
        this.editor.refresh();
        this.draw();
        go();
      }, kind))));
  }

  confirmDelete(anchor, below, inside, yes, no) {
    const lines = [
      ...(inside.length ? [`${names(inside)} ${inside.length === 1 ? "ist" : "sind"} gerade in diesem Node oder darunter.`] : []),
      ...(below ? [below === 1 ? "Der Node darunter wird mitgelöscht." : `Die ${below} Nodes darunter werden mitgelöscht.`] : []),
    ];
    let sure = false;
    const ok = button("Löschen", () => { sure = true; closePopover(); yes(); }, "op-danger");
    popover(anchor.getBoundingClientRect(), [...lines.map((l) => h("p", {}, l)), h("div", { class: "op-pop-row" }, ok, button("Abbrechen", closePopover))], {
      onClose: () => sure || no?.(),
    });
    ok.focus();
  }

  connection({ online, waiting }) {
    this.banner.hidden = online;
    this.banner.textContent = waiting
      ? `Keine Verbindung. ${waiting === 1 ? "Eine Änderung ist" : `${waiting} Änderungen sind`} noch nicht gesendet. Sie gehen raus, sobald die Verbindung wieder steht.`
      : "Keine Verbindung. Alles Geschriebene ist gesendet.";
  }

  reset() {
    this.offers = [];
    this.feed = [];
    this.render();
    this.draw();
  }
}

function lineMap(doc) {
  const lines = new Map();
  doc.forEach((line, offset) => lines.set(line.attrs.id, { offset, start: offset + 1, size: line.content.size, end: offset + line.nodeSize }));
  return lines;
}

const clamp = (p, size) => Math.max(0, Math.min(p ?? 0, size));
const names = (list) => (list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} und ${list[list.length - 1]}`);

function snippet(rows, id) {
  const text = R.text(rows.find((r) => r.id === id)?.runs || []).split("\n")[0];
  return text.length > 28 ? `${text.slice(0, 27)}…` : text || "leer";
}

function ago(at) {
  const s = Math.round((Date.now() - at) / 1000);
  return s < 5 ? "gerade" : s < 60 ? `vor ${s} s` : `vor ${Math.round(s / 60)} min`;
}
