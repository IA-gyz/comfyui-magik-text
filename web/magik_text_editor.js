// Magik Text editor widget: the DOM text editor (class MagikTextEditor), its styles,
// syntax highlighting, comment stripping, per-node UI scale control, and the widget
// bridge (upgradeWidget). Imported by magik_text_panels.js and magik_text.js.

import { app } from "../../scripts/app.js";
import { openAnatomy as openAnatomyWidget } from "./prompt_anatomy_ui.js";

const EDITOR_HEIGHT = 200;
// Height floors, in px (pre-UI-scale). MIN_HEIGHT is the minimum the editor's
// configured height may be set to (setHeight clamps to it). MIN_BODY_HEIGHT is
// the minimum visible TEXT AREA on top of the chrome rows (menu/toolbar/cards/
// title/handle); the rendered height is max(configured, chrome + MIN_BODY_HEIGHT)
// (see currentHeight()), so at large UI scales the node can end up taller than
// MIN_HEIGHT. COLLAPSED_HEIGHT is likewise only a FLOOR, not the collapsed
// height: collapsed renders max(COLLAPSED_HEIGHT, chromeHeight()) so the chrome
// rows stay usable when scaled up.
const MIN_HEIGHT = 120;
const COLLAPSED_HEIGHT = 48;
const MIN_BODY_HEIGHT = 48;
const DEFAULT_FONT_SIZE = 24;
// Tooltip for the "Fit Text" button; fitText() rewrites it when the 8 px floor
// cannot make the text fit (see fitText()).
const FIT_TEXT_HINT =
  "Fit Text: adjust this panel's font size so the text fits the panel height without scrolling";
