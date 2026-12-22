// PROTOTYPE, throwaway. See OutlinePrototype in lib/radiator_web/live/admin/episode_live.
import { Core } from "./core.js";
import { settings, change } from "./settings.js";
import { OneDocument } from "./editor.js";
import { defaultSave } from "./collab.js";
import { closePopover } from "./ui.js";

export const OutlineEditor = {
  mounted() {
    const { variant, rows, number, me, people, ghost } = this.el.dataset;
    // Each variant starts with its own way of sending; the bar can change it.
    if (settings.variant !== variant) change({ variant, save: defaultSave(variant) });
    this.core = new Core({ hook: this, rows: JSON.parse(rows), number: Number(number), me, people: JSON.parse(people), ghost });
    this.view = this.core.view = new OneDocument(this.core, this.el, variant);
    this.handleEvent("outline:incoming", (msg) => this.core.incoming(msg));
    this.onCarla = () => {
      const caret = this.view.caret();
      const id = caret?.id || this.core.rows[0]?.id;
      if (id) this.pushEventTo(this.el, "carla", { id, pos: caret?.from || 0 });
    };
    window.addEventListener("outline:carla", this.onCarla);
    this.core.status();
    window.outlinePrototype = this;
  },
  // After a real interruption the page has a new process: catch up.
  reconnected() { this.core.catchUp(); },
  destroyed() {
    window.removeEventListener("outline:carla", this.onCarla);
    closePopover();
    this.core.destroy();
    this.view.destroy();
  },
};

export const OutlineBar = {
  mounted() {
    const $ = (s) => this.el.querySelector(s), all = (s) => [...this.el.querySelectorAll(s)];
    const paint = () => {
      all("[data-delay]").forEach((b) => b.classList.toggle("is-on", Number(b.dataset.delay) === settings.delay));
      all("[data-save]").forEach((b) => b.classList.toggle("is-on", b.dataset.save === settings.save));
      $("[data-online]").classList.toggle("is-on", !settings.online);
      $("[data-online]").textContent = settings.online ? "Verbindung trennen" : "Wieder verbinden";
      $("[data-drop]").classList.toggle("is-on", !!settings.drop);
      $("[data-toggle-log]").classList.toggle("is-on", settings.log);
      $("[data-log]").hidden = !settings.log;
    };
    this.paint = paint;
    this.el.addEventListener("mousedown", (e) => e.target.closest("button") && e.preventDefault());
    this.el.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.delay) change({ delay: Number(b.dataset.delay) });
      if (b.dataset.save) change({ save: b.dataset.save });
      if (b.dataset.online !== undefined) change({ online: !settings.online });
      if (b.dataset.drop !== undefined) change({ drop: !settings.drop });
      if (b.dataset.toggleLog !== undefined) change({ log: !settings.log });
      if (b.dataset.carla !== undefined) window.dispatchEvent(new CustomEvent("outline:carla"));
      paint();
    });
    this.onSettings = () => paint();
    this.onStatus = ({ detail }) => {
      const s = $("[data-status]");
      s.textContent = !settings.online ? `Keine Verbindung, ${detail.waiting} warten` : detail.waiting ? "Speichert …" : "Gespeichert";
      s.dataset.state = !settings.online ? "off" : detail.waiting ? "busy" : "ok";
    };
    this.onLog = ({ detail }) => {
      const li = document.createElement("li");
      const result = { saved: "gespeichert", nothing: "nichts zu tun", refused: "abgelehnt", conflict: "Konflikt" }[detail.status];
      li.textContent = detail.note ? `⚠ ${detail.note}` : `#${detail.number} ${describe(detail.cmd)} → ${result}${detail.reason ? ` (${detail.reason})` : ""}, ${detail.ms} ms`;
      $("[data-log]").prepend(li);
      while ($("[data-log]").children.length > 14) $("[data-log]").lastChild.remove();
    };
    this.onKey = (e) => {
      if (e.target.closest?.("input,textarea,[contenteditable=true]") || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft") $("[data-prev]").click();
      if (e.key === "ArrowRight") $("[data-next]").click();
    };
    window.addEventListener("outline:settings", this.onSettings);
    window.addEventListener("outline:status", this.onStatus);
    window.addEventListener("outline:log", this.onLog);
    window.addEventListener("keydown", this.onKey);
    paint();
  },
  updated() { this.paint(); },
  destroyed() {
    window.removeEventListener("outline:settings", this.onSettings);
    window.removeEventListener("outline:status", this.onStatus);
    window.removeEventListener("outline:log", this.onLog);
    window.removeEventListener("keydown", this.onKey);
  },
};

function describe(cmd) {
  const ops = (cmd.ops || []).map(([kind, from, to, arg, on]) =>
    kind === "mark" ? `${on ? "" : "nicht "}${arg} ${from}–${to}` : `${from === to ? `an ${from}` : `${from}–${to}`} „${arg.map((r) => r[0]).join("").replace(/\n/g, "⏎")}“`);
  return [cmd.type, cmd.type === "split" ? `an ${cmd.from}` : "", ops.join(", ")].filter(Boolean).join(" ");
}
