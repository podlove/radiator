// PROTOTYPE, throwaway. C: no library. Every node is its own contenteditable, the
// browser types, and we compare before and after to find out what happened.
import * as R from "./rules.js";
import { actionFor, structural, dragging, linkEditor, openLink, onlyLinks, notice, h, URL_PATTERN } from "./ui.js";

const TAGS = { strong: "strong", em: "em", strike: "s", code: "code" };
const NAMES = { STRONG: "strong", B: "strong", EM: "em", I: "em", S: "strike", STRIKE: "strike", DEL: "strike", CODE: "code" };

function render(runs) {
  const out = document.createDocumentFragment();
  for (const [text, marks] of runs) {
    let at = 0;
    const linked = marks.some((m) => m.startsWith("link:"));
    const add = (part, href) => {
      if (!part) return;
      let node = document.createTextNode(part);
      for (const m of marks) if (TAGS[m]) node = h(TAGS[m], {}, node);
      if (href) node = h("a", { href, class: "op-link" }, node);
      out.append(node);
    };
    if (linked) add(text, marks.find((m) => m.startsWith("link:")).slice(5));
    else {
      for (const m of text.matchAll(URL_PATTERN)) {
        add(text.slice(at, m.index));
        add(m[0], m[0]);
        at = m.index + m[0].length;
      }
      add(text.slice(at));
    }
  }
  if (R.text(runs).endsWith("\n")) out.append(h("br", { "data-filler": true }));
  return out;
}

function read(el) {
  const runs = [];
  const walk = (node, marks) => {
    if (node.nodeType === 3) return runs.push([node.data, [...new Set(marks)].sort()]);
    if (node.nodeName === "BR") return node.dataset.filler === undefined && runs.push(["\n", marks]);
    let more = marks;
    if (NAMES[node.nodeName]) more = [...marks, NAMES[node.nodeName]];
    // A bare URL is only shown as a link, it has no mark of its own.
    if (node.nodeName === "A" && node.textContent !== node.getAttribute("href") && !/^https?:\/\/\S*$/.test(node.textContent))
      more = [...more, `link:${node.getAttribute("href")}`];
    node.childNodes.forEach((child) => walk(child, more));
  };
  el.childNodes.forEach((child) => walk(child, []));
  const result = R.normalize(runs);
  return R.text(result) === "\n" ? [] : result;
}

function difference(before, after, caret) {
  const flat = (runs) => runs.flatMap(([t, m]) => t.split("").map((c) => c + String(m)));
  const a = flat(before), b = flat(after);
  let start = 0, stop = 0;
  while (start < a.length && start < b.length && start < caret && a[start] === b[start]) start++;
  while (stop < a.length - start && stop < b.length - start && a[a.length - 1 - stop] === b[b.length - 1 - stop]) stop++;
  if (start === a.length && start === b.length) return null;
  return ["replace", start, a.length - stop, R.slice(after, start, b.length - stop)];
}

const offset = (el, node, at) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  range.setEnd(node, at);
  return range.toString().length;
};

function place(el, from, to = from) {
  const point = (pos) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node, last = null;
    while ((node = walker.nextNode())) {
      if (pos <= node.length) return [node, pos];
      pos -= node.length;
      last = node;
    }
    return last ? [last, last.length] : [el, 0];
  };
  el.focus({ preventScroll: true });
  getSelection().setBaseAndExtent(...point(from), ...point(to));
  el.scrollIntoView({ block: "nearest" });
}

export class OwnEditor {
  constructor(core, el) {
    this.core = core;
    this.el = h("div", { class: "op-rows" });
    this.els = new Map();
    el.append(this.el);
    this.paint();
    this.el.addEventListener("keydown", (e) => this.keydown(e));
    this.el.addEventListener("input", (e) => !e.isComposing && this.input());
    this.el.addEventListener("compositionend", () => this.input());
    this.el.addEventListener("beforeinput", (e) => {
      if (this.core.busy) return e.preventDefault();
      // After **bold** the browser would go on in bold. There is no way to tell it, so we type ourselves.
      const caret = this.plainAt !== undefined && e.inputType === "insertText" && this.caret();
      if (caret && caret.from === this.plainAt) {
        e.preventDefault();
        this.edit(["replace", caret.from, caret.to, [[e.data, []]]], caret.from + e.data.length);
      }
      this.plainAt = undefined;
      if (e.inputType === "insertParagraph" || e.inputType === "insertLineBreak" || e.inputType.startsWith("format")) e.preventDefault();
    });
    this.el.addEventListener("paste", (e) => this.paste(e));
    this.el.addEventListener("focusin", (e) => this.enter(e.target.closest("[data-row]")?.dataset.row));
    this.el.addEventListener("focusout", (e) => this.painting || e.relatedTarget?.closest?.(".op-pop") || this.enter(null));
    this.el.addEventListener("mousedown", (e) => {
      const id = e.target.closest(".op-text")?.closest("[data-row]").dataset.row;
      if (id && !e.target.closest("a")) this.enter(id);
    });
    this.el.addEventListener("click", (e) => this.click(e));
    dragging(core, this.el, { indent: 18, left: 12 });
  }