const INDENT = "  ";
const CARDS_KEY = "magik-text.cards.v1";
const CARDS_REVISION_KEY = `${CARDS_KEY}.revision`;
const CARDS_EVENT = "magik-text-cards-changed";
const CARDS_RELOAD_EVENT = "magik-text-cards-reloaded";
const CARDS_ERROR_EVENT = "magik-text-cards-error";
const UI_SCALE_KEY = "magik-text.ui-scale.v1"; // legacy global key, imported once per node
const UI_SCALE_PROP = "magik-ui-scale"; // per-node property, travels with the workflow
const UI_SCALE_STEPS = [0.75, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const TOKEN_RE = /(\/\*[\s\S]*?(?:\*\/|$))|((?:^|[\n\r])[ \t]*)(#[^\n\r]*)|(\([^()\n]*:-?\d+(?:\.\d+)?\))|(\[[^\]\n]*(?:\||:\d)[^\]\n]*\])|(<[^<>\n]+>)/g;

const CSS = `
.magik-text-editor {
  --u: 1;
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  background: var(--comfy-input-bg, #202020);
  border: 1px solid var(--border-color, #333);
  border-radius: calc(6px * var(--u));
  overflow: hidden;
}
.magik-toolbar {
  display: flex;
  align-items: center;
  gap: calc(2px * var(--u));
  flex: 0 0 auto;
  padding: calc(2px * var(--u)) calc(4px * var(--u));
  border-bottom: 1px solid var(--border-color, #333);
  background: var(--comfy-menu-bg, #262626);
}
.magik-toolbar button,
.magik-menu-row button {
  background: transparent;
  color: var(--fg-color, #ddd);
  border: 1px solid transparent;
  border-radius: calc(4px * var(--u));
  font: calc(11px * var(--u))/1.6 monospace;
  padding: 0 calc(6px * var(--u));
  cursor: pointer;
}
.magik-toolbar button:hover,
.magik-menu-row button:hover {
  background: var(--comfy-input-bg, #383838);
  border-color: var(--border-color, #444);
}
.magik-toolbar button.active,
.magik-menu-row button.active {
  border-color: var(--fg-color, #ddd);
}
.magik-menu-row {
  display: flex;
  align-items: center;
  gap: calc(2px * var(--u));
  flex: 0 0 auto;
  padding: calc(2px * var(--u)) calc(4px * var(--u));
  border-bottom: 1px solid var(--border-color, #333);
  background: var(--comfy-menu-bg, #262626);
}
.magik-menu-row .magik-ui-slider {
  width: calc(80px * var(--u));
  accent-color: #4da3ff;
  cursor: pointer;
}
.magik-toolbar .magik-ui-slider {
  width: calc(70px * var(--u));
  align-self: center;
  accent-color: #4da3ff;
  cursor: pointer;
}
.magik-toolbar button.magik-spell.active {
  border-color: #6a9955;
  color: #6a9955;
}
.magik-toolbar button.magik-wild.active {
  border-color: #c586c0;
  color: #c586c0;
}
.magik-stats {
  margin-left: auto;
  padding-right: calc(4px * var(--u));
  font: calc(10px * var(--u))/1.6 monospace;
  color: var(--descrip-text, #888);
  white-space: nowrap;
  user-select: none;
}
.magik-cards {
  display: flex;
  align-items: center;
  gap: calc(4px * var(--u));
  flex: 0 0 auto;
  min-height: calc(26px * var(--u));
  padding: calc(2px * var(--u)) calc(4px * var(--u));
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--border-color, #333);
  background: var(--comfy-menu-bg, #262626);
}
.magik-storage-error {
  flex: 0 0 auto;
  padding: calc(3px * var(--u)) calc(6px * var(--u));
  color: var(--error-text, #f66);
  background: var(--comfy-input-bg, #202020);
  font: calc(11px * var(--u))/1.4 monospace;
  white-space: pre-wrap;
}
.magik-card {
  flex: 0 0 auto;
  background: var(--comfy-input-bg, #383838);
  color: var(--fg-color, #ddd);
  border: 1px solid var(--border-color, #444);
  border-radius: calc(10px * var(--u));
  font: calc(11px * var(--u))/1.6 monospace;
  padding: 0 calc(8px * var(--u));
  cursor: pointer;
  white-space: nowrap;
}
.magik-card:hover {
  border-color: var(--fg-color, #ddd);
}
.magik-card-add {
  border-style: dashed;
}
.magik-panel {
  position: absolute;
  top: calc(56px * var(--u));
  right: calc(4px * var(--u));
  z-index: 10;
  width: min(calc(340px * var(--u)), 92%);
  max-height: calc(100% - 64px * var(--u));
  overflow-y: auto;
  background: var(--comfy-menu-bg, #2a2a2a);
  border: 1px solid var(--border-color, #444);
  border-radius: calc(6px * var(--u));
  padding: calc(6px * var(--u));
  box-shadow: 0 calc(4px * var(--u)) calc(12px * var(--u)) rgba(0, 0, 0, 0.5);
}
.magik-panel-row {
  display: flex;
  gap: calc(4px * var(--u));
  align-items: flex-start;
  margin-bottom: calc(6px * var(--u));
}
.magik-panel-new {
  border-top: 1px solid var(--border-color, #333);
  padding-top: calc(6px * var(--u));
}
.magik-panel-name {
  width: calc(84px * var(--u));
  flex: 0 0 auto;
}
.magik-panel-text {
  flex: 1 1 auto;
  resize: vertical;
}
.magik-panel-name,
.magik-panel-text {
  background: var(--comfy-input-bg, #202020);
  color: var(--input-text, #ddd);
  border: 1px solid var(--border-color, #444);
  border-radius: calc(4px * var(--u));
  padding: calc(2px * var(--u)) calc(4px * var(--u));
  font: calc(11px * var(--u))/1.4 monospace;
}
.magik-panel button {
  flex: 0 0 auto;
  background: transparent;
  color: var(--fg-color, #ddd);
  border: 1px solid var(--border-color, #444);
  border-radius: calc(4px * var(--u));
  font: calc(11px * var(--u))/1.6 monospace;
  padding: 0 calc(6px * var(--u));
  cursor: pointer;
}
.magik-panel button:hover {
  background: var(--comfy-input-bg, #383838);
}
.magik-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
}
.magik-body pre,
.magik-body textarea {
  position: absolute;
  inset: 0;
  margin: 0;
  border: 0;
  padding: calc(6px * var(--u)) calc(8px * var(--u));
  font-family: monospace;
  font-size: calc(24px * var(--u));
  line-height: 1.5;
  tab-size: 4;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  box-sizing: border-box;
  scrollbar-gutter: stable;
}
.magik-body pre {
  overflow: hidden;
  pointer-events: none;
  color: var(--input-text, #ddd);
  background: transparent;
}
.magik-body pre code {
  font: inherit;
  white-space: inherit;
  overflow-wrap: inherit;
}
.magik-body textarea {
  overflow: auto;
  background: transparent;
  color: transparent;
  caret-color: var(--fg-color, #fff);
  caret-shape: bar;
  resize: none;
  outline: none;
}
.magik-title-row {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: calc(4px * var(--u));
  padding: calc(2px * var(--u)) calc(4px * var(--u));
  border-bottom: 1px solid var(--border-color, #333);
  background: var(--comfy-menu-bg, #262626);
}
.magik-panel-title {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  background: transparent;
  color: #c586c0;
  border: 1px solid transparent;
  border-radius: calc(4px * var(--u));
  font: bold calc(17px * var(--u))/1.5 monospace;
  padding: calc(2px * var(--u)) calc(6px * var(--u));
}
.magik-panel-title:hover,
.magik-panel-title:focus {
  border-color: var(--border-color, #444);
  background: var(--comfy-input-bg, #383838);
  outline: none;
}
.magik-autofit {
  flex: 0 0 auto;
  background: transparent;
  color: var(--fg-color, #ddd);
  border: 1px solid transparent;
  border-radius: calc(4px * var(--u));
  font: calc(11px * var(--u))/1.6 monospace;
  padding: 0 calc(6px * var(--u));
  cursor: pointer;
}
.magik-autofit:hover {
  background: var(--comfy-input-bg, #383838);
  border-color: var(--border-color, #444);
}
.magik-text-editor.magik-nowrap .magik-body pre,
.magik-text-editor.magik-nowrap .magik-body textarea {
  white-space: pre;
  overflow-wrap: normal;
}
.magik-toolbar-sep {
  width: 1px;
  align-self: stretch;
  margin: calc(2px * var(--u)) calc(2px * var(--u));
  background: var(--border-color, #444);
}
.magik-panels-label {
  font: calc(11px * var(--u))/1.6 monospace;
  color: var(--descrip-text, #888);
  padding: 0 calc(2px * var(--u));
  user-select: none;
  white-space: nowrap;
}
.magik-close {
  margin-left: calc(4px * var(--u));
}
.magik-close:hover {
  color: var(--error-text, #f66);
}
.magik-resize-handle {
  flex: 0 0 auto;
  height: calc(8px * var(--u));
  cursor: ns-resize;
  touch-action: none;
  border-top: 1px solid var(--border-color, #333);
  background: transparent;
}
.magik-resize-handle:hover,
.magik-resize-handle.magik-dragging {
  background: var(--border-color, #555);
}
.magik-text-editor.magik-collapsed .magik-body,
.magik-text-editor.magik-collapsed .magik-cards,
.magik-text-editor.magik-collapsed .magik-resize-handle {
  display: none;
}
.magik-text-editor.magik-collapsed {
  cursor: pointer;
}
.magik-text-editor.magik-collapsed .magik-collapse {
  border-color: #c586c0;
  color: #c586c0;
  font-weight: bold;
  padding: 0 calc(10px * var(--u));
}
.magik-text-editor.magik-connected {
  border: 2px solid #4da3ff;
  box-shadow: 0 0 0 2px rgba(77, 163, 255, 0.6), 0 0 calc(16px * var(--u)) calc(4px * var(--u)) rgba(77, 163, 255, 0.55), inset 0 0 calc(10px * var(--u)) rgba(77, 163, 255, 0.25);
}
.magik-text-editor.magik-connected .magik-panel-title {
  color: #4da3ff;
  border-color: #4da3ff;
  font-weight: bold;
  text-shadow: 0 0 calc(6px * var(--u)) rgba(77, 163, 255, 0.8);
}
.magik-color {
  width: calc(22px * var(--u));
  height: calc(20px * var(--u));
  padding: 0;
  border: 1px solid transparent;
  border-radius: calc(4px * var(--u));
  background: transparent;
  cursor: pointer;
}
.magik-color:hover {
  border-color: var(--border-color, #444);
}
.magik-link-badges {
  display: inline-flex;
  align-items: center;
  gap: calc(2px * var(--u, 1));
  margin: 0 calc(2px * var(--u, 1));
}
.magik-link-badge {
  background: hsl(var(--badge-hue, 210) 70% 42%);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: calc(8px * var(--u, 1));
  font: bold calc(11px * var(--u, 1))/1.6 monospace;
  padding: 0 calc(6px * var(--u, 1));
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.magik-link-badge:hover {
  filter: brightness(1.25);
}
.magik-link-badge.magik-drag-src {
  cursor: grabbing;
  outline: 2px solid #fff;
}
.magik-text-editor.magik-link-target {
  outline: 2px dashed #4da3ff;
  outline-offset: calc(2px * var(--u, 1));
}
.magik-c { color: #6a9955; font-style: italic; }
.magik-w { color: #569cd6; }
.magik-a { color: #ce9178; }
.magik-e { color: #c586c0; }
`;

function injectStyles() {
  if (document.getElementById("magik-text-editor-style")) return;
  const style = document.createElement("style");
  style.id = "magik-text-editor-style";
  style.textContent = CSS;
  document.head.appendChild(style);
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function highlight(value) {
  let out = "";
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(value)) !== null) {
    out += escapeHtml(value.slice(last, m.index));
    if (m[1] !== undefined) out += `<span class="magik-c">${escapeHtml(m[1])}</span>`;
    else if (m[3] !== undefined) out += `${escapeHtml(m[2])}<span class="magik-c">${escapeHtml(m[3])}</span>`;
    else if (m[4] !== undefined) out += `<span class="magik-w">${escapeHtml(m[4])}</span>`;
    else if (m[5] !== undefined) out += `<span class="magik-a">${escapeHtml(m[5])}</span>`;
    else if (m[6] !== undefined) out += `<span class="magik-e">${escapeHtml(m[6])}</span>`;
    last = m.index + m[0].length;
    if (m[0].length === 0) TOKEN_RE.lastIndex++;
  }
  out += escapeHtml(value.slice(last));
  return out + "\n";
}

// One of three synchronized implementations of the comment rules (a `#` as the
// first non-space character of a line, and /* ... */ blocks, are removed;
// everything else — including `//` and mid-line `#` — is kept):
// - comment_strip.py:strip_comments() (backend)
// - web/prompt_comments.js:stripCommentsWithMap() (Anatomy widget; same rules
//   plus an offset map back to the original text)
// tests/test_comment_strip.py and tests/test_web.mjs (incl. parity between the
// two JS copies) keep them in sync. If you change the rules, change all three.
function stripComments(text) {
  if (!text) return "";
  let out = "";
  let i = 0;
  const n = text.length;
  let lineStart = true;
  while (i < n) {
    const c = text[i];
    if (lineStart && c === "#") {
      while (i < n && text[i] !== "\n" && text[i] !== "\r") i++;
      continue;
    }
    if (c === "/" && i + 1 < n && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      // Comment delimiters and terminators still determine the original line
      // state. In particular, a block comment before # makes that # mid-line.
      for (let k = i; k < stop; k++) {
        const commented = text[k];
        if (commented === "\n" || commented === "\r") lineStart = true;
        else if (commented !== " " && commented !== "\t") lineStart = false;
      }
      i = stop;
      continue;
    }
    out += c;
    if (c === "\n" || c === "\r") lineStart = true;
    else if (c !== " " && c !== "\t") lineStart = false;
    i++;
  }
  return out;
}

let cardsMeta = null;

function cardsStorage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function loadCards() {
  cardsMeta = readCardsSnapshot(cardsStorage());
  return cardsMeta.cards;
}

let cards = loadCards();
let cardsNotice = cardsMeta.error || "";

function dispatchCardsEvent(type, detail = {}) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    const EventCtor = window.CustomEvent || (typeof CustomEvent !== "undefined" ? CustomEvent : null);
    if (EventCtor) window.dispatchEvent(new EventCtor(type, { detail }));
  } catch {
    // Event delivery must not turn a successful storage write into a UI failure.
  }
}

function notifyCardsError(message) {
  cardsNotice = String(message || "Could not save cards.");
  dispatchCardsEvent(CARDS_ERROR_EVENT, { message: cardsNotice });
}

function isCardsEntry(card) {
  return !!card && typeof card === "object" && !Array.isArray(card) && typeof card.name === "string" && typeof card.text === "string";
}

function validateCards(value) {
  if (!Array.isArray(value)) return ["cards data must be an array"];
  const problems = [];
  value.forEach((card, index) => {
    if (!isCardsEntry(card)) problems.push(`card ${index + 1} must be an object with string name and text`);
  });
  return problems;
}

function readCardsSnapshot(storage) {
  const state = { cards: [], raw: null, revision: null, problems: [], error: "", valid: false, locked: true, readError: false };
  if (!storage) {
    state.error = "Browser storage is unavailable; cards cannot be saved.";
    state.readError = true;
    return state;
  }
  let raw;
  let revision;
  try {
    raw = storage.getItem(CARDS_KEY) ?? null;
  } catch (e) {
    state.error = `Could not read cards: ${e.message}`;
    state.readError = true;
    return state;
  }
  state.raw = raw;
  try {
    revision = storage.getItem(CARDS_REVISION_KEY) ?? null;
  } catch (e) {
    state.error = `Could not read the cards revision: ${e.message}`;
    state.readError = true;
    return state;
  }
  state.revision = revision || null;
  if (raw === null) {
    state.valid = true;
    state.locked = false;
    return state;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    state.problems = [`invalid JSON: ${e.message}`];
    state.error = `Cards data is corrupt: ${state.problems[0]}`;
    return state;
  }
  state.problems = validateCards(parsed);
  if (state.problems.length) {
    // Keep a readable subset for display, but lock writes until a valid explicit
    // reset/import. The original raw string remains untouched in state.raw.
    state.cards = Array.isArray(parsed) ? parsed.filter(isCardsEntry) : [];
    state.error = `Cards data needs repair: ${state.problems.join("; ")}`;
    return state;
  }
  state.cards = parsed;
  state.valid = true;
  state.locked = false;
  return state;
}

