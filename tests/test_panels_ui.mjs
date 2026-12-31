import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { installTextWidgetSerializer } from "../web/magik_text_prompt.js";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "..", "web", "magik_text_panels.js"), "utf8")
  .replace(/^import .*$/gm, "")
  .replace(/^export \{.*\};?$/gm, "");
const PANEL_NAMES = ["text", ...Array.from({ length: 9 }, (_, i) => `text${i + 2}`)];
const WILDCARD_NAMES = ["wildcards", ...Array.from({ length: 9 }, (_, i) => `wildcards${i + 2}`)];
const COLLAPSE_NAMES = ["collapse", ...Array.from({ length: 9 }, (_, i) => `collapse${i + 2}`)];
const rafQueue = [];
const warnings = [];
const sandbox = {
  console: {
    log() {},
    warn: (...args) => warnings.push(args),
    error: (...args) => warnings.push(args),
  },
  stripComments: (value) => String(value ?? ""),
  requestAnimationFrame: (callback) => {
    rafQueue.push(callback);
    return rafQueue.length;
  },
  upgradeWidget(widget, name) {
    if (widget.failUpgrade) return null;
    const root = { isConnected: true, style: {} };
    const editor = {
      root,
      currentTitle: name,
      fontSize: 24,
      getValue: () => (typeof widget.value === "string" ? widget.value : ""),
    };
    for (const method of [
      "setCloseButton",
      "setDuplicateButton",
      "setLinkControl",
      "setPanelTitle",
      "setWildcardToggle",
      "setCollapseControl",
      "setPanelsLabel",
      "setWildcardValue",
      "setCollapsed",
      "renderLinkBadges",
      "setConnected",
      "hideUiScaleControl",
      "setMenuRow",
      "autofit",
      "applyUiScale",
      "setFontSize",
    ]) {
      editor[method] = () => {};
    }
    editor.setPanelTitleValue = (value) => {
      editor.currentTitle = value;
    };
    widget.element = root;
    return editor;
  },
  makeUiScaleController() {},
  installTextWidgetSerializer,
};
vm.createContext(sandbox);
vm.runInContext(
  `${source}\nglobalThis.__panelTest = { setupPanelsNode, panelsControls, processDynamicPrompt };`,
  sandbox
);
const { setupPanelsNode, panelsControls } = sandbox.__panelTest;

function inputAt(target, slot) {
  if (Number.isInteger(slot)) return target?.inputs?.[slot];
  return target?.inputs?.find(
    (input) => input?.name === slot || input?.widget?.name === slot || input?.widgetName === slot
  );
}

function makeNode({ count = 3, rawLinks = "[]", size = [300, 400], computed = [200, 500], growOnAdd = false } = {}) {
  const widgets = [
    { name: "count", value: count, options: {}, element: { style: {} } },
    ...PANEL_NAMES.map((name) => ({ name, value: "", options: {}, element: { style: {} } })),
    ...WILDCARD_NAMES.map((name) => ({ name, value: true, options: {}, element: { style: {} } })),
    ...COLLAPSE_NAMES.map((name) => ({ name, value: false, options: {}, element: { style: {} } })),
    { name: "links", value: rawLinks, options: {}, element: { style: {} } },
  ];
  const target = {
    id: 99,
    isSubgraphNode: () => false,
    inputs: Array.from({ length: 5 }, (_, i) => ({ name: `in${i}`, link: null })),
  };
  const node = {
    id: 1,
    type: "Magik.Text",
    widgets,
    outputs: [],
    inputs: [],
    size: [...size],
    computed: [...computed],
    growOnAdd,
    computeCalls: 0,
    sizeCalls: [],
    disconnectCalls: [],
    connectCalls: [],
    removeCalls: [],
    addCalls: [],
    nextLinkId: 100,
    failNextConnect: false,
    setDirtyCanvas() {},
    computeSize() {
      this.computeCalls++;
      return [...this.computed];
    },
    setSize(next) {
      this.sizeCalls.push([...next]);
      this.size = [...next];
    },
    expandToFitContent() {
      if (this.growOnAdd) this.setSize([this.size[0], 900]);
    },
    failAddAfter: null,
    addOutput(name, type, extra) {
      if (this.failAddAfter !== null && this.failAddAfter-- === 0) {
        this.failAddAfter = null;
        return null;
      }
      this.addCalls.push(name);
      const out = { name, type, label: extra?.label, slot_index: this.outputs.length };
      this.outputs.push(out);
      this.expandToFitContent();
      return out;
    },
    removeOutput(slot) {
      this.removeCalls.push(slot);
      this.disconnectOutput(slot);
      this.outputs.splice(slot, 1);
      for (const link of Object.values(this.graph.links)) {
        if (link.origin_id === this.id && link.origin_slot > slot) link.origin_slot--;
      }
    },
    disconnectOutput(slot) {
      this.disconnectCalls.push(slot);
      let removed = false;
      for (const [key, link] of Object.entries(this.graph.links)) {
        if (link.origin_id !== this.id || link.origin_slot !== slot) continue;
        delete this.graph.links[key];
        const targetNode = this.graph.getNodeById(link.target_id);
        const input = inputAt(targetNode, link.target_slot);
        if (input) input.link = null;
        removed = true;
      }
      if (this.outputs[slot]) this.outputs[slot].links = [];
      return removed;
    },
    connect(slot, targetNode, targetSlot, afterReroute, options) {
      if (this.failNextConnect) {
        this.failNextConnect = false;
        return null;
      }
      const requestedId = options?.requestedId;
      if (requestedId != null && this.graph.links[requestedId]) return null;
      const id = requestedId ?? this.nextLinkId++;
      const link = {
        id,
        origin_id: this.id,
        origin_slot: slot,
        target_id: targetNode?.id ?? targetNode,
        target_slot: targetSlot,
      };
      this.graph.links[id] = link;
      const resolvedTarget = targetNode?.id != null ? targetNode : this.graph.getNodeById(targetNode);
      const input = inputAt(resolvedTarget, targetSlot);
      if (input) input.link = id;
      this.connectCalls.push({ slot, target: targetNode, targetSlot, options });
      return link;
    },
    isOutputConnected(slot) {
      return Object.values(this.graph.links).some(
        (link) => link.origin_id === this.id && link.origin_slot === slot
      );
    },
  };
  const graph = {
    links: {},
    getNodeById(id) {
      if (String(id) === String(node.id)) return node;
      if (String(id) === String(target.id)) return target;
      return null;
    },
    change() {},
  };
  node.graph = graph;
  return node;
}

