// "Anatomy" widget: a floating, draggable panel that sorts a Magik Text panel's prompt into the six
// sections (scene, persona, atmosphere & location, camera & style, other, avoid) and lets you teach
// the lexicon from the results. Plain DOM, text is only ever set with textContent. No ComfyUI
// imports and no side effects on import (ComfyUI auto-loads every .js under web/).
//
// openAnatomy({ getSource, title, reveal, getScale, isAlive })   singleton: reopening retargets the same widget
// createAnatomyWidget({ document, storage, getSource, title, reveal, getScale, isAlive, setInterval, clearInterval, clipboard })

import { sortPrompt } from "./prompt_sort.js";
import { DEFAULT_LEXICON } from "./prompt_sort_lexicon.js";
import {
  SECTIONS, compileWithUser, mergeLexicon, loadUserLayerState, saveUserLayerResult, addTerm, removeTerm, restoreTerm, exportUserLayer,
  importUserLayer, emptyUserLayer, lexiconView, setEntryEnabled, addEntry, removeEntry, termsMatching,
  LEXICON_KEY, LEXICON_REVISION_KEY, LEXICON_EVENT,
} from "./prompt_lexicon.js";
import { stripCommentsWithMap, originalRange } from "./prompt_comments.js";
import { ANATOMY_CSS } from "./prompt_anatomy_css.js";

export const UI_KEY = "magik-text.anatomy-ui.v1";
export const POLL_MS = 400;
const STYLE_ID = "magik-ana-style";
const DEFAULT_W = 440; // css px at 100% UI size
const DEFAULT_H = 640;
const FIT_W = 420; // the widget needs about this much room per 100% of UI size
const FIT_H = 340;
const MARGIN = 16; // never closer than this to the window edges when it must shrink
const MIN_SCALE = 0.5;

export const SECTION_META = {
  scene: { title: "Scene", hint: "what happens, and when" },
  persona: { title: "Persona", hint: "who or what, and how they look" },
  atmosphere_location: { title: "Atmosphere & location", hint: "where, when, light and mood" },
  camera_style: { title: "Camera & style", hint: "how it is shot or drawn" },
  other: { title: "Other", hint: "audio, references, technical" },
  avoid: { title: "Avoid", hint: "what to leave out" },
};
export const CARD_ORDER = ["scene", "persona", "atmosphere_location", "camera_style", "other", "avoid"];