  destroy() {}
  rowEl(id) { return this.els.get(id); }
  textEl(id) { return this.els.get(id)?.querySelector(".op-text"); }
  current() { return this.id; }

  enter(id) {
    if (this.id === id) return;
    this.id = id;
    this.paint();
  }

  caret() {
    const el = this.textEl(this.id), sel = getSelection();
    if (!el || !sel.rangeCount || !el.contains(sel.anchorNode)) return null;
    const r = sel.getRangeAt(0);
    return { id: this.id, from: offset(el, r.startContainer, r.startOffset), to: offset(el, r.endContainer, r.endOffset) };
  }

  // Creates, updates and orders the elements by hand. Removing or moving the
  // focused one fires focusout in the middle of it.
  paint() {
    this.painting = true;
    this.repaint();
    this.painting = false;
  }

  repaint() {
    const { rows, folds, ghost } = this.core, hidden = R.hiddenIds(rows, folds);
    const list = rows.length ? rows : [{ id: ghost, level: 0, runs: [], ghost: true }];
    for (const [id, el] of this.els) if (!list.some((r) => r.id === id)) (el.remove(), this.els.delete(id));
    let before = this.el.firstChild;
    list.forEach((row, i) => {
      let el = this.els.get(row.id);
      if (!el) {
        el = h("div", { "data-row": row.id },
          h("button", { type: "button", class: "op-fold", tabindex: "-1", "data-fold": true, "aria-label": "Auf- und zuklappen" }),
          h("div", { class: "op-body" }, h("div", { class: "op-text", contenteditable: "true", spellcheck: "false" }), h("div", { class: "op-preview" })),
          h("span", { class: "op-actions" },
            h("button", { type: "button", tabindex: "-1", class: "op-trash", title: "Löschen", onmousedown: (e) => e.preventDefault(), onclick: (e) => this.core.remove(row.id, e.target) }, "✕"),
            h("span", { class: "op-grip", "data-handle": true, title: "Ziehen zum Verschieben" }, "⠿")));
        this.els.set(row.id, el);
      }
      const below = row.ghost ? 0 : R.kids(rows, i), current = row.id === this.id;
      el.className = ["op-row", below && "has-kids", below && folds.has(row.id) && "is-folded", hidden.has(row.id) && "is-hidden", current && "is-current",
        row.ghost && "is-ghost", !row.runs.length && "is-empty", row.level === 0 && "is-top"].filter(Boolean).join(" ");
      el.dataset.below = below;
      el.style.setProperty("--level", row.level);
      const [first, ...more] = R.text(row.runs).split("\n");
      const shown = current || !more.length ? row.runs : R.slice(row.runs, 0, first.length);
      const text = el.querySelector(".op-text"), key = JSON.stringify(shown);
      if (text.dataset.key !== key) {
        if (JSON.stringify(read(text)) !== key) text.replaceChildren(render(shown));
        text.dataset.key = key;
      }
      el.querySelector(".op-preview").textContent = current ? "" : more.join(" · ");
      if (el === before) before = before.nextSibling;
      else this.el.insertBefore(el, before);
    });
  }

  refresh() { this.paint(); }
  focus() { this.textEl(this.id)?.focus(); }

  sync(focus) {
    if (focus) this.id = focus.id;
    this.paint();
    const el = focus && this.textEl(focus.id);
    if (el) place(el, focus.pos);
  }

  remote(id, pos, runs) {
    const caret = this.caret(), n = R.len(runs);
    this.paint();
    if (caret?.id === id) place(this.textEl(id), caret.from >= pos ? caret.from + n : caret.from, caret.to >= pos ? caret.to + n : caret.to);
  }

  press(key) {
    const caret = this.caret();
    if (!caret) return;
    if (key.key.length === 1) return this.edit(["replace", caret.from, caret.to, [[key.key, []]]], caret.from + 1);
    if (!this.perform(actionFor(key), caret) && key.key === "Backspace" && caret.from > 0)
      this.edit(["replace", caret.from - (caret.from === caret.to ? 1 : 0), caret.to, []], caret.from - 1);
  }

  // We change the text ourselves, instead of the browser.
  edit(op, from, to = from) {
    const id = this.id;
    this.core.type(id, op);
    this.paint();
    place(this.textEl(id), from, to);
  }

