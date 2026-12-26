// Magik Text panel-node logic: setupPanelsNode() wires the Magik.Text node panels
// (add/close/duplicate, concat links, wildcard + collapse widgets) on top of the
// editor from magik_text_editor.js. Imported by magik_text.js (extension entry).

import { makeUiScaleController, stripComments, upgradeWidget } from "./magik_text_editor.js";
import { installTextWidgetSerializer } from "./magik_text_prompt.js";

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
  // Analysis and rendering deliberately share the same choice parser. In
  // particular, a nested choice must be analyzed before its raw braces can make
  // an outer option look non-empty (B1).
  const MAX_DEPTH = 64;
  const MAX_WORK = 100000;
  let work = 0;
  const tick = () => {
    if (++work > MAX_WORK) {
      throw new Error("[magik-text] dynamic prompt expansion exceeded its work limit");
    }
  };
  const checkDepth = (depth) => {
    if (depth > MAX_DEPTH) {
      throw new Error(`[magik-text] dynamic choice nesting exceeds ${MAX_DEPTH} levels`);
    }
  };
  const source = input == null ? "" : String(input);
  const isBlockStart = (s, i) => s[i] === "/" && s[i + 1] === "*";
  const blockEnd = (s, i) => {
    const end = s.indexOf("*/", i + 2);
    return end === -1 ? s.length : end + 2;
  };
  const lineEnd = (s, i) => {
    let end = i;
    while (end < s.length && s[end] !== "\n" && s[end] !== "\r") end++;
    return end;
  };
  // `optionStart` is needed when a choice separator is immediately followed by
  // a // comment: the recursive option parser treats that position as a line
  // start even though the outer parser sees a '|'. Mid-line URL // is not a
  // comment.
  const isLineComment = (s, i, optionStart = false) => {
    if (i === 0 || optionStart) return true;
    let j = i - 1;
    while (j >= 0 && (s[j] === " " || s[j] === "\t")) j--;
    return j < 0 || s[j] === "\n" || s[j] === "\r";
  };

  // Return raw option strings and the first index after the block. Block and
  // line-start // comments are opaque to delimiter scanning. Hash comments are
  // intentionally left opaque here: the existing renderer preserves them, and
  // their liveness is handled by analyze() below.
  function parseChoiceBlock(s, start, depth) {
    checkDepth(depth);
    const options = [];
    const boundaries = [];
    let optionStart = start + 1;
    let optionBoundary = true;
    let nested = 0;
    let i = start + 1;
    while (i < s.length) {
      tick();
      const c = s[i];
      if (c === "\\") {
        i += i + 1 < s.length ? 2 : 1;
        optionBoundary = false;
        continue;
      }
      if (isBlockStart(s, i)) {
        i = blockEnd(s, i);
        optionBoundary = false;
        continue;
      }
      if (c === "/" && s[i + 1] === "/" && isLineComment(s, i, optionBoundary)) {
        i = lineEnd(s, i);
        optionBoundary = true;
        continue;
      }
      if (c === "{") {
        boundaries.push(optionBoundary);
        nested++;
        optionBoundary = true;
        i++;
        continue;
      }
      if (c === "}") {
        if (nested === 0) {
          options.push(s.slice(optionStart, i));
          return { options, end: i + 1 };
        }
        nested--;
        optionBoundary = boundaries.pop() ?? false;
        i++;
        continue;
      }
      if (c === "|") {
        if (nested === 0) {
          options.push(s.slice(optionStart, i));
          optionStart = i + 1;
        }
        optionBoundary = true;
        i++;
        continue;
      }
      if (c === "\n" || c === "\r") optionBoundary = true;
      else if (c !== " " && c !== "\t") optionBoundary = false;
      i++;
    }
    options.push(s.slice(optionStart));
    return { options, end: s.length };
  }

  const textStatus = (s) => {
    let live = false;
    for (let i = 0; i < s.length; i++) {
      tick();
      const c = s[i];
      if (c === "\\" && i + 1 < s.length) {
        // Escaped whitespace was considered live by the previous implementation.
        live = true;
        i++;
      } else if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") {
        live = true;
      }
    }
    return live
      ? { kind: "text", live: true, empty: false, canEmpty: false, hasComment: false }
      : { kind: "text", live: false, empty: true, canEmpty: true, hasComment: false };
  };
  const commentStatus = () => ({
    kind: "comment",
    live: false,
    empty: false,
    canEmpty: true,
    hasComment: true,
  });
  const combine = (components) => {
    if (!components.length) return textStatus("");
    const live = components.some((c) => c.live);
    const canEmpty = components.every((c) => c.canEmpty);
    const anyEmpty = components.some((c) => c.empty);
    const choiceEmpty = components.some((c) => c.kind === "choice" && c.empty);
    const hasComment = components.some((c) => c.hasComment);
    return {
      kind: "sequence",
      live,
      // Whitespace plus a comment is not a genuine empty option. A choice with
      // a real empty branch is different and remains usable.
      empty: canEmpty && anyEmpty && (!hasComment || choiceEmpty),
      canEmpty,
      hasComment,
    };
  };

  function analyzeChoice(options, depth) {
    checkDepth(depth);
    const analyzed = [];
    for (const raw of options) {
      tick();
      analyzed.push({ raw, status: analyze(raw, depth) });
    }
    const usable = analyzed.filter((entry) => entry.status.live || entry.status.empty);
    if (!usable.length) {
      return {
        usable,
        status: { kind: "choice", live: false, empty: false, canEmpty: true, hasComment: true },
      };
    }
    return {
      usable,
      status: {
        kind: "choice",
        live: usable.some((entry) => entry.status.live),
        empty: usable.some((entry) => entry.status.empty),
        canEmpty: usable.some((entry) => entry.status.canEmpty),
        hasComment: analyzed.some((entry) => entry.status.hasComment),
      },
    };
  }

  function analyze(s, depth) {
    checkDepth(depth);
    const components = [];
    let plainStart = 0;
    let i = 0;
    const flushPlain = (end) => {
      if (end > plainStart) components.push(textStatus(s.slice(plainStart, end)));
    };
    while (i < s.length) {
      tick();
      const c = s[i];
      if (c === "\\") {
        i += i + 1 < s.length ? 2 : 1;
        continue;
      }
      if (isBlockStart(s, i)) {
        flushPlain(i);
        components.push(commentStatus());
        i = blockEnd(s, i);
        plainStart = i;
        continue;
      }
      if (((c === "/" && s[i + 1] === "/") || c === "#") && isLineComment(s, i)) {
        flushPlain(i);
        components.push(commentStatus());
        i = lineEnd(s, i);
        plainStart = i;
        continue;
      }
      if (c === "{") {
        flushPlain(i);
        const parsed = parseChoiceBlock(s, i, depth + 1);
        components.push(analyzeChoice(parsed.options, depth + 1).status);
        i = parsed.end;
        plainStart = i;
        continue;
      }
      i++;
    }
    flushPlain(s.length);
    return combine(components);
  }

  function expand(s, depth) {
    checkDepth(depth);
    let result = "";
    let i = 0;
    while (i < s.length) {
      tick();
      const c = s[i];
      if (c === "\\") {
        result += s[i];
        if (i + 1 < s.length) result += s[i + 1];
        i += i + 1 < s.length ? 2 : 1;
        continue;
      }
      if (isBlockStart(s, i)) {
        i = blockEnd(s, i);
        continue;
      }
      if (c === "/" && s[i + 1] === "/" && isLineComment(s, i)) {
        // The core stripper removes indentation belonging to a line comment;
        // retain the newline, which is processed on the next iteration.
        result = result.replace(/[ \t]+$/, "");
        i = lineEnd(s, i);
        continue;
      }
      if (c === "{") {
        const parsed = parseChoiceBlock(s, i, depth + 1);
        const analyzed = analyzeChoice(parsed.options, depth + 1);
        if (analyzed.usable.length) {
          const chosen =
            analyzed.usable[Math.floor(Math.random() * analyzed.usable.length)];
          result += expand(chosen.raw, depth + 1);
        }
        i = parsed.end;
        continue;
      }
      result += c;
      i++;
    }
    return result.replace(/\\([{}|])/g, "$1");
  }

  return expand(source, 0);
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
  const clonePairs = (pairs) => pairs.map((pair) => [...pair]);
  const isPanelIndex = (value) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < MAX_PANELS;
  let warnedMalformedLinks = false;
  const normalizeLinks = (raw, activeCount = MAX_PANELS) => {
    let data;
    if (typeof raw === "string") {
      if (!raw.trim()) return [];
      try {
        data = JSON.parse(raw);
      } catch {
        return null;
      }
    } else if (Array.isArray(raw)) {
      data = raw;
    } else if (raw == null) {
      return [];
    } else {
      return null;
    }
    if (!Array.isArray(data)) return null;
    const active = Number.isInteger(activeCount)
      ? Math.min(MAX_PANELS, Math.max(1, activeCount))
      : MAX_PANELS;
    const seen = new Set();
    const out = [];
    for (const pair of data) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const a = pair[0];
      const b = pair[1];
      if (!isPanelIndex(a) || !isPanelIndex(b) || a === b) continue;
      // Inactive pairs must not consume dedupe entries or concat slots.
      if (a >= active || b >= active) continue;
      const key = linkKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
      if (out.length >= MAX_PANELS) break;
    }
    return out;
  };
  const readLinks = (raw, activeCount) => {
    const normalized = normalizeLinks(raw, activeCount);
    if (normalized === null) {
      // A corrupt raw value is not an instruction to erase the workflow. Keep
      // the last in-memory links and leave the widget byte-for-byte untouched.
      if (!warnedMalformedLinks) {
        warnedMalformedLinks = true;
        console.warn("[magik-text] ignoring malformed raw links data during reload");
      }
      return null;
    }
    return normalized;
  };
  const saveLinks = (value = links) => {
    if (linksWidget) linksWidget.value = JSON.stringify(value);
  };
  const warnVisible = (message, error) => {
    console.warn(`[magik-text] ${message}`, error ?? "");
    try {
      if (typeof globalThis.alert === "function") globalThis.alert(`[magik-text] ${message}`);
    } catch {}
  };
  const concatName = (k) => (k === 0 ? "concat" : `concat${k + 1}`);
  const fixedOutputNames = [
    ...PANEL_NAMES,
    ...Array.from({ length: MAX_PANELS }, (_, k) => concatName(k)),
  ];
  const panelLabel = (i, titleSet = titles) => `${i + 1}-${titleSet[i] ?? PANEL_NAMES[i]}`;
  const concatLabel = (link, titleSet = titles) =>
    link.map((x) => titleSet[x] ?? PANEL_NAMES[x]).join(" + ");
  const addLink = (a, b) => {
    noteMalformedRawLinks();
    const n = getCount();
    if (!isPanelIndex(a) || !isPanelIndex(b) || a === b || a >= n || b >= n) return false;
    if (links.length >= MAX_PANELS) {
      console.warn(`[magik-text] cannot link panels: already at the maximum of ${MAX_PANELS} links`);
      return false;
    }
    if (links.some(([x, y]) => linkKey(x, y) === linkKey(a, b))) return false;
    const oldLinks = clonePairs(links);
    return syncPanels({
      oldCount: n,
      oldLinks,
      nextCount: n,
      nextLinks: [...oldLinks, [a, b]],
      saveLinks: true,
      structuralEdit: true,
    });
  };
  const removeLink = (a, b) => {
    noteMalformedRawLinks();
    if (!isPanelIndex(a) || !isPanelIndex(b)) return false;
    const k = links.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
    if (k === -1) return false;
    const oldLinks = clonePairs(links);
    const nextLinks = oldLinks.filter((_, index) => index !== k);
    return syncPanels({
      oldCount: getCount(),
      oldLinks,
      nextCount: getCount(),
      nextLinks,
      saveLinks: true,
      structuralEdit: true,
      dropPairs: [oldLinks[k]],
    });
  };
  PANEL_NAMES.forEach((name, i) => {
    const widget = node.widgets?.find((w) => w.name === name);
    if (!widget) return;
    const ww = node.widgets?.find((w) => w.name === WILDCARD_NAMES[i]);
    const cw = node.widgets?.find((w) => w.name === COLLAPSE_NAMES[i]);
    // Install before upgradeWidget(): a missing element or failed editor upgrade
    // must not restore the core's URL-truncating dynamic serializer.
    installTextWidgetSerializer(
      widget,
      () => editors[i] ?? null,
      (value) => {
        if (ww && ww.value !== true) return value;
        return processDynamicPrompt(value);
      },
      {
        name,
        nodeId: node.id,
        onWarning: (err, context) => {
          const where = context.nodeId == null ? "" : ` (node ${context.nodeId})`;
          const message = `[magik-text] Dynamic prompt expansion failed for ${name}${where}; raw text was queued.`;
          console.warn(message, err);
          try {
            if (typeof globalThis.alert === "function") globalThis.alert(message);
          } catch {}
        },
      }
    );
    if (ww) {
      wildWidgets[i] = ww;
      setPanelVisible(ww, false, "toggle");
    }
    if (cw) {
      collapseWidgets[i] = cw;
      setPanelVisible(cw, false, "toggle");
    }
    if (!widget.element) return;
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
    if (ww) {
      editor.setWildcardToggle(() => ww.value === true, (v) => {
        ww.value = v;
      });
    }
    if (cw) {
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
  let lastCountValue = countWidget.value;
  let hasSynced = false;
  let unresolvedWire = false;
  let outputMeta = [];
  let controlsApi = null;
  let refitGeneration = 0;

  const markWireUnresolved = () => {
    unresolvedWire = true;
  };
  const noteMalformedRawLinks = () => {
    if (linksWidget && normalizeLinks(linksWidget.value) === null) markWireUnresolved();
  };
  const rejectMalformedLinks = (message) => {
    markWireUnresolved();
    warnVisible(message);
    return false;
  };

  const validSize = (size) => {
    if (!size || size.length < 2) return false;
    return (
      typeof size[0] === "number" &&
      typeof size[1] === "number" &&
      Number.isFinite(size[0]) &&
      Number.isFinite(size[1]) &&
      size[0] >= 0 &&
      size[1] >= 0
    );
  };
  const sameSize = (a, b) => validSize(a) && validSize(b) && a[0] === b[0] && a[1] === b[1];
  const samePair = (a, b) =>
    Array.isArray(a) && Array.isArray(b) && a.length === 2 && b.length === 2 && a[0] === b[0] && a[1] === b[1];
  const sameNodeId = (a, b) =>
    a === b || (a != null && b != null && String(a) === String(b));
  const isConcatName = (name) => typeof name === "string" && /^concat(?:\d+)?$/.test(name);

  const eachLink = (collection, callback) => {
    if (!collection) return;
    if (Array.isArray(collection)) {
      collection.forEach((link, key) => callback(link, key));
    } else if (typeof collection.entries === "function") {
      for (const [key, link] of collection.entries()) callback(link, key);
    } else if (typeof collection.forEach === "function") {
      collection.forEach((link, key) => callback(link, key));
    } else if (typeof collection === "object") {
      for (const [key, link] of Object.entries(collection)) callback(link, key);
    }
  };
  const graphCanvases = () => {
    const result = [node.canvas, node.graph, node.graph?.canvas, globalThis.app?.canvas];
    try {
      result.push(node.graph?.getCanvas?.(), globalThis.app?.graph?.canvas);
    } catch {}
    return result.filter(Boolean);
  };
  const eachFloatingLink = (callback) => {
    const seenLinks = new Set();
    const seenCollections = new Set();
    for (const canvas of [...graphCanvases(), node]) {
      const collection = canvas?.floatingLinks;
      if (!collection || seenCollections.has(collection)) continue;
      seenCollections.add(collection);
      eachLink(collection, (link, key) => {
        if (!link || seenLinks.has(link)) return;
        seenLinks.add(link);
        callback(link, key);
      });
    }
  };
  const linkField = (link, names) => {
    for (const name of names) if (link?.[name] != null) return link[name];
    const nested = link?.link;
    if (nested && nested !== link) {
      for (const name of names) if (nested?.[name] != null) return nested[name];
    }
    return undefined;
  };
  const linkOriginId = (link) => {
    const value = linkField(link, ["origin_id", "originId", "node_id", "nodeId", "source_id", "originNode", "origin_node", "node"]);
    return value && typeof value === "object" ? value.id ?? value.nodeId : value;
  };
  const linkOriginSlot = (link) => linkField(link, ["origin_slot", "originSlot", "source_slot", "slot"]);
  const linkTargetId = (link) => {
    const value = linkField(link, ["target_id", "targetId", "destination_id", "destinationId", "targetNode", "target_node"]);
    return value && typeof value === "object" ? value.id ?? value.nodeId : value;
  };
  const linkTargetSlot = (link) => linkField(link, ["target_slot", "targetSlot", "destination_slot"]);
  const resolveTargetNode = (link, targetId) => {
    const embedded = linkField(link, ["targetNode", "target_node"]);
    if (embedded && typeof embedded === "object") return embedded;
    try {
      return node.graph?.getNodeById?.(targetId) ?? null;
    } catch {
      return null;
    }
  };
  const targetInputInfo = (targetNode, targetSlot) => {
    const inputs = targetNode?.inputs ?? [];
    let index = Number.isInteger(targetSlot) ? targetSlot : -1;
    if (index < 0) {
      index = inputs.findIndex((input) =>
        input?.name === targetSlot || input?.widget?.name === targetSlot || input?.widgetName === targetSlot
      );
    }
    return { input: inputs[index] ?? null, index: index >= 0 ? index : null };
  };
  const collectionHasId = (collection, id) => {
    if (!collection || id == null) return false;
    if (typeof collection.has === "function" && (collection.has(id) || collection.has(String(id)))) return true;
    let found = false;
    eachLink(collection, (value, key) => {
      if (sameNodeId(key, id) || sameNodeId(value?.id ?? value, id)) found = true;
    });
    return found;
  };
  const isRerouteWire = (link, targetNode, targetId) => {
    if (
      link?.reroute === true ||
      link?.isReroute === true ||
      link?.reroute_id != null ||
      link?.link?.reroute === true ||
      link?.link?.isReroute === true
    ) {
      return true;
    }
    if (link?.parentId != null || link?.link?.parentId != null) return true;
    const type = [targetNode?.type, targetNode?.comfyClass, targetNode?.constructor?.name]
      .filter(Boolean)
      .join(" ");
    const named = String(targetNode?.name ?? "");
    if (
      targetNode?.isReroute ||
      targetNode?.reroute ||
      /\breroute\b/i.test(type) ||
      /^reroute(?:node|output)?$/i.test(named)
    ) {
      return true;
    }
    if (collectionHasId(node.graph?.reroutes, targetId) || collectionHasId(node.graph?.rerouteNodes, targetId)) {
      return true;
    }
    try {
      if (node.graph?.getReroute?.(targetId)) return true;
    } catch {}
    return graphCanvases().some((canvas) => {
      try {
        return canvas?.getReroute?.(targetId) || collectionHasId(canvas?.reroutes, targetId);
      } catch {
        return false;
      }
    });
  };
  const isSubgraphWire = (targetNode, targetSlot) => {
    if (!targetNode) return false;
    const type = [targetNode.type, targetNode.comfyClass, targetNode.constructor?.name]
      .filter(Boolean)
      .join(" ");
    const named = String(targetNode.name ?? "");
    const output = Number.isInteger(targetSlot)
      ? targetNode.outputs?.[targetSlot]
      : Array.isArray(targetNode.outputs)
        ? targetNode.outputs.find((output) => output?.name === targetSlot)
        : null;
    return !!(
      targetNode.isSubgraph ||
      targetNode.isSubgraphNode ||
      targetNode.subgraph ||
      targetNode.subgraphNode ||
      targetNode.subgraphOutput ||
      targetNode.isSubgraphOutput ||
      /subgraph/i.test(type) ||
      /^subgraph(?:node|output)?$/i.test(named) ||
      output?.isSubgraphOutput ||
      output?.subgraphOutput ||
      output?.subgraph ||
      /subgraph/i.test(String(output?.type ?? ""))
    );
  };
  const snapshotOutgoing = (oldOutputs) => {
    const graphLinks = node.graph?.links;
    const wires = [];
    const problems = [];
    const seen = new Set();
    const seenFallback = new Set();
    const add = (link, key) => {
      if (!link || seen.has(link)) return;
      const originId = linkOriginId(link);
      if (!sameNodeId(originId, node.id)) return;
      seen.add(link);
      const oldSlot = linkOriginSlot(link);
      const id = link?.id ?? key;
      if (!Number.isInteger(oldSlot) || oldSlot < 0 || oldSlot >= oldOutputs.length) {
        problems.push({ kind: "unmapped", wire: { id, oldSlot, link } });
        return;
      }
      const targetId = linkTargetId(link) ?? link?.targetNode?.id;
      const targetSlot = linkTargetSlot(link);
      const targetNode = resolveTargetNode(link, targetId);
      const wire = {
        id,
        link,
        oldSlot,
        targetId,
        targetNode,
        targetSlot,
        rerouted: isRerouteWire(link, targetNode, targetId),
        subgraph: isSubgraphWire(targetNode, targetSlot),
      };
      wires.push(wire);
      if (targetNode === node || sameNodeId(targetId, node.id)) problems.push({ kind: "self", wire });
      if (wire.rerouted) problems.push({ kind: "rerouted", wire });
      if (targetId == null) problems.push({ kind: "floating", wire });
      else if (!targetNode) problems.push({ kind: "missing", wire });
      if (wire.subgraph) problems.push({ kind: "subgraph", wire });
      if (!targetInputInfo(targetNode, targetSlot).input) {
        problems.push({ kind: "target", wire });
      }
    };
    eachLink(graphLinks, (link, key) => add(link, link?.id ?? key));
    // Older frontend versions expose only the deprecated output.links mirror.
    // Use it as a fallback, never as a reason to rewrite graph link objects.
    for (const old of oldOutputs) {
      const refs = old.ref?.links;
      if (!refs) continue;
      for (const ref of refs) {
        const fallbackKey = `${old.slot}:${String(ref)}`;
        if (seenFallback.has(fallbackKey)) continue;
        seenFallback.add(fallbackKey);
        const link = typeof ref === "object" ? ref : graphLinks?.get?.(ref) ?? graphLinks?.[ref];
        if (link) add(link, ref);
      }
    }
    eachFloatingLink((link, key) => {
      const originId = linkOriginId(link);
      const targetId = linkTargetId(link);
      const originRelated = sameNodeId(originId, node.id);
      const targetRelated = sameNodeId(targetId, node.id);
      if (!originRelated && !targetRelated) return;
      const oldSlot = originRelated ? linkOriginSlot(link) : linkTargetSlot(link);
      const targetNode = resolveTargetNode(link, targetId);
      const wire = {
        id: link?.id ?? key,
        link,
        oldSlot,
        targetId,
        targetNode,
        targetSlot: linkTargetSlot(link),
        floating: true,
        rerouted: isRerouteWire(link, targetNode, targetId),
      };
      problems.push({ kind: wire.rerouted ? "rerouted" : "floating", wire });
      if (!Number.isInteger(oldSlot) || oldSlot < 0 || oldSlot >= oldOutputs.length) {
        problems.push({ kind: "unmapped", wire });
      }
    });
    for (const old of oldOutputs) {
      if (wires.some((wire) => wire.oldSlot === old.slot)) continue;
      let connected = false;
      try {
        connected = !!node.isOutputConnected?.(old.slot);
      } catch {}
      if (connected || (old.ref?.links?.length ?? 0) > 0) {
        problems.push({ kind: "unmapped", wire: { id: old.ref?.links?.[0], oldSlot: old.slot } });
      }
    }
    return { wires, problems };
  };

  const preflightWires = (
    snapshot,
    oldToNew,
    preserveSize,
    fixedLayout,
    willRebuild,
    structuralEdit = false,
    dropSlots = new Set()
  ) => {
    for (const problem of snapshot.problems) {
      const wire = problem.wire;
      const where = wire?.oldSlot == null ? "" : ` at output slot ${wire.oldSlot}`;
      const id = wire?.id == null ? "" : ` (link ${String(wire.id)})`;
      const reasons = {
        floating: "floating outgoing wire",
        rerouted: "rerouted outgoing wire",
        missing: "missing target node",
        subgraph: "subgraph output target",
        target: "missing or invalid target input",
        self: "self-target connection",
        unmapped: "wire has no valid output mapping",
      };
      return `${reasons[problem.kind] ?? "unsafe wire"}${where}${id}`;
    }
    for (const wire of snapshot.wires) {
      const mapped = oldToNew.has(wire.oldSlot);
      if (
        !mapped &&
        (unresolvedWire ||
          (!dropSlots.has(wire.oldSlot) &&
            (preserveSize || fixedLayout || structuralEdit || !hasSynced)))
      ) {
        return `cannot map required wire ${String(wire.id)} from output slot ${wire.oldSlot}`;
      }
      const input = targetInputInfo(wire.targetNode, wire.targetSlot).input;
      if (!input) return `target input is missing for link ${String(wire.id)}`;
      const occupied = input.link;
      if (occupied != null) {
        const occupiedId = occupied?.id ?? occupied;
        const sameWire =
          occupied === wire.link ||
          (typeof occupied !== "object" && sameNodeId(occupiedId, wire.id ?? wire.link?.id));
        if (!sameWire) return `target input is occupied for link ${String(wire.id)}`;
      }
      if (willRebuild && wire.id != null) {
        let collision = false;
        eachLink(node.graph?.links, (link, key) => {
          if (link !== wire.link && sameNodeId(link?.id ?? key, wire.id)) collision = true;
        });
        if (collision) return `requested link ID ${String(wire.id)} is already in use`;
      }
    }
    return null;
  };

  const verifyRestoredWire = (wire, newSlot, restored) => {
    if (!restored) throw new Error(`core could not restore link ${String(wire.id)}`);
    const restoredId = (typeof restored === "object" ? restored.id : restored) ?? wire.id;
    let stored = null;
    eachLink(node.graph?.links, (link, key) => {
      if (sameNodeId(link?.id ?? key, restoredId)) stored = link;
    });
    const actual = stored ?? (typeof restored === "object" ? restored : null);
    if (!actual) throw new Error(`could not verify restored link ${String(wire.id)}`);
    if (wire.id != null && actual.id != null && !sameNodeId(actual.id, wire.id)) {
      throw new Error(`link ${String(wire.id)} was restored with a different ID`);
    }
    const originSlot = actual.origin_slot ?? actual.originSlot;
    const targetId = actual.target_id ?? actual.targetId;
    const targetSlot = actual.target_slot ?? actual.targetSlot;
    if (originSlot == null || originSlot !== newSlot) {
      throw new Error(`link ${String(wire.id)} was restored at the wrong output slot`);
    }
    const expectedTarget = targetInputInfo(wire.targetNode, wire.targetSlot);
    const targetMatches = targetSlot != null && (
      targetSlot === wire.targetSlot ||
      (expectedTarget.index != null && targetSlot === expectedTarget.index)
    );
    if (!targetMatches) {
      throw new Error(`link ${String(wire.id)} was restored at the wrong target slot`);
    }
    if (targetId != null && !sameNodeId(targetId, wire.targetId ?? wire.targetNode.id)) {
      throw new Error(`link ${String(wire.id)} was restored to the wrong target`);
    }
  };
  const rebuildOutputs = (desired, oldOutputs, oldInfo, matches, oldToNew, outgoing, onMutation = () => {}) => {
    const surviving = outgoing.filter((wire) => oldToNew.has(wire.oldSlot));
    if (
      (outgoing.length && typeof node.disconnectOutput !== "function") ||
      (surviving.length && typeof node.connect !== "function")
    ) {
      return false;
    }

    onMutation();
    // Snapshot above is authoritative: core removeOutput() adjusts origin_slot
    // values, so no old slot index is consulted after this point.
    const connectedSlots = new Set(outgoing.map((wire) => wire.oldSlot));
    if (typeof node.disconnectOutput === "function") {
      for (const old of oldOutputs) {
        if (connectedSlots.has(old.slot) || node.isOutputConnected?.(old.slot)) {
          node.disconnectOutput(old.slot);
        }
      }
    }
    if (typeof node.removeOutput === "function") {
      for (let slot = oldOutputs.length - 1; slot >= 0; slot--) node.removeOutput(slot);
    }
    if (!Array.isArray(node.outputs)) node.outputs = [];
    else node.outputs.length = 0;

    for (let i = 0; i < desired.length; i++) {
      const oldIndex = matches[i];
      let out;
      if (oldIndex >= 0) {
        out = oldOutputs[oldIndex].ref;
        if (out) node.outputs.push(out);
      } else if (typeof node.addOutput === "function") {
        const added = node.addOutput(desired[i].name, "STRING", { label: desired[i].label });
        out = added ?? node.outputs[node.outputs.length - 1];
        if (out && !node.outputs.includes(out)) node.outputs.push(out);
      }
      if (!out) {
        out = { name: desired[i].name, label: desired[i].label, type: "STRING" };
        node.outputs.push(out);
      }
      out.name = desired[i].name;
      out.label = desired[i].label;
    }
    while (node.outputs.length < desired.length) {
      const i = node.outputs.length;
      node.outputs.push({ name: desired[i].name, label: desired[i].label, type: "STRING" });
    }
    node.outputs.length = desired.length;
    for (let i = 0; i < node.outputs.length; i++) {
      const out = node.outputs[i];
      if (out && "slot_index" in out) out.slot_index = i;
    }

    for (const wire of outgoing) {
      const newSlot = oldToNew.get(wire.oldSlot);
      if (newSlot === undefined) continue; // identity did not survive
      if (
        !wire.targetNode ||
        wire.targetNode === node ||
        sameNodeId(wire.targetId, node.id) ||
        !targetInputInfo(wire.targetNode, wire.targetSlot).input
      ) {
        throw new Error(`cannot restore link ${String(wire.id)}: target is missing or invalid`);
      }
      const options = wire.id == null ? undefined : { requestedId: wire.id };
      const restored = node.connect(newSlot, wire.targetNode, wire.targetSlot, undefined, options);
      verifyRestoredWire(wire, newSlot, restored);
    }
    return true;
  };

  const rollbackOutputs = (oldOutputs, outgoing) => {
    if (
      typeof node.disconnectOutput !== "function" ||
      typeof node.removeOutput !== "function" ||
      typeof node.addOutput !== "function" ||
      (outgoing.length > 0 && typeof node.connect !== "function")
    ) {
      throw new Error("core output rollback APIs are unavailable");
    }
    const currentCount = node.outputs?.length ?? 0;
    for (let slot = currentCount - 1; slot >= 0; slot--) {
      let connected = false;
      try {
        connected = !!node.isOutputConnected?.(slot);
      } catch {}
      if (connected || typeof node.isOutputConnected !== "function") node.disconnectOutput(slot);
    }
    for (let slot = currentCount - 1; slot >= 0; slot--) node.removeOutput(slot);
    for (const old of oldOutputs) {
      node.addOutput(old.name, old.type ?? "STRING", { label: old.label });
    }
    if (node.outputs?.length !== oldOutputs.length) {
      throw new Error("core could not restore the previous output layout");
    }
    for (const wire of outgoing) {
      if (
        !wire.targetNode ||
        wire.targetNode === node ||
        sameNodeId(wire.targetId, node.id) ||
        !Number.isInteger(wire.oldSlot) ||
        !targetInputInfo(wire.targetNode, wire.targetSlot).input
      ) {
        throw new Error(`cannot rollback link ${String(wire.id)}`);
      }
      const options = wire.id == null ? undefined : { requestedId: wire.id };
      const restored = node.connect(wire.oldSlot, wire.targetNode, wire.targetSlot, undefined, options);
      verifyRestoredWire(wire, wire.oldSlot, restored);
    }
    return true;
  };
  const syncPanels = (opts) => {
    const preserveSize = !!opts?.preserveSize;
    const editState = {
      links: clonePairs(links),
      rawLinks: linksWidget?.value,
      countValue: countWidget.value,
      titles: titles.slice(),
      outputMeta: outputMeta.map((item) => ({ ...item, pair: item.pair ? [...item.pair] : null })),
      initialized,
      lastCount,
      hasSynced,
      unresolvedWire,
      lastCountValue,
      textValues: textWidgets.map((widget) => widget?.value),
      wildValues: wildWidgets.map((widget) => widget?.value),
      collapseValues: collapseWidgets.map((widget) => widget?.value),
      editorTitles: editors.map((editor) => editor?.currentTitle),
      editorFontSizes: editors.map((editor) => editor?.fontSize),
      size: validSize(node.size) ? [node.size[0], node.size[1]] : null,
    };
    let commitStarted = false;
    let rebuildAttempted = false;
    let rebuildOldOutputs = null;
    let rebuildOutgoing = null;
    const restoreEditState = () => {
      links = clonePairs(editState.links);
      if (linksWidget) linksWidget.value = editState.rawLinks;
      countWidget.value = editState.countValue;
      titles.splice(0, titles.length, ...editState.titles);
      outputMeta = editState.outputMeta;
      initialized = editState.initialized;
      lastCount = editState.lastCount;
      hasSynced = editState.hasSynced;
      unresolvedWire = editState.unresolvedWire;
      lastCountValue = editState.lastCountValue;
      textWidgets.forEach((widget, i) => {
        if (widget) setTextValue(i, editState.textValues[i]);
      });
      wildWidgets.forEach((widget, i) => {
        if (!widget) return;
        widget.value = editState.wildValues[i];
        editors[i]?.setWildcardValue?.(widget.value === true);
      });
      collapseWidgets.forEach((widget, i) => {
        if (!widget) return;
        widget.value = editState.collapseValues[i];
        editors[i]?.setCollapsed?.(widget.value === true);
      });
      editors.forEach((editor, i) => {
        if (!editor) return;
        const title = editState.editorTitles[i];
        editor.setPanelTitleValue?.(title);
        editor.currentTitle = title;
        const fontSize = editState.editorFontSizes[i];
        editor.setFontSize?.(fontSize, false);
        editor.fontSize = fontSize;
      });
      if (editState.size && !sameSize(node.size, editState.size)) node.setSize?.(editState.size);
    };
    const abort = (message, error) => {
      let rollbackError = null;
      if (commitStarted) {
        if (rebuildAttempted) {
          try {
            rollbackOutputs(rebuildOldOutputs, rebuildOutgoing);
          } catch (err) {
            rollbackError = err;
          }
        }
        restoreEditState();
      }
      const suffix = commitStarted
        ? rollbackError
          ? "; core rollback failed"
          : "; prior state was restored"
        : "; no changes were made";
      warnVisible(`${message}${suffix}`, rollbackError ?? error);
      return false;
    };
    const finalizeWireAbort = (count) => {
      // Never let a later drop/rebuild bypass an unresolved wire. On first load
      // also finish initialization so the node does not remain permanently unsynced.
      markWireUnresolved();
      if (!hasSynced && !opts?.structuralEdit) {
        hasSynced = true;
        lastCount = count;
        lastCountValue = countWidget.value;
      }
    };

    try {
      // These snapshots are deliberately taken before reading the saved raw
      // value again: explicit edits supply their own before-edit identity.
      const oldCount =
        opts?.oldCount ??
        (hasSynced && !preserveSize && lastCount > 0 ? lastCount : getCount());
      const nextCount = opts?.nextCount == null
        ? getCount()
        : Math.min(MAX_PANELS, Math.max(1, parseInt(opts.nextCount, 10) || 1));
      const oldSource = opts?.oldLinks !== undefined
        ? opts.oldLinks
        : !hasSynced || preserveSize
          ? linksWidget?.value
          : links;
      const oldLinks = readLinks(oldSource, oldCount) ?? clonePairs(links);
      const nextSource = opts?.nextLinks !== undefined ? opts.nextLinks : linksWidget?.value;
      const nextLinks = readLinks(nextSource, nextCount);
      if (nextLinks === null) {
        // A malformed reload leaves wire identity unresolved; later edits must
        // not use stale in-memory pairs to drop a connected output.
        finalizeWireAbort(nextCount);
        return abort("cannot sync panels: malformed raw links data");
      }
      const n = nextCount;

      // Take all identity/wire snapshots before reload or output mutation. In
      // particular, old output objects must not be inspected after removeOutput.
      const oldOutputs = (node.outputs ?? []).map((out, slot) => ({
        slot,
        ref: out,
        name: out?.name,
        label: out?.label,
        type: out?.type,
        meta: outputMeta[slot] ?? null,
      }));
      const snapshot = snapshotOutgoing(oldOutputs);
      const outgoing = snapshot.wires;
      // Only the exact declared 10+10 schema has fixed concat identities. For
      // that layout, fixed slot 10+k denotes old valid normalized pair k.
      const fixedLayout =
        oldOutputs.length === fixedOutputNames.length &&
        oldOutputs.every((old, slot) => old.name === fixedOutputNames[slot]);

      // Saved panel labels supply titles for a configure without touching the
      // editors until the complete wire plan has passed preflight.
      const baseTitles = titles.slice();
      if (!hasSynced || preserveSize) {
        for (let i = 0; i < Math.min(n, oldOutputs.length); i++) {
          const old = oldOutputs[i];
          const namedPanel = PANEL_NAMES.includes(old.name);
          const concat = fixedLayout
            ? old.slot >= MAX_PANELS
            : !namedPanel && (old.meta?.kind === "concat" || isConcatName(old.name));
          if (!old.ref || concat || PANEL_NAMES.includes(old.name)) {
            if (!old.ref || concat) continue;
          }
          const label = old.label || old.name;
          if (typeof label === "string" && label) baseTitles[i] = label.replace(/^\d+-/, "");
        }
      }
      const desiredTitles = Array.from(
        { length: MAX_PANELS },
        (_, i) => opts?.titles?.[i] ?? baseTitles[i] ?? PANEL_NAMES[i]
      );
      const desired = [];
      for (let i = 0; i < n; i++) {
        desired.push({ kind: "panel", name: PANEL_NAMES[i], label: panelLabel(i, desiredTitles), pair: null });
      }
      for (let k = 0; k < nextLinks.length; k++) {
        const pair = [...nextLinks[k]];
        desired.push({ kind: "concat", name: concatName(k), label: concatLabel(pair, desiredTitles), pair });
      }

      const oldInfo = oldOutputs.map((old) => {
        const namedPanel = PANEL_NAMES.includes(old.name);
        const concat = fixedLayout
          ? old.slot >= MAX_PANELS
          : !namedPanel &&
            (old.meta?.kind === "concat" ||
              isConcatName(old.name) ||
              oldLinks.some((pair) => concatLabel(pair, baseTitles) === old.label));
        let pair = null;
        let ambiguous = false;
        if (fixedLayout && old.slot >= MAX_PANELS) {
          pair = oldLinks[old.slot - MAX_PANELS] ?? null;
        } else if (concat && old.meta?.kind === "concat" && Array.isArray(old.meta.pair)) {
          pair = old.meta.pair;
        } else if (concat && !fixedLayout) {
          const labelled = oldLinks.filter((candidate) => concatLabel(candidate, baseTitles) === old.label);
          if (labelled.length === 1) pair = labelled[0];
          else if (labelled.length > 1) ambiguous = true;
        }
        return { concat, pair, ambiguous };
      });

      const compactLayout =
        !fixedLayout &&
        oldOutputs.length === oldCount + oldLinks.length &&
        oldOutputs.every((old, slot) => {
          if (slot < oldCount) {
            const name = PANEL_NAMES[slot];
            return old.name === name || (old.name == null && old.meta?.name === name);
          }
          return oldInfo[slot]?.concat === true;
        });
      const compactConflicts = new Set();
      if (compactLayout) {
        // Position is a fallback only when it agrees with saved pair evidence.
        // Conflicting connected layouts are left untouched for manual repair.
        for (let slot = oldCount; slot < oldOutputs.length; slot++) {
          const ordinalPair = oldLinks[slot - oldCount] ?? null;
          const pair = oldInfo[slot].pair;
          if (oldInfo[slot].ambiguous || (pair && !samePair(pair, ordinalPair))) {
            compactConflicts.add(slot);
          } else if (!pair) {
            oldInfo[slot].pair = ordinalPair;
          }
        }
      }
      if (compactConflicts.size && outgoing.length) {
        finalizeWireAbort(n);
        return abort("cannot sync panels: conflicting compact output identities");
      }

      const used = new Set();
      const matches = new Array(desired.length).fill(-1);
      const oldToNew = new Map();
      for (let i = 0; i < desired.length; i++) {
        const wanted = desired[i];
        let oldIndex = -1;
        if (wanted.kind === "panel") {
          oldIndex = oldOutputs.findIndex(
            (old, slot) =>
              !used.has(slot) &&
              !oldInfo[slot].concat &&
              (old.name === wanted.name || (old.name == null && old.meta?.name === wanted.name))
          );
        } else {
          // Concat names are slot labels, never identity. Pair order is significant.
          oldIndex = oldOutputs.findIndex((old, slot) => {
            if (used.has(slot) || !oldInfo[slot].concat) return false;
            const pair = oldInfo[slot].pair;
            return pair && samePair(pair, wanted.pair);
          });
          if (oldIndex < 0 && !fixedLayout) {
            oldIndex = oldOutputs.findIndex((old, slot) => {
              if (used.has(slot) || !oldInfo[slot].concat || oldInfo[slot].pair) return false;
              return old.label === wanted.label;
            });
          }
        }
        if (oldIndex >= 0) {
          used.add(oldIndex);
          matches[i] = oldIndex;
          oldToNew.set(oldIndex, i);
        }
      }
      const layoutMatches =
        oldOutputs.length === desired.length &&
        matches.every((oldIndex, i) => {
          if (oldIndex !== i) return false;
          if (desired[i].kind !== "concat") return true;
          const oldPair = oldInfo[oldIndex]?.pair;
          if (oldPair) return samePair(oldPair, desired[i].pair);
          return !fixedLayout && oldOutputs[i].label === desired[i].label;
        });
      const willRebuild = !layoutMatches;
      if (willRebuild && outgoing.length) {
        const missingRollbackApi =
          typeof node.disconnectOutput !== "function" ||
          typeof node.removeOutput !== "function" ||
          typeof node.addOutput !== "function" ||
          typeof node.connect !== "function";
        if (missingRollbackApi) {
          finalizeWireAbort(n);
          return abort("cannot safely rebuild outputs without core rollback APIs");
        }
      }
      const dropSlots = new Set();
      if (opts?.dropPairs) {
        for (const old of oldOutputs) {
          const info = oldInfo[old.slot];
          if (!info?.concat) continue;
          const drop = opts.dropPairs.some(
            (pair) => samePair(info.pair, pair) || (!info.pair && old.label === concatLabel(pair, baseTitles))
          );
          if (drop) dropSlots.add(old.slot);
        }
      }
      const wireProblem = preflightWires(
        snapshot,
        oldToNew,
        preserveSize,
        fixedLayout,
        willRebuild,
        !!opts?.structuralEdit,
        dropSlots
      );
      if (wireProblem) {
        finalizeWireAbort(n);
        return abort(`cannot sync panels: ${wireProblem}`);
      }

      // Nothing above this point mutates widgets, DOM, outputs, graph links, or
      // persisted raw links. Explicit edits may supply a post-preflight callback
      // for their widget-only part of the structural change.
      commitStarted = true;
      opts?.beforeCommit?.();
      if (String(countWidget.value) !== String(n)) countWidget.value = n;
      links = nextLinks;
      titles.splice(0, titles.length, ...desiredTitles);
      if (opts?.saveLinks) saveLinks(nextLinks);

      if (willRebuild) {
        // addOutput() may call expandToFitContent(). Suppress that growth during
        // configure and restore the exact size configure restored.
        const savedSize = validSize(node.size) ? [node.size[0], node.size[1]] : null;
        const expand = node.expandToFitContent;
        const hadOwnExpand = Object.prototype.hasOwnProperty.call(node, "expandToFitContent");
        if (preserveSize && typeof expand === "function") node.expandToFitContent = () => {};
        try {
          if (
            !rebuildOutputs(desired, oldOutputs, oldInfo, matches, oldToNew, outgoing, () => {
              rebuildAttempted = true;
              rebuildOldOutputs = oldOutputs;
              rebuildOutgoing = outgoing;
            })
          ) {
            return abort("cannot rebuild outputs without required core APIs");
          }
        } finally {
          if (preserveSize && typeof expand === "function") {
            if (hadOwnExpand) node.expandToFitContent = expand;
            else delete node.expandToFitContent;
          }
          if (preserveSize && savedSize && !sameSize(node.size, savedSize)) node.setSize?.(savedSize);
        }
      }

      firstEditor.setPanelsLabel(`${n} panel${n === 1 ? "" : "s"}`);
      textWidgets.forEach((widget, i) => setPanelVisible(widget, i < n));
      for (let i = 0; i < desired.length && i < node.outputs.length; i++) {
        const out = node.outputs[i];
        if (out) {
          out.name = desired[i].name;
          out.label = desired[i].label;
        }
      }
      outputMeta = desired.map((item) => ({
        kind: item.kind,
        name: item.name,
        label: item.label,
        pair: item.pair ? [...item.pair] : null,
      }));
      editors.forEach((editor, i) => {
        if (!editor) return;
        if (i < n && editor.currentTitle !== desiredTitles[i]) editor.setPanelTitleValue?.(desiredTitles[i]);
        if (editor.renderLinkBadges) editor.renderLinkBadges();
      });
      wildWidgets.forEach((w, i) => {
        if (w && editors[i]) editors[i].setWildcardValue(w.value === true);
      });
      collapseWidgets.forEach((w, i) => {
        if (w && editors[i]) editors[i].setCollapsed(w.value === true);
      });
      syncConnections();

      if (preserveSize) {
        initialized = true;
      } else if (typeof node.computeSize === "function") {
        const cs = node.computeSize();
        const cur = node.size ?? [0, 0];
        if (validSize(cs) && validSize(cur) && typeof node.setSize === "function") {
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
      }
      lastCount = n;
      lastCountValue = countWidget.value;
      hasSynced = true;
      unresolvedWire = false;
      node.setDirtyCanvas?.(true, true);
      node.graph?.change?.();
      rebuildAttempted = false;
      rebuildOldOutputs = null;
      rebuildOutgoing = null;
      try {
        opts?.afterCommit?.();
      } catch (err) {
        warnVisible("panel post-commit update failed", err);
      }
      return true;
    } catch (err) {
      return abort("panel sync failed", err);
    }
  };

  const hasGraphOutputLink = (slot) => {
    let connected = false;
    eachLink(node.graph?.links, (link) => {
      if (link && sameNodeId(linkOriginId(link), node.id) && linkOriginSlot(link) === slot) {
        connected = true;
      }
    });
    return connected;
  };
  const floatingOutputConnected = (slot) => {
    let connected = false;
    eachFloatingLink((link) => {
      if (sameNodeId(linkOriginId(link), node.id) && linkOriginSlot(link) === slot) connected = true;
    });
    return connected;
  };
  const outputConnected = (slot) => {
    if (hasGraphOutputLink(slot) || floatingOutputConnected(slot)) return true;
    try {
      if (node.isOutputConnected?.(slot)) return true;
    } catch {}
    return (node.outputs?.[slot]?.links?.length ?? 0) > 0;
  };

  const inputSlotForPanel = (i) => {
    const name = PANEL_NAMES[i];
    const index = Array.isArray(node.inputs)
      ? node.inputs.findIndex((input) =>
          input?.name === name || input?.widget?.name === name || input?.widgetName === name
        )
      : -1;
    return index >= 0 ? index : null;
  };
  const inputSlotMatches = (slot, i) => {
    if (slot === PANEL_NAMES[i]) return true;
    const expected = inputSlotForPanel(i);
    if (expected == null) return false;
    const input = Number.isInteger(slot)
      ? node.inputs?.[slot]
      : Array.isArray(node.inputs)
        ? node.inputs.find((input) =>
            input?.name === slot || input?.widget?.name === slot || input?.widgetName === slot
          )
        : null;
    const inputName = input?.name ?? input?.widget?.name ?? input?.widgetName;
    return slot === expected || inputName === PANEL_NAMES[i];
  };
  const floatingInputConnected = (i) => {
    let connected = false;
    eachFloatingLink((link) => {
      if (sameNodeId(linkTargetId(link), node.id) && inputSlotMatches(linkTargetSlot(link), i)) connected = true;
      // Some frontend versions represent an input drag from the node side as
      // an origin rather than a target. Treat that as connected as well.
      if (sameNodeId(linkOriginId(link), node.id) && inputSlotMatches(linkOriginSlot(link), i)) connected = true;
    });
    return connected;
  };
  const panelInputConnected = (i) => {
    const slot = inputSlotForPanel(i);
    let connected = false;
    if (slot != null) {
      try {
        if (node.isInputConnected?.(slot)) connected = true;
        if (node.getInputLink?.(slot) != null) connected = true;
      } catch {}
    }
    if (!connected && Array.isArray(node.inputs)) {
      connected = node.inputs.some((input) =>
        (input?.name === PANEL_NAMES[i] || input?.widget?.name === PANEL_NAMES[i] || input?.widgetName === PANEL_NAMES[i]) &&
        input?.link != null
      );
    }
    if (!connected) {
      eachLink(node.graph?.links, (link) => {
        const targetSlot = linkTargetSlot(link);
        const numeric = Number.isInteger(targetSlot);
        if (
          sameNodeId(linkTargetId(link), node.id) &&
          (!numeric || slot != null) &&
          inputSlotMatches(targetSlot, i)
        ) connected = true;
      });
    }
    return connected || floatingInputConnected(i);
  };
  const panelConnected = (i) => panelInputConnected(i) || outputConnected(i);

  const syncConnections = () => {
    editors.forEach((editor, i) => {
      if (editor) editor.setConnected(panelConnected(i));
    });
  };

  const setCount = (n) => {
    noteMalformedRawLinks();
    const oldCount = getCount();
    n = Math.min(MAX_PANELS, Math.max(1, Number.isInteger(n) ? n : parseInt(n, 10) || 1));
    if (n === oldCount) return true;
    const oldLinks = clonePairs(links);
    const nextLinks = normalizeLinks(linksWidget?.value, n);
    if (nextLinks === null) {
      return rejectMalformedLinks("cannot change panel count: malformed raw links data");
    }
    try {
      return syncPanels({ oldCount, oldLinks, nextCount: n, nextLinks, saveLinks: false, structuralEdit: true });
    } catch (err) {
      warnVisible("could not change panel count", err);
      return false;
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
    noteMalformedRawLinks();
    const n = getCount();
    if (!Number.isInteger(i) || i < 0 || i >= n) return false;
    if (n <= 1) {
      console.warn("[magik-text] cannot close the last remaining panel");
      return false;
    }
    // Input links belong to the old panel positions. Never move them during a
    // close; block every affected position, including uncommitted floating links.
    for (let j = i; j < n; j++) {
      if (panelInputConnected(j)) {
        warnVisible(`cannot close panel ${i + 1}: input for panel ${j + 1} is connected`);
        return false;
      }
    }
    // Concat slots are affected too: their pairs, labels, and positions can all
    // change when a panel is removed. Check before mutating any panel or link data.
    const outputCount = Math.max(n + links.length, node.outputs?.length ?? 0);
    for (let j = i; j < outputCount; j++) {
      if (outputConnected(j)) {
        warnVisible(`cannot close panel ${i + 1}: output slot ${j + 1} is connected`);
        return false;
      }
    }
    const oldLinks = clonePairs(links);
    const remapped = oldLinks
      .filter(([a, b]) => a !== i && b !== i)
      .map(([a, b]) => [a > i ? a - 1 : a, b > i ? b - 1 : b]);
    const nextLinks = normalizeLinks(remapped, n - 1);
    if (nextLinks === null) {
      return rejectMalformedLinks("cannot close panel: malformed raw links data");
    }
    const nextTitles = titles.slice();
    for (let j = i; j < n - 1; j++) nextTitles[j] = titles[j + 1] ?? PANEL_NAMES[j];
    const beforeCommit = () => {
      for (let j = i; j < n - 1; j++) {
        if (textWidgets[j + 1]) setTextValue(j, textWidgets[j + 1].value);
        if (wildWidgets[j + 1] && wildWidgets[j]) wildWidgets[j].value = wildWidgets[j + 1].value;
        if (collapseWidgets[j + 1] && collapseWidgets[j]) {
          collapseWidgets[j].value = collapseWidgets[j + 1].value;
        }
      }
      setTextValue(n - 1, "");
      if (wildWidgets[n - 1]) wildWidgets[n - 1].value = false;
      if (collapseWidgets[n - 1]) collapseWidgets[n - 1].value = false;
    };
    try {
      return syncPanels({
        oldCount: n,
        oldLinks,
        nextCount: n - 1,
        nextLinks,
        titles: nextTitles,
        saveLinks: true,
        structuralEdit: true,
        beforeCommit,
      });
    } catch (err) {
      warnVisible("could not close panel", err);
      return false;
    }
  };

  const duplicatePanel = (i) => {
    noteMalformedRawLinks();
    const n = getCount();
    if (!Number.isInteger(i) || i < 0 || i >= n || !textWidgets[i]) return false;
    if (n >= MAX_PANELS) {
      console.warn(`[magik-text] cannot duplicate panel: already at the maximum of ${MAX_PANELS} panels`);
      return false;
    }
    const oldLinks = clonePairs(links);
    const nextLinks = normalizeLinks(linksWidget?.value, n + 1);
    if (nextLinks === null) {
      return rejectMalformedLinks("cannot duplicate panel: malformed raw links data");
    }
    const nextTitles = titles.slice();
    nextTitles[n] = titles[i] ?? PANEL_NAMES[i];
    const fontSize = editors[i]?.fontSize;
    const beforeCommit = () => {
      setTextValue(n, textWidgets[i].value);
      if (wildWidgets[n]) wildWidgets[n].value = wildWidgets[i] ? wildWidgets[i].value : false;
      if (collapseWidgets[n]) collapseWidgets[n].value = collapseWidgets[i] ? collapseWidgets[i].value : false;
      // The new panel starts life with the origin panel's font size.
      if (editors[n] && editors[i]) editors[n].setFontSize?.(fontSize, false);
    };
    try {
      return syncPanels({
        oldCount: n,
        oldLinks,
        nextCount: n + 1,
        nextLinks,
        titles: nextTitles,
        saveLinks: false,
        structuralEdit: true,
        beforeCommit,
        afterCommit: () => {
          if (editors[n] && editors[i]) editors[n].setFontSize?.(fontSize, true);
        },
      });
    } catch (err) {
      warnVisible("could not duplicate panel", err);
      return false;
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
    noteMalformedRawLinks();
    const oldCount = hasSynced && lastCount > 0 ? lastCount : getCount();
    const oldCountValue = lastCountValue;
    const oldLinks = clonePairs(links);
    const oldRawLinks = linksWidget?.value;
    const previousWidgets = {
      texts: textWidgets.map((widget) => widget?.value),
      wild: wildWidgets.map((widget) => widget?.value),
      collapse: collapseWidgets.map((widget) => widget?.value),
      titles: titles.slice(),
      editorTitles: editors.map((editor) => editor?.currentTitle),
      editorFontSizes: editors.map((editor) => editor?.fontSize),
    };
    if (origCallback) {
      try {
        origCallback.call(this, v);
      } catch (err) {
        console.error("[magik-text] count widget callback failed", err);
      }
    }
    const restoreRejectedEdit = () => {
      countWidget.value = oldCountValue;
      links = clonePairs(oldLinks);
      if (linksWidget) linksWidget.value = oldRawLinks;
      textWidgets.forEach((widget, i) => {
        if (widget) setTextValue(i, previousWidgets.texts[i]);
      });
      wildWidgets.forEach((widget, i) => {
        if (!widget) return;
        widget.value = previousWidgets.wild[i];
        editors[i]?.setWildcardValue?.(widget.value === true);
      });
      collapseWidgets.forEach((widget, i) => {
        if (!widget) return;
        widget.value = previousWidgets.collapse[i];
        editors[i]?.setCollapsed?.(widget.value === true);
      });
      titles.splice(0, titles.length, ...previousWidgets.titles);
      editors.forEach((editor, i) => {
        if (!editor) return;
        const title = previousWidgets.editorTitles[i];
        editor.setPanelTitleValue?.(title);
        editor.currentTitle = title;
        const fontSize = previousWidgets.editorFontSizes[i];
        editor.setFontSize?.(fontSize, false);
        editor.fontSize = fontSize;
      });
    };
    try {
      const nextCount = getCount();
      const nextLinks = normalizeLinks(linksWidget?.value, nextCount);
      if (nextLinks === null) {
        rejectMalformedLinks("cannot change panel count: malformed raw links data");
        restoreRejectedEdit();
        return;
      }
      const synced = syncPanels({
        oldCount,
        oldLinks,
        nextCount,
        nextLinks,
        saveLinks: false,
        structuralEdit: true,
      });
      if (!synced) restoreRejectedEdit();
    } catch (err) {
      restoreRejectedEdit();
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

  const refitAfterLoad = () => {
    const generation = ++refitGeneration;
    let attempts = 0;
    const schedule = () => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
      else if (typeof setTimeout === "function") setTimeout(run, 0);
      else run();
    };
    const run = () => {
      if (generation !== refitGeneration || panelsControls.get(node) !== controlsApi || node.removed) {
        return;
      }
      attempts++;
      const roots = editors.map((editor) => editor?.root).filter(Boolean);
      const attached = roots.some((root) => root.isConnected === true);
      if (!attached) {
        // Vue mounts widget DOM on a later tick. Retry briefly instead of
        // measuring a detached floor or silently skipping the only refit.
        if (attempts < 10) schedule();
        return;
      }
      if (attempts < 2) {
        // Let the frontend's render/arrange pass finish before measuring.
        schedule();
        return;
      }
      let cs;
      let cur;
      try {
        cs = typeof node.computeSize === "function" ? node.computeSize() : null;
        cur = node.size ?? [0, 0];
      } catch (err) {
        console.warn("[magik-text] post-load refit skipped", err);
        return;
      }
      if (!validSize(cs) || !validSize(cur) || cs[0] <= 0 || cs[1] <= 0) return;
      // Height is exact after the attached DOM has been measured; width retains
      // the pack's grow-only behavior. A newer refit invalidates this callback.
      node.setSize?.([Math.max(cur[0], cs[0]), cs[1]]);
      node.setDirtyCanvas?.(true, true);
      node.graph?.change?.();
    };
    schedule();
  };

  controlsApi = {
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
    refitAfterLoad,
  };
  panelsControls.set(node, controlsApi);
  syncPanels();
}

export { setupPanelsNode, panelsControls, processDynamicPrompt };