// `other` is sub-grouped by label.
const OTHER_GROUPS = [
  ["Audio", ["Audio"]],
  ["Dialogue", ["Dialogue", "Quoted text"]],
  ["References", ["Reference"]],
  ["Text on screen", ["Text overlay"]],
];
export function otherGroup(label) {
  for (const [name, labels] of OTHER_GROUPS) if (labels.includes(label)) return name;
  return "Technical";
}
const OTHER_ORDER = [...OTHER_GROUPS.map(([n]) => n), "Technical"];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wordsOf = (s) => s.split(/\s+/).map((w) => ({ shown: w, token: w.replace(/^[^\p{L}\p{N}#]+|[^\p{L}\p{N}#]+$/gu, "") })).filter((w) => w.token);

export function sectionsAsText(result, unsortedTitle = "Unsorted") {
  const out = [];
  for (const key of CARD_ORDER) {
    const list = result.sections[key];
    if (!list.length) continue;
    out.push(SECTION_META[key].title.toUpperCase());
    for (const it of list) out.push(`- ${it.label}: ${it.display}`);
    out.push("");
  }
  if (result.unsorted.length) {
    out.push(unsortedTitle.toUpperCase());
    for (const it of result.unsorted) out.push(`- ${it.display}`);
  }
  return out.join("\n").trim();
}

function safeStorage(win) {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
}

function injectStyles(doc) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = ANATOMY_CSS;
  doc.head.appendChild(style);
}

export function createAnatomyWidget(opts = {}) {
  const doc = opts.document || document;
  const win = doc.defaultView || window;
  const storage = opts.storage !== undefined ? opts.storage : safeStorage(win);
  const setTimer = opts.setInterval || ((fn, ms) => win.setInterval(fn, ms));
  const clearTimer = opts.clearInterval || ((id) => win.clearInterval(id));
  const copy = opts.clipboard || ((text) => defaultCopy(doc, win, text));
  let target = { getSource: opts.getSource || (() => ""), title: opts.title ?? "Prompt", reveal: opts.reveal || null, getScale: opts.getScale || null, isAlive: opts.isAlive || null };

  const h = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (text, title, onClick, cls) => {
    const b = h("button", cls, text);
    b.type = "button";
    if (title) {
      b.title = title;
      b.setAttribute("aria-label", title);
    }
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick(e);
    });
    return b;
  };

  // ------------------------------------------------------------ state
  const initialLayerState = loadUserLayerState(storage);
  let layer = initialLayerState.layer;
  let lastGoodLayer = initialLayerState.valid ? initialLayerState.layer : emptyUserLayer();
  let layerState = initialLayerState;
  let storageNotice = initialLayerState.error || "";
  let storageProblems = [...initialLayerState.problems];
  let storageConflict = false;
  let applyingLayer = false;
  let lex = compileWithUser(DEFAULT_LEXICON, layer);
  let raw = null;
  let lastTitle = null;
  let stripped = { text: "", map: [] };
  let result = sortPrompt("", lex);
  let flat = []; // every item in document order: { section, label, display, text, start, end, why, idx }
  let selected = null;
  let fix = null; // { idx, picked: Set, term, target }
  let status = "";
  const lexUi = { filter: "", open: new Set(), io: null, ioText: "", ioMsg: "", draft: { section: "persona", label: "", weight: "medium", scope: "piece", terms: "" }, resetArmed: false, formOpen: false };
  function readUiSnapshot() {
    const state = { value: {}, raw: null, valid: false, readError: false, error: "" };
    if (!storage) {
      state.error = "Browser storage is unavailable; Anatomy layout cannot be saved.";
      state.readError = true;
      return state;
    }
    try {
      state.raw = storage.getItem(UI_KEY) ?? null;
    } catch (e) {
      state.error = `Could not read Anatomy layout: ${e?.message || String(e)}`;
      state.readError = true;
      return state;
    }
    if (state.raw === null) {
      state.valid = true;
      return state;
    }
    try {
      const value = JSON.parse(state.raw);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("layout must be an object");
      state.value = value;
      state.valid = true;
    } catch (e) {
      state.error = `Anatomy layout data is corrupt: ${e?.message || String(e)}`;
    }
    return state;
  }

  const initialUiState = readUiSnapshot();
  const ui = initialUiState.value;
  let uiRaw = initialUiState.raw;
  let uiValid = initialUiState.valid;
  let uiReadError = initialUiState.readError;
  let uiNotice = initialUiState.error || "";
  let uiConflict = false;
  let lastGoodUi = { ...ui };
  const replaceUi = (value) => {
    for (const key of Object.keys(ui)) delete ui[key];
    Object.assign(ui, value || {});
  };

  function reloadUiFromStorage(reason = "storage") {
    let raw;
    try {
      raw = storage ? storage.getItem(UI_KEY) ?? null : null;
    } catch (e) {
      uiReadError = true;
      uiValid = false;
      uiNotice = `Could not read Anatomy layout: ${e?.message || String(e)}`;
      replaceUi(lastGoodUi);
      if (root.isConnected) render();
      return false;
    }
    uiRaw = raw;
    uiReadError = false;
    if (raw === null) {
      replaceUi({});
      lastGoodUi = {};
      uiValid = true;
      uiNotice = reason === "conflict" ? "Anatomy layout changed in another tab; reloaded the newer saved layout." : "";
      uiConflict = reason === "conflict";
    } else {
      try {
        const value = JSON.parse(raw);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("layout must be an object");
        replaceUi(value);
        lastGoodUi = { ...value };
        uiValid = true;
        uiNotice = reason === "conflict" ? "Anatomy layout changed in another tab; reloaded the newer saved layout." : reason === "write-error" ? "The layout write outcome was uncertain; reloaded the stored layout." : "";
        uiConflict = reason === "conflict";
      } catch (e) {
        // Keep the last good in-memory layout and the corrupt raw value intact.
        replaceUi(lastGoodUi);
        uiValid = false;
        uiNotice = `Anatomy layout data is corrupt: ${e?.message || String(e)}`;
        uiConflict = reason === "conflict";
      }
    }
    if (root.isConnected) render();
    return uiValid;
  }

  const saveUi = (options = {}) => {
    const candidate = { ...ui };
    let currentRaw;
    try {
      currentRaw = storage ? storage.getItem(UI_KEY) ?? null : null;
    } catch (e) {
      replaceUi(lastGoodUi);
      uiReadError = true;
      uiValid = false;
      uiNotice = `Could not save Anatomy layout: ${e?.message || String(e)}`;
      if (root.isConnected) render();
      return false;
    }
    if (!storage || uiReadError) {
      replaceUi(lastGoodUi);
      uiNotice = "Browser storage is unavailable; Anatomy layout cannot be saved.";
      if (root.isConnected) render();
      return false;
    }
    // The exact raw JSON is the geometry revision. This check is not atomic
    // with setItem(), so a competing tab can still win the residual race; the
    // next storage event must reload/report it instead of destroying that version.
    if (currentRaw !== uiRaw) {
      reloadUiFromStorage("conflict");
      uiNotice = "Anatomy layout changed in another tab; the stale layout was not written.";
      uiConflict = true;
      if (root.isConnected) render();
      return false;
    }
    if (!uiValid && !options.force) {
      replaceUi(lastGoodUi);
      uiNotice = uiNotice || "Anatomy layout data must be reset explicitly before saving.";
      if (root.isConnected) render();
      return false;
    }
    let raw;
    try {
      raw = JSON.stringify(candidate);
      storage.setItem(UI_KEY, raw);
    } catch (e) {
      let latestRaw = null;
      try {
        latestRaw = storage.getItem(UI_KEY) ?? null;
      } catch {}
      if (latestRaw !== uiRaw) reloadUiFromStorage("write-error");
      else replaceUi(lastGoodUi);
      uiNotice = `Could not save Anatomy layout: ${e?.message || String(e)}`;
      if (root.isConnected) render();
      return false;
    }
    uiRaw = raw;
    uiValid = true;
    uiReadError = false;
    uiNotice = "";
    uiConflict = false;
    lastGoodUi = candidate;
    return true;
  };
  const titleText = () => String(typeof target.title === "function" ? target.title() : target.title);
  const compile = () => (lex = compileWithUser(DEFAULT_LEXICON, layer));

  // ------------------------------------------------------------ frame
  injectStyles(doc);
  const root = h("div", "magik-ana");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Anatomy");
  root.tabIndex = -1;
  const head = h("div", "magik-ana-head");
  const titleEl = h("div", "magik-ana-title");
  const badge = h("span", "magik-ana-badge");
  const closeBtn = button("\u2715", "Close", () => api.close());
  head.append(titleEl, badge, closeBtn);
  const tabs = h("div", "magik-ana-tabs");
  const tabSorted = button("Sorted", "Prompt sorted into sections", () => setTab("sorted"));
  const tabLex = button("Lexicon", "Words and phrases the sorter knows", () => setTab("lexicon"));
  const resetLayoutBtn = button("Reset layout", "Explicitly reset saved Anatomy geometry", () => {
    replaceUi({});
    saveUi({ force: true });
    render();
  });
  resetLayoutBtn.hidden = true;
  tabs.append(tabSorted, tabLex, resetLayoutBtn);
  const sub = h("div", "magik-ana-sub");
  const body = h("div", "magik-ana-body");
  root.append(head, tabs, sub, body);

  const viewport = () => ({ vw: win.innerWidth || 1280, vh: win.innerHeight || 800 });

  // The node's own UI size (its `ui` slider) drives the widget, set on the widget root as --u. It is
  // capped so the widget (about 420 x 340 css px at 100%) can always fit the window: on a small window a
  // 500% node scale would otherwise need a panel wider than the screen.
  let scaleNow = 1;
  const applyScale = () => {
    let u = NaN;
    try {
      u = target.getScale ? Number(target.getScale()) : NaN;
    } catch {
      /* host gone: keep the last scale */
      return;
    }
    if (Number.isFinite(u) && u > 0) {
      const { vw, vh } = viewport();
      scaleNow = Math.round(Math.max(MIN_SCALE, Math.min(u, (vw - MARGIN) / FIT_W, (vh - MARGIN) / FIT_H)) * 1000) / 1000;
      root.style.setProperty("--u", String(scaleNow));
    } else {
      scaleNow = 1;
      root.style.removeProperty("--u");
    }
  };

  // Size: a remembered size wins; otherwise it follows the UI size, but never more than the window allows
  // (and at most 70% of its height). Position: always fully inside the window.
  const place = () => {
    applyScale();
    const { vw, vh } = viewport();
    const w = Math.min(ui.w || DEFAULT_W * scaleNow, vw - MARGIN);
    const hh = Math.min(ui.h || Math.min(DEFAULT_H * scaleNow, 0.7 * vh), vh - MARGIN);
    root.style.width = `${Math.round(w)}px`;
    root.style.height = `${Math.round(hh)}px`;
    root.style.left = `${Math.round(clamp(ui.x ?? vw - w - 24, 0, Math.max(0, vw - w)))}px`;
    root.style.top = `${Math.round(clamp(ui.y ?? 72, 0, Math.max(0, vh - hh)))}px`;
  };
  // The window shrank (or the scale changed): pull the panel back inside.
  const fit = () => {
    if (!root.isConnected) return;
    applyScale();
    const { vw, vh } = viewport();
    const r = root.getBoundingClientRect();
    const w = Math.min(r.width || parseFloat(root.style.width) || DEFAULT_W, vw - MARGIN);
    const hh = Math.min(r.height || parseFloat(root.style.height) || DEFAULT_H, vh - MARGIN);
    root.style.width = `${Math.round(w)}px`;
    root.style.height = `${Math.round(hh)}px`;
    root.style.left = `${Math.round(clamp(r.left || parseFloat(root.style.left) || 0, 0, Math.max(0, vw - w)))}px`;
    root.style.top = `${Math.round(clamp(r.top || parseFloat(root.style.top) || 0, 0, Math.max(0, vh - hh)))}px`;
  };
  const saveGeometry = () => {
    const r = root.getBoundingClientRect();
    if (r.width > 0) Object.assign(ui, { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
    saveUi();
  };
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest("button")) return;
    const r = root.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    const move = (ev) => {
      root.style.left = `${clamp(ev.clientX - dx, 0, Math.max(0, (win.innerWidth || 1280) - 80))}px`;
      root.style.top = `${clamp(ev.clientY - dy, 0, Math.max(0, (win.innerHeight || 800) - 40))}px`;
    };
    const up = () => {
      win.removeEventListener("pointermove", move);
      win.removeEventListener("pointerup", up);
      saveGeometry();
    };
    win.addEventListener("pointermove", move);
    win.addEventListener("pointerup", up);
  });
  root.addEventListener("mouseup", () => {
    if (root.isConnected) saveGeometry();
  });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") api.close();
  });

  // ------------------------------------------------------------ sorting
  function refresh(force = false) {
    if (target.isAlive) {
      let alive = true;
      try {
        alive = target.isAlive() !== false;
      } catch {
        /* a glitching host never closes the widget on you */
      }
      if (!alive) {
        api.close();
        return;
      }
    }
    applyScale();
    let src;
    try {
      src = String(target.getSource() ?? "");
    } catch {
      src = "";
    }
    const title = titleText();
    if (!force && src === raw && title === lastTitle) return;
    lastTitle = title;
    if (src !== raw) {
      selected = null;
      fix = null;
    }
    raw = src;
    stripped = stripCommentsWithMap(src);
    result = sortPrompt(stripped.text, lex);
    flat = [];
    for (const key of CARD_ORDER) for (const it of result.sections[key]) flat.push({ ...it, section: key });
    for (const it of result.unsorted) flat.push({ ...it, section: "unsorted" });
    flat.sort((a, b) => a.start - b.start);
    flat.forEach((it, idx) => (it.idx = idx));
    render();
  }

  function setTab(name) {
    ui.tab = name;
    saveUi();
    render();
  }

  const sameLayerSnapshot = (a, b) => !!a && !!b && a.raw === b.raw && a.revision === b.revision;

  function dispatchLexiconSuccess(revision) {
    try {
      const EventCtor = win.CustomEvent || (typeof CustomEvent !== "undefined" ? CustomEvent : null);
      if (EventCtor && typeof win.dispatchEvent === "function") {
        win.dispatchEvent(new EventCtor(LEXICON_EVENT, { detail: { revision } }));
      }
    } catch {
      // A missing event implementation must not undo a successful write.
    }
  }

  function reloadLayerFromStorage(reason = "storage", knownState = null) {
    const next = knownState || loadUserLayerState(storage);
    const changed = !sameLayerSnapshot(next, layerState) || next.error !== layerState?.error || next.valid !== layerState?.valid;
    layerState = next;
    storageProblems = [...next.problems];
    if (next.valid) {
      layer = next.layer;
      lastGoodLayer = next.layer;
      if (reason === "conflict") {
        storageConflict = true;
        storageNotice = "Lexicon changed in another tab; reloaded the newer saved version. The stale change was not written.";
      } else if (reason === "write-error") {
        storageConflict = false;
        storageNotice = "The lexicon write outcome was uncertain; reloaded the stored version. No success was reported.";
      } else {
        storageConflict = false;
        storageNotice = "";
        if (changed) status = "Lexicon reloaded from another tab";
      }
    } else {
      // Never replace the last good in-memory layer with an empty fallback when
      // another tab has left corrupt or unreadable raw data behind.
      layer = lastGoodLayer;
      storageConflict = reason === "conflict";
      storageNotice = `${reason === "conflict" ? "Lexicon conflict; " : ""}${next.error || "Lexicon data could not be loaded safely."}`;
    }
    compile();
    refresh(true);
    return changed;
  }

  function apply(message, options = {}) {
    const candidate = layer;
    applyingLayer = true;
    let result;
    try {
      result = saveUserLayerResult(storage, candidate, layerState, { force: !!options.force });
    } catch (e) {
      result = { ok: false, error: `Could not save the lexicon: ${e?.message || String(e)}` };
    } finally {
      applyingLayer = false;
    }
    if (!result.ok) {
      layer = lastGoodLayer;
      const messageText = result.error || "Could not save lexicon changes.";
      const current = result.currentState;
      const changed = current && !sameLayerSnapshot(current, layerState);
      if (result.conflict || changed) {
        reloadLayerFromStorage(result.conflict ? "conflict" : "write-error", current);
        storageNotice = `${messageText} The stored lexicon was reloaded; the stale or uncertain change was not reported as saved.`;
        storageConflict = true;
      } else {
        if (current) {
          layerState = current;
          storageProblems = [...current.problems];
        }
        storageNotice = messageText;
        storageConflict = false;
      }
      status = `Save failed — ${messageText}`;
      compile();
      refresh(true);
      return false;
    }
    layer = candidate;
    lastGoodLayer = candidate;
    layerState = result.state;
    storageNotice = "";
    storageProblems = [];
    storageConflict = false;
    status = message || "Lexicon changes saved";
    compile();
    refresh(true);
    dispatchLexiconSuccess(result.revision);
    return true;
  }

  // ------------------------------------------------------------ rendering: frame
  function render() {
    titleEl.textContent = `Anatomy \u2014 ${titleText()}`;
    badge.textContent = result.prompt_type;
    badge.title = "Detected prompt type";
    const tab = ui.tab === "lexicon" ? "lexicon" : "sorted";
    tabSorted.classList.toggle("on", tab === "sorted");
    tabLex.classList.toggle("on", tab === "lexicon");
    body.replaceChildren();
    sub.replaceChildren();
    if (storageNotice) body.appendChild(h("div", "magik-ana-error", storageNotice));
    if (uiNotice) body.appendChild(h("div", "magik-ana-error", uiNotice));
    resetLayoutBtn.hidden = uiValid && !uiNotice;
    if (tab === "sorted") renderSorted();
    else renderLexicon();
  }

  const statusEl = () => (status ? h("div", "magik-ana-status", status) : null);

  // ------------------------------------------------------------ rendering: sorted
  function renderSorted() {
    const counted = flat.length;
    const grow = h("span", "grow", counted ? `${counted} items \u00b7 ${result.unsorted.length} unsorted` : "");
    const srcBtn = button("Source", "Show your prompt with every item underlined by section", () => {
      ui.srcOpen = !ui.srcOpen;
      saveUi();
      render();
    }, ui.srcOpen ? "on" : "");
    const copyAll = button("Copy all", "Copy every section as text", () => doCopy(sectionsAsText(result), "Copied all sections"));
    sub.append(grow, srcBtn, copyAll);
    const st = statusEl();
    if (st) body.appendChild(st);
    if (lex.errors.length) body.appendChild(h("div", "magik-ana-error", `${lex.errors.length} lexicon problem(s): ${lex.errors.map((e) => `${e.where}: ${e.message}`).join("; ")}`));
    if (!stripped.text.trim()) {
      body.appendChild(h("div", "magik-ana-empty", "Nothing to sort yet. Write a prompt in the panel and it appears here."));
      return;
    }
    if (ui.srcOpen) body.appendChild(sourceStrip());
    const empty = [];
    for (const key of CARD_ORDER) {
      if (!result.sections[key].length) {
        empty.push(SECTION_META[key].title);
        continue;
      }
      body.appendChild(card(key, result.sections[key].map((it) => flat.find((f) => f.start === it.start && f.section === key))));
    }
    if (result.unsorted.length) body.appendChild(card("unsorted", result.unsorted.map((it) => flat.find((f) => f.start === it.start && f.section === "unsorted"))));
    if (empty.length) body.appendChild(h("div", "magik-ana-note", `Nothing found for: ${empty.join(", ")}`));
  }

  function sourceStrip() {
    const wrap = h("div", "magik-ana-src-wrap");
    const src = h("div", "magik-ana-src");
    let pos = 0;
    for (const it of flat) {
      if (it.start > pos) src.appendChild(doc.createTextNode(stripped.text.slice(pos, it.start)));
      const span = h("span", it.idx === selected ? "sel" : "", stripped.text.slice(it.start, it.end));
      span.dataset.i = String(it.idx);
      span.dataset.s = it.section;
      span.title = it.label || "unsorted";
      span.addEventListener("click", () => select(it.idx));
      src.appendChild(span);
      pos = it.end;
    }
    if (pos < stripped.text.length) src.appendChild(doc.createTextNode(stripped.text.slice(pos)));
    wrap.appendChild(src);
    return wrap;
  }

  function card(key, items) {
    const meta = key === "unsorted" ? { title: "Unsorted", hint: "no rule recognized this yet \u2014 teach the lexicon with \u2691" } : SECTION_META[key];
    const el = h("div", "magik-ana-card");
    el.dataset.s = key;
    const headRow = h("div", "magik-ana-card-head");
    headRow.append(h("span", "magik-ana-card-title", meta.title), h("span", "magik-ana-card-hint", meta.hint));
    headRow.appendChild(button("Copy", `Copy the ${meta.title} items`, () => doCopy(items.map((it) => (it.label ? `${it.label}: ${it.display}` : it.display)).join("\n"), `Copied ${meta.title}`)));
    el.appendChild(headRow);
    if (key === "other") {
      const groups = new Map();
      for (const it of items) {
        const g = otherGroup(it.label);
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(it);
      }
      for (const name of OTHER_ORDER) {
        if (!groups.has(name)) continue;
        if (groups.size > 1) el.appendChild(h("div", "magik-ana-group", name));
        for (const it of groups.get(name)) appendItem(el, it);
      }
    } else {
      for (const it of items) appendItem(el, it);
    }
    return el;
  }

  function appendItem(container, it) {
    const row = h("div", `magik-ana-item${it.idx === selected ? " sel" : ""}`);
    row.dataset.idx = String(it.idx);
    row.dataset.section = it.section;
    row.append(h("span", "magik-ana-pill", it.label || "\u2014"), h("span", "magik-ana-text", it.display));
    const acts = h("span", "magik-ana-acts");
    acts.appendChild(button("\u2691", "Wrong or missing? Fix the lexicon", () => toggleFix(it.idx)));
    if (target.reveal) {
      acts.appendChild(button("\u2316", "Select this text in the panel", () => {
        const [s, e] = originalRange(stripped.map, it.start, it.end);
        target.reveal(s, e);
      }));
    }
    row.appendChild(acts);
    row.addEventListener("click", () => select(it.idx));
    container.appendChild(row);
    if (fix && fix.idx === it.idx) container.appendChild(popover(it));
  }

  // Scrolls `box` (not the whole widget) just enough to bring `el` into view.
  function scrollWithin(box, el) {
    if (!box) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  }

  function select(idx) {
    selected = selected === idx ? null : idx;
    body.querySelectorAll("[data-idx]").forEach((n) => n.classList.toggle("sel", Number(n.dataset.idx) === selected));
    body.querySelectorAll(".magik-ana-src span[data-i]").forEach((n) => {
      const on = Number(n.dataset.i) === selected;
      n.classList.toggle("sel", on);
      if (on) scrollWithin(n.closest(".magik-ana-src"), n);
    });
  }

  // ------------------------------------------------------------ rendering: the fix popover
  const whyText = (w) =>
    w.rule === "header" ? `under the \u201c${w.text}\u201d header` : w.rule === "list:avoid_starts" ? `starts with \u201c${w.text}\u201d` : w.text;

  function toggleFix(idx) {
    fix = fix && fix.idx === idx ? null : { idx, picked: new Set(), term: "", target: "" };
    render();
    const pop = body.querySelector(".magik-ana-pop");
    if (pop && pop.scrollIntoView) pop.scrollIntoView({ block: "nearest" });
  }

  function popover(it) {
    const pop = h("div", "magik-ana-pop");
    pop.addEventListener("click", (e) => e.stopPropagation());
    const merged = mergeLexicon(DEFAULT_LEXICON, layer);
    const entries = new Map(merged.entries.map((e) => [e.id, e]));

    pop.appendChild(h("h4", null, it.section === "unsorted" ? "Why it is unsorted" : "Matched by"));
    const why = h("div", "magik-ana-row");
    if (!it.why || !it.why.length) why.appendChild(h("span", "magik-ana-note", "No rule matched this text."));
    const seen = new Set();
    for (const w of it.why || []) {
      const entry = entries.get(w.rule);
      if (!entry) {
        why.appendChild(h("span", "magik-ana-chip", whyText(w)));
        continue;
      }
      const terms = termsMatching(entry, w.text);
      const shown = terms.length ? terms : [null];
      for (const term of shown) {
        const key = `${entry.id}\u0000${term ?? w.text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const chip = h("span", "magik-ana-chip", `${entry.label} \u00b7 ${term ?? `${w.text} (pattern)`}`);
        if (term) {
          chip.appendChild(button("\u2715", `Stop matching "${term}" in ${entry.label}`, () => {
            layer = removeTerm(layer, entry.id, term, DEFAULT_LEXICON);
            apply(`Removed \u201c${term}\u201d from ${entry.label}`);
          }));
        }
        why.appendChild(chip);
      }
    }
    pop.appendChild(why);

    pop.appendChild(h("h4", null, "Teach it"));
    const chips = h("div", "magik-ana-row");
    const input = h("input", "grow");
    input.placeholder = "term to add";
    input.value = fix.term;
    input.setAttribute("aria-label", "Term to add");
    const wordChips = wordsOf(it.display).map((w, i) => {
      const chip = h("span", `magik-ana-chip pick${fix.picked.has(i) ? " on" : ""}`, w.token);
      chip.addEventListener("click", () => {
        if (fix.picked.has(i)) fix.picked.delete(i);
        else fix.picked.add(i);
        const all = wordsOf(it.display);
        fix.term = [...fix.picked].sort((a, b) => a - b).map((k) => all[k].token).join(" ");
        input.value = fix.term;
        chip.classList.toggle("on", fix.picked.has(i));
      });
      return chip;
    });
    chips.append(...wordChips);
    pop.appendChild(chips);
    input.addEventListener("input", () => {
      fix.term = input.value;
      fix.picked.clear();
      pop.querySelectorAll(".magik-ana-chip.pick").forEach((c) => c.classList.remove("on"));
    });

    const select = h("select", "grow");
    select.setAttribute("aria-label", "Add the term to this entry");
    const ph = h("option", null, "add to\u2026");
    ph.value = "";
    select.appendChild(ph);
    for (const sec of CARD_ORDER) {
      const group = h("optgroup");
      group.label = SECTION_META[sec].title;
      for (const e of lexiconView(DEFAULT_LEXICON, layer)) {
        if (e.section !== sec || !e.enabled) continue;
        const opt = h("option", null, `${e.label} (${e.id})`);
        opt.value = e.id;
        group.appendChild(opt);
      }
      if (group.children.length) select.appendChild(group);
    }
    select.value = fix.target;
    select.addEventListener("change", () => (fix.target = select.value));
    const msg = h("span", "magik-ana-note");
    const add = button("Add term", "Add the term to the chosen entry", () => {
      const term = input.value.trim();
      if (!term) return void (msg.textContent = "Type or pick the words first.");
      if (!select.value) return void (msg.textContent = "Choose where to add it.");
      const label = (entries.get(select.value) || {}).label || select.value;
      layer = addTerm(layer, select.value, term);
      apply(`Added \u201c${term}\u201d to ${label}`);
    });
    const newEntry = button("New entry\u2026", "Create a new lexicon entry with these words", () => {
      lexUi.draft.terms = input.value.trim();
      lexUi.formOpen = true;
      setTab("lexicon");
    });
    const row = h("div", "magik-ana-row");
    row.append(input, select, add, newEntry);
    pop.append(row, msg);
    return pop;
  }

  // ------------------------------------------------------------ rendering: lexicon
  function renderLexicon() {
    const total = lexiconView(DEFAULT_LEXICON, layer);
    const grow = h("span", "grow", `${total.length} entries \u00b7 ${Object.keys(layer.add).length + layer.entries.length} with your changes`);
    sub.append(grow);
    const st = statusEl();
    if (st) body.appendChild(st);
    if (lex.errors.length) body.appendChild(h("div", "magik-ana-error", `${lex.errors.length} lexicon problem(s): ${lex.errors.map((e) => `${e.where}: ${e.message}`).join("; ")}`));

    const bar = h("div", "magik-ana-row");
    const filter = h("input", "grow");
    filter.placeholder = "filter entries or terms";
    filter.value = lexUi.filter;
    filter.setAttribute("aria-label", "Filter lexicon");
    const list = h("div");
    list.style.display = "flex";
    list.style.flexDirection = "column";
    list.style.gap = `calc(6px * var(--u, 1))`;
    filter.addEventListener("input", () => {
      lexUi.filter = filter.value;
      fillList(list);
    });
    bar.append(
      filter,
      button("Export", "Show your changes as JSON", () => {
        lexUi.io = "export";
        if (layerState.valid && !storageProblems.length) {
          lexUi.ioText = exportUserLayer(layer);
          lexUi.ioMsg = "Copy this JSON to back it up or share it.";
        } else if (typeof layerState.raw === "string") {
          // Never advertise a sanitized subset as a backup of corrupt raw data.
          lexUi.ioText = layerState.raw;
          lexUi.ioMsg = "Raw stored value (may be corrupt); copy for backup only. Repair it before importing.";
        } else {
          lexUi.ioText = "";
          lexUi.ioMsg = `Export blocked: ${storageNotice || "the stored lexicon is unavailable"}. No lossy backup was generated.`;
        }
        render();
      }),
      button("Import", "Paste exported JSON to load it", () => {
        lexUi.io = "import";
        lexUi.ioText = "";
        lexUi.ioMsg = "Paste JSON, then press Apply.";
        render();
      }),
      button(lexUi.resetArmed ? "Click again to reset" : "Reset mine", "Discard all of your lexicon changes", () => {
        if (!lexUi.resetArmed) {
          lexUi.resetArmed = true;
          render();
          return;
        }
        lexUi.resetArmed = false;
        layer = emptyUserLayer();
        apply("Your lexicon changes were reset", { force: true });
      }, lexUi.resetArmed ? "on" : ""),
    );
    body.appendChild(bar);

    if (lexUi.io) {
      const box = h("div", "magik-ana-form");
      const ta = h("textarea");
      ta.value = lexUi.ioText;
      ta.setAttribute("aria-label", "Lexicon JSON");
      ta.addEventListener("input", () => (lexUi.ioText = ta.value));
      const msg = h("div", "magik-ana-note", lexUi.ioMsg);
      const row = h("div", "magik-ana-row");
      if (lexUi.io === "import") {
        row.appendChild(button("Apply", "Replace your changes with this JSON", () => {
          const r = importUserLayer(lexUi.ioText);
          if (!r.ok) {
            // Invalid JSON or a lossy sanitize is never an automatic overwrite.
            lexUi.ioMsg = `Import not applied: ${r.problems.join("; ")}`;
            render();
            return;
          }
          layer = r.layer;
          const ok = apply("Imported", { force: true });
          if (ok) {
            lexUi.io = null;
            lexUi.ioMsg = "";
          } else {
            // Keep the import text available for an explicit retry after reload.
            lexUi.ioMsg = `Import was not saved: ${storageNotice || status}`;
          }
          render();
        }));
      } else {
        row.appendChild(button("Copy", "Copy the JSON", () => doCopy(lexUi.ioText, "Copied JSON")));
      }
      row.appendChild(button("Close", "Hide this box", () => {
        lexUi.io = null;
        render();
      }));
      box.append(ta, msg, row);
      body.appendChild(box);
    }
    body.appendChild(list);
    fillList(list);
    body.appendChild(newEntryForm());
  }

  function fillList(list) {
    list.replaceChildren();
    const q = lexUi.filter.trim().toLowerCase();
    const view = lexiconView(DEFAULT_LEXICON, layer);
    for (const sec of CARD_ORDER) {
      const entries = view.filter((e) => e.section === sec && (!q || e.label.toLowerCase().includes(q) || e.id.toLowerCase().includes(q) || e.terms.some((t) => t.term.toLowerCase().includes(q))));
      if (!entries.length) continue;
      const det = h("details", "magik-ana-sec");
      det.dataset.s = sec;
      det.open = !!q || sec === ui.lexSection;
      det.addEventListener("toggle", () => {
        if (det.open) ui.lexSection = sec;
      });
      det.appendChild(h("summary", null, `${SECTION_META[sec].title} (${entries.length})`));
      for (const e of entries) det.appendChild(entryRow(e, q));
      list.appendChild(det);
    }
    if (!list.children.length) list.appendChild(h("div", "magik-ana-empty", "No entry matches the filter."));
  }

  function entryRow(e, q) {
    const det = h("details", `magik-ana-ent${e.enabled ? "" : " off"}`);
    det.dataset.id = e.id;
    det.open = lexUi.open.has(e.id) || (!!q && e.terms.some((t) => t.term.toLowerCase().includes(q)));
    const sum = h("summary");
    const toggle = h("input");
    toggle.type = "checkbox";
    toggle.checked = e.enabled;
    toggle.title = e.enabled ? "Entry is on" : "Entry is off";
    toggle.setAttribute("aria-label", `Enable ${e.label}`);
    toggle.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("change", () => {
      layer = setEntryEnabled(layer, e.id, toggle.checked);
      apply(`${e.label} ${toggle.checked ? "enabled" : "disabled"}`);
    });
    sum.append(toggle, h("span", "magik-ana-ent-name", e.label), h("span", "magik-ana-id", `${e.id} \u00b7 ${e.weight} \u00b7 ${e.scope}${e.user ? " \u00b7 yours" : ""}`), h("span", "magik-ana-note", `${e.terms.length}`));
    det.appendChild(sum);

    // The body (chips) is built when the entry opens, so a long lexicon stays cheap to render.
    const buildBody = () => {
      const bodyEl = h("div", "magik-ana-ent-body");
      const chips = h("div", "magik-ana-row");
      for (const t of e.terms) {
        if (q && !t.term.toLowerCase().includes(q) && !e.label.toLowerCase().includes(q) && !e.id.toLowerCase().includes(q)) continue;
        const chip = h("span", `magik-ana-chip${t.origin === "user" ? " user" : ""}${t.removed ? " removed" : ""}`, t.term);
        if (t.removed) {
          chip.appendChild(button("\u21ba", `Restore "${t.term}"`, () => {
            layer = restoreTerm(layer, e.id, t.term);
            apply(`Restored \u201c${t.term}\u201d`);
          }));
        } else {
          chip.appendChild(button("\u2715", `Remove "${t.term}"`, () => {
            layer = removeTerm(layer, e.id, t.term, DEFAULT_LEXICON);
            apply(`Removed \u201c${t.term}\u201d from ${e.label}`);
          }));
        }
        chips.appendChild(chip);
      }
      if (e.patterns) chips.appendChild(h("span", "magik-ana-note", `+ ${e.patterns} pattern${e.patterns > 1 ? "s" : ""} (edit in code)`));
      bodyEl.appendChild(chips);
      const row = h("div", "magik-ana-row");
      const input = h("input", "grow");
      input.placeholder = "new term (walk~, bioluminescen*, #mm\u2026)";
      input.setAttribute("aria-label", `New term for ${e.label}`);
      const addNow = () => {
        const term = input.value.trim();
        if (!term) return;
        layer = addTerm(layer, e.id, term);
        lexUi.open.add(e.id);
        apply(`Added \u201c${term}\u201d to ${e.label}`);
      };
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") addNow();
      });
      row.append(input, button("Add", "Add this term", addNow));
      if (e.user) {
        row.appendChild(button("Delete entry", "Delete this entry of yours", () => {
          layer = removeEntry(layer, e.id);
          apply(`Deleted ${e.label}`);
        }));
      }
      bodyEl.appendChild(row);
      return bodyEl;
    };
    if (det.open) det.appendChild(buildBody());
    det.addEventListener("toggle", () => {
      if (det.open) {
        lexUi.open.add(e.id);
        if (!det.querySelector(".magik-ana-ent-body")) det.appendChild(buildBody());
      } else {
        lexUi.open.delete(e.id);
      }
    });
    return det;
  }

  function newEntryForm() {
    const det = h("details", "magik-ana-sec");
    det.open = lexUi.formOpen;
    det.addEventListener("toggle", () => (lexUi.formOpen = det.open));
    det.appendChild(h("summary", null, "New entry"));
    const form = h("div", "magik-ana-form");
    const d = lexUi.draft;
    const sec = h("select");
    sec.setAttribute("aria-label", "Section");
    for (const s of SECTIONS) {
      const o = h("option", null, SECTION_META[s].title);
      o.value = s;
      sec.appendChild(o);
    }
    sec.value = d.section;
    sec.addEventListener("change", () => (d.section = sec.value));
    const label = h("input");
    label.placeholder = "label shown in the UI (Hair, Lens, \u2026)";
    label.value = d.label;
    label.setAttribute("aria-label", "Label");
    label.addEventListener("input", () => (d.label = label.value));
    const weight = h("select");
    weight.setAttribute("aria-label", "Weight");
    for (const w of ["strong", "medium", "weak"]) {
      const o = h("option", null, w);
      o.value = w;
      weight.appendChild(o);
    }
    weight.value = d.weight;
    weight.addEventListener("change", () => (d.weight = weight.value));
    const scope = h("select");
    scope.setAttribute("aria-label", "Scope");
    for (const [v, t] of [["piece", "whole clause"], ["match", "matched words only"]]) {
      const o = h("option", null, t);
      o.value = v;
      scope.appendChild(o);
    }
    scope.value = d.scope;
    scope.addEventListener("change", () => (d.scope = scope.value));
    const terms = h("textarea");
    terms.placeholder = "one term per line";
    terms.value = d.terms;
    terms.setAttribute("aria-label", "Terms");
    terms.addEventListener("input", () => (d.terms = terms.value));
    const msg = h("div", "magik-ana-note");
    const create = button("Create entry", "Add this entry to your lexicon", () => {
      const r = addEntry(layer, { section: d.section, label: d.label, weight: d.weight, scope: d.scope, terms: d.terms.split(/\n/).map((t) => t.trim()).filter(Boolean) });
      if (r.problems.length) {
        msg.textContent = r.problems.join("; ");
        return;
      }
      layer = r.layer;
      const saved = apply(`Created ${d.label.trim()}`);
      if (saved) {
        lexUi.draft = { section: d.section, label: "", weight: "medium", scope: "piece", terms: "" };
        lexUi.open.add(r.id);
        lexUi.formOpen = false;
        render();
      }
    });
    const row = h("div", "magik-ana-row");
    row.append(sec, weight, scope);
    form.append(row, label, terms, create, msg);
    det.appendChild(form);
    return det;
  }

  // ------------------------------------------------------------ misc
  function doCopy(text, message) {
    Promise.resolve()
      .then(() => copy(text))
      .then(() => (status = message))
      .catch(() => (status = "Copy failed \u2014 select the text instead"))
      .then(() => {
        if (root.isConnected && (ui.tab || "sorted") === "sorted") render();
      });
  }

  // ------------------------------------------------------------ public api
  const onStorage = (event) => {
    if (applyingLayer) return;
    if (event.key === LEXICON_KEY || event.key === LEXICON_REVISION_KEY || event.key === null) {
      reloadLayerFromStorage("storage");
    }
    if (event.key === UI_KEY || event.key === null) reloadUiFromStorage("storage");
  };
  let storageListening = false;
  const startStorageListening = () => {
    if (storageListening) return;
    win.addEventListener("storage", onStorage);
    storageListening = true;
  };
  const stopStorageListening = () => {
    if (!storageListening) return;
    win.removeEventListener("storage", onStorage);
    storageListening = false;
  };
  let timer = null;
  const api = {
    root,
    refresh,
    reload: () => reloadLayerFromStorage("storage"),
    setTab,
    select,
    layer: () => layer,
    state: () => ({
      tab: ui.tab === "lexicon" ? "lexicon" : "sorted",
      selected,
      result,
      flat,
      status,
      errors: lex.errors,
      storageError: storageNotice,
      storageProblems: [...storageProblems],
      storageConflict,
      uiStorageError: uiNotice,
      uiStorage: { error: uiNotice, valid: uiValid, conflict: uiConflict },
      storage: {
        error: storageNotice,
        problems: [...storageProblems],
        conflict: storageConflict,
        locked: !!layerState?.locked,
        valid: !!layerState?.valid,
        revision: layerState?.revision || null,
      },
    }),
    retarget(next) {
      target = {
        getSource: next.getSource || target.getSource,
        title: next.title ?? target.title,
        reveal: "reveal" in next ? next.reveal : target.reveal,
        getScale: "getScale" in next ? next.getScale : target.getScale,
        isAlive: "isAlive" in next ? next.isAlive : target.isAlive,
      };
      status = "";
      refresh(true);
    },
    close() {
      stopStorageListening();
      if (timer !== null) clearTimer(timer);
      timer = null;
      win.removeEventListener("resize", fit);
      saveGeometry();
      root.remove();
      if (api.onClose) api.onClose();
    },
    open(parent = doc.body) {
      startStorageListening();
      parent.appendChild(root);
      win.addEventListener("resize", fit);
      place();
      refresh(true);
      if (timer === null) timer = setTimer(() => refresh(false), POLL_MS);
      return api;
    },
  };
  return api;
}

async function defaultCopy(doc, win, text) {
  if (win.navigator && win.navigator.clipboard && win.navigator.clipboard.writeText) return win.navigator.clipboard.writeText(text);
  const ta = doc.createElement("textarea");
  ta.value = text;
  doc.body.appendChild(ta);
  ta.select();
  const ok = doc.execCommand && doc.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy failed");
  return undefined;
}

let current = null;
export function openAnatomy(opts = {}) {
  if (current && current.root.isConnected) {
    current.retarget(opts);
    current.root.focus();
    return current;
  }
  current = createAnatomyWidget(opts);
  current.onClose = () => {
    current = null;
  };
  current.open();
  return current;
}