function setup(node) {
  setupPanelsNode(node);
  const controls = panelsControls.get(node);
  assert.ok(controls, "panel controls were not installed");
  return controls;
}

function linksWidget(node) {
  return node.widgets.find((widget) => widget.name === "links");
}

function countWidget(node) {
  return node.widgets.find((widget) => widget.name === "count");
}

function fixedLayoutNames() {
  return [
    ...PANEL_NAMES,
    ...Array.from({ length: 10 }, (_, k) => (k === 0 ? "concat" : `concat${k + 1}`)),
  ];
}

function installFixedLayout(node) {
  node.outputs = fixedLayoutNames().map((name, slot) => ({
    name,
    label: name,
    type: "STRING",
    slot_index: slot,
    links: [],
  }));
  node.graph.links = {};
  const target = node.graph.getNodeById(99);
  target.inputs.forEach((input) => {
    input.link = null;
  });
  node.disconnectCalls.length = 0;
  node.removeCalls.length = 0;
  node.addCalls.length = 0;
  node.connectCalls.length = 0;
}

function putWire(node, id, originSlot, targetSlot, target = node.graph.getNodeById(99)) {
  const link = {
    id,
    origin_id: node.id,
    origin_slot: originSlot,
    target_id: target.id,
    target_slot: targetSlot,
  };
  node.graph.links[id] = link;
  const input = inputAt(target, targetSlot);
  if (input) input.link = id;
  return link;
}

function clearMutationCalls(node) {
  node.disconnectCalls.length = 0;
  node.removeCalls.length = 0;
  node.addCalls.length = 0;
  node.connectCalls.length = 0;
}

function plainLinks(controls) {
  return JSON.parse(JSON.stringify(controls.getLinks()));
}

function flushRaf() {
  let count = 0;
  while (rafQueue.length && count < 50) {
    rafQueue.shift()();
    count++;
  }
  assert.ok(count < 50, "animation-frame queue did not settle");
}

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

check("strict links reject coercions and routine reload preserves raw data", () => {
  const raw = '[[0,1],["1","2"],[true,2],[null,1],[0,1.5]]';
  const node = makeNode({ count: 2, rawLinks: raw });
  const controls = setup(node);
  assert.deepEqual(plainLinks(controls), [[0, 1]]);
  assert.equal(linksWidget(node).value, raw);
  controls.sync();
  assert.equal(linksWidget(node).value, raw);
  controls.addLink("0", 1);
  controls.addLink(true, 1);
  controls.addLink(0, 1.5);
  assert.equal(linksWidget(node).value, raw);
  controls.removeLink(0, 1); // explicit edit is allowed to normalize persistence
  assert.equal(linksWidget(node).value, "[]");
});

check("malformed JSON and non-finite indices are not silently overwritten", () => {
  const malformed = makeNode({ rawLinks: "not json" });
  const malformedControls = setup(malformed);
  assert.deepEqual(plainLinks(malformedControls), []);
  malformedControls.sync();
  assert.equal(linksWidget(malformed).value, "not json");

  const raw = [[0, NaN], [1, Infinity], [0, 1]];
  const node = makeNode({ count: 2, rawLinks: raw });
  const controls = setup(node);
  assert.deepEqual(plainLinks(controls), [[0, 1]]);
  assert.equal(linksWidget(node).value, raw);
  assert.ok(Number.isNaN(raw[0][1]));
  assert.equal(raw[1][1], Infinity);
});

check("concat wires survive by pair with requested IDs and close is blocked", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1],[1,2]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  node.connect(3, target, 0, undefined, { requestedId: 1 });
  node.connect(4, target, 1, undefined, { requestedId: 2 });
  node.connect(0, target, 2, undefined, { requestedId: 3 });
  node.disconnectCalls.length = 0;
  node.connectCalls.length = 0;

  controls.closePanel(0);
  assert.equal(countWidget(node).value, 3);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(Object.keys(node.graph.links).length, 3);

  controls.removeLink(0, 1);
  const remaining = Object.values(node.graph.links);
  assert.equal(remaining.length, 2);
  assert.ok(!remaining.some((link) => link.id === 1));
  const surviving = remaining.find((link) => link.id === 2);
  assert.equal(surviving.origin_slot, 3);
  assert.equal(target.inputs[1].link, 2);
  assert.equal(node.connectCalls.length, 0, "surviving wires must not be reconnected");
});

