// Pure helpers for Magik Text API-prompt slot remapping and text-widget serialization.
// This module deliberately has no ComfyUI imports so it can be tested in Node.

const MAGIK_TEXT_NODE = "Magik.Text";
const FIXED_PANEL_SLOTS = 10;
const MAX_CONCAT_SLOTS = 10;
const MAX_DYNAMIC_PROMPT_NESTING = 128;
const INSTALLED_REMAP = Symbol.for("magik.text.graphToPromptRemap");
const REMAPPED_LINK = Symbol.for("magik.text.remappedLink");
const remappedLinks = new WeakSet();
const installedApps = new WeakSet();

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNodeId = (value) =>
  typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
const isSlot = (value) => Number.isInteger(value) && value >= 0 && value < 2 * FIXED_PANEL_SLOTS;
const panelName = (index) => (index === 0 ? "text" : `text${index + 1}`);
const concatName = (index) => (index === 0 ? "concat" : `concat${index + 1}`);

function validCount(value) {
  return Number.isInteger(value) && value >= 1 && value <= FIXED_PANEL_SLOTS ? value : null;
}

function sourceCount(node) {
  if (!isObject(node)) return null;
  if (!isObject(node.inputs)) return node.inputs == null ? 1 : null;
  if (node.inputs.count === undefined) return 1;
  return validCount(node.inputs.count);
}

// Match the backend's strict link-pair rules when inferring concat count. Invalid
// pairs are omitted rather than allowed to shift subsequent concat slots.
function sourceConcatCount(node, count) {
  if (count == null || !isObject(node?.inputs)) return null;
  const raw = node.inputs.links;
  if (raw == null || raw === "") return 0;
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const seen = new Set();
  let result = 0;
  for (const pair of data) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [a, b] = pair;
    if (!Number.isInteger(a) || !Number.isInteger(b)) continue;
    if (a === b || a < 0 || b < 0 || a >= count || b >= count) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result++;
    if (result >= MAX_CONCAT_SLOTS) break;
  }
  return result;
}

function outputLayout(outputs) {
  if (!Array.isArray(outputs) || outputs.length === 0 || outputs.length > 2 * FIXED_PANEL_SLOTS) {
    return null;
  }
  const names = outputs.map((output) => {
    if (typeof output === "string") return output;
    return output && typeof output.name === "string" ? output.name : null;
  });
  const fixedNames = [
    ...Array.from({ length: FIXED_PANEL_SLOTS }, (_, i) => panelName(i)),
    ...Array.from({ length: MAX_CONCAT_SLOTS }, (_, i) => concatName(i)),
  ];
  if (
    names.length === 2 * FIXED_PANEL_SLOTS &&
    names.every((name, index) => name === fixedNames[index])
  ) {
    return { layout: "fixed" };
  }
  // A compact layout is panel names followed immediately by concat names. Try
  // all panel counts because the API prompt itself has no output-name array.
  for (let count = 1; count <= FIXED_PANEL_SLOTS; count++) {
    const concatCount = names.length - count;
    if (concatCount < 0 || concatCount > MAX_CONCAT_SLOTS) continue;
    let matches = true;
    for (let i = 0; i < count; i++) {
      if (names[i] !== panelName(i)) matches = false;
    }
    for (let k = 0; k < concatCount; k++) {
      if (names[count + k] !== concatName(k)) matches = false;
    }
    if (matches) return { layout: "compact", count, concatCount };
  }
  // With fewer than ten active panels, a valid compact layout cannot have 20
  // outputs. Treat an unrecognized 20-slot layout as fixed rather than remapping it.
  if (names.length === 2 * FIXED_PANEL_SLOTS) return { layout: "fixed" };
  return null;
}