  input() {
    const id = this.id, el = this.textEl(id), caret = this.caret();
    if (!el) return;
    const row = this.core.rows.find((r) => r.id === id), before = row?.runs || [], after = read(el);
    const op = difference(before, after, caret?.from ?? Infinity);
    if (!op) return;
    this.core.type(id, op);
    el.dataset.key = JSON.stringify(after);
    if (!row || !before.length !== !after.length) this.paint();
    // **bold** and friends
    const typed = R.text(after).slice(0, caret?.from);
    for (const [pattern, name] of [[/\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, "strong"], [/(?<![*\w])\*([^\s*](?:[^*]*[^\s*])?)\*$/, "em"], [/~~([^\s~](?:[^~]*[^\s~])?)~~$/, "strike"], [/`([^`]+)`$/, "code"]]) {
      const m = typed.match(pattern);
      if (!m) continue;
      const start = typed.length - m[0].length;
      this.edit(["replace", start, typed.length, [[m[1], [name]]]], start + m[1].length);
      this.plainAt = start + m[1].length;
      return;
    }
  }

  keydown(e) {
    if (this.core.busy) return this.core.hold(e);
    const caret = this.caret();
    if (caret && this.perform(actionFor(e), caret, e)) e.preventDefault();
  }

  perform(action, caret, e) {
    if (!action) {
      const size = this.textEl(caret.id).textContent.length, plain = e && !e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey && caret.from === caret.to;
      if (plain && e.key === "ArrowLeft" && caret.from === 0) return this.cross("left");
      if (plain && e.key === "ArrowRight" && caret.from === size) return this.cross("right");
      return false;
    }
    if (action === "up" || action === "down") {
      const box = this.textEl(caret.id).getBoundingClientRect(), r = getSelection().getRangeAt(0).getClientRects()[0];
      if (r && (action === "up" ? r.top - box.top > r.height * 0.8 : box.bottom - r.bottom > r.height * 0.8)) return false;
      return this.cross(action, r ? r.left : box.left);
    }
    if (action === "newline") return this.edit(["replace", caret.from, caret.to, [["\n", []]]], caret.from + 1), true;
    if (action === "link") return this.link(caret), true;
    if (action.startsWith("mark:")) {
      if (caret.from === caret.to) return notice("Ohne Bibliothek geht das hier nur mit markiertem Text."), true;
      const name = action.slice(5), runs = R.slice(this.core.rows.find((r) => r.id === caret.id).runs, caret.from, caret.to);
      return this.edit(["mark", caret.from, caret.to, name, !runs.every(([, m]) => m.includes(name))], caret.from, caret.to), true;
    }
    return structural(this.core, action, caret, this.rowEl(caret.id));
  }

  link({ from, to }, href) {
    if (from === to) return notice("Erst Text markieren, dann verlinken.");
    const id = this.id, rect = this.rowEl(id).getBoundingClientRect();
    const set = (op) => { this.id = id; this.edit(op, to); };
    linkEditor(rect, href, {
      save: (url) => set(["mark", from, to, `link:${url}`, true]),
      remove: href && (() => set(["mark", from, to, `link:${href}`, false])),
    });
  }

  click(e) {
    const a = e.target.closest("a.op-link");
    if (!a) return;
    e.preventDefault();
    openLink(a.getAttribute("href"));
  }

  paste(e) {
    e.preventDefault();
    const plain = e.clipboardData.getData("text/plain").replace(/\r/g, "");
    this.core.busy ? this.core.held.push({ run: () => this.insert(plain) }) : this.insert(plain);
  }

  insert(plain) {
    const caret = this.caret(), urls = onlyLinks(plain);
    if (!caret) return;
    if (urls?.length === 1 && caret.from !== caret.to) return this.edit(["mark", caret.from, caret.to, `link:${urls[0]}`, true], caret.to);
    if (urls?.length > 1) {
      const links = urls.map((url) => ({ id: crypto.randomUUID(), url }));
      return this.core.run({ type: "links", id: caret.id, links, folded: this.core.folds.has(caret.id) }, { id: caret.id, pos: caret.from });
    }
    this.edit(["replace", caret.from, caret.to, [[plain.trim(), []]]], caret.from + plain.trim().length);
  }

  cross(dir, x) {
    const rows = this.core.rows, hidden = R.hiddenIds(rows, this.core.folds), back = dir === "up" || dir === "left";
    const visible = rows.filter((r) => !hidden.has(r.id));
    const next = visible[visible.findIndex((r) => r.id === this.id) + (back ? -1 : 1)];
    if (!next) return false;
    this.enter(next.id);
    const el = this.textEl(next.id);
    place(el, back ? R.len(next.runs) : 0);
    if (x !== undefined && next.runs.length) {
      const r = getSelection().getRangeAt(0).getClientRects()[0] || el.getBoundingClientRect();
      const hit = document.caretRangeFromPoint?.(x, (r.top + r.bottom) / 2);
      if (hit && el.contains(hit.startContainer)) place(el, offset(el, hit.startContainer, hit.startOffset));
    }
    return true;
  }
}