check("same concat name with a different pair does not inherit a wire", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  node.connect(3, target, 0, undefined, { requestedId: 7 });
  linksWidget(node).value = "[[0,2]]";
  controls.sync();
  assert.equal(Object.keys(node.graph.links).length, 0);
  assert.equal(node.outputs[3].label, "text + text3");
  assert.equal(linksWidget(node).value, "[[0,2]]");
});

check("configure preserves restored size and post-load refit is exact and stale-safe", () => {
  const node = makeNode({ count: 2, size: [300, 400], computed: [200, 900], growOnAdd: true });
  const controls = setup(node);
  node.size = [300, 400];
  node.sizeCalls.length = 0;
  node.computeCalls = 0;
  countWidget(node).value = 3;
  controls.sync({ preserveSize: true });
  assert.deepEqual(node.size, [300, 400]);
  assert.equal(node.computeCalls, 0);

  node.computed = [200, 500];
  controls.refitAfterLoad();
  flushRaf();
  assert.deepEqual(node.size, [300, 500]);

  controls.editors.forEach((editor) => {
    editor.root.isConnected = false;
  });
  node.size = [300, 400];
  node.computed = [200, 300];
  node.sizeCalls.length = 0;
  controls.refitAfterLoad();
  flushRaf();
  assert.deepEqual(node.size, [300, 400]);
  assert.equal(node.sizeCalls.length, 0);

  controls.editors.forEach((editor) => {
    editor.root.isConnected = true;
  });
  node.computed = [200, 600];
  node.sizeCalls.length = 0;
  controls.refitAfterLoad();
  const stale = rafQueue.shift();
  controls.refitAfterLoad();
  stale();
  flushRaf();
  assert.deepEqual(node.size, [300, 600]);
  assert.equal(node.sizeCalls.length, 1);
});

check("post-load refit shrinks an oversized node to the exact height", () => {
  // T1' (2026-12-31): the headline F29 contract — an oversized restored node
  // must shrink back, not only grow.
  const node = makeNode({ count: 2, size: [300, 900], computed: [200, 450] });
  const controls = setup(node);
  node.size = [300, 900];
  node.sizeCalls.length = 0;
  controls.refitAfterLoad();
  flushRaf();
  assert.deepEqual(node.size, [300, 450]);
  assert.equal(node.sizeCalls.length, 1);
  // Width stays grow-only.
  assert.equal(node.sizeCalls[0][0], Math.max(300, 200));
});

check("ordinary count shrink still uses exact computed height", () => {
  const node = makeNode({ count: 2, computed: [200, 500] });
  const controls = setup(node);
  node.computed = [200, 300];
  controls.setCount(1);
  assert.deepEqual(node.size, [300, 300]);
});

check("workflow configure preserves saved compact outputs and wires", () => {
  const node = makeNode({ count: 1, rawLinks: "[]", size: [300, 400] });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  countWidget(node).value = 3;
  linksWidget(node).value = "[[0,1],[1,2]]";
  const names = ["text", "text2", "text3", "concat", "concat2"];
  const labels = ["1-P1", "2-P2", "3-P3", "P1 + P2", "P2 + P3"];
  node.outputs = names.map((name, slot) => ({ name, label: labels[slot], type: "STRING", slot_index: slot }));
  node.size = [300, 400];
  node.graph.links = {
    1: { id: 1, origin_id: 1, origin_slot: 3, target_id: 99, target_slot: 0 },
    2: { id: 2, origin_id: 1, origin_slot: 4, target_id: 99, target_slot: 1 },
    3: { id: 3, origin_id: 1, origin_slot: 0, target_id: 99, target_slot: 2 },
  };
  target.inputs[0].link = 1;
  target.inputs[1].link = 2;
  target.inputs[2].link = 3;
  controls.sync({ preserveSize: true });
  assert.equal(countWidget(node).value, 3);
  assert.deepEqual(node.outputs.map((output) => output.name), names);
  assert.deepEqual(Object.keys(node.graph.links).sort(), ["1", "2", "3"]);
  assert.deepEqual(node.size, [300, 400]);
  assert.equal(target.inputs[0].link, 1);
  assert.equal(target.inputs[1].link, 2);
  assert.equal(target.inputs[2].link, 3);
});

check("panel expansion fallback warns visibly and queues raw text", () => {
  const raw = "{".repeat(100);
  const node = makeNode({ count: 1 });
  const widget = node.widgets.find((item) => item.name === "text");
  widget.value = raw;
  const alerts = [];
  sandbox.alert = (message) => alerts.push(message);
  setup(node);
  assert.equal(widget.serializeValue(), raw);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /raw text was queued/);
});

