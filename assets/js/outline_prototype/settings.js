// PROTOTYPE, throwaway. What the bar at the bottom controls, per browser tab.
const KEY = "outline-prototype-together";
const saved = JSON.parse(sessionStorage.getItem(KEY) || "{}");

// delay: there and back, in ms. save: when typing is sent: "key", "pause" or "leave".
// online and drop (lose the next message) start fresh with every page.
export const settings = { delay: 100, save: "pause", log: false, variant: null, ...saved, online: true, drop: false };

export function change(part) {
  Object.assign(settings, part);
  const { online, drop, ...keep } = settings;
  sessionStorage.setItem(KEY, JSON.stringify(keep));
  window.dispatchEvent(new CustomEvent("outline:settings"));
}

export const log = (entry) => window.dispatchEvent(new CustomEvent("outline:log", { detail: entry }));
export const status = (detail) => window.dispatchEvent(new CustomEvent("outline:status", { detail }));
