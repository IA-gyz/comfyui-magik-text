// Magik Text panel-node logic: setupPanelsNode() wires the Magik.Text node panels
// (add/close/duplicate, concat links, wildcard + collapse widgets) on top of the
// editor from magik_text_editor.js. Imported by magik_text.js (extension entry).

import { makeUiScaleController, stripComments, upgradeWidget } from "./magik_text_editor.js";

const MAX_PANELS = 10;
const PANEL_NAMES = ["text", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `text${i + 2}`)];
const WILDCARD_NAMES = ["wildcards", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `wildcards${i + 2}`)];
const COLLAPSE_NAMES = ["collapse", ...Array.from({ length: MAX_PANELS - 1 }, (_, i) => `collapse${i + 2}`)];
const panelsControls = new WeakMap();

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
    // A choice the backend would comment out entirely is not a usable choice:
    // picking it sent an empty prompt ~half the time (B1). Drop options that
    // strip to nothing; keep genuine empty options (`{a|}`) for core parity.
    // An all-commented block resolves to "" — its text would be stripped from
    // the output anyway.
    const live = options.filter((o) => o.trim() === "" || stripComments(o).trim() !== "");
    if (live.length === 0) return "";
    const chosen = live[Math.floor(Math.random() * live.length)];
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
        if (ww.value !== true) return v;
        // Contain pathological input (e.g. thousands of nested `{` overflowing the
        // recursion): a throw here escapes graphToPrompt uncaught and aborts the
        // ENTIRE queue with an unattributable error (F4). Fall back to the raw text.
        try {
          return processDynamicPrompt(v);
        } catch (err) {
          console.warn("[magik-text] dynamic prompt expansion failed; sending raw text", err);
          return v;
        }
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
  const syncPanels = (opts) => {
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
    // preserveSize is set by the onConfigure sync after a workflow load: when the
    // output layout already matches the saved one, keep the size configure restored
    // instead of grow-only refitting against a computeSize measured on a detached
    // DOM (the reload-height ratchet, F29). The render pass still grows the node if
    // the content genuinely exceeds it.
    if (!(opts && opts.preserveSize && matches)) {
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
      // The new panel starts life with the origin panel's font size (per-panel
      // scale), applied + persisted under the new panel's own storage key.
      if (editors[n] && editors[i]) editors[n].setFontSize(editors[i].fontSize, true);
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

export { setupPanelsNode, panelsControls, processDynamicPrompt };