check("fixed concat slots 10/11 retain ordered identity, IDs, and raw links", () => {
  const raw = "[[1,0],[0,2]]";
  const node = makeNode({ count: 3, rawLinks: raw, size: [300, 400] });
  const controls = setup(node);
  installFixedLayout(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 41, 10, 0, target);
  putWire(node, 42, 11, 1, target);
  clearMutationCalls(node);
  const size = [...node.size];
  assert.equal(node.outputs.length, 20, "fixed fixture was not installed");

  assert.equal(controls.sync({ preserveSize: true }), true);
  assert.equal(linksWidget(node).value, raw);
  assert.deepEqual(node.outputs.map((output) => output.name), [
    "text",
    "text2",
    "text3",
    "concat",
    "concat2",
  ]);
  assert.deepEqual(node.outputs.map((output) => output.label), [
    "1-text",
    "2-text2",
    "3-text3",
    "text2 + text",
    "text + text3",
  ]);
  const restored = Object.fromEntries(Object.values(node.graph.links).map((link) => [link.id, link]));
  assert.equal(restored[41].origin_slot, 3);
  assert.equal(restored[41].target_slot, 0);
  assert.equal(restored[42].origin_slot, 4);
  assert.equal(restored[42].target_slot, 1);
  assert.equal(target.inputs[0].link, 41);
  assert.equal(target.inputs[1].link, 42);
  assert.deepEqual(node.size, size);
  assert.equal(node.connectCalls.length, 0, "surviving wires must not be reconnected");
});

check("invalid and hidden fixed wires abort without any mutation", () => {
  for (const raw of ["[[0,2]]", "[[0,1.5]]"]) {
    const node = makeNode({ count: 2, rawLinks: "[]" });
    const controls = setup(node);
    installFixedLayout(node);
    linksWidget(node).value = raw;
    countWidget(node).value = 2;
    const target = node.graph.getNodeById(99);
    putWire(node, 51, 10, 0, target);
    clearMutationCalls(node);
    const before = {
      raw: linksWidget(node).value,
      count: countWidget(node).value,
      outputs: node.outputs.map((output) => output.name),
      links: JSON.stringify(node.graph.links),
    };

    assert.equal(controls.sync({ preserveSize: true }), false);
    assert.equal(linksWidget(node).value, before.raw);
    assert.equal(countWidget(node).value, before.count);
    assert.deepEqual(node.outputs.map((output) => output.name), before.outputs);
    assert.equal(JSON.stringify(node.graph.links), before.links);
    assert.equal(node.disconnectCalls.length, 0);
    assert.equal(node.removeCalls.length, 0);
    assert.equal(node.addCalls.length, 0);
    assert.ok(warnings.some((args) => String(args[0]).includes("cannot map required wire")));
  }
});

check("recognized compact concat wires use ordinal identity with custom labels", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  node.outputs = [
    { name: "text", label: "1-text", type: "STRING" },
    { name: "text2", label: "2-text2", type: "STRING" },
    { name: "concat", label: "custom label", type: "STRING" },
  ];
  const target = node.graph.getNodeById(99);
  putWire(node, 151, 2, 0, target);
  clearMutationCalls(node);
  const before = JSON.stringify(node.graph.links);

  const controls = setup(node);
  assert.equal(controls.sync(), true);
  assert.equal(JSON.stringify(node.graph.links), before);
  assert.equal(node.outputs[2].label, "text + text2");
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
  assert.equal(node.connectCalls.length, 0);
});

check("initial sync preserves an ambiguous unmapped wired output", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  node.outputs = [
    { name: "text", label: "1-text", type: "STRING" },
    { name: "text2", label: "2-text2", type: "STRING" },
    { name: "custom-output", label: "custom label", type: "STRING" },
  ];
  const target = node.graph.getNodeById(99);
  putWire(node, 151, 2, 0, target);
  clearMutationCalls(node);
  const before = {
    count: countWidget(node).value,
    links: JSON.stringify(node.graph.links),
    outputs: node.outputs.map((output) => output.name),
  };

  const controls = setup(node);
  assert.equal(JSON.stringify(node.graph.links), before.links);
  assert.equal(node.outputs[2].label, "custom label");
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);

  assert.equal(controls.sync(), false);
  assert.equal(controls.setCount(3), false);
  assert.equal(countWidget(node).value, before.count);
  assert.equal(JSON.stringify(node.graph.links), before.links);
  assert.deepEqual(node.outputs.map((output) => output.name), before.outputs);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
});

check("close blocks named and floating input links without mutation", () => {
  for (const mode of ["named", "core-input", "floating-target", "floating-origin"]) {
    const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
    const controls = setup(node);
    controls.widgets.forEach((widget, i) => {
      widget.value = `panel-${i}`;
    });
    node.inputs = PANEL_NAMES.slice(0, 3).map((name) => ({ name, link: null }));
    if (mode === "named") {
      node.inputs[1].link = 77;
    } else if (mode === "core-input") {
      node.isInputConnected = (slot) => slot === 1;
    } else {
      const floating =
        mode === "floating-target"
          ? { id: 1, origin_id: 99, origin_slot: 0, target_id: node.id, target_slot: 1 }
          : { id: 1, origin_id: node.id, origin_slot: 1, target_id: null, target_slot: null };
      node.graph.floatingLinks = new Map([[1, floating]]);
    }
    clearMutationCalls(node);
    const before = {
      count: countWidget(node).value,
      raw: linksWidget(node).value,
      texts: controls.widgets.map((widget) => widget.value),
      labels: node.outputs.map((output) => output.label),
      links: JSON.stringify(node.graph.links),
    };

    assert.equal(controls.closePanel(0), false);
    assert.equal(countWidget(node).value, before.count);
    assert.equal(linksWidget(node).value, before.raw);
    assert.deepEqual(controls.widgets.map((widget) => widget.value), before.texts);
    assert.deepEqual(node.outputs.map((output) => output.label), before.labels);
    assert.equal(JSON.stringify(node.graph.links), before.links);
    assert.equal(node.disconnectCalls.length, 0);
    assert.equal(node.removeCalls.length, 0);
    assert.equal(node.addCalls.length, 0);
  }
});