function sameCardsSnapshot(a, b) {
  return !!a && !!b && a.raw === b.raw && a.revision === b.revision;
}

function makeCardsRevision() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function restoreCardsRevision(storage, oldRaw, oldRevision, newRevision) {
  try {
    if ((storage.getItem(CARDS_KEY) ?? null) !== oldRaw) return;
    if ((storage.getItem(CARDS_REVISION_KEY) || null) !== newRevision) return;
    if (oldRevision === null) {
      if (typeof storage.removeItem === "function") storage.removeItem(CARDS_REVISION_KEY);
      else storage.setItem(CARDS_REVISION_KEY, "");
    } else storage.setItem(CARDS_REVISION_KEY, oldRevision);
  } catch {
    // The original value is still preserved; the next write will report a
    // revision conflict rather than overwriting an unknown state.
  }
}

function writeCardsSnapshot(storage, nextCards, expected, options = {}) {
  const problems = validateCards(nextCards);
  if (problems.length) return { ok: false, error: `Cannot save cards: ${problems.join("; ")}` };
  if (!storage) return { ok: false, error: "Browser storage is unavailable; cards cannot be saved." };
  const base = expected || cardsMeta;
  if (!base || base.readError) return { ok: false, error: base?.error || "Cards snapshot is unavailable." };
  const current = readCardsSnapshot(storage);
  if (current.readError) return { ok: false, error: current.error, currentState: current };
  if (!sameCardsSnapshot(current, base)) {
    return { ok: false, conflict: true, error: "Cards changed in another tab; reload before saving.", currentState: current };
  }
  if ((base.locked || current.locked) && !options.force) {
    return { ok: false, error: base.error || current.error || "Cards data must be repaired before saving.", currentState: current };
  }
  if (!current.valid && !options.force) {
    return { ok: false, error: current.error || "Cards data must be repaired before saving.", currentState: current };
  }
  let raw;
  try {
    raw = JSON.stringify(nextCards);
  } catch (e) {
    return { ok: false, error: `Could not serialize cards: ${e.message}` };
  }
  const revision = makeCardsRevision();
  // Write the revision first. If the value write fails, the old value is still
  // in place and its revision can be restored without rolling back user data.
  // localStorage has no atomic compare-and-swap: another tab can still write
  // between the final check and setItem(). The storage event/revision check must
  // then reload or report a conflict rather than claiming this write won.
  try {
    storage.setItem(CARDS_REVISION_KEY, revision);
  } catch (e) {
    return { ok: false, error: `Could not save cards: ${e.message}`, currentState: readCardsSnapshot(storage) };
  }
  let latestRaw;
  let latestRevision;
  try {
    latestRaw = storage.getItem(CARDS_KEY) ?? null;
    latestRevision = storage.getItem(CARDS_REVISION_KEY) || null;
  } catch (e) {
    restoreCardsRevision(storage, current.raw, current.revision, revision);
    return { ok: false, error: `Could not verify cards before saving: ${e.message}`, currentState: readCardsSnapshot(storage) };
  }
  if (latestRaw !== current.raw || latestRevision !== revision) {
    return { ok: false, conflict: true, error: "Cards changed while saving; reload before retrying.", currentState: readCardsSnapshot(storage) };
  }
  try {
    storage.setItem(CARDS_KEY, raw);
  } catch (e) {
    restoreCardsRevision(storage, current.raw, current.revision, revision);
    const currentState = readCardsSnapshot(storage);
    return {
      ok: false,
      error: `Could not save cards: ${e.message}`,
      currentState,
      conflict: !sameCardsSnapshot(currentState, current),
    };
  }
  return {
    ok: true,
    raw,
    revision,
    state: { ...current, cards: nextCards, raw, revision, problems: [], error: "", valid: true, locked: false, readError: false },
  };
}

function reloadCardsFromStorage(reason = "storage") {
  const next = readCardsSnapshot(cardsStorage());
  const hadNotice = !!cardsNotice;
  const changed = !sameCardsSnapshot(next, cardsMeta) || next.error !== cardsMeta?.error || next.valid !== cardsMeta?.valid;
  cardsMeta = next;
  // A corrupt external value never replaces the last good in-memory snapshot.
  if (next.valid) cards = next.cards;
  if (!next.valid) cardsNotice = next.error || "Cards data could not be loaded safely.";
  else if (reason === "conflict") cardsNotice = "Cards changed in another tab; reloaded the newer saved cards. The stale change was not written.";
  else if (reason === "write-error") cardsNotice = "The card write outcome was uncertain; reloaded the stored cards.";
  else cardsNotice = "";
  if (changed || hadNotice || reason !== "storage") dispatchCardsEvent(CARDS_RELOAD_EVENT, { reason });
  return changed;
}

function saveCards(nextCards = cards, options = {}) {
  const result = writeCardsSnapshot(cardsStorage(), nextCards, cardsMeta, options);
  if (result.ok) {
    cards = nextCards;
    cardsMeta = result.state;
    cardsNotice = "";
    dispatchCardsEvent(CARDS_EVENT, { revision: result.revision });
    return true;
  }
  const message = result.error || "Could not save cards.";
  const current = result.currentState;
  if (result.conflict || (current && !sameCardsSnapshot(current, cardsMeta))) {
    reloadCardsFromStorage(result.conflict ? "conflict" : "write-error");
    cardsNotice = `${message} The stored cards were reloaded; no stale change was reported as saved.`;
    notifyCardsError(cardsNotice);
  } else {
    if (current) cardsMeta = current;
    cardsNotice = message;
    notifyCardsError(message);
  }
  return false;
}