function normalizeLayout(hint, node) {
  if (hint === "fixed") return { layout: "fixed" };
  if (hint === "compact" || hint === true) {
    const count = sourceCount(node);
    const concatCount = count == null ? null : sourceConcatCount(node, count);
    return count == null || concatCount == null ? null : { layout: "compact", count, concatCount };
  }
  if (Array.isArray(hint)) return outputLayout(hint);
  if (!isObject(hint)) return null;
  if (hint.layout === "fixed" || hint.fixed === true) return { layout: "fixed" };
  if (Array.isArray(hint.outputs)) {
    const fromOutputs = outputLayout(hint.outputs);
    if (fromOutputs) return fromOutputs;
  }
  if (hint.layout !== "compact" && hint.compact !== true) return null;
  const count = hint.count === undefined ? sourceCount(node) : validCount(hint.count);
  if (count == null) return null;
  let concatCount;
  if (hint.concatCount !== undefined) {
    concatCount = Number.isInteger(hint.concatCount) && hint.concatCount >= 0 && hint.concatCount <= MAX_CONCAT_SLOTS
      ? hint.concatCount
      : null;
  } else {
    concatCount = sourceConcatCount(node, count);
  }
  return concatCount == null ? null : { layout: "compact", count, concatCount };
}

function hintFor(layouts, id, node) {
  if (!layouts) return undefined;
  if (typeof layouts === "function") return layouts(id, node);
  if (typeof layouts.get === "function") {
    return layouts.get(id) ?? layouts.get(String(id));
  }
  return layouts[id] ?? layouts[String(id)];
}

function layoutForSource(node, id, options, slots) {
  let hint;
  if (options.layout !== undefined) hint = options.layout;
  else hint = hintFor(options.layouts, id, node);
  if (hint !== undefined && hint !== null) return normalizeLayout(hint, node) ?? { layout: "invalid" };

  const ownHint = node.outputLayout ?? node.layout;
  if (ownHint !== undefined && ownHint !== null) {
    return normalizeLayout(ownHint, node) ?? { layout: "invalid" };
  }
  const fromOutputs = outputLayout(node.outputs);
  if (fromOutputs) return fromOutputs;

  const count = sourceCount(node);
  const concatCount = count == null ? null : sourceConcatCount(node, count);
  if (count == null || concatCount == null) return { layout: "invalid" };
  const compact = { layout: "compact", count, concatCount };
  if (options.defaultLayout === "fixed") return { layout: "fixed" };
  if (options.defaultLayout === "compact") return compact;

  // Without graph/output metadata, prefer the safe interpretation when all
  // links are already in the fixed concat region. The installed wrapper supplies
  // graph metadata, so compact-only high-slot graphs are still remapped there.
  const compactEnd = count + concatCount;
  // A slot beyond the compact output range can only belong to the fixed layout
  // (or be malformed); do not reinterpret the whole source as compact.
  if (slots.some((slot) => slot >= compactEnd)) return { layout: "fixed" };
  const hasLowCompactSlot = slots.some(
    (slot) => slot >= count && slot < Math.min(FIXED_PANEL_SLOTS, compactEnd)
  );
  if (slots.some((slot) => slot >= FIXED_PANEL_SLOTS) && !hasLowCompactSlot) {
    return { layout: "fixed" };
  }
  return compact;
}

function wasRemapped(link) {
  return remappedLinks.has(link) || link[REMAPPED_LINK] === true;
}

function markRemapped(link) {
  remappedLinks.add(link);
  try {
    Object.defineProperty(link, REMAPPED_LINK, { value: true, enumerable: false });
  } catch {
    // The WeakSet still provides idempotence for frozen link arrays.
  }
}

