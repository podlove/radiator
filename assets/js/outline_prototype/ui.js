// PROTOTYPE, throwaway. Small pieces all variants share: notices, menus,
// links, keys, dragging.
import * as R from "./rules.js";

export const h = (tag, props = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children);
  return el;
};

// -- Popovers --

let open = null;
export function closePopover() {
  open?.el.remove();
  const done = open?.onClose;
  open = null;
  done?.();
}

export function popover(rect, content, { onClose, above = false } = {}) {
  closePopover();
  const el = h("div", { class: "op-pop" }, ...content);
  document.body.append(el);
  const box = el.getBoundingClientRect();
  const top = above ? rect.top - box.height - 6 : rect.bottom + 6;
  el.style.top = `${Math.max(8, Math.min(top, innerHeight - box.height - 70))}px`;
  el.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - box.width - 8))}px`;
  open = { el, onClose };
  return el;
}

document.addEventListener("mousedown", (e) => open && !open.el.contains(e.target) && closePopover(), true);
document.addEventListener("keydown", (e) => {
  if (open && e.key === "Escape") {
    e.stopPropagation();
    closePopover();
  }
}, true);

const keep = (e) => e.preventDefault();
export const button = (label, onclick, kind = "") =>
  h("button", { type: "button", class: `op-btn ${kind}`, onmousedown: keep, onclick }, label);

export function confirmDelete(anchor, below, yes, no) {
  const label = below === 1 ? "Der Node darunter wird mitgelöscht." : `Die ${below} Nodes darunter werden mitgelöscht.`;
  let sure = false;
  const ok = button("Löschen", () => { sure = true; closePopover(); yes(); }, "op-danger");
  popover(anchor.getBoundingClientRect(), [h("p", {}, label), h("div", { class: "op-pop-row" }, ok, button("Abbrechen", closePopover))], {
    onClose: () => sure || no?.(),
  });
  ok.focus();
}

export function menu(rect, items) {
  popover(rect, [h("div", { class: "op-menu" }, ...items.map(([label, hint, go, kind]) =>
    h("button", { type: "button", class: `op-menu-item ${kind || ""}`, onmousedown: keep, onclick: () => { closePopover(); go(); } },
      h("span", {}, label), h("kbd", {}, hint))))]);
}

let noticeTimer;
export function notice(message, text) {
  document.querySelector(".op-notice")?.remove();
  const el = h("div", { class: "op-notice", role: "status" }, h("span", {}, message));
  if (text) el.append(h("q", {}, text), button("Kopieren", () => navigator.clipboard.writeText(text)));
  el.append(button("✕", () => el.remove()));
  document.body.append(el);
  clearTimeout(noticeTimer);
  if (!text) noticeTimer = setTimeout(() => el.remove(), 5000);
}

// -- Links --

export const URL_PATTERN = /https?:\/\/[^\s]+/g;
export const onlyLinks = (text) => {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.length && lines.every((l) => /^https?:\/\/\S+$/.test(l)) ? lines : null;
};
const safe = (href) => (/^(https?:\/\/|mailto:)/.test(href) ? href : `https://${href}`);
export const openLink = (href) => window.open(safe(href), "_blank", "noopener");

export function linkEditor(rect, href, { save, remove, onClose }) {
  const input = h("input", { class: "op-input", type: "text", value: href || "", placeholder: "https://…" });
  let done = false;
  const go = () => { done = true; closePopover(); input.value.trim() ? save(safe(input.value.trim())) : remove?.(); };
  input.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), go()));
  popover(rect, [h("div", { class: "op-pop-row" }, input, button("Fertig", go, "op-primary"),
    ...(href && remove ? [button("Entfernen", () => { done = true; closePopover(); remove(); })] : []))], { onClose: () => done || onClose?.() });
  input.focus();
  input.select();
}

export function linkCard(rect, href, edit) {
  popover(rect, [h("div", { class: "op-pop-row" }, h("span", { class: "op-card-url" }, href),
    button("Öffnen ↗", () => { closePopover(); openLink(href); }, "op-primary"), button("Ändern", () => { closePopover(); edit(); }))]);
}

// -- Keys --

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = mac ? "⌘" : "Strg+";
const MARKS = { b: "strong", i: "em", e: "code" };

export function actionFor(e) {
  if (e.isComposing) return null;
  const mod = mac ? e.metaKey : e.ctrlKey;
  if (e.key === "Enter") return e.shiftKey ? "newline" : "split";
  if (e.key === "Backspace") return mod && e.shiftKey ? "remove" : "merge_prev";
  if (e.key === "Delete") return "merge_next";
  if (e.key === "Tab") return e.shiftKey ? "outdent" : "indent";
  if (e.key === "ArrowUp") return e.altKey ? "move_up" : mod ? "fold" : e.shiftKey ? null : "up";
  if (e.key === "ArrowDown") return e.altKey ? "move_down" : mod ? "unfold" : e.shiftKey ? null : "down";
  if (!mod) return null;
  const key = e.key.toLowerCase();
  if (key === "k") return "link";
  if (key === "x" && e.shiftKey) return "mark:strike";
  return !e.shiftKey && MARKS[key] ? `mark:${MARKS[key]}` : null;
}

