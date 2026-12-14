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
const CARDS_EVENT = "magik-text-cards-changed";
const UI_SCALE_KEY = "magik-text.ui-scale.v1"; // legacy global key, imported once per node
const UI_SCALE_PROP = "magik-ui-scale"; // per-node property, travels with the workflow
const UI_SCALE_STEPS = [0.75, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2, 3, 4, 5, 6, 7, 8, 9, 10];

const TEXT_FIELDS = {
  "Magik.Text7Concat": ["text1", "text2", "text3", "text4", "text5", "text6", "text7"],
};

const PANELS_NODE = "Magik.Text";
const MAX_PANELS = 10;
const PANEL_NAMES = ["text", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `text${i + 2}`)];
const WILDCARD_NAMES = ["wildcards", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `wildcards${i + 2}`)];
const COLLAPSE_NAMES = ["collapse", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `collapse${i + 2}`)];
const panelsControls = new WeakMap();
const TOKEN_RE = /(\/\*[\s\S]*?(?:\*\/|$))|((?:^|\n)[ \t\r]*)(#[^\n]*)|(\([^()\n]*:-?\d+(?:\.\d+)?\))|(\[[^\]\n]*(?:\||:\d)[^\]\n]*\])|(<[^<>\n]+>)/g;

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
      i = end === -1 ? n : end + 2;
      continue;
    }
    out += c;
    if (c === "\n") lineStart = true;
    else if (c !== " " && c !== "\t" && c !== "\r") lineStart = false;
    i++;
  }
  return out;
}

// Intentional reimplementation of the ComfyUI frontend's dynamic-prompt
// processing (comfyui_frontend_package 1.59, formatUtil bundle, used by the
// built-in Comfy.DynamicPrompts extension). Core strips comments with
// /\/\*[\s\S]*?\*\/|\/\/.*.*/g — its `//.*` alternative matches `//` ANYWHERE
// in a line and truncates URLs ("https://host" becomes "https:"). This version
// only strips `//` when it starts a line (after optional horizontal
// whitespace), so URLs survive; tests/test_web.mjs pins that ("url is not
// truncated", "mid-line // is kept"). Do not replace this with the core
// implementation. The {a|b} choice-block parsing below mirrors core's
// semantics (nested blocks, backslash escapes); this version additionally
// keeps a trailing backslash instead of emitting a literal "undefined".
function processDynamicPrompt(input) {
  const strip = (str) =>
    str.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\n)[ \t]*\/\/[^\n]*/g, "$1");
  let i = 0;
  let result = "";
  input = strip(input);
  const handleEscape = () => {
    const nextChar = input[i++];
    return nextChar === undefined ? "\\" : "\\" + nextChar;
  };
  function parseChoiceBlock() {
    const options = [];
    let choice = "";
    let depth = 0;
    while (i < input.length) {
      const char = input[i++];
      if (char === "\\") {
        choice += handleEscape();
        continue;
      } else if (char === "{") {
        depth++;
      } else if (char === "}") {
        if (!depth) break;
        depth--;
      } else if (char === "|") {
        if (!depth) {
          options.push(choice);
          choice = "";
          continue;
        }
      }
      choice += char;
    }
    options.push(choice);
    const chosen = options[Math.floor(Math.random() * options.length)];
    return processDynamicPrompt(chosen);
  }
  while (i < input.length) {
    const char = input[i++];
    if (char === "\\") result += handleEscape();
    else if (char === "{") result += parseChoiceBlock();
    else result += char;
  }
  return result.replace(/\\([{}|])/g, "$1");
}

function loadCards() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CARDS_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c) => c && typeof c.name === "string" && typeof c.text === "string");
  } catch {
    return [];
  }
}

let cards = loadCards();