// Per-panel style preferences live in localStorage under node-id keys. Since
// ComfyUI reuses node ids, keys left behind by deleted nodes would silently
// style a new node that gets the same id. Prune the orphans for this graph.
const PREF_KEY_RE = /^magik-text\.(font|height|align|color|spell)\.(\d+)\./;
function pruneOrphanPrefKeys(keepIds) {
  try {
    const doomed = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const m = PREF_KEY_RE.exec(key);
      if (m && !keepIds.has(m[2])) doomed.push(key);
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch {
    // Storage unavailable or hostile — legacy prefs stay as they are.
  }
}

function loadUiScale() {
  try {
    const v = parseFloat(localStorage.getItem(UI_SCALE_KEY) || "");
    if (Number.isFinite(v) && v > 0) return v;
  } catch {}
  return 1;
}

// Fallback for nodes that have no per-node scale yet: the old global value.
const FALLBACK_UI_SCALE = loadUiScale();
const uiScaleConfigured = new WeakMap(); // node -> re-apply callback (after workflow load)

function uiScaleStepIndex(v) {
  let best = 0;
  for (let i = 0; i < UI_SCALE_STEPS.length; i++) {
    if (Math.abs(UI_SCALE_STEPS[i] - v) < Math.abs(UI_SCALE_STEPS[best] - v)) best = i;
  }
  return best;
}

function nodeUiScale(node) {
  const p = node?.properties?.[UI_SCALE_PROP];
  return Number.isFinite(p) && p > 0 ? p : FALLBACK_UI_SCALE;
}

function saveNodeUiScale(node, v) {
  try {
    node.properties = node.properties || {};
    node.properties[UI_SCALE_PROP] = v;
  } catch {}
}

// One UI scale per node: stored in the node's properties (so it travels with the
// workflow) and applied to that node's editors only.
function makeUiScaleController(node, getEditors) {
  const setStep = (i) => {
    const idx = Math.min(UI_SCALE_STEPS.length - 1, Math.max(0, Math.round(Number(i)) || 0));
    saveNodeUiScale(node, UI_SCALE_STEPS[idx]);
    for (const e of getEditors()) if (e) e.applyUiScale();
    // applyUiScale changes widget heights (chrome×u + floor) but never resizes the
    // node, so the saved size went stale against the scaled chrome and the reload
    // render pass inflated the node (F29). Re-fit on release — the slider fires
    // this only on user interaction, when the DOM is attached and computeSize is
    // meaningful. Width stays grow-only like every other resize path in the pack.
    try {
      const cs = node.computeSize();
      const cur = node.size ?? [0, 0];
      node.setSize([Math.max(cur[0], cs[0]), cs[1]]);
      node.setDirtyCanvas(true, true);
      node.graph?.change?.();
    } catch {}
  };
  const applyAll = () => {
    for (const e of getEditors()) {
      if (!e) continue;
      e.uiScaleFn = () => nodeUiScale(node);
      e.onUiScaleStep = setStep;
    }
    for (const e of getEditors()) if (e) e.applyUiScale();
  };
  applyAll();
  uiScaleConfigured.set(node, applyAll);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function canvasScale() {
  return app.canvas?.ds?.scale || app.canvas?.scale || 1;
}

class MagikTextEditor {
  constructor(placeholder) {
    injectStyles();

    this.root = el("div", "magik-text-editor");
    this.height = EDITOR_HEIGHT;
    this.collapsed = false;
    this.heightKeyFn = null;
    this.alignKeyFn = null;
    this.colorKeyFn = null;
    this.spellKeyFn = null;
    this.collapseSet = null;
    this.fontColor = null; // null = theme default
    this.onHeightChanging = null;
    this.onHeightChanged = null;
    this.applyHeight();
    this.applyUiScale();

    const toolbar = el("div", "magik-toolbar");
    this.toolbar = toolbar;
    toolbar.addEventListener("click", (e) => {
      if (this.collapsed && e.target === toolbar && this.collapseSet) {
        this.setCollapsed(false);
        this.collapseSet(false);
        if (this.onHeightChanged) this.onHeightChanged(true);
      }
    });
    const btnLine = el("button", null, "#");
    btnLine.title = "Toggle line comment — Ctrl+/ (commented text is not output)";
    btnLine.addEventListener("click", () => this.toggleLineComment());
    const btnBlock = el("button", null, "/* */");
    btnBlock.title = "Toggle block comment — Ctrl+Shift+/ (commented text is not output)";
    btnBlock.addEventListener("click", () => this.toggleBlockComment());
    this.btnWrap = el("button", null, "wrap");
    this.btnWrap.title = "Toggle word wrap";
    this.btnWrap.addEventListener("click", () => {
      this.root.classList.toggle("magik-nowrap");
      this.btnWrap.classList.toggle("active", this.root.classList.contains("magik-nowrap"));
    });
    const fontDown = el("button", null, "A−");
    fontDown.title = "Decrease font size";
    fontDown.addEventListener("click", () => this.setFontSize(this.fontSize - 1));
    const fontUp = el("button", null, "A+");
    fontUp.title = "Increase font size";
    fontUp.addEventListener("click", () => this.setFontSize(this.fontSize + 1));
    const uiPct = `${Math.round(this.getUiScale() * 100)}%`;
    this.uiScaleSlider = document.createElement("input");
    this.uiScaleSlider.type = "range";
    this.uiScaleSlider.min = "0";
    this.uiScaleSlider.max = String(UI_SCALE_STEPS.length - 1);
    this.uiScaleSlider.step = "1";
    this.uiScaleSlider.value = String(uiScaleStepIndex(this.getUiScale()));
    this.uiScaleSlider.className = "magik-ui-slider";
    this.uiScaleSlider.title = `UI size of this node (currently ${uiPct})`;
    this.uiScaleSlider.addEventListener("input", () => {
      // While dragging, only update the label — applying the scale re-lays out
      // every panel on every tick and flickers. The resize is applied on release.
      const idx = Math.min(UI_SCALE_STEPS.length - 1, Math.max(0, parseInt(this.uiScaleSlider.value, 10) || 0));
      const pct = `${Math.round(UI_SCALE_STEPS[idx] * 100)}%`;
      this.uiScaleSlider.title = `UI size of this node (currently ${pct})`;
    });
    this.uiScaleSlider.addEventListener("change", () => {
      if (this.onUiScaleStep) this.onUiScaleStep(parseInt(this.uiScaleSlider.value, 10));
    });
    this.alignBtn = el("button", "magik-align", "L");
    this.alignBtn.title = "Text alignment: click to cycle left / center / right";
    this.alignBtn.addEventListener("click", () => {
      const order = ["left", "center", "right"];
      this.setAlign(order[(order.indexOf(this.align) + 1) % order.length]);
    });
    this.colorInput = document.createElement("input");
    this.colorInput.type = "color";
    this.colorInput.className = "magik-color";
    this.colorInput.value = "#dddddd";
    this.colorInput.title = "Text font color";
    this.colorInput.addEventListener("change", () => this.setFontColor(this.colorInput.value));
    this.spellBtn = el("button", "magik-spell", "abc");
    this.spellBtn.title = "Toggle spellcheck — misspelled words get squiggles; right-click one for corrections";
    this.spellBtn.addEventListener("click", () => this.setSpellcheck(!this.spellOn));
    this.stats = el("span", "magik-stats");
    toolbar.append(btnLine, btnBlock, this.btnWrap, fontDown, fontUp, this.uiScaleSlider, this.alignBtn, this.colorInput, this.spellBtn, this.stats);

    this.fontSize = DEFAULT_FONT_SIZE;
    this.fontKeyFn = null;
    this.align = "left";
    this.spellOn = true;

    this.storageError = el("div", "magik-storage-error");
    this.storageError.setAttribute("role", "alert");
    this.storageError.style.display = "none";
    this.cardsResetArmed = false;
    this.cardImportOpen = false;
    this.cardImportText = "";
    this.cardImportMessage = "";
    this.newCardDraft = { name: "", text: "" };
    this.activeBadgeDrag = null;
    this.activeResizeDrag = null;

    this.cardsRow = el("div", "magik-cards");
    this.renderCards();
    this.showCardsError(cardsNotice || cardsMeta.error || "");

    this.body = el("div", "magik-body");
    this.pre = document.createElement("pre");
    this.pre.setAttribute("aria-hidden", "true");
    this.code = document.createElement("code");
    this.pre.appendChild(this.code);
    this.ta = document.createElement("textarea");
    this.ta.className = "magik-input";
    this.ta.placeholder = placeholder;
    this.ta.setAttribute("data-testid", "magik-text-editor-input");
    this.body.append(this.pre, this.ta);
    this.setFontSize(DEFAULT_FONT_SIZE, false);
    this.setAlign("left", false);
    this.setSpellcheck(true, false);

    this.panel = el("div", "magik-panel");
    this.panel.style.display = "none";

    this.handle = el("div", "magik-resize-handle");
    this.handle.title = "Drag to resize this panel";
    this.handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      // Like badge drags, one pointer owns the resize; a second pointer (or a
      // cancel/blur) can never drive the height with the stale startY.
      if (this.activeResizeDrag) return;
      e.preventDefault();
      e.stopPropagation();
      const pointerId = e.pointerId;
      const win = this.handle.ownerDocument?.defaultView || window;
      const startY = e.clientY;
      const startH = this.height;
      this.handle.classList.add("magik-dragging");
      let session = null;
      const move = (ev) => {
        if (ev.pointerId !== pointerId) return;
        this.setHeight(startH + (ev.clientY - startY) / canvasScale(), false);
        if (this.onHeightChanging) this.onHeightChanging();
      };
      let ended = false;
      const end = (ev, commit = true) => {
        if (ended) return;
        // Blur has no pointerId; every pointer event must match the owner.
        if (ev && ev.pointerId !== undefined && ev.pointerId !== pointerId) return;
        ended = true;
        this.handle.classList.remove("magik-dragging");
        this.handle.removeEventListener("pointermove", move);
        this.handle.removeEventListener("pointerup", end);
        this.handle.removeEventListener("pointercancel", onCancel);
        this.handle.removeEventListener("lostpointercapture", end);
        document.removeEventListener("pointermove", move, true);
        document.removeEventListener("pointerup", end, true);
        document.removeEventListener("pointercancel", onCancel, true);
        win.removeEventListener("blur", onBlur);
        if (this.activeResizeDrag === session) this.activeResizeDrag = null;
        if (commit) {
          this.setHeight(this.height, true);
          if (this.onHeightChanged) this.onHeightChanged(true);
        } else {
          this.setHeight(startH, true);
          if (this.onHeightChanged) this.onHeightChanged(true);
        }
      };
      const onCancel = (ev) => end(ev, false);
      const onBlur = () => end(null, false);
      session = { cancel: () => end(null, false) };
      // commit=false paths restore the pre-drag height (storage still holds it)
      this.activeResizeDrag = session;
      this.handle.addEventListener("pointermove", move);
      this.handle.addEventListener("pointerup", end);
      this.handle.addEventListener("pointercancel", onCancel);
      this.handle.addEventListener("lostpointercapture", end);
      document.addEventListener("pointermove", move, true);
      document.addEventListener("pointerup", end, true);
      document.addEventListener("pointercancel", onCancel, true);
      win.addEventListener("blur", onBlur);
      try {
        this.handle.setPointerCapture(e.pointerId);
      } catch {
        // capture unsupported — the document-level pointerup fallback still ends the drag
      }
    });

    this.root.append(toolbar, this.cardsRow, this.storageError, this.body, this.panel, this.handle);

    this.onChange = null;

    this.ta.addEventListener("input", () => this.commit());
    this.ta.addEventListener("scroll", () => this.syncScroll());
    this.ta.addEventListener("keydown", (e) => this.onKeydown(e));
    this.cardsListener = () => {
      this.showCardsError(cardsNotice || cardsMeta.error || "");
      this.renderCards();
    };
    this.cardsReloadListener = () => {
      this.showCardsError(cardsNotice || cardsMeta.error || "");
      this.renderCards();
      if (this.panel.style.display !== "none") this.renderPanel();
    };
    this.cardsErrorListener = (event) => {
      this.showCardsError(event?.detail?.message || cardsNotice || cardsMeta.error || "");
    };
    this.cardsStorageListener = (event) => {
      if (event.key === CARDS_KEY || event.key === CARDS_REVISION_KEY || event.key === null) reloadCardsFromStorage("storage");
    };
    window.addEventListener(CARDS_EVENT, this.cardsListener);
    window.addEventListener(CARDS_RELOAD_EVENT, this.cardsReloadListener);
    window.addEventListener(CARDS_ERROR_EVENT, this.cardsErrorListener);
    window.addEventListener("storage", this.cardsStorageListener);
  }

  showCardsError(message) {
    if (!this.storageError) return;
    const text = String(message || "");
    this.storageError.textContent = text;
    this.storageError.style.display = text ? "block" : "none";
    this.storageError.title = text;
  }

  getUiScale() {
    return this.uiScaleFn ? this.uiScaleFn() : 1;
  }

  getValue() {
    return this.ta.value;
  }

  setValue(value) {
    if (this.ta.value === value && this.rendered) return;
    this.ta.value = value;
    this.render();
  }

  commit() {
    this.render();
    if (this.onChange) this.onChange(this.ta.value);
  }

  render() {
    this.rendered = true;
    this.code.innerHTML = highlight(this.ta.value);
    this.syncScroll();
    this.updateStats();
  }

  syncScroll() {
    this.pre.scrollTop = this.ta.scrollTop;
    this.pre.scrollLeft = this.ta.scrollLeft;
  }

  updateStats() {
    const v = this.ta.value;
    const lines = v === "" ? 0 : v.split("\n").length;
    const words = (v.match(/\S+/g) || []).length;
    const out = stripComments(v).length;
    let text = `${lines} ln · ${words} w · ${v.length} ch`;
    if (out !== v.length) text += ` · ${out} out`;
    this.stats.textContent = text;
    this.stats.title = "lines · words · characters · characters remaining after comments are removed";
  }

  renderCards() {
    this.cardsRow.replaceChildren();
    for (const card of cards) {
      const chip = el("button", "magik-card", card.name);
      chip.title = card.text;
      chip.addEventListener("click", () => this.insertCard(card.text));
      this.cardsRow.appendChild(chip);
    }
    const addChip = el("button", "magik-card magik-card-add", "＋");
    addChip.title = "Add / edit / remove cards";
    addChip.addEventListener("click", () => this.togglePanel());
    this.cardsRow.appendChild(addChip);
  }

  togglePanel() {
    const willOpen = this.panel.style.display === "none";
    this.panel.style.display = willOpen ? "block" : "none";
    if (willOpen) this.renderPanel();
  }

  renderPanel(options = {}) {
    if (options.preserveDraft !== false && this.newName && this.newText) {
      this.newCardDraft = { name: this.newName.value, text: this.newText.value };
    }
    this.panel.replaceChildren();
    cards.forEach((card, i) => {
      const row = el("div", "magik-panel-row");
      const name = document.createElement("input");
      name.className = "magik-panel-name";
      name.placeholder = "name";
      name.value = card.name;
      name.addEventListener("input", () => {
        const next = cards.map((c, index) => (index === i ? { ...c, name: name.value } : c));
        if (!saveCards(next)) name.value = cards[i]?.name ?? card.name;
      });
      const text = document.createElement("textarea");
      text.className = "magik-panel-text";
      text.placeholder = "text to insert";
      text.rows = 2;
      text.value = card.text;
      text.addEventListener("input", () => {
        const next = cards.map((c, index) => (index === i ? { ...c, text: text.value } : c));
        if (!saveCards(next)) text.value = cards[i]?.text ?? card.text;
      });
      const del = el("button", null, "✕");
      del.title = "Remove card";
      del.addEventListener("click", () => {
        saveCards(cards.filter((_, index) => index !== i));
        this.renderPanel();
      });
      row.append(name, text, del);
      this.panel.appendChild(row);
    });

    const addRow = el("div", "magik-panel-row magik-panel-new");
    this.newName = document.createElement("input");
    this.newName.className = "magik-panel-name";
    this.newName.placeholder = "name";
    this.newText = document.createElement("textarea");
    this.newText.className = "magik-panel-text";
    this.newText.placeholder = "text to insert";
    this.newText.rows = 2;
    this.newName.value = this.newCardDraft.name;
    this.newText.value = this.newCardDraft.text;
    this.newName.addEventListener("input", () => {
      this.newCardDraft.name = this.newName.value;
    });
    this.newText.addEventListener("input", () => {
      this.newCardDraft.text = this.newText.value;
    });
    const add = el("button", null, "Add");
    add.title = "Add card";
    add.addEventListener("click", () => {
      const text = this.newText.value;
      if (!text) return;
      const name = this.newName.value.trim() || text.trim().slice(0, 16) || `card ${cards.length + 1}`;
      this.newCardDraft = { name: this.newName.value, text };
      if (saveCards([...cards, { name, text }])) {
        this.newCardDraft = { name: "", text: "" };
        this.renderPanel({ preserveDraft: false });
      }
      // A failed write keeps this draft; a reload during the write also uses it.
    });
    addRow.append(this.newName, this.newText, add);
    this.panel.appendChild(addRow);

    // Corrupt data and failed writes expose an explicit recovery path. A reset
    // or import is the only operation allowed to replace a locked raw snapshot.
    if (cardsMeta.locked || cardsNotice || cardsMeta.error) {
      const recovery = el("div", "magik-panel-row magik-panel-new");
      const reset = el("button", null, this.cardsResetArmed ? "Click again to reset cards" : "Reset cards");
      reset.title = "Explicitly replace the stored cards with an empty valid array";
      reset.addEventListener("click", () => {
        if (!this.cardsResetArmed) {
          this.cardsResetArmed = true;
          this.renderPanel();
          return;
        }
        this.cardsResetArmed = false;
        if (saveCards([], { force: true })) this.cardImportMessage = "";
        this.renderPanel();
      });
      const importButton = el("button", null, this.cardImportOpen ? "Close import" : "Import cards");
      importButton.title = "Import a valid JSON array of cards";
      importButton.addEventListener("click", () => {
        this.cardImportOpen = !this.cardImportOpen;
        this.cardImportMessage = "";
        this.renderPanel();
      });
      recovery.append(reset, importButton);
      this.panel.appendChild(recovery);

      if (this.cardImportOpen) {
        const importRow = el("div", "magik-panel-row");
        const importText = el("textarea", "magik-panel-text");
        importText.rows = 4;
        importText.placeholder = '[{"name":"card","text":"text to insert"}]';
        importText.value = this.cardImportText;
        importText.addEventListener("input", () => (this.cardImportText = importText.value));
        const applyImport = el("button", null, "Apply import");
        applyImport.title = "Validate and explicitly replace the stored cards";
        applyImport.addEventListener("click", () => {
          let data;
          try {
            data = JSON.parse(this.cardImportText);
          } catch (e) {
            this.cardImportMessage = `Import not applied: invalid JSON: ${e.message}`;
            this.renderPanel();
            return;
          }
          const problems = validateCards(data);
          if (problems.length) {
            this.cardImportMessage = `Import not applied: ${problems.join("; ")}`;
            this.renderPanel();
            return;
          }
          const ok = saveCards(data, { force: true });
          this.cardImportMessage = ok ? "" : cardsNotice || "Import was not saved.";
          if (ok) {
            this.cardImportOpen = false;
            this.cardImportText = "";
          }
          this.renderPanel();
        });
        importRow.append(importText, applyImport);
        this.panel.appendChild(importRow);
      }
      if (this.cardImportMessage) this.panel.appendChild(el("div", "magik-storage-error", this.cardImportMessage));
    }
  }

  // Every programmatic edit goes through here. execCommand joins the browser's
  // undo history; setRangeText and assigning .value do not.
  replaceRange(text, start, end) {
    const ta = this.ta;
    const before = ta.value;
    const expected = before.slice(0, start) + text + before.slice(end);
    if (expected !== before) {
      ta.focus();
      ta.setSelectionRange(start, end);
      try {
        document.execCommand(text ? "insertText" : "delete", false, text);
      } catch {}
      // fallback if the command is refused: the edit still happens, without undo
      if (ta.value === before) ta.setRangeText(text, start, end, "end");
    }
    ta.setSelectionRange(start + text.length, start + text.length);
  }

  insertCard(text) {
    const ta = this.ta;
    this.replaceRange(text, ta.selectionStart, ta.selectionEnd);
    this.commit();
    ta.focus();
  }

  hideUiScaleControl() {
    if (this.uiScaleSlider) this.uiScaleSlider.remove();
    this.uiScaleSlider = null;
  }

  setMenuRow(onAdd, onAutofitAll) {
    this.menuRow = el("div", "magik-menu-row");
    if (this.uiScaleSlider) {
      const uiLabel = el("span", "magik-panels-label", "ui");
      this.menuRow.append(uiLabel, this.uiScaleSlider);
    }
    this.panelLabel = el("span", "magik-panels-label", "");
    const fitAll = el("button", null, "fit all");
    fitAll.title = "Auto-fit all: resize every panel's height to fit its text (grows or shrinks, min 120 px per panel)";
    fitAll.addEventListener("click", () => {
      if (onAutofitAll) onAutofitAll();
    });
    const plus = el("button", null, "＋");
    plus.title = "Add a text panel (adds one output)";
    plus.addEventListener("click", onAdd);
    this.menuRow.append(this.panelLabel, fitAll, plus);
    this.root.insertBefore(this.menuRow, this.toolbar);
  }

  setCloseButton(onClose) {
    const btn = el("button", "magik-close", "✕");
    btn.title = "Close this panel (removes its output; blocked while the output is connected)";
    btn.addEventListener("click", onClose);
    this.closeBtn = btn;
    this.toolbar.appendChild(btn);
  }

  setDuplicateButton(onDuplicate) {
    const btn = el("button", "magik-duplicate", "⧉");
    btn.title = "Duplicate this panel (adds a copy after the last panel)";
    btn.addEventListener("click", onDuplicate);
    this.duplicateBtn = btn;
    if (this.closeBtn) this.toolbar.insertBefore(btn, this.closeBtn);
    else this.toolbar.appendChild(btn);
  }

  setLinkControl(index, api) {
    this.linkIndex = index;
    this.linkApi = api;
    this.linkBox = el("span", "magik-link-badges");
    this.toolbar.insertBefore(this.linkBox, this.duplicateBtn ?? this.closeBtn ?? this.stats);
  }

  renderLinkBadges() {
    if (this.activeBadgeDrag) this.activeBadgeDrag.cancel();
    if (!this.linkBox || !this.linkApi) return;
    const i = this.linkIndex;
    const api = this.linkApi;
    const badges = new Set([i]);
    for (const link of api.getLinks()) {
      const [a, b] = link;
      if (a === i) badges.add(b);
      else if (b === i) badges.add(a);
    }
    this.linkBox.replaceChildren();
    for (const j of [...badges].sort((x, y) => x - y)) {
      const badge = el("button", "magik-link-badge", String(j + 1));
      badge.style.setProperty("--badge-hue", String((j * 137) % 360));
      badge.title =
        j === i
          ? `Panel ${j + 1} — press and drag onto another panel to concatenate them into a new output`
          : `Concatenated with panel ${j + 1} — click to remove this link, or drag onto another panel`;
      badge.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        // A second pointer must not take over an active drag or start another
        // one on this editor. The initiating pointerId owns every later event.
        if (this.activeBadgeDrag) return;
        const doc = badge.ownerDocument || document;
        const win = doc.defaultView || window;
        const pointerId = e.pointerId;
        const startX = e.clientX;
        const startY = e.clientY;
        let dragged = false;
        let hoverRoot = null;
        let ended = false;
        let captured = false;
        let session = null;
        badge.classList.add("magik-drag-src");

        const updateHover = (ev) => {
          if (typeof doc.elementFromPoint !== "function") return;
          const t = doc.elementFromPoint(ev.clientX, ev.clientY);
          const root = t && t.closest ? t.closest(".magik-text-editor") : null;
          if (hoverRoot && hoverRoot !== root) hoverRoot.classList.remove("magik-link-target");
          hoverRoot = root;
          if (hoverRoot) hoverRoot.classList.add("magik-link-target");
        };
        const move = (ev) => {
          if (ended || ev.pointerId !== pointerId) return;
          if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) return;
          if (!dragged && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          dragged = true;
          updateHover(ev);
        };
        const cleanup = () => {
          if (ended) return;
          ended = true;
          badge.classList.remove("magik-drag-src");
          badge.removeEventListener("pointermove", move);
          badge.removeEventListener("pointerup", end);
          badge.removeEventListener("pointercancel", end);
          badge.removeEventListener("lostpointercapture", end);
          doc.removeEventListener("pointermove", move, true);
          doc.removeEventListener("pointerup", end, true);
          doc.removeEventListener("pointercancel", end, true);
          win.removeEventListener("blur", cancel);
          if (hoverRoot) hoverRoot.classList.remove("magik-link-target");
          hoverRoot = null;
          if (captured && typeof badge.releasePointerCapture === "function") {
            try {
              badge.releasePointerCapture(pointerId);
            } catch {
              // Capture may already have been released by the browser.
            }
          }
          if (this.activeBadgeDrag === session) this.activeBadgeDrag = null;
        };
        const end = (ev) => {
          if (ended) return;
          // Blur has no pointerId and is handled by cancel(); every pointer
          // event, including a second pointer's up/cancel, must match the owner.
          if (ev && ev.type !== "blur" && ev.pointerId !== pointerId) return;
          const complete = ev?.type === "pointerup";
          const farRelease =
            complete &&
            Number.isFinite(ev.clientX) &&
            Number.isFinite(ev.clientY) &&
            Math.hypot(ev.clientX - startX, ev.clientY - startY) >= 4;
          if (!dragged && farRelease) {
            // The pointer travelled but never delivered a move event to this
            // session. Treat it as an interrupted drag: cancel instead of
            // guessing, so a slip-click can never create a link.
            cleanup();
            return;
          }
          cleanup();
          if (!complete) return;
          if (dragged) {
            let root = null;
            if (typeof doc.elementFromPoint === "function") {
              const t = doc.elementFromPoint(ev.clientX, ev.clientY);
              root = t && t.closest ? t.closest(".magik-text-editor") : null;
            }
            const dst = root ? api.resolveRoot(root) : -1;
            if (Number.isInteger(dst) && dst >= 0 && dst !== i) api.addLink(i, dst);
          } else if (j !== i) {
            api.removeLink(i, j);
          }
        };
        const cancel = () => end();
        session = { pointerId, cancel: () => end() };
        this.activeBadgeDrag = session;

        badge.addEventListener("pointermove", move);
        badge.addEventListener("pointerup", end);
        badge.addEventListener("pointercancel", end);
        badge.addEventListener("lostpointercapture", end);
        // Document capture-phase listeners are the no-capture fallback and also
        // cover browsers that retarget captured events through the document.
        doc.addEventListener("pointermove", move, true);
        doc.addEventListener("pointerup", end, true);
        doc.addEventListener("pointercancel", end, true);
        win.addEventListener("blur", cancel);
        try {
          if (typeof badge.setPointerCapture === "function") {
            badge.setPointerCapture(pointerId);
            captured = typeof badge.hasPointerCapture !== "function" || badge.hasPointerCapture(pointerId);
          }
        } catch {
          captured = false;
        }
      });
      this.linkBox.appendChild(badge);
    }
  }

  setCollapseControl(get, set) {
    const btn = el("button", "magik-collapse", "▾");
    btn.title = "Collapse / expand this panel";
    btn.addEventListener("click", () => {
      const v = !this.collapsed;
      this.setCollapsed(v);
      set(v);
      if (this.onHeightChanged) this.onHeightChanged(true);
    });
    this.collapseBtn = btn;
    this.collapseSet = set;
    if (this.closeBtn) this.toolbar.insertBefore(btn, this.closeBtn);
    else this.toolbar.appendChild(btn);
    this.setCollapsed(!!get());
  }

  setCollapsed(c) {
    this.collapsed = !!c;
    this.root.classList.toggle("magik-collapsed", this.collapsed);
    if (this.collapseBtn) this.collapseBtn.textContent = this.collapsed ? "▸" : "▾";
    this.applyHeight();
  }

  chromeHeight() {
    return [this.menuRow, this.toolbar, this.cardsRow, this.titleRow, this.handle]
      .filter(Boolean)
      .reduce((sum, e) => sum + e.offsetHeight, 0);
  }

  currentHeight() {
    if (this.collapsed) {
      // Collapsed keeps the menu row (first panel), toolbar and title row, so
      // the height follows the scaled chrome instead of being a fixed sliver.
      return Math.max(COLLAPSED_HEIGHT, this.chromeHeight());
    }
    // Never shorter than the chrome (menu/toolbar/cards/title/handle) plus a
    // small text area, so the resize handle is always visible and hittable —
    // even at large UI scales or right after node/panel creation.
    return Math.max(this.height, this.chromeHeight() + MIN_BODY_HEIGHT);
  }

  setConnected(v) {
    this.connected = !!v;
    this.root.classList.toggle("magik-connected", this.connected);
  }

  setFontSize(px, save = true) {
    this.fontSize = Math.max(8, Math.round(px));
    const scaled = `${this.fontSize * this.getUiScale()}px`;
    this.pre.style.fontSize = scaled;
    this.ta.style.fontSize = scaled;
    if (save && this.fontKeyFn) {
      try {
        localStorage.setItem(this.fontKeyFn(), String(this.fontSize));
      } catch {
        // storage unavailable — font size stays session-local
      }
    }
  }

  loadFontSize() {
    if (!this.fontKeyFn) return;
    try {
      const v = parseInt(localStorage.getItem(this.fontKeyFn()) || "", 10);
      if (Number.isFinite(v)) this.setFontSize(v, false);
    } catch {
      // ignore
    }
  }

  setAlign(mode, save = true) {
    if (!["left", "center", "right"].includes(mode)) mode = "left";
    this.align = mode;
    this.ta.style.textAlign = mode;
    this.pre.style.textAlign = mode;
    if (this.alignBtn) this.alignBtn.textContent = mode === "left" ? "L" : mode === "center" ? "C" : "R";
    if (save && this.alignKeyFn) {
      try {
        localStorage.setItem(this.alignKeyFn(), mode);
      } catch {
        // storage unavailable — alignment stays session-local
      }
    }
  }

  loadAlign() {
    if (!this.alignKeyFn) return;
    try {
      const v = localStorage.getItem(this.alignKeyFn());
      if (v) this.setAlign(v, false);
    } catch {
      // ignore
    }
  }

  setSpellcheck(on, save = true) {
    this.spellOn = !!on;
    this.ta.spellcheck = this.spellOn;
    if (this.spellBtn) this.spellBtn.classList.toggle("active", this.spellOn);
    if (save && this.spellKeyFn) {
      try {
        localStorage.setItem(this.spellKeyFn(), this.spellOn ? "1" : "0");
      } catch {
        // storage unavailable — spellcheck stays session-local
      }
    }
  }

  loadSpellcheck() {
    if (!this.spellKeyFn) return;
    try {
      const v = localStorage.getItem(this.spellKeyFn());
      this.setSpellcheck(v === null ? true : v === "1", false);
    } catch {
      // ignore
    }
  }

  // Everything about a panel's look, so it can follow its text and be saved.
  getStyle() {
    return {
      font: this.fontSize,
      height: this.height,
      align: this.align,
      color: this.fontColor,
      spell: this.spellOn,
    };
  }

  // Missing fields mean "default". Applies only; it never writes storage.
  applyStyle(style) {
    const s = style ?? {};
    this.setFontSize(Number.isFinite(s.font) ? s.font : DEFAULT_FONT_SIZE, false);
    this.setHeight(Number.isFinite(s.height) ? s.height : EDITOR_HEIGHT, false);
    this.setAlign(s.align ?? "left", false);
    this.setSpellcheck(s.spell ?? true, false);
    if (s.color) {
      this.setFontColor(s.color, false);
    } else {
      this.fontColor = null;
      this.pre.style.color = "";
      if (this.colorInput) this.colorInput.value = "#dddddd";
    }
  }

  setFontColor(hex, save = true) {
    this.fontColor = hex;
    this.pre.style.color = hex;
    if (this.colorInput && this.colorInput.value !== hex) this.colorInput.value = hex;
    if (save && this.colorKeyFn) {
      try {
        localStorage.setItem(this.colorKeyFn(), hex);
      } catch {
        // storage unavailable — color stays session-local
      }
    }
  }

  loadFontColor() {
    if (!this.colorKeyFn) return;
    try {
      const v = localStorage.getItem(this.colorKeyFn());
      if (v) this.setFontColor(v, false);
    } catch {
      // ignore
    }
  }

  applyHeight() {
    const h = this.currentHeight();
    this.root.style.setProperty("--comfy-widget-height", `${h}px`);
    this.root.style.setProperty("--comfy-widget-min-height", `${h}px`);
    this.root.style.setProperty("--comfy-widget-max-height", `${h}px`);
    // The wrapper may not be sized yet (fresh node/panel), so also enforce the
    // height on the element itself; height:100% still wins when the wrapper is.
    this.root.style.minHeight = `${h}px`;
  }

  applyUiScale() {
    const u = this.getUiScale();
    this.root.style.setProperty("--u", String(u));
    if (this.pre) this.setFontSize(this.fontSize, false);
    this.applyHeight();
    if (this.uiScaleSlider) {
      const pct = `${Math.round(u * 100)}%`;
      this.uiScaleSlider.value = String(uiScaleStepIndex(u));
      this.uiScaleSlider.title = `UI size of this node (currently ${pct})`;
    }
  }

  setHeight(px, save = true) {
    this.height = Math.max(MIN_HEIGHT, Math.round(px));
    this.applyHeight();
    if (save && this.heightKeyFn) {
      try {
        localStorage.setItem(this.heightKeyFn(), String(this.height));
      } catch {
        // storage unavailable — height stays session-local
      }
    }
  }

  loadHeight() {
    if (!this.heightKeyFn) return;
    try {
      const v = parseInt(localStorage.getItem(this.heightKeyFn()) || "", 10);
      if (Number.isFinite(v)) this.setHeight(v, false);
    } catch {
      // ignore
    }
  }

  openAnatomy() {
    openAnatomyWidget({
      title: () => this.panelTitleInput?.value || "text",
      getSource: () => this.getValue(),
      getScale: () => this.getUiScale(),
      isAlive: () => this.root.isConnected,
      reveal: (start, end) => {
        this.ta.focus();
        this.ta.setSelectionRange(start, end);
      },
    });
  }

  autofit() {
    const ta = this.ta;
    const wasCollapsed = this.collapsed;
    if (wasCollapsed) this.root.classList.remove("magik-collapsed");
    const chrome = this.chromeHeight();
    const prevHeight = ta.style.height;
    ta.style.height = "0px";
    const contentH = ta.scrollHeight;
    ta.style.height = prevHeight;
    if (wasCollapsed) this.root.classList.add("magik-collapsed");
    this.setHeight(Math.max(MIN_HEIGHT, chrome + MIN_BODY_HEIGHT, Math.ceil(contentH + chrome)), true);
    if (this.onHeightChanged) this.onHeightChanged(true);
    // Refresh the stats line so a stale "Fit Text overflow" warning clears now
    // that the panel has grown (see fitText()).
    this.updateStats();
  }

  fitText() {
    const ta = this.ta;
    const wasCollapsed = this.collapsed;
    if (wasCollapsed) this.root.classList.remove("magik-collapsed");
    const avail = this.body.offsetHeight;
    const measure = () => {
      const prev = ta.style.height;
      ta.style.height = "0px";
      const h = ta.scrollHeight;
      ta.style.height = prev;
      return h;
    };
    let lo = 8;
    let hi = Math.max(8, Math.ceil(avail / (1.5 * this.getUiScale())) + 2);
    this.setFontSize(lo, false);
    let best = lo;
    const fitsAtMin = measure() <= avail;
    if (fitsAtMin) {
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        this.setFontSize(mid, false);
        if (measure() <= avail) {
          best = mid;
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
    }
    this.setFontSize(best, true);
    if (wasCollapsed) this.root.classList.add("magik-collapsed");
    // Surface when the 8 px floor could not make the text fit instead of
    // failing silently: the button tooltip keeps the explanation, and the stats
    // line shows a short warning until the next render() replaces it. autofit()
    // also refreshes the stats, so growing the panel clears it right away.
    if (this.fitTextBtn) {
      this.fitTextBtn.title = fitsAtMin
        ? FIT_TEXT_HINT
        : "Fit Text: the text still overflows at the 8 px minimum font size — grow the panel with Fit Panel, or shorten the text";
    }
    if (fitsAtMin) {
      this.updateStats();
    } else {
      this.stats.textContent = "⚠ text too long — grow panel (Fit Panel)";
      this.stats.title =
        "Fit Text reached the 8 px minimum font size and the text still scrolls. Grow the panel with Fit Panel, or shorten the text.";
    }
  }

  setPanelTitle(title, onChange) {
    if (!this.titleRow) {
      this.titleRow = el("div", "magik-title-row");
      this.root.insertBefore(this.titleRow, this.cardsRow);
    }
    const input = document.createElement("input");
    input.className = "magik-panel-title";
    input.value = title;
    input.spellcheck = false;
    input.title = "Panel title — also used as this panel's output label";
    // Read the CURRENT title from the editor (not a value captured at setup): closing or
    // duplicating panels shifts titles between slots, and a stale comparison would revert a
    // legitimate rename or let one through.
    input.addEventListener("change", () => {
      const v = input.value.trim();
      const current = this.currentTitle ?? title;
      if (v && v !== current) onChange(v);
      else input.value = current;
    });
    this.panelTitleInput = input;
    this.currentTitle = title;
    this.titleRow.appendChild(input);
    if (!this.autofitBtn) {
      this.autofitBtn = el("button", "magik-autofit", "Fit Panel");
      this.autofitBtn.title = "Fit Panel: resize this panel's height to fit its text (grows or shrinks, min 120 px)";
      this.autofitBtn.addEventListener("click", () => this.autofit());
      this.fitTextBtn = el("button", "magik-autofit", "Fit Text");
      this.fitTextBtn.title = FIT_TEXT_HINT;
      this.fitTextBtn.addEventListener("click", () => this.fitText());
      this.anatomyBtn = el("button", "magik-autofit", "Anatomy");
      this.anatomyBtn.title = "Anatomy: sort this panel's prompt (comments removed) into scene, persona, atmosphere, camera/style, other and avoid, with an editable lexicon";
      this.anatomyBtn.addEventListener("click", () => this.openAnatomy());
      this.titleRow.append(this.autofitBtn, this.fitTextBtn, this.anatomyBtn);
    }
  }

  setPanelTitleValue(title) {
    this.currentTitle = title;
    if (this.panelTitleInput && document.activeElement !== this.panelTitleInput) {
      this.panelTitleInput.value = title;
    }
  }

  setWildcardToggle(get, set) {
    const btn = el("button", "magik-wild", "wild");
    btn.title = "Wildcards: when on, {a|b} dynamic-prompt choices are expanded at queue time (ComfyUI rules)";
    btn.addEventListener("click", () => {
      const v = !(this.wildBtn && this.wildBtn.classList.contains("active"));
      this.setWildcardValue(v);
      set(v);
    });
    this.wildBtn = btn;
    this.toolbar.insertBefore(btn, this.stats);
    this.setWildcardValue(!!get());
  }

  setWildcardValue(v) {
    if (this.wildBtn) this.wildBtn.classList.toggle("active", !!v);
  }

  setPanelsLabel(text) {
    if (this.panelLabel) this.panelLabel.textContent = text;
  }

  lineStartIndex(pos) {
    return pos > 0 ? this.ta.value.lastIndexOf("\n", pos - 1) + 1 : 0;
  }

  onKeydown(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === "Slash") {
      e.preventDefault();
      if (e.shiftKey) this.toggleBlockComment();
      else this.toggleLineComment();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      this.indent(!e.shiftKey);
      return;
    }
    if (e.key === "Enter" && !mod && !e.altKey) {
      e.preventDefault();
      this.insertNewlineWithIndent();
    }
  }

  toggleLineComment() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const ls = this.lineStartIndex(s);
    let le = v.indexOf("\n", e);
    if (le === -1) le = v.length;
    const lines = v.slice(ls, le).split("\n");
    const content = lines.filter((l) => l.trim() !== "");
    const allCommented = content.length > 0 && content.every((l) => /^\s*#/.test(l));
    const next = lines
      .map((l) => {
        if (!l.trim()) return l;
        return allCommented ? l.replace(/^(\s*)#\s?/, "$1") : l.replace(/^(\s*)/, `$1# `);
      })
      .join("\n");
    this.replaceRange(next, ls, le);
    ta.selectionStart = ls;
    ta.selectionEnd = ls + next.length;
    this.commit();
  }

  toggleBlockComment() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = v.slice(s, e);
    let ns;
    if (v.slice(0, s).endsWith("/*") && v.slice(e).startsWith("*/")) {
      this.replaceRange(sel, s - 2, e + 2);
      ns = s - 2;
    } else {
      this.replaceRange(`/*${sel}*/`, s, e);
      ns = s + 2;
    }
    ta.selectionStart = ns;
    ta.selectionEnd = ns + sel.length;
    this.commit();
  }

  indent(forward) {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    if (s === e) {
      if (forward) {
        this.replaceRange(INDENT, s, e);
      } else {
        const before = v.slice(0, s);
        const trailing = before.match(/ {1,2}$|\t$/);
        if (trailing) this.replaceRange("", s - trailing[0].length, s);
      }
      this.commit();
      return;
    }
    const ls = this.lineStartIndex(s);
    let le = v.indexOf("\n", e);
    if (le === -1) le = v.length;
    const lines = v.slice(ls, le).split("\n");
    const next = lines
      .map((l) => (forward ? INDENT + l : l.replace(/^(?: {1,2}|\t)/, "")))
      .join("\n");
    this.replaceRange(next, ls, le);
    ta.selectionStart = ls;
    ta.selectionEnd = ls + next.length;
    this.commit();
  }

  insertNewlineWithIndent() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const ls = this.lineStartIndex(s);
    const indent = (v.slice(ls, s).match(/^[ \t]*/) || [""])[0];
    this.replaceRange("\n" + indent, s, e);
    this.commit();
  }
}

