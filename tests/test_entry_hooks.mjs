// Smoke tests for the extension entry (web/magik_text.js) — hook registration,
// wrapper order, and degradation paths. This module had zero coverage before
// the 2026-12-31 audit (T1').
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const entryPath = join(here, "..", "web", "magik_text.js");
// Import statements never contain ";" before their closing specifier, so this
// strips both single-line and multi-line imports.
const entrySource = readFileSync(entryPath, "utf8").replace(
  /^import\b[\s\S]*?from\s*["'][^"']+["'];?/gm,
  "",
);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

function harness() {
  const calls = [];
  const registered = [];
  const sandbox = {
    console: { log() {}, warn() {}, error: (...args) => calls.push(["console.error", ...args]) },
    window: { addEventListener() {}, removeEventListener() {} },
    globalThis: {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: null,
    app: {
      registerExtension: (ext) => registered.push(ext),
      graphToPrompt: async () => ({ workflow: {}, output: {} }),
      extensionManager: { toast: { add: (t) => calls.push(["toast", t]) } },
      graph: { _nodes: [] },
    },
    panelsControls: new Map(),
    processDynamicPrompt: (value) => String(value ?? ""),
    setupPanelsNode: (node) => calls.push(["setupPanelsNode", node]),
    makeUiScaleController: (node) => calls.push(["makeUiScaleController", node]),
    uiScaleConfigured: new Map(),
    upgradeWidget: (widget) => {
      if (widget.failUpgrade) throw new Error("boom");
      calls.push(["upgradeWidget", widget.name]);
      return { getValue: () => String(widget.value ?? "") };
    },
    pruneOrphanPrefKeys: (keep) => calls.push(["pruneOrphanPrefKeys", keep]),
    installMagikTextPromptRemap: () => calls.push(["installMagikTextPromptRemap"]),
    installTextWidgetSerializer: (widget, editor, expand, options) => {
      widget.serializeValue = () => expand(widget.value);
      calls.push(["installTextWidgetSerializer", widget.name, Boolean(editor), options?.name]);
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(entrySource, sandbox, { filename: entryPath });
  assert.equal(registered.length, 1, "one extension registered");
  return { ext: registered[0], calls, sandbox };
}

function fakeNodeType(name) {
  const type = { prototype: {} };
  return { nodeType: type, nodeData: { name } };
}

function fakeNode(id, widgets) {
  return { id, widgets, comfyClass: "Magik.Text7Concat" };
}

check("beforeRegisterNodeDef installs the API remap once and ignores foreign nodes", () => {
  const { ext, calls } = harness();
  const { nodeType, nodeData } = fakeNodeType("KSampler");
  ext.beforeRegisterNodeDef(nodeType, nodeData);
  assert.deepEqual(
    calls.filter((c) => c[0] === "installMagikTextPromptRemap").length,
    1,
  );
  assert.equal(nodeType.prototype.onNodeCreated, undefined, "foreign node untouched");
});

check("Magik.Text hooks wire setupPanelsNode, preserveSize sync, scale, and refit in order", () => {
  const { ext, calls, sandbox } = harness();
  const { nodeType, nodeData } = fakeNodeType("Magik.Text");
  ext.beforeRegisterNodeDef(nodeType, nodeData);
  const node = { id: 4, widgets: [] };
  nodeType.prototype.onNodeCreated.call(node);
  assert.deepEqual(calls.find((c) => c[0] === "setupPanelsNode")?.[1], node);

  const order = [];
  const syncOpts = [];
  const controls = {
    sync: (opts) => {
      syncOpts.push(opts);
      order.push("sync");
    },
    refitAfterLoad: () => order.push("refit"),
    getCount: () => 2,
    setCount: () => {},
    closePanel: () => {},
  };
  sandbox.panelsControls.set(node, controls);
  sandbox.uiScaleConfigured.set(node, () => order.push("scale"));
  nodeType.prototype.onConfigure.call(node);
  assert.deepEqual(order, ["sync", "scale", "refit"]);
  // syncOpts values are vm-realm objects; assert fields, not object identity.
  assert.equal(syncOpts.length, 1);
  assert.equal(syncOpts[0].preserveSize, true);

  // A failing sync must not abort scale/refit (each step is guarded).
  order.length = 0;
  controls.sync = () => {
    throw new Error("sync boom");
  };
  nodeType.prototype.onConfigure.call(node);
  assert.deepEqual(order, ["scale", "refit"]);

  // Extra menu gets the add/remove panel entries.
  const options = nodeType.prototype.getExtraMenuOptions.call(node, null, []);
  assert.equal(options.length, 2);
  assert.match(String(options[0].content), /Add text panel/);
  assert.match(String(options[1].content), /Remove last text panel/);
});

check("Text7Concat installs the serializer even when the widget upgrade throws", () => {
  const { ext, calls } = harness();
  const widgets = ["text1", "text2"].map((name) => ({ name, value: "a {b|c}" }));
  widgets[1].failUpgrade = true;
  const node = fakeNode(7, widgets);
  ext.nodeCreated(node);
  const installs = calls.filter((c) => c[0] === "installTextWidgetSerializer");
  assert.deepEqual(installs.map((c) => c[1]), ["text1", "text2"]);
  assert.deepEqual(installs.map((c) => c[2]), [true, false], "failed upgrade installs without editor");
  // With the fakes, the installed serializer passes the raw value through.
  assert.equal(widgets[1].serializeValue(), "a {b|c}");
  // Missing widgets are skipped without throwing.
  ext.nodeCreated(fakeNode(8, []));
});

check("a configured Magik.Text node schedules the stale-preference prune", () => {
  const { ext, calls, sandbox } = harness();
  const { nodeType, nodeData } = fakeNodeType("Magik.Text");
  ext.beforeRegisterNodeDef(nodeType, nodeData);
  sandbox.setTimeout = (fn) => {
    fn();
    return 1;
  };
  nodeType.prototype.onConfigure.call({ id: 3, widgets: [] });
  const prune = calls.find((c) => c[0] === "pruneOrphanPrefKeys");
  assert.ok(prune, "prune ran from the debounced timer");
  // The Set is a vm-realm object; check the interface instead of instanceof.
  assert.equal(typeof prune[1]?.has, "function");
});

console.log(`\n${passed} entry hook tests passed`);
