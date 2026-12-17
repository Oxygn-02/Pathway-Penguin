/** Depth tiers. Names and multipliers match the server (api-server/src/lib/dive/scoring.ts). */
export const TIERS = [
  { name: "Shallows", mult: 1, key: "t0", sq: "🟦" },
  { name: "Reef", mult: 1.3, key: "t1", sq: "🟩" },
  { name: "Deep", mult: 1.7, key: "t2", sq: "🟪" },
  { name: "Abyss", mult: 2.2, key: "t3", sq: "🟥" },
];

export const ICONS = {
  t0: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="9" cy="15" r="4"/><circle cx="16" cy="8" r="2.5"/><circle cx="17.5" cy="16" r="1.5"/></svg>',
  t1: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M3 12c3-5 9-6 13-3l5-3v12l-5-3c-4 3-10 2-13-3z"/><circle cx="8" cy="11" r="1" fill="currentColor"/></svg>',
  t2: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 11a7 7 0 0 1 14 0z"/><path d="M8 11v4c0 2-1 3-1 5M12 11v9M16 11v4c0 2 1 3 1 5"/></svg>',
  t3: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l2.6 6.3L21 9l-5 4.4L17.5 20 12 16.6 6.5 20 8 13.4 3 9l6.4-.7z"/></svg>',
  miss: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>',
  check: '<svg class="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
};

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** Water colour by depth in metres: used for the ocean and the dive profile chart. */
export const WATER = [[0, "#bfe3f4"], [200, "#7cc3e3"], [600, "#3f97c4"], [1000, "#23638f"], [1600, "#133a58"], [2400, "#0a2238"], [3000, "#06172a"]];