// Panel styles are saved in node.properties, so they travel with the workflow
// and with copies of the node instead of being keyed by node ID in the browser.
const STYLE_PROPERTY = "magik_styles";

// Workflows saved before STYLE_PROPERTY kept each setting in localStorage.
function readLegacyStyle(editor) {
  editor.loadFontSize();
  editor.loadHeight();
  editor.loadAlign();
  editor.loadFontColor();
  editor.loadSpellcheck();
}

function registerStyle(node, name, editor) {
  if (!node.magikStyleEditors) {
    node.magikStyleEditors = new Map();
    const snapshot = () =>
      Object.fromEntries([...node.magikStyleEditors].map(([key, ed]) => [key, ed.getStyle()]));

    const onSerialize = node.onSerialize;
    node.onSerialize = function (data, ...args) {
      const result = onSerialize?.call(this, data, ...args);
      this.properties ??= {};
      this.properties[STYLE_PROPERTY] = snapshot();
      if (data) data.properties = { ...data.properties, [STYLE_PROPERTY]: snapshot() };
      return result;
    };

    // Runs only for nodes restored from saved data, once the ID and properties
    // are set. A newly added node keeps the defaults.
    const onConfigure = node.onConfigure;
    node.onConfigure = function (...args) {
      const saved = this.properties?.[STYLE_PROPERTY];
      for (const [key, ed] of this.magikStyleEditors) {
        if (saved) ed.applyStyle(saved[key]);
        else readLegacyStyle(ed);
        ed.onHeightChanged?.();
      }
      return onConfigure?.apply(this, args);
    };
  }
  node.magikStyleEditors.set(name, editor);
}