check("wires on surviving outputs never block a change, whatever their target", () => {
  const cases = {
    reroute: (n, wire) => (wire.parentId = 0),
    rerouteIdCollision: (n) => (n.graph.reroutes = new Map([[99, {}]])),
    missingTarget: (n, wire) => (wire.target_id = -20),
    occupiedInput: (n) => (n.graph.getNodeById(99).inputs[0].link = 999),
    namedSlot: (n, wire) => (wire.target_slot = "0"),
    selfTarget: (n, wire) => (wire.target_id = n.id),
    targetFloating: (n) =>
      (n.graph.floatingLinks = new Map([[1, { id: 1, origin_id: 99, origin_slot: 0, target_id: n.id, target_slot: 1 }]])),
  };
  for (const [kind, tweak] of Object.entries(cases)) {
    const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
    const controls = setup(node);
    const wire = putWire(node, 61, 2, 0);
    tweak(node, wire);
    const expected = { ...wire, origin_slot: 3 };
    clearMutationCalls(node);
    countWidget(node).value = 3;
    linksWidget(node).value = "[[0,1],[1,2]]";
    assert.equal(controls.sync({ preserveSize: true }), true, kind);
    assert.deepEqual(node.graph.links[61], expected, kind);
    assert.equal(node.disconnectCalls.length + node.connectCalls.length, 0, kind);
  }
});

check("ordinary direct links rebuild with requested IDs and target slots", () => {
  const raw = "[[0,1],[1,2]]";
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 71, 0, 0, target);
  putWire(node, 72, 2, 1, target);
  countWidget(node).value = 3;
  linksWidget(node).value = raw;
  clearMutationCalls(node);

  assert.equal(controls.sync({ preserveSize: true }), true);
  assert.equal(linksWidget(node).value, raw);
  const restored = Object.fromEntries(Object.values(node.graph.links).map((link) => [link.id, link]));
  assert.equal(restored[71].origin_slot, 0);
  assert.equal(restored[71].target_slot, 0);
  assert.equal(restored[72].origin_slot, 3);
  assert.equal(restored[72].target_slot, 1);
  assert.equal(node.connectCalls.length, 0, "surviving wires must not be reconnected");
});

check("named target slots survive direct rebuild", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  target.inputs[0].name = "named-input";
  const wire = putWire(node, 141, 2, 0, target);
  wire.target_slot = "named-input";
  countWidget(node).value = 3;
  linksWidget(node).value = "[[0,1],[1,2]]";
  clearMutationCalls(node);

  assert.equal(controls.sync({ preserveSize: true }), true);
  const restored = Object.values(node.graph.links).find((link) => link.id === 141);
  assert.equal(restored.origin_slot, 3);
  assert.equal(restored.target_slot, "named-input");
  assert.equal(target.inputs[0].link, 141);
  assert.equal(node.connectCalls.length, 0, "surviving wires must not be reconnected");
});

check("edits that would remove a wired output are rejected atomically", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  node.graph.floatingLinks = new Map(
    [2, 3].map((slot) => [slot, { id: slot, origin_id: node.id, origin_slot: slot, target_id: null, target_slot: null }])
  );
  clearMutationCalls(node);
  const state = () =>
    JSON.stringify([countWidget(node).value, linksWidget(node).value, node.outputs.map((o) => o.label)]);
  const before = state();

  assert.equal(controls.setCount(2), false);
  assert.equal(controls.closePanel(0), false);
  assert.equal(state(), before);
  assert.equal(node.disconnectCalls.length + node.removeCalls.length + node.addCalls.length, 0);
  assert.equal(controls.removeLink(0, 1), true, "unlinking deliberately drops that concat wire");
});

check("inactive pairs are filtered before dedupe and cap without rewriting raw data", () => {
  const raw = JSON.stringify([[0, 9], [0, 1], [1, 0], [0, 1], [1, 0]]);
  const node = makeNode({ count: 2, rawLinks: raw });
  const controls = setup(node);
  assert.deepEqual(plainLinks(controls), [[0, 1]]);
  assert.equal(linksWidget(node).value, raw);
});


check("successful close shifts values and preserves an earlier direct wire", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,2]]" });
  const controls = setup(node);
  controls.widgets.forEach((widget, i) => {
    widget.value = `panel-${i}`;
  });
  const target = node.graph.getNodeById(99);
  putWire(node, 131, 0, 0, target);
  node.inputs = PANEL_NAMES.slice(0, 3).map((name, i) => ({ name, link: i === 0 ? 555 : null }));
  clearMutationCalls(node);

  assert.equal(controls.closePanel(1), true);
  assert.equal(countWidget(node).value, 2);
  assert.deepEqual(Array.from(controls.widgets.slice(0, 3), (widget) => widget.value), [
    "panel-0",
    "panel-2",
    "",
  ]);
  assert.equal(linksWidget(node).value, "[[0,1]]");
  const restored = Object.values(node.graph.links).find((link) => link.id === 131);
  assert.equal(restored.origin_slot, 0);
  assert.equal(restored.target_slot, 0);
  assert.equal(node.connectCalls.length, 0, "surviving wires must not be reconnected");
});