// Return a new prompt only when a link changes. The input is never used as a
// workflow/graph mutation target; callers pass only the API-prompt node map.
function remapMagikTextPrompt(prompt, options = {}) {
  options ??= {};
  if (!isObject(prompt)) return prompt;
  try {
    const sources = new Map();
    for (const [key, node] of Object.entries(prompt)) {
      if (isObject(node) && (node.class_type ?? node.type) === MAGIK_TEXT_NODE) sources.set(key, node);
    }
    if (sources.size === 0) return prompt;

    const groups = new Map();
    for (const [targetKey, target] of Object.entries(prompt)) {
      if (!isObject(target) || !isObject(target.inputs)) continue;
      for (const [inputName, link] of Object.entries(target.inputs)) {
        if (!Array.isArray(link) || link.length !== 2 || !isNodeId(link[0]) || !isSlot(link[1])) continue;
        if (wasRemapped(link)) continue;
        const sourceKey = String(link[0]);
        const source = sources.get(sourceKey);
        if (!source) continue;
        if (!groups.has(sourceKey)) groups.set(sourceKey, { source, refs: [] });
        groups.get(sourceKey).refs.push({ targetKey, inputName, link, slot: link[1] });
      }
    }

    const result = { ...prompt };
    const clonedTargets = new Map();
    let changed = false;
    for (const [sourceKey, group] of groups) {
      const layout = layoutForSource(
        group.source,
        sourceKey,
        options,
        group.refs.map((ref) => ref.slot)
      );
      if (layout.layout !== "compact") continue;
      for (const ref of group.refs) {
        if (ref.slot < layout.count || ref.slot >= layout.count + layout.concatCount) continue;
        const fixedSlot = FIXED_PANEL_SLOTS + ref.slot - layout.count;
        if (fixedSlot === ref.slot || fixedSlot >= 2 * FIXED_PANEL_SLOTS) continue;
        const nextLink = [ref.link[0], fixedSlot];
        markRemapped(nextLink);
        let target = clonedTargets.get(ref.targetKey);
        if (!target) {
          const original = prompt[ref.targetKey];
          target = { ...original, inputs: { ...original.inputs } };
          clonedTargets.set(ref.targetKey, target);
          result[ref.targetKey] = target;
        }
        target.inputs[ref.inputName] = nextLink;
        changed = true;
      }
    }
    return changed ? result : prompt;
  } catch {
    // Malformed/proxy-like prompt data must not abort queue submission.
    return prompt;
  }
}

function graphNodeLayout(node) {
  const named = outputLayout(node?.outputs);
  if (named) return named;
  if (!Array.isArray(node?.outputs) || node.outputs.length === 0) return null;
  // The fixed schema always has 20 outputs. Below 20, the frontend contract is
  // compact; use its count widget when names are unavailable or customized.
  if (node.outputs.length === 2 * FIXED_PANEL_SLOTS) return { layout: "fixed" };
  const countWidget = Array.isArray(node.widgets)
    ? node.widgets.find((widget) => widget?.name === "count")
    : null;
  const rawCount = countWidget?.value;
  const count =
    validCount(rawCount) ??
    (typeof rawCount === "string" && /^\d+$/.test(rawCount) ? validCount(Number(rawCount)) : null) ??
    (isObject(node.inputs) && node.inputs.count !== undefined ? sourceCount(node) : null);
  if (count == null) return null;
  const concatCount = node.outputs.length - count;
  if (concatCount < 0 || concatCount > MAX_CONCAT_SLOTS) return null;
  return { layout: "compact", count, concatCount };
}

function graphLayouts(graph) {
  const layouts = new Map();
  try {
    const nodes = graph?._nodes ?? graph?.nodes ?? [];
    if (!Array.isArray(nodes)) return layouts;
    for (const node of nodes) {
      if ((node?.comfyClass ?? node?.type) !== MAGIK_TEXT_NODE || node.id == null) continue;
      const layout = graphNodeLayout(node);
      if (layout) layouts.set(String(node.id), layout);
    }
  } catch {
    // A missing or partial graph simply uses the prompt-only fallback.
  }
  return layouts;
}

function remapResult(result, layouts, options = {}) {
  if (!isObject(result)) return result;
  if (isObject(result.output)) {
    const output = remapMagikTextPrompt(result.output, { ...options, layouts });
    return output === result.output ? result : { ...result, output };
  }
  // Also accept a direct API node map in lightweight integrations, but never
  // touch a result that contains a saved workflow and no API output.
  if (result.workflow === undefined && !Object.prototype.hasOwnProperty.call(result, "output")) {
    return remapMagikTextPrompt(result, { ...options, layouts });
  }
  return result;
}