function upgradeWidget(widget, name) {
  try {
    const editor = new MagikTextEditor(name);
    const initial = typeof widget.value === "string" ? widget.value : "";
    editor.setValue(initial);

    const options = widget.options ?? (widget.options = {});
    const origSetValue = options.setValue;
    options.getValue = () => editor.getValue();
    options.setValue = (v) => {
      editor.setValue(v == null ? "" : String(v));
      if (widget._state) widget._state.value = v;
      if (origSetValue) origSetValue.call(options, v);
    };
    options.hideOnZoom = false;
    options.getHeight = () => editor.currentHeight();
    options.getMinHeight = () => editor.currentHeight();
    options.getMaxHeight = () => editor.currentHeight();

    editor.onChange = (value) => {
      widget.value = value;
    };

    const node = widget.node;
    editor.fontKeyFn = () => `magik-text.font.${node?.id ?? "?"}.${name}`;
    editor.heightKeyFn = () => `magik-text.height.${node?.id ?? "?"}.${name}`;
    editor.alignKeyFn = () => `magik-text.align.${node?.id ?? "?"}.${name}`;
    editor.colorKeyFn = () => `magik-text.color.${node?.id ?? "?"}.${name}`;
    editor.spellKeyFn = () => `magik-text.spell.${node?.id ?? "?"}.${name}`;
    const growNode = () => {
      if (!node) return;
      const cs = node.computeSize();
      const cur = node.size ?? [0, 0];
      node.setSize([Math.max(cur[0], cs[0]), Math.max(cur[1], cs[1])]);
      node.setDirtyCanvas(true, true);
    };
    editor.onHeightChanging = growNode;
    editor.onHeightChanged = (settle) => {
      if (!node) return;
      const cs = node.computeSize();
      const cur = node.size ?? [0, 0];
      const h = settle ? cs[1] : Math.max(cur[1], cs[1]);
      node.setSize([Math.max(cur[0], cs[0]), h]);
      node.setDirtyCanvas(true, true);
      node.graph?.change?.();
    };
    if (node) registerStyle(node, name, editor);
    const origOnRemove = widget.onRemove?.bind(widget);
    widget.onRemove = () => {
      if (editor.activeBadgeDrag) editor.activeBadgeDrag.cancel();
      window.removeEventListener(CARDS_EVENT, editor.cardsListener);
      window.removeEventListener(CARDS_RELOAD_EVENT, editor.cardsReloadListener);
      window.removeEventListener(CARDS_ERROR_EVENT, editor.cardsErrorListener);
      window.removeEventListener("storage", editor.cardsStorageListener);
      if (origOnRemove) origOnRemove();
    };

    widget.element = editor.root;
    return editor;
  } catch (err) {
    console.warn("[magik-text] could not upgrade widget", name, err);
    return null;
  }
}

export { upgradeWidget, makeUiScaleController, uiScaleConfigured, stripComments, pruneOrphanPrefKeys };