check("successful duplicate copies the new panel without rewriting raw links", () => {
  const raw = "[[0,1]]";
  const node = makeNode({ count: 2, rawLinks: raw });
  const controls = setup(node);
  controls.widgets.forEach((widget, i) => {
    widget.value = `panel-${i}`;
  });
  const fontWrites = [];
  controls.editors.forEach((editor, index) => {
    editor.setFontSize = (value, persist) => {
      fontWrites.push({ index, value, persist });
      editor.fontSize = value;
    };
  });

  assert.equal(controls.duplicatePanel(0), true);
  assert.equal(countWidget(node).value, 3);
  assert.equal(fontWrites.filter((write) => write.persist === true).length, 1);
  assert.ok(
    fontWrites.findIndex((write) => write.persist === false) <
      fontWrites.findIndex((write) => write.persist === true),
    "font size was persisted before the panel commit"
  );
  assert.deepEqual(Array.from(controls.widgets.slice(0, 3), (widget) => widget.value), [
    "panel-0",
    "panel-1",
    "panel-0",
  ]);
  assert.equal(linksWidget(node).value, raw);
  assert.deepEqual(Array.from(node.outputs, (output) => output.name), [
    "text",
    "text2",
    "text3",
    "concat",
  ]);
});

check("count shrink rejects a connected removed panel without mutation", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 91, 2, 0, target);
  clearMutationCalls(node);
  const before = {
    count: countWidget(node).value,
    raw: linksWidget(node).value,
    outputs: node.outputs.map((output) => output.name),
    links: JSON.stringify(node.graph.links),
  };

  assert.equal(controls.setCount(2), false);
  assert.equal(countWidget(node).value, before.count);
  assert.equal(linksWidget(node).value, before.raw);
  assert.deepEqual(node.outputs.map((output) => output.name), before.outputs);
  assert.equal(JSON.stringify(node.graph.links), before.links);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
});

check("a failed insert removes the outputs already added", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  putWire(node, 81, 2, 0);
  countWidget(node).value = 3;
  linksWidget(node).value = "[[0,1],[1,2]]";
  const state = () =>
    JSON.stringify([node.outputs.map((o) => [o.name, o.label]), node.graph.links, linksWidget(node).value]);
  const before = state();
  node.failAddAfter = 1; // text3 is added, concat2 fails

  assert.equal(controls.sync({ preserveSize: true }), false);
  assert.equal(state(), before);
});

check("a failed insert reconnects a wire that was deliberately dropped", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  putWire(node, 82, 3, 0);
  linksWidget(node).value = "[[0,2]]";
  node.failAddAfter = 0;

  assert.equal(controls.sync(), false);
  assert.equal(node.graph.links[82]?.origin_slot, 3);
  assert.equal(node.graph.getNodeById(99).inputs[0].link, 82);
  assert.equal(node.outputs[3].label, "text + text2");
});




check("close ignores unrelated numeric inputs when no panel input slot exists", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  node.inputs = [
    { name: "other0", link: null },
    { name: "other1", link: null },
    { name: "other2", link: null },
  ];
  node.graph.links[181] = {
    id: 181,
    origin_id: 99,
    origin_slot: 0,
    target_id: node.id,
    target_slot: 1,
  };
  node.inputs[1].link = 181;
  clearMutationCalls(node);

  assert.equal(controls.closePanel(0), true);
  assert.equal(countWidget(node).value, 2);
  assert.equal(node.graph.links[181].target_slot, 1);
  assert.equal(node.inputs[1].link, 181);
});

check("failed duplicate never persists the copied font size", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 191, 2, 0, target);
  const fontWrites = [];
  controls.editors.forEach((editor, index) => {
    editor.setFontSize = (value, persist) => {
      fontWrites.push({ index, value, persist });
      editor.fontSize = value;
    };
  });
  node.failAddAfter = 0;
  clearMutationCalls(node);
  const beforeCount = countWidget(node).value;

  assert.equal(controls.duplicatePanel(0), false);
  assert.equal(countWidget(node).value, beforeCount);
  assert.ok(fontWrites.some((write) => write.persist === false));
  assert.equal(fontWrites.some((write) => write.persist === true), false);
});

check("numeric-string target names do not alias numeric outputs", () => {
  const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  target.inputs[0].name = "0";
  target.outputs = [{ name: "out0", type: "STRING", subgraphOutput: true }];
  putWire(node, 162, 2, "0", target);
  countWidget(node).value = 3;
  linksWidget(node).value = "[[0,1],[1,2]]";
  clearMutationCalls(node);

  assert.equal(controls.sync({ preserveSize: true }), true);
  const restored = Object.values(node.graph.links).find((link) => link.id === 162);
  assert.equal(restored.target_slot, "0");
  assert.equal(target.inputs[0].link, 162);
});

