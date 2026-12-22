// PROTOTYPE, throwaway. What the bar at the bottom controls.
const KEY = "outline-prototype";
const saved = JSON.parse(sessionStorage.getItem(KEY) || "{}");

// delay: there and back, in ms. mode: "instant" or "wait" after Enter, Tab, …
export const settings = { delay: 100, mode: "instant", log: false, ...saved, online: true };

export function change(part) {
  Object.assign(settings, part);
  sessionStorage.setItem(KEY, JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent("outline:settings"));
}

export const log = (entry) => window.dispatchEvent(new CustomEvent("outline:log", { detail: entry }));
export const status = (detail) => window.dispatchEvent(new CustomEvent("outline:status", { detail }));