function installMagikTextPromptRemap(app, options = {}) {
  options ??= {};
  try {
    if (
      app === null ||
      (typeof app !== "object" && typeof app !== "function") ||
      typeof app.graphToPrompt !== "function"
    ) {
      return null;
    }
    if (installedApps.has(app) || app.graphToPrompt[INSTALLED_REMAP]) return app.graphToPrompt;
    const original = app.graphToPrompt;
    const getLayouts = options.getLayouts;
    const wrapped = async function (...args) {
      const graph = args[0] ?? this?.rootGraph ?? app?.rootGraph ?? app?.canvas?.graph ?? app?.graph;
      let layouts;
      try {
        layouts = getLayouts ? getLayouts.call(this, app, graph) : undefined;
        layouts ??= graphLayouts(graph);
      } catch {
        layouts = new Map();
      }
      const result = await original.apply(this, args);
      try {
        return remapResult(result, layouts, options);
      } catch (error) {
        try {
          console.warn("[magik-text] API prompt remap failed", error);
        } catch {}
        return result;
      }
    };
    try {
      Object.defineProperty(wrapped, INSTALLED_REMAP, { value: true });
    } catch {}
    app.graphToPrompt = wrapped;
    installedApps.add(app);
    return wrapped;
  } catch {
    return null;
  }
}

function asText(value) {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function excessiveNesting(input, maximum) {
  let depth = 0;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
    } else if (char === "{") {
      depth++;
      if (depth > maximum) return true;
    } else if (char === "}" && depth > 0) {
      depth--;
    }
  }
  return false;
}

function reportWarning(options, error, context) {
  options ??= {};
  const name = context.widgetName ?? "text";
  const message = context.expansionFailed
    ? `[magik-text] Dynamic prompt expansion failed for ${name}; raw text was queued.`
    : `[magik-text] Editor value unavailable for ${name}; the raw widget value was used.`;
  if (typeof options.onWarning === "function") {
    try {
      options.onWarning(error, context);
      return;
    } catch (warningError) {
      error = warningError;
    }
  }
  try {
    console.warn(message, error);
  } catch {}
}

function createTextWidgetSerializer(widget, editorOrGetter, expand, options = {}) {
  options ??= {};
  const getEditor = typeof editorOrGetter === "function" ? editorOrGetter : () => editorOrGetter;
  const maximum = Number.isInteger(options.maxNesting) && options.maxNesting > 0
    ? options.maxNesting
    : MAX_DYNAMIC_PROMPT_NESTING;
  return function serializeValue() {
    let raw = "";
    let rawError = null;
    try {
      raw = asText(widget?.value);
    } catch (error) {
      rawError = error;
    }
    let value = raw;
    let readError = rawError;
    try {
      const editor = getEditor();
      if (editor && typeof editor.getValue === "function") {
        const current = editor.getValue();
        if (current != null) value = asText(current);
        else readError = readError ?? new TypeError("Editor returned no value");
      }
    } catch (error) {
      readError = error;
      value = raw;
    }

    let expanded;
    try {
      if (typeof expand !== "function") throw new TypeError("No dynamic prompt expander");
      // The parser is recursive. Reject pathological nesting before calling it,
      // while retaining the catch below for other recursion/expansion failures.
      if (excessiveNesting(value, maximum)) {
        throw new RangeError(`Dynamic prompt nesting exceeds ${maximum} levels`);
      }
      expanded = expand(value);
      if (typeof expanded !== "string") throw new TypeError("Dynamic prompt expander returned non-string data");
    } catch (error) {
      reportWarning(options, error, {
        widgetName: options.name ?? widget?.name ?? "text",
        nodeId: options.nodeId ?? widget?.node?.id,
        rawValue: value,
        expansionFailed: true,
        readError,
      });
      return value;
    }
    if (readError) {
      reportWarning(options, readError, {
        widgetName: options.name ?? widget?.name ?? "text",
        nodeId: options.nodeId ?? widget?.node?.id,
        rawValue: value,
        expansionFailed: false,
      });
    }
    return expanded;
  };
}

function installTextWidgetSerializer(widget, editorOrGetter, expand, options = {}) {
  options ??= {};
  if (widget === null || (typeof widget !== "object" && typeof widget !== "function")) return null;
  const serializer = createTextWidgetSerializer(widget, editorOrGetter, expand, options);
  try {
    widget.dynamicPrompts = false;
  } catch {}
  try {
    widget.serializeValue = serializer;
  } catch {}
  return serializer;
}

export {
  FIXED_PANEL_SLOTS,
  MAX_DYNAMIC_PROMPT_NESTING,
  MAGIK_TEXT_NODE,
  createTextWidgetSerializer,
  installMagikTextPromptRemap,
  installTextWidgetSerializer,
  remapMagikTextPrompt,
};