check("conflicting compact label and ordinal identities preserve all wires", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1],[1,2]]" });
  node.outputs = [
    { name: "text", label: "1-text", type: "STRING" },
    { name: "text2", label: "2-text2", type: "STRING" },
    { name: "text3", label: "3-text3", type: "STRING" },
    { name: "customA", label: "text2 + text3", type: "STRING" },
    { name: "customB", label: "text + text2", type: "STRING" },
  ];
  const target = node.graph.getNodeById(99);
  putWire(node, 201, 3, 0, target);
  putWire(node, 202, 4, 1, target);
  clearMutationCalls(node);
  const before = {
    links: JSON.stringify(node.graph.links),
    outputs: node.outputs.map((output) => [output.name, output.label]),
    inputs: target.inputs.map((input) => input.link),
  };
  const warningStart = warnings.length;

  const controls = setup(node);
  assert.ok(
    warnings.slice(warningStart).some((args) => String(args[0]).includes("conflicting compact output identities")),
    "conflicting compact identities were not rejected"
  );
  assert.equal(controls.sync(), false);
  assert.equal(JSON.stringify(node.graph.links), before.links);
  assert.deepEqual(node.outputs.map((output) => [output.name, output.label]), before.outputs);
  assert.deepEqual(target.inputs.map((input) => input.link), before.inputs);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
});

check("conflicting configure cannot be bypassed by a later link removal", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1],[1,2]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 211, 3, 0, target);
  putWire(node, 212, 4, 1, target);
  clearMutationCalls(node);
  const before = JSON.stringify(node.graph.links);

  // The saved raw order conflicts with the already-synced output metadata.
  linksWidget(node).value = "[[1,2],[0,1]]";
  assert.equal(controls.sync({ preserveSize: true }), false);
  assert.equal(JSON.stringify(node.graph.links), before);

  assert.equal(controls.removeLink(0, 1), false);
  assert.equal(JSON.stringify(node.graph.links), before);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
});

check("malformed reload cannot be bypassed by a later link removal", () => {
  const node = makeNode({ count: 3, rawLinks: "[[0,1],[1,2]]" });
  const controls = setup(node);
  const target = node.graph.getNodeById(99);
  putWire(node, 221, 3, 0, target);
  putWire(node, 222, 4, 1, target);
  clearMutationCalls(node);
  const before = JSON.stringify(node.graph.links);

  linksWidget(node).value = "not json";
  assert.equal(controls.sync({ preserveSize: true }), false);
  assert.equal(JSON.stringify(node.graph.links), before);

  linksWidget(node).value = "[[1,2],[0,1]]";
  assert.equal(controls.removeLink(0, 1), false);
  assert.equal(linksWidget(node).value, "[[1,2],[0,1]]");
  assert.equal(JSON.stringify(node.graph.links), before);
  assert.equal(node.disconnectCalls.length, 0);
  assert.equal(node.removeCalls.length, 0);
  assert.equal(node.addCalls.length, 0);
});

check("malformed wrapper exits preserve wires for later edits", () => {
  for (const mode of ["setCount", "setCount-noop", "duplicatePanel", "count-callback"]) {
    const node = makeNode({ count: 3, rawLinks: "[[0,1],[1,2]]" });
    const controls = setup(node);
    const target = node.graph.getNodeById(99);
    putWire(node, 231, 3, 0, target);
    putWire(node, 232, 4, 1, target);
    clearMutationCalls(node);
    const before = JSON.stringify(node.graph.links);

    linksWidget(node).value = "not json";
    if (mode === "setCount") {
      assert.equal(controls.setCount(4), false, mode);
    } else if (mode === "setCount-noop") {
      assert.equal(controls.setCount(3), true, mode);
    } else if (mode === "duplicatePanel") {
      assert.equal(controls.duplicatePanel(0), false, mode);
    } else {
      countWidget(node).value = 4;
      countWidget(node).callback(4);
    }
    assert.equal(JSON.stringify(node.graph.links), before, mode);

    linksWidget(node).value = "[[1,2],[0,1]]";
    assert.equal(controls.removeLink(0, 1), false, mode);
    assert.equal(linksWidget(node).value, "[[1,2],[0,1]]", mode);
    assert.equal(JSON.stringify(node.graph.links), before, mode);
    assert.equal(node.disconnectCalls.length, 0, mode);
    assert.equal(node.removeCalls.length, 0, mode);
    assert.equal(node.addCalls.length, 0, mode);
  }
});

// Mimics a workflow load: creation sync with one panel, then LiteGraph restores the saved state.
function loadSaved({ titles = ["alice", "bob", "carol"], rawLinks = "[[0,1]]", tweak } = {}) {
  const node = makeNode({ count: 1 });
  const controls = setup(node);
  countWidget(node).value = 3;
  linksWidget(node).value = rawLinks;
  let pairs = [];
  try {
    pairs = JSON.parse(rawLinks);
  } catch {}
  node.outputs = [
    ...titles.map((t, i) => ({ name: PANEL_NAMES[i], label: `${i + 1}-${t}`, type: "STRING" })),
    ...pairs.map((pair, k) => ({
      name: k ? `concat${k + 1}` : "concat",
      label: pair.map((i) => titles[i]).join(" + "),
      type: "STRING",
    })),
  ];
  putWire(node, 301, 0, 0);
  tweak?.(node, node.graph.getNodeById(99));
  clearMutationCalls(node);
  const result = controls.sync({ preserveSize: true });
  return { node, controls, result };
}
const visiblePanels = (controls) => controls.widgets.filter((w) => !w.hidden).length;
const titlesOf = (controls) => Array.from({ length: 3 }, (_, i) => controls.editors[i].currentTitle);
const untouched = (node) =>
  assert.equal(node.disconnectCalls.length + node.removeCalls.length + node.addCalls.length + node.connectCalls.length, 0);

