// PROTOTYPE, throwaway. What variants A and B share: ProseMirror for our few
// styles, and translating what it did into our commands.
import { state as S, view as V, model as M, transform as T, keymap as K, commands as C, history as H, inputrules as I } from "@/vendor/prosemirror.js";
import { URL_PATTERN, actionFor, structural, linkEditor, linkCard, openLink, onlyLinks, notice } from "./ui.js";

export const { TextSelection, Plugin } = S;
export const { Decoration, DecorationSet, EditorView } = V;

export const schema = new M.Schema({
  nodes: {
    doc: { content: "line+" },
    line: {
      content: "inline*",
      attrs: { id: { default: null }, level: { default: 0 } },
      parseDOM: ["p", "div", "li", "h1", "h2", "h3", "h4", "blockquote", "pre", "tr"].map((tag) => ({ tag })),
      toDOM: () => ["div", 0],
    },
    text: { group: "inline" },
    br: { group: "inline", inline: true, selectable: false, parseDOM: [{ tag: "br" }], toDOM: () => ["br"] },
  },
  marks: {
    link: { attrs: { href: {} }, inclusive: false, parseDOM: [{ tag: "a[href]", getAttrs: (el) => (/^(https?:|mailto:)/.test(el.getAttribute("href")) ? { href: el.getAttribute("href") } : false) }], toDOM: (m) => ["a", { href: m.attrs.href, class: "op-link" }, 0] },
    em: { parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
    strong: { parseDOM: [{ tag: "b" }, { tag: "strong" }, { style: "font-weight=bold" }], toDOM: () => ["strong", 0] },
    strike: { parseDOM: [{ tag: "s" }, { tag: "del" }], toDOM: () => ["s", 0] },
    code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
  },
});

const markOf = (name) => (name.startsWith("link:") ? schema.marks.link.create({ href: name.slice(5) }) : schema.marks[name].create());
const nameOf = (mark) => (mark.type.name === "link" ? `link:${mark.attrs.href}` : mark.type.name);

export function nodesOf(runs) {
  return runs.flatMap(([text, names]) => {
    const marks = M.Mark.setFrom(names.map(markOf));
    return text.split("\n").flatMap((part, i) => [
      ...(i ? [schema.nodes.br.create(null, null, marks)] : []),
      ...(part ? [schema.text(part, marks)] : []),
    ]);
  });
}
export function runsOf(fragment) {
  const runs = [];
  fragment.forEach((node) => {
    const marks = node.marks.map(nameOf).sort(), text = node.isText ? node.text : "\n";
    const last = runs[runs.length - 1];
    if (last && String(last[1]) === String(marks)) last[0] += text;
    else runs.push([text, marks]);
  });
  return runs;
}
export const lineOf = ({ id, level, runs }) => schema.nodes.line.create({ id, level }, nodesOf(runs));

// Formatted text outside the editor, for the two versions of a conflict.
const serializer = M.DOMSerializer.fromSchema(schema);
export const runsDOM = (runs) => serializer.serializeFragment(M.Fragment.from(nodesOf(runs)));

// What did the person do? null if it touched more than one node at once.
function opsOf(tr) {
  const found = [];
  for (let i = 0; i < tr.steps.length; i++) {
    const step = tr.steps[i], $from = tr.docs[i].resolve(step.from), $to = tr.docs[i].resolve(step.to);
    if (!$from.sameParent($to) || !$from.parent.isTextblock) return null;
    const id = $from.parent.attrs.id, from = $from.parentOffset, to = $to.parentOffset;
    if (step instanceof T.ReplaceStep) {
      let { content, openStart } = step.slice;
      if (openStart && content.childCount === 1) content = content.firstChild.content;
      let inline = true;
      content.forEach((n) => (inline &&= n.isInline));
      if (!inline) return null;
      found.push([id, ["replace", from, to, runsOf(content)]]);
    } else if (step instanceof T.AddMarkStep) found.push([id, ["mark", from, to, nameOf(step.mark), true]]);
    else if (step instanceof T.RemoveMarkStep) found.push([id, ["mark", from, to, nameOf(step.mark), false]]);
    else return null;
  }
  return found;
}

// Node id and positions of the cursor; null if the selection spans nodes.
export function caretOf(state) {
  const { $from, $to } = state.selection;
  return $from.sameParent($to) ? { id: $from.parent.attrs.id, from: $from.parentOffset, to: $to.parentOffset } : null;
}

const markRule = (pattern, name) =>
  new I.InputRule(pattern, (state, match, start, end) => {
    const text = match[match.length - 1], mark = schema.marks[name].create();
    return state.tr.replaceWith(start, end, schema.text(text, [mark])).removeStoredMark(mark);
  });
const rules = I.inputRules({
  rules: [
    markRule(/\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, "strong"),
    markRule(/(?<![*\w])\*([^\s*](?:[^*]*[^\s*])?)\*$/, "em"),
    markRule(/~~([^\s~](?:[^~]*[^\s~])?)~~$/, "strike"),
    markRule(/`([^`]+)`$/, "code"),
  ],
});

// The link at a position: from a mark, or a bare URL in the text.
export function linkAt(doc, pos) {
  const $pos = doc.resolve(pos), start = $pos.start();
  let found = null, at = start;
  $pos.parent.forEach((node) => {
    const mark = node.marks.find((m) => m.type === schema.marks.link);
    if (mark && pos >= at && pos <= at + node.nodeSize) {
      if (found?.href === mark.attrs.href && found.to === at) found.to = at + node.nodeSize;
      else found = { from: at, to: at + node.nodeSize, href: mark.attrs.href };
    }
    at += node.nodeSize;
  });
  if (found) return found;
  for (const m of textOf($pos.parent).matchAll(URL_PATTERN)) {
    const from = start + m.index, to = from + m[0].length;
    if (pos >= from && pos <= to) return { from, to, href: m[0], bare: true };
  }
  return null;
}
const textOf = (line) => line.textBetween(0, line.content.size, "", "\n");

function linkDecorations(doc, icons) {
  const out = [];
  doc.forEach((line, offset) => {
    const start = offset + 1;
    const icon = (pos, href) => {
      if (!icons) return;
      const size = /[\uDC00-\uDFFF]/.test(doc.textBetween(pos - 1, pos)) ? 2 : 1;
      out.push(Decoration.inline(pos - size, pos, { class: "op-link-end", "data-href": href }));
    };
    for (const m of textOf(line).matchAll(URL_PATTERN)) {
      out.push(Decoration.inline(start + m.index, start + m.index + m[0].length, { class: "op-link" }));
      icon(start + m.index + m[0].length, m[0]);
    }
    let at = start;
    line.forEach((node) => {
      at += node.nodeSize;
      const mark = node.marks.find((m) => m.type === schema.marks.link);
      if (mark) icon(at, mark.attrs.href);
    });
  });
  return out;
}

// The arrow is drawn after the last character: a click right of the text means it.
function arrowHref(event) {
  const el = event.target.closest?.(".op-link-end");
  if (!el) return null;
  const range = document.createRange();
  range.selectNodeContents(el);
  return event.clientX > range.getBoundingClientRect().right ? el.dataset.href : null;
}

const rectAt = (view, from, to) => {
  const a = view.coordsAtPos(from), b = view.coordsAtPos(to);
  return { left: a.left, top: a.top, bottom: b.bottom };
};

export function toggle(view, name) {
  C.toggleMark(schema.marks[name])(view.state, view.dispatch);
  view.focus();
}

export function editLink(view, at) {
  const { from, to, empty } = view.state.selection;
  const link = at || linkAt(view.state.doc, from);
  if (!link && empty) return notice("Erst Text markieren, dann verlinken.");
  if (!caretOf(view.state)) return;
  const range = link || { from, to };
  linkEditor(rectAt(view, range.from, range.to), link?.href, {
    save: (href) => {
      const tr = view.state.tr;
      if (link?.bare) tr.insertText(href, range.from, range.to);
      else {
        if (link) tr.removeMark(range.from, range.to, schema.marks.link);
        tr.addMark(range.from, range.to, schema.marks.link.create({ href }));
      }
      view.dispatch(tr);
      view.focus();
    },
    remove: link && !link.bare && (() => {
      view.dispatch(view.state.tr.removeMark(range.from, range.to, schema.marks.link));
      view.focus();
    }),
    onClose: () => view.focus(),
  });
}

// doc: the editor's document. cross(dir, x): move the cursor to another node.
export function createView({ mount, doc, core, links, cross, rowEl, plugins = [], nodeViews, onUpdate, attributes }) {
  const perform = (action) => {
    const caret = caretOf(view.state);
    if (!action) return false;
    if (!caret) {
      if (/^(split|merge|indent|outdent|move|remove)/.test(action)) return notice("Das geht nur mit einem Node auf einmal."), true;
      return false;
    }
    if (action === "up" || action === "down") {
      if (!view.state.selection.empty || !view.endOfTextblock(action)) return false;
      return cross(action, view.coordsAtPos(view.state.selection.head).left);
    }
    if (action === "newline") return view.dispatch(view.state.tr.replaceSelectionWith(schema.nodes.br.create()).scrollIntoView()), true;
    if (action === "link") return editLink(view), true;
    if (action.startsWith("mark:")) return toggle(view, action.slice(5)), true;
    return structural(core, action, caret, rowEl(caret.id));
  };

  const view = new EditorView(mount, {
    state: S.EditorState.create({
      doc,
      plugins: [
        ...plugins,
        new Plugin({ props: { decorations: (state) => DecorationSet.create(state.doc, linkDecorations(state.doc, links === "icon")) } }),
        rules,
        H.history(),
        K.keymap({ "Mod-z": H.undo, "Mod-Shift-z": H.redo, "Mod-y": H.redo }),
      ],
    }),
    nodeViews,
    attributes,
    handleKeyDown(_view, event) {
      if (core.busy) return core.hold(event), true;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const c = caretOf(view.state);
        if (event.shiftKey || event.metaKey || event.altKey || event.ctrlKey || !c || c.from !== c.to) return false;
        const size = view.state.selection.$from.parent.content.size;
        if (event.key === "ArrowLeft" && c.from === 0) return cross("left");
        if (event.key === "ArrowRight" && c.from === size) return cross("right");
        return false;
      }
      return perform(actionFor(event));
    },
    handleTextInput: () => core.busy || (!caretOf(view.state) && (notice("Das geht nur mit einem Node auf einmal."), true)),
    handleClick(_view, pos, event) {
      const link = event.target.closest?.(".op-link") && linkAt(view.state.doc, pos);
      if (!link) return false;
      if (event.metaKey || event.ctrlKey) return openLink(link.href), true;
      if (links === "card") linkCard(rectAt(view, link.from, link.to), link.href, () => editLink(view, link));
      return false;
    },
    handleDOMEvents: {
      mousedown: (_view, event) => (arrowHref(event) ? (event.preventDefault(), true) : false),
      click: (_view, event) => {
        const href = arrowHref(event);
        if (href) return openLink(href), true;
        if (event.target.closest?.("a.op-link")) event.preventDefault();
        return false;
      },
    },
    handlePaste(_view, event, slice) {
      const plain = event.clipboardData.getData("text/plain");
      core.busy ? core.held.push({ run: () => core.view.view?.paste(plain, slice) }) : view.paste(plain, slice);
      return true;
    },
    clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", "\n"),
    dispatchTransaction(tr) {
      const ops = tr.docChanged && !tr.getMeta("core") ? opsOf(tr) : [];
      if (!ops) return notice("Das geht nur mit einem Node auf einmal.");
      view.updateState(view.state.apply(tr));
      ops.forEach(([id, op]) => core.type(id, op));
      onUpdate?.(view, tr);
    },
  });
  view.perform = perform;
  view.paste = (plain, slice) => {
      const caret = caretOf(view.state), urls = onlyLinks(plain);
      if (!caret) return;
      const { from, to, empty } = view.state.selection;
      if (urls?.length === 1 && !empty) {
        view.dispatch(view.state.tr.addMark(from, to, schema.marks.link.create({ href: urls[0] })));
        return;
      }
      if (urls?.length > 1) {
        const links = urls.map((url) => ({ id: crypto.randomUUID(), url }));
        core.run({ type: "links", id: caret.id, links, folded: core.folds.has(caret.id) }, { id: caret.id, pos: caret.from });
        return;
      }
      const nodes = [];
      slice.content.forEach((n) => {
        if (n.isInline) return nodes.push(n);
        if (nodes.length) nodes.push(schema.nodes.br.create());
        n.forEach((child) => nodes.push(child));
      });
      view.dispatch(view.state.tr.replaceWith(from, to, nodes).scrollIntoView());
      return;
  };
  view.press = (key) => {
    if (key.key.length === 1) view.dispatch(view.state.tr.insertText(key.key));
    else if (!perform(actionFor(key)) && key.key === "Backspace") C.deleteSelection(view.state, view.dispatch) || deleteBack(view);
  };
  return view;
}

function deleteBack(view) {
  const { from } = view.state.selection;
  if (caretOf(view.state)?.from > 0) view.dispatch(view.state.tr.delete(from - 1, from));
}

// Somebody else's text. ProseMirror moves the cursor and the undo history along.
export const insertRemote = (view, pos, runs) =>
  view.dispatch(view.state.tr.insert(pos, nodesOf(runs)).setMeta("core", true).setMeta("addToHistory", false));

// Puts the cursor into the first or last visual line of a node, below x.
export function landAt(view, start, end, dir, x) {
  const edge = dir === "up" ? end : start;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, edge)).scrollIntoView());
  const line = view.coordsAtPos(edge);
  const hit = view.posAtCoords({ left: x, top: (line.top + line.bottom) / 2 });
  if (hit && hit.pos >= start && hit.pos <= end)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, hit.pos)));
}