function saveCards() {
  try {
    localStorage.setItem(CARDS_KEY, JSON.stringify(cards));
  } catch {
    // storage unavailable (private mode etc.) — cards stay session-local
  }
  window.dispatchEvent(new CustomEvent(CARDS_EVENT));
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

    this.cardsRow = el("div", "magik-cards");
    this.renderCards();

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
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const startH = this.height;
      this.handle.classList.add("magik-dragging");
      const move = (ev) => {
        this.setHeight(startH + (ev.clientY - startY) / canvasScale(), false);
        if (this.onHeightChanging) this.onHeightChanging();
      };
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        this.handle.classList.remove("magik-dragging");
        this.handle.removeEventListener("pointermove", move);
        this.handle.removeEventListener("pointerup", end);
        this.handle.removeEventListener("lostpointercapture", end);
        document.removeEventListener("pointerup", end, true);
        this.setHeight(this.height, true);
        if (this.onHeightChanged) this.onHeightChanged(true);
      };
      this.handle.addEventListener("pointermove", move);
      this.handle.addEventListener("pointerup", end);
      this.handle.addEventListener("lostpointercapture", end);
      document.addEventListener("pointerup", end, true);
      try {
        this.handle.setPointerCapture(e.pointerId);
      } catch {
        // capture unsupported — the document-level pointerup fallback still ends the drag
      }
    });

    this.root.append(toolbar, this.cardsRow, this.body, this.panel, this.handle);

    this.onChange = null;

    this.ta.addEventListener("input", () => this.commit());
    this.ta.addEventListener("scroll", () => this.syncScroll());
    this.ta.addEventListener("keydown", (e) => this.onKeydown(e));
    this.cardsListener = () => this.renderCards();
    window.addEventListener(CARDS_EVENT, this.cardsListener);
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

  renderPanel() {
    this.panel.replaceChildren();
    cards.forEach((card, i) => {
      const row = el("div", "magik-panel-row");
      const name = document.createElement("input");
      name.className = "magik-panel-name";
      name.placeholder = "name";
      name.value = card.name;
      name.addEventListener("input", () => {
        card.name = name.value;
        saveCards();
        this.renderCards();
      });
      const text = document.createElement("textarea");
      text.className = "magik-panel-text";
      text.placeholder = "text to insert";
      text.rows = 2;
      text.value = card.text;
      text.addEventListener("input", () => {
        card.text = text.value;
        saveCards();
        this.renderCards();
      });
      const del = el("button", null, "✕");
      del.title = "Remove card";
      del.addEventListener("click", () => {
        cards.splice(i, 1);
        saveCards();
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
    const add = el("button", null, "Add");
    add.title = "Add card";
    add.addEventListener("click", () => {
      const text = this.newText.value;
      if (!text) return;
      const name = this.newName.value.trim() || text.trim().slice(0, 16) || `card ${cards.length + 1}`;
      cards.push({ name, text });
      saveCards();
      this.renderPanel();
      this.newName.value = "";
      this.newText.value = "";
    });
    addRow.append(this.newName, this.newText, add);
    this.panel.appendChild(addRow);
  }

  insertCard(text) {
    const ta = this.ta;
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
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
        const startX = e.clientX;
        const startY = e.clientY;
        let dragged = false;
        let hoverRoot = null;
        badge.classList.add("magik-drag-src");
        const move = (ev) => {
          if (!dragged && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
          dragged = true;
          const t = document.elementFromPoint(ev.clientX, ev.clientY);
          const root = t && t.closest ? t.closest(".magik-text-editor") : null;
          if (hoverRoot && hoverRoot !== root) hoverRoot.classList.remove("magik-link-target");
          hoverRoot = root;
          if (hoverRoot) hoverRoot.classList.add("magik-link-target");
        };
        const up = (ev) => {
          document.removeEventListener("pointermove", move);
          document.removeEventListener("pointerup", up);
          badge.classList.remove("magik-drag-src");
          if (hoverRoot) hoverRoot.classList.remove("magik-link-target");
          if (dragged) {
            const t = document.elementFromPoint(ev.clientX, ev.clientY);
            const root = t && t.closest ? t.closest(".magik-text-editor") : null;
            const dst = root ? api.resolveRoot(root) : -1;
            if (dst !== -1 && dst !== i) api.addLink(i, dst);
          } else if (j !== i) {
            api.removeLink(i, j);
          }
        };
        document.addEventListener("pointermove", move);
        document.addEventListener("pointerup", up);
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

  setFontColor(hex, save = true) {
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
    ta.setRangeText(next, ls, le, "end");
    ta.selectionStart = ls;
    ta.selectionEnd = ls + next.length;
    this.commit();
  }

  toggleBlockComment() {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const before = v.slice(0, s);
    const sel = v.slice(s, e);
    const after = v.slice(e);
    let nv;
    let ns;
    let ne;
    if (before.endsWith("/*") && after.startsWith("*/")) {
      nv = before.slice(0, -2) + sel + after.slice(2);
      ns = Math.max(0, s - 2);
      ne = Math.max(0, e - 2);
    } else {
      nv = before + "/*" + sel + "*/" + after;
      ns = s + 2;
      ne = e + 2;
    }
    ta.value = nv;
    ta.selectionStart = ns;
    ta.selectionEnd = ne;
    this.commit();
  }

  indent(forward) {
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    if (s === e) {
      if (forward) {
        ta.setRangeText(INDENT, s, e, "end");
      } else {
        const before = v.slice(0, s);
        const trailing = before.match(/ {1,2}$|\t$/);
        if (trailing) ta.setRangeText("", s - trailing[0].length, s, "end");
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
    ta.setRangeText(next, ls, le, "end");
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
    ta.setRangeText("\n" + indent, s, e, "end");
    this.commit();
  }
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
    const loadPrefs = () => {
      editor.loadFontSize();
      editor.loadHeight();
      editor.loadAlign();
      editor.loadFontColor();
      editor.loadSpellcheck();
      if (editor.onHeightChanged) editor.onHeightChanged();
    };
    if (node) {
      if (node.graph) {
        loadPrefs();
      } else {
        const prevOnAdded = node.onAdded;
        node.onAdded = function (...args) {
          const r = prevOnAdded?.apply(this, args);
          loadPrefs();
          return r;
        };
      }
    }

    const origOnRemove = widget.onRemove?.bind(widget);
    widget.onRemove = () => {
      window.removeEventListener(CARDS_EVENT, editor.cardsListener);
      if (origOnRemove) origOnRemove();
    };

    widget.element = editor.root;
    return editor;
  } catch (err) {
    console.warn("[magik-text] could not upgrade widget", name, err);
    return null;
  }
}

function setPanelVisible(widget, visible, restoreType = "customtext") {
  if (!widget) return;
  if (visible) {
    widget.type = restoreType;
    widget.hidden = false;
    if (widget.options) widget.options.hidden = false;
    if (widget.element) widget.element.style.display = "";
  } else {
    widget.hidden = true;
    widget.type = "hidden";
    if (widget.options) widget.options.hidden = true;
    if (widget.element) widget.element.style.display = "none";
  }
}

function setupPanelsNode(node) {
  if (panelsControls.has(node)) return;
  const countWidget = node.widgets?.find((w) => w.name === "count");
  if (!countWidget) return;
  setPanelVisible(countWidget, false, "number");

  const textWidgets = [];
  const editors = [];
  const wildWidgets = [];
  const collapseWidgets = [];
  const titles = PANEL_NAMES.slice();
  let firstEditor = null;
  const linksWidget = node.widgets?.find((w) => w.name === "links");
  if (linksWidget) setPanelVisible(linksWidget, false, "text");
  let links = [];
  const rootToIndex = new Map();
  const linkKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const normalizeLinks = (raw) => {
    let data;
    try {
      data = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
    if (!Array.isArray(data)) return [];
    const seen = new Set();
    const out = [];
    for (const pair of data) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const a = Number(pair[0]);
      const b = Number(pair[1]);
      if (!Number.isInteger(a) || !Number.isInteger(b) || a === b || a < 0 || b < 0 || a >= MAX_PANELS || b >= MAX_PANELS) continue;
      const key = linkKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
      if (out.length >= MAX_PANELS) break;
    }
    return out;
  };
  const reloadLinks = () => {
    // Drop links that point at a panel beyond the current count: the count can shrink without
    // going through closePanel (a loaded workflow, or the count widget), and a stale link would
    // otherwise concatenate an empty panel value into a concat output.
    const n = Math.min(MAX_PANELS, Math.max(1, parseInt(countWidget.value, 10) || 1));
    links = normalizeLinks(linksWidget?.value).filter(([a, b]) => a < n && b < n);
  };
  const saveLinks = () => {
    if (linksWidget) linksWidget.value = JSON.stringify(links);
  };
  const concatName = (k) => (k === 0 ? "concat" : `concat${k + 1}`);
  const panelLabel = (i) => `${i + 1}-${titles[i] ?? PANEL_NAMES[i]}`;
  const concatLabel = (link) => link.map((x) => titles[x] ?? PANEL_NAMES[x]).join(" + ");
  const addLink = (a, b) => {
    const n = getCount();
    if (a === b || a >= n || b >= n) return;
    if (links.length >= MAX_PANELS) {
      console.warn(`[magik-text] cannot link panels: already at the maximum of ${MAX_PANELS} links`);
      return;
    }
    if (links.some(([x, y]) => linkKey(x, y) === linkKey(a, b))) return;
    links.push([a, b]);
    saveLinks();
    syncPanels();
    node.graph?.change?.();
  };
  const removeLink = (a, b) => {
    const k = links.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
    if (k === -1) return;
    links.splice(k, 1);
    saveLinks();
    syncPanels();
    node.graph?.change?.();
  };
  PANEL_NAMES.forEach((name, i) => {
    const widget = node.widgets?.find((w) => w.name === name && w.element);
    if (!widget) return;
    const editor = upgradeWidget(widget, name);
    if (!editor) return;
    textWidgets[i] = widget;
    editors[i] = editor;
    if (!firstEditor) firstEditor = editor;
    editor.setCloseButton(() => closePanel(i));
    editor.setDuplicateButton(() => duplicatePanel(i));
    rootToIndex.set(editor.root, i);
    editor.setLinkControl(i, {
      getLinks: () => links,
      addLink: (a, b) => addLink(a, b),
      removeLink: (a, b) => removeLink(a, b),
      resolveRoot: (root) => (rootToIndex.has(root) ? rootToIndex.get(root) : -1),
    });
    editor.setPanelTitle(titles[i], (t) => renamePanel(i, t));
    const ww = node.widgets?.find((w) => w.name === WILDCARD_NAMES[i]);
    if (ww) {
      wildWidgets[i] = ww;
      setPanelVisible(ww, false, "toggle");
      widget.dynamicPrompts = false;
      widget.serializeValue = () => {
        const v = editor.getValue();
        return ww.value === true ? processDynamicPrompt(v) : v;
      };
      editor.setWildcardToggle(() => ww.value === true, (v) => {
        ww.value = v;
      });
    }
    const cw = node.widgets?.find((w) => w.name === COLLAPSE_NAMES[i]);
    if (cw) {
      collapseWidgets[i] = cw;
      setPanelVisible(cw, false, "toggle");
      editor.setCollapseControl(() => cw.value === true, (v) => {
        cw.value = v;
      });
    }
  });
  if (textWidgets.length === 0 || !firstEditor) return;

  const renamePanel = (i, title) => {
    titles[i] = title;
    // Keep the editor's current title in sync so a later change event compares against the
    // live title, not the one captured when the node was created.
    if (editors[i]) editors[i].currentTitle = title;
    const out = node.outputs[i];
    if (out) out.label = panelLabel(i);
    node.setDirtyCanvas(true, true);
    node.graph?.change?.();
  };

  const getCount = () => {
    const v = parseInt(countWidget.value, 10);
    return Number.isFinite(v) ? Math.min(MAX_PANELS, Math.max(1, v)) : 1;
  };

  let initialized = false;
  let lastCount = 0;
  const syncPanels = () => {
    reloadLinks();
    const n = getCount();
    firstEditor.setPanelsLabel(`${n} panel${n === 1 ? "" : "s"}`);
    textWidgets.forEach((widget, i) => setPanelVisible(widget, i < n));

    // Output layout: panel outputs 0..n-1, then one concat output per link at n+k.
    // The backend returns values in the same order, so slot indices match the
    // returned values positionally.
    const desiredNames = [];
    for (let i = 0; i < n; i++) desiredNames.push(PANEL_NAMES[i]);
    for (let k = 0; k < links.length; k++) desiredNames.push(concatName(k));
    const total = desiredNames.length;

    const oldOutputs = [...(node.outputs ?? [])];
    const matches =
      oldOutputs.length === total && oldOutputs.every((o, i) => o && o.name === desiredNames[i]);
    if (!matches) {
      // Rebuild the outputs only when the layout actually differs (e.g. after a
      // panel add/remove or a legacy padded layout). When it already matches —
      // the common case after a browser refresh — the slots and all their links
      // are left completely untouched. Existing slots are matched by NAME, not
      // position: on workflow load a sync can run while the count widget still
      // holds its default, and positional matching then shuffles slots and
      // disconnects the user's wires — the refresh-disconnect bug that name
      // matching replaced. New slots are created via addOutput so they are real
      // slot objects, and existing links are remapped by the old slot's name.
      for (let s = oldOutputs.length - 1; s >= 0; s--) {
        const name = oldOutputs[s]?.name;
        if (name && !desiredNames.includes(name)) node.removeOutput(s);
      }
      while (node.outputs.length < total) node.addOutput("", "STRING");
      const placed = new Set();
      const newOutputs = new Array(total).fill(null);
      node.outputs.forEach((o, s) => {
        const i = o?.name ? desiredNames.indexOf(o.name) : -1;
        if (i >= 0 && !newOutputs[i] && !placed.has(s)) {
          newOutputs[i] = o;
          placed.add(s);
        }
      });
      // Recycle leftover slots for positions nothing matched: addOutput's blanks
      // (unnamed, never linked) or duplicate-named slots (only the first copy
      // keeps its position). Reusing them keeps real slot objects in
      // node.outputs — the array must hold slot instances, not plain data.
      const blanks = node.outputs.filter((o, s) => !placed.has(s));
      for (let i = 0; i < total; i++) {
        if (!newOutputs[i]) newOutputs[i] = blanks.shift();
      }
      for (let i = 0; i < total; i++) newOutputs[i].name = desiredNames[i];
      node.outputs = newOutputs;
      // Remap this node's outgoing links from old slot names to new positions.
      // Frontend 1.59 deprecates NodeOutputSlot.links (connectivity is read via
      // node.isOutputConnected/getOutputNodes), so the authoritative link list
      // is node.graph.links — keyed by id, each link carrying origin_slot.
      // Rewriting origin_slot keeps surviving wires attached to the right output.
      const graphLinks = node.graph?.links ?? {};
      for (const id of Object.keys(graphLinks)) {
        const link = graphLinks[id];
        if (link.origin_id !== node.id) continue;
        const oldName = oldOutputs[link.origin_slot]?.name;
        const ns = oldName ? desiredNames.indexOf(oldName) : -1;
        if (ns >= 0) link.origin_slot = ns;
      }
      // Keep slot_index aligned with the new array positions: it is serialized
      // with the workflow and used as a fallback when resolving output slots,
      // so a stale index would misroute links in saved workflows.
      for (let i = 0; i < node.outputs.length; i++) {
        const o = node.outputs[i];
        if (o && "slot_index" in o) o.slot_index = i;
      }
    }
    for (let i = 0; i < n && i < node.outputs.length; i++) {
      const out = node.outputs[i];
      const label = out?.label || out?.name;
      if (label) {
        titles[i] = label.replace(/^\d+-/, "");
        if (editors[i]) editors[i].setPanelTitleValue(titles[i]);
        out.name = PANEL_NAMES[i];
        out.label = panelLabel(i);
      }
    }
    // Persist links that reloadLinks() dropped (they pointed past the current count) so the
    // stored workflow matches what the node actually outputs.
    if (linksWidget && linksWidget.value !== JSON.stringify(links)) saveLinks();
    links.forEach((link, k) => {
      const out = node.outputs[n + k];
      if (out) {
        out.name = concatName(k);
        out.label = concatLabel(link);
      }
    });
    editors.forEach((editor) => {
      if (editor && editor.renderLinkBadges) editor.renderLinkBadges();
    });
    wildWidgets.forEach((w, i) => {
      if (w && editors[i]) editors[i].setWildcardValue(w.value === true);
    });
    collapseWidgets.forEach((w, i) => {
      if (w && editors[i]) editors[i].setCollapsed(w.value === true);
    });
    syncConnections();
    const cs = node.computeSize();
    const cur = node.size ?? [0, 0];
    const w = Math.max(cur[0], cs[0]);
    if (!initialized) {
      initialized = true;
      node.setSize([w, Math.max(cur[1], cs[1])]);
    } else if (n > lastCount) {
      node.setSize([w, Math.max(cur[1], cs[1])]);
    } else if (n < lastCount) {
      node.setSize([w, cs[1]]);
    }
    lastCount = n;
    node.setDirtyCanvas(true, true);
    node.graph?.change?.();
  };

  const panelConnected = (i) => {
    const input = node.inputs?.find((inp) => inp.name === PANEL_NAMES[i] && inp.link != null);
    if (input) return true;
    if (node.isOutputConnected) return !!node.isOutputConnected(i);
    return (node.outputs?.[i]?.links?.length ?? 0) > 0;
  };

  const syncConnections = () => {
    editors.forEach((editor, i) => {
      if (editor) editor.setConnected(panelConnected(i));
    });
  };

  const setCount = (n) => {
    try {
      n = Math.min(MAX_PANELS, Math.max(1, n));
      countWidget.value = n;
      syncPanels();
    } catch (err) {
      console.error("[magik-text] could not change panel count", err);
    }
  };

  const setTextValue = (j, v) => {
    const w = textWidgets[j];
    if (!w) return;
    const s = v == null ? "" : String(v);
    w.value = s;
    if (w.options?.setValue) w.options.setValue(s);
  };

  const closePanel = (i) => {
    const n = getCount();
    if (i >= n) return;
    if (n <= 1) {
      console.warn("[magik-text] cannot close the last remaining panel");
      return;
    }
    for (let j = i; j < n; j++) {
      const connected =
        node.isOutputConnected?.(j) ?? ((node.outputs[j]?.links?.length ?? 0) > 0);
      if (connected) {
        console.warn(
          `[magik-text] cannot close panel ${i + 1}: the output of panel ${j + 1} is connected`
        );
        return;
      }
    }
    try {
      for (let j = i; j < n - 1; j++) {
        if (textWidgets[j + 1]) setTextValue(j, textWidgets[j + 1].value);
        if (wildWidgets[j + 1]) wildWidgets[j].value = wildWidgets[j + 1].value;
        if (collapseWidgets[j + 1]) collapseWidgets[j].value = collapseWidgets[j + 1].value;
        titles[j] = titles[j + 1] ?? PANEL_NAMES[j];
        const out = node.outputs[j];
        if (out) out.label = panelLabel(j);
      }
      setTextValue(n - 1, "");
      if (wildWidgets[n - 1]) wildWidgets[n - 1].value = false;
      if (collapseWidgets[n - 1]) collapseWidgets[n - 1].value = false;
      links = normalizeLinks(
        JSON.stringify(
          links
            .filter(([a, b]) => a !== i && b !== i)
            .map(([a, b]) => [a > i ? a - 1 : a, b > i ? b - 1 : b])
        )
      );
      saveLinks();
      setCount(n - 1);
    } catch (err) {
      console.error("[magik-text] could not close panel", err);
    }
  };

  const duplicatePanel = (i) => {
    const n = getCount();
    if (i >= n || !textWidgets[i]) return;
    if (n >= MAX_PANELS) {
      console.warn(`[magik-text] cannot duplicate panel: already at the maximum of ${MAX_PANELS} panels`);
      return;
    }
    try {
      setTextValue(n, textWidgets[i].value);
      if (wildWidgets[n]) wildWidgets[n].value = wildWidgets[i] ? wildWidgets[i].value : false;
      if (collapseWidgets[n]) collapseWidgets[n].value = collapseWidgets[i] ? collapseWidgets[i].value : false;
      titles[n] = titles[i] ?? PANEL_NAMES[i];
      setCount(n + 1);
    } catch (err) {
      console.error("[magik-text] could not duplicate panel", err);
    }
  };

  editors.forEach((editor) => {
    if (editor && editor !== firstEditor) editor.hideUiScaleControl();
  });
  makeUiScaleController(node, () => editors);
  firstEditor.setMenuRow(
    () => setCount(getCount() + 1),
    () => {
      const n = getCount();
      editors.forEach((editor, i) => {
        if (editor && i < n) editor.autofit();
      });
    }
  );

  const origCallback = countWidget.callback;
  countWidget.callback = function (v) {
    if (origCallback) {
      try {
        origCallback.call(this, v);
      } catch (err) {
        console.error("[magik-text] count widget callback failed", err);
      }
    }
    try {
      syncPanels();
    } catch (err) {
      console.error("[magik-text] panel sync failed", err);
    }
  };

  const prevOnConnectionsChange = node.onConnectionsChange;
  node.onConnectionsChange = function (...args) {
    if (prevOnConnectionsChange) prevOnConnectionsChange.apply(this, args);
    try {
      syncConnections();
    } catch (err) {
      console.error("[magik-text] connection sync failed", err);
    }
  };

  panelsControls.set(node, {
    getCount,
    setCount,
    sync: syncPanels,
    closePanel,
    duplicatePanel,
    addLink,
    removeLink,
    getLinks: () => links,
    widgets: textWidgets,
    editors,
  });
  syncPanels();
}

app.registerExtension({
  name: "magik.text.editor",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    const isPanels = nodeData.name === PANELS_NODE;
    if (!isPanels && !TEXT_FIELDS[nodeData.name]) return;
    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function (...args) {
      if (onNodeCreated) onNodeCreated.apply(this, args);
      if (isPanels) setupPanelsNode(this);
    };
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function (...args) {
      if (onConfigure) onConfigure.apply(this, args);
      if (isPanels) {
        const controls = panelsControls.get(this);
        if (controls) {
          try {
            controls.sync();
          } catch (err) {
            console.error("[magik-text] panel sync after load failed", err);
          }
        }
      }
      // re-apply the per-node UI scale now that saved properties are loaded
      const applyScale = uiScaleConfigured.get(this);
      if (applyScale) {
        try {
          applyScale();
        } catch (err) {
          console.error("[magik-text] ui scale apply after load failed", err);
        }
      }
    };
    if (!isPanels) return;
    const getExtraMenuOptions = nodeType.prototype.getExtraMenuOptions;
    nodeType.prototype.getExtraMenuOptions = function (...args) {
      const options = (getExtraMenuOptions ? getExtraMenuOptions.apply(this, args) : args[1]) ?? args[1];
      const controls = panelsControls.get(this);
      if (controls && Array.isArray(options)) {
        options.push(
          {
            content: "Add text panel (adds one output)",
            callback: () => controls.setCount(controls.getCount() + 1),
          },
          {
            content: "Remove last text panel (removes its output)",
            callback: () => controls.closePanel(controls.getCount() - 1),
          },
        );
      }
      return options;
    };
  },
  async nodeCreated(node) {
    const nodeClass = node.comfyClass ?? node.type;
    if (nodeClass === PANELS_NODE) {
      setupPanelsNode(node);
      return;
    }
    const fields = TEXT_FIELDS[nodeClass];
    if (!fields || !node.widgets) return;
    const textEditors = [];
    for (const name of fields) {
      const widget = node.widgets.find((w) => w.name === name && w.element);
      if (widget) {
        const editor = upgradeWidget(widget, name);
        if (editor) textEditors.push(editor);
      }
    }
    if (textEditors.length) makeUiScaleController(node, () => textEditors);
  },
});