check("matching outputs load without rewiring, whatever the wires look like", () => {
  const cases = {
    subgraphNode: { tweak: (n, t) => (t.isSubgraphNode = () => true) },
    reroute: { tweak: (n) => (n.graph.links[301].parentId = 1) },
    rerouteIdCollision: { tweak: (n) => (n.graph.reroutes = new Map([[99, {}]])) },
    boundaryTarget: { tweak: (n) => (n.graph.links[301].target_id = -20) },
    targetNotReady: { tweak: (n, t) => (t.inputs = []) },
    sameLabels: { titles: ["a", "b", "b"], rawLinks: "[[0,1],[0,2]]" },
  };
  for (const [kind, options] of Object.entries(cases)) {
    const { node, controls, result } = loadSaved(options);
    assert.equal(result, true, kind);
    assert.equal(visiblePanels(controls), 3, kind);
    assert.deepEqual(titlesOf(controls), options.titles ?? ["alice", "bob", "carol"], kind);
    assert.equal(plainLinks(controls).length, options.rawLinks ? 2 : 1, kind);
    untouched(node);
  }
});

check("an unsafe rebuild on load still shows saved panels, titles and links", () => {
  const { node, controls, result } = loadSaved({
    tweak: (n) => {
      // a wired fourth panel output that the saved count of 3 would remove
      n.outputs.push({ name: "text4", label: "4-dan", type: "STRING" });
      putWire(n, 302, 4, 1);
    },
  });
  assert.equal(result, false);
  assert.equal(visiblePanels(controls), 3);
  assert.deepEqual(titlesOf(controls), ["alice", "bob", "carol"]);
  assert.deepEqual(plainLinks(controls), [[0, 1]]);
  untouched(node);

  node.graph.links = {};
  assert.equal(controls.addLink(1, 2), true);
  assert.equal(linksWidget(node).value, "[[0,1],[1,2]]");
  assert.equal(node.outputs[0].label, "1-alice");
});

check("malformed links on load still show saved panels and titles", () => {
  const { node, controls, result } = loadSaved({ rawLinks: "not json" });
  assert.equal(result, false);
  assert.equal(visiblePanels(controls), 3);
  assert.deepEqual(titlesOf(controls), ["alice", "bob", "carol"]);
  assert.equal(linksWidget(node).value, "not json");
  untouched(node);
});

// Editors that can report and apply a whole style, like the real ones.
function styled(node) {
  const controls = setup(node);
  controls.editors.forEach((editor) => {
    editor.style = {};
    editor.getStyle = () => ({ ...editor.style });
    editor.applyStyle = (style) => (editor.style = { ...style });
  });
  return controls;
}
const stylesOf = (controls, count) =>
  Array.from({ length: count }, (_, i) => controls.editors[i].style.color ?? "-").join(",");

check("panel styles move with their text on close and are copied on duplicate", () => {
  const node = makeNode({ count: 3 });
  const controls = styled(node);
  ["red", "green", "blue"].forEach((color, i) => controls.editors[i].applyStyle({ color }));

  assert.equal(controls.closePanel(0), true);
  assert.equal(stylesOf(controls, 3), "green,blue,-");
  assert.equal(controls.duplicatePanel(0), true);
  assert.equal(stylesOf(controls, 3), "green,blue,green");
});

check("a failed duplicate restores the styles of the slot it was writing to", () => {
  const node = makeNode({ count: 2 });
  const controls = styled(node);
  controls.editors[0].applyStyle({ color: "red" });
  controls.editors[2].applyStyle({ color: "old" });
  node.failAddAfter = 0;

  assert.equal(controls.duplicatePanel(0), false);
  assert.equal(stylesOf(controls, 3), "red,-,old");
});

check("closing a panel moves later wires with their text", () => {
  const node = makeNode({ count: 3, rawLinks: "[[1,2]]" });
  const controls = setup(node);
  putWire(node, 401, 1, 0); // panel 2
  putWire(node, 402, 2, 1); // panel 3
  putWire(node, 403, 3, 2); // concat of 2 and 3
  clearMutationCalls(node);

  assert.equal(controls.closePanel(0), true);
  assert.deepEqual([401, 402, 403].map((id) => node.graph.links[id].origin_slot), [0, 1, 2]);
  assert.deepEqual(plainLinks(controls), [[0, 1]]);
  assert.equal(node.connectCalls.length, 0);
});

check("closing is refused only when it would delete a wire", () => {
  for (const [slot, panel] of [[0, 0], [2, 0]]) {
    const node = makeNode({ count: 2, rawLinks: "[[0,1]]" });
    const controls = setup(node);
    putWire(node, 404, slot, 0);
    assert.equal(controls.closePanel(panel), false, `slot ${slot}`);
    assert.equal(node.outputs.length, 3);
  }
});

check("duplicates get distinct titles", () => {
  const node = makeNode({ count: 1 });
  const controls = setup(node);
  node.outputs[0].label = "1-bob";
  controls.sync({ preserveSize: true });

  assert.equal(controls.duplicatePanel(0), true);
  assert.equal(controls.duplicatePanel(0), true);
  assert.deepEqual(
    Array.from(node.outputs, (o) => o.label),
    ["1-bob", "2-bob copy", "3-bob copy 2"]
  );
});

console.log(`\n${passed} panel UI tests passed`);