// Handles split, merge, indent, move, fold and delete. Returns whether it did.
export function structural(core, action, caret, rowEl) {
  const { id, from } = caret;
  if (action === "remove") return core.remove(id, rowEl), true;
  if (action === "fold" || action === "unfold") return core.setFold(id, action === "fold"), true;
  if (!["split", "merge_prev", "merge_next", "indent", "outdent", "move_up", "move_down"].includes(action)) return false;
  if (!core.rows.length) return action !== "merge_next";
  const found = R.decide(action, { rows: core.rows, folds: core.folds, ...caret });
  if (!found) return false;
  if (found.unfold) core.setFold(found.unfold, false);
  if (found.cmd) core.run(found.cmd, { id, pos: from });
  return true;
}

// -- Dragging: the gap decides the line, left and right decide the depth --

export function dragging(core, container, { indent, left, onClick }) {
  container.addEventListener("pointerdown", (down) => {
    const handle = down.target.closest("[data-handle]");
    if (!handle || down.button !== 0) return;
    down.preventDefault();
    const id = handle.closest("[data-row]").dataset.row;
    const line = h("div", { class: "op-drop" });
    let target = null, active = false;

    const move = (e) => {
      if (!active && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      if (!active) {
        active = true;
        document.body.append(line);
        document.body.classList.add("op-dragging");
      }
      const rows = core.rows, hidden = R.hiddenIds(rows, core.folds), i = R.find(rows, id), stop = R.end(rows, i);
      const visible = rows.map((row, k) => ({ row, k, el: container.querySelector(`[data-row="${row.id}"]`) }))
        .filter(({ row, k, el }) => el && !hidden.has(row.id) && (k < i || k >= stop));
      rows.forEach((row, k) => container.querySelector(`[data-row="${row.id}"]`)?.classList.toggle("is-dragged", k >= i && k < stop));
      let at = visible.findIndex(({ el }) => e.clientY < el.getBoundingClientRect().top + el.offsetHeight / 2);
      if (at < 0) at = visible.length;
      const above = visible[at - 1], below = visible[at];
      const box = container.getBoundingClientRect();
      const closed = above && core.folds.has(above.row.id) && R.kids(rows, above.k) > 0;
      const max = above ? above.row.level + (closed ? 0 : 1) : 0, min = below ? below.row.level : 0;
      const wanted = Math.round((e.clientX - box.left - left) / indent);
      const level = Math.max(Math.min(min, max), Math.min(max, wanted));
      let parent = null, prev = null;
      if (above) {
        let k = above.k;
        while (k >= 0 && rows[k].level > level) k = R.parentIndex(rows, k);
        if (rows[k].level === level) {
          prev = rows[k].id;
          const p = R.parentIndex(rows, k);
          parent = p >= 0 ? rows[p].id : null;
        } else parent = rows[k].id;
      }
      target = { parent, prev };
      const y = below ? below.el.getBoundingClientRect().top : above ? above.el.getBoundingClientRect().bottom : box.top;
      Object.assign(line.style, { top: `${y - 1}px`, left: `${box.left + left + level * indent}px`, width: `${box.width - left - level * indent}px` });
    };

    const up = (e) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("keydown", cancel, true);
      line.remove();
      document.body.classList.remove("op-dragging");
      container.querySelectorAll(".is-dragged").forEach((el) => el.classList.remove("is-dragged"));
      if (active && target && e) core.run({ type: "move", id, ...target }, { id, pos: 0 });
      else if (!active) onClick?.(id, handle);
    };
    const cancel = (e) => e.key === "Escape" && ((target = null), up());
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("keydown", cancel, true);
  });
  container.addEventListener("click", (e) => {
    const fold = e.target.closest("[data-fold]");
    if (fold) core.toggleFold(fold.closest("[data-row]").dataset.row);
  });
}

export const commandMenu = (core, view, id, anchor) => {
  const run = (type) => () => core.run({ type, id }, { id, pos: 0 });
  menu(anchor.getBoundingClientRect(), [
    ["Einrücken", "Tab", run("indent")],
    ["Ausrücken", "⇧Tab", run("outdent")],
    ["Nach oben", "⌥↑", run("move_up")],
    ["Nach unten", "⌥↓", run("move_down")],
    ["Löschen", `${MOD}⇧⌫`, () => core.remove(id, anchor), "op-danger"],
  ]);
};
