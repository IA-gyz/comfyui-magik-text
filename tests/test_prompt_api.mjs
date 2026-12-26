import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import {
  installMagikTextPromptRemap,
  installTextWidgetSerializer,
  remapMagikTextPrompt,
} from "../web/magik_text_prompt.js";

function extractFunction(source, name, nextMarker) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name}`);
  const end = source.indexOf(nextMarker, start);
  assert.notEqual(end, -1, `missing end of ${name}`);
  return source.slice(start, end);
}

// Load the real parser without importing the editor's ComfyUI app dependency.
const editorSource = readFileSync(new URL("../web/magik_text_editor.js", import.meta.url), "utf8");
const panelsSource = readFileSync(new URL("../web/magik_text_panels.js", import.meta.url), "utf8");
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(
  `${extractFunction(editorSource, "stripComments", "\nlet cardsMeta")}\n` +
    `${extractFunction(panelsSource, "processDynamicPrompt", "\nfunction setPanelVisible")}\n` +
    "globalThis.stripComments = stripComments; globalThis.processDynamicPrompt = processDynamicPrompt;",
  sandbox
);
const { processDynamicPrompt } = sandbox;

const panelNames = (count) => Array.from({ length: count }, (_, i) => (i === 0 ? "text" : `text${i + 1}`));
const concatNames = (count) => Array.from({ length: count }, (_, i) => (i === 0 ? "concat" : `concat${i + 1}`));

function compactPrompt() {
  return {
    "1": {
      class_type: "Magik.Text",
      inputs: { count: 2, links: "[[0,1],[1,0]]" },
      outputs: [...panelNames(2), ...concatNames(2)].map((name) => ({ name })),
    },
    "2": {
      class_type: "Other.Node",
      inputs: {
        panel: ["1", 1],
        concat0: ["1", 2],
        concat1: ["1", 3],
        alreadyFixed: ["1", 10],
      },
    },
    "3": {
      class_type: "Other.Node",
      inputs: { value: ["3", 2] },
    },
  };
}

test("compact concat links remap while panels and non-Magik links stay unchanged", () => {
  const prompt = compactPrompt();
  const result = remapMagikTextPrompt(prompt);
  assert.equal(result["2"].inputs.panel[1], 1);
  assert.equal(result["2"].inputs.concat0[1], 10);
  assert.equal(result["2"].inputs.concat1[1], 11);
  assert.equal(result["2"].inputs.alreadyFixed[1], 10);
  assert.equal(result["3"].inputs.value[1], 2);
  assert.equal(prompt["2"].inputs.concat0[1], 2, "input API map is not mutated");
});

test("fixed-layout Magik.Text links are not remapped, including high slots", () => {
  const fixedOutputs = [...panelNames(10), ...concatNames(10)].map((name) => ({ name }));
  const prompt = {
    "1": {
      class_type: "Magik.Text",
      inputs: { count: 9, links: JSON.stringify(Array.from({ length: 10 }, (_, i) => [i % 9, (i + 1) % 9])) },
      outputs: fixedOutputs,
    },
    "2": {
      class_type: "Other.Node",
      inputs: { hiddenPanel: ["1", 9], concat0: ["1", 10], concat9: ["1", 19] },
    },
  };
  const result = remapMagikTextPrompt(prompt);
  assert.deepEqual(result, prompt);
});

test("fixed-only slots prevent an unsafe prompt-only compact inference", () => {
  const prompt = {
    "1": {
      class_type: "Magik.Text",
      inputs: { count: 2, links: "[[0,1]]" },
    },
    "2": {
      class_type: "Other.Node",
      inputs: { hiddenPanel: ["1", 2], concat: ["1", 10] },
    },
  };
  assert.deepEqual(remapMagikTextPrompt(prompt), prompt);
});

test("explicit compact high slots remap once and are idempotent", () => {
  const prompt = {
    "1": {
      class_type: "Magik.Text",
      inputs: { count: 9, links: "[[0,1],[1,2]]" },
      outputLayout: { layout: "compact", count: 9, concatCount: 2 },
    },
    "2": { class_type: "Other.Node", inputs: { a: ["1", 9], b: ["1", 10] } },
  };
  const once = remapMagikTextPrompt(prompt);
  assert.equal(once["2"].inputs.a[1], 10);
  assert.equal(once["2"].inputs.b[1], 11);
  const twice = remapMagikTextPrompt(once);
  assert.deepEqual(twice, once);
});

test("malformed prompt data and link indices are left alone without throwing", () => {
  const prompt = {
    "1": { class_type: "Magik.Text", inputs: { count: 2, links: "not-json" } },
    "2": {
      class_type: "Other.Node",
      inputs: {
        validButUnknownLayout: ["1", 2],
        stringSlot: ["1", "2"],
        booleanSlot: ["1", true],
        nullSlot: ["1", null],
        fractionalSlot: ["1", 2.5],
        nanSlot: ["1", NaN],
        infiniteSlot: ["1", Infinity],
        extraItem: ["1", 2, "extra"],
        missingSource: ["missing", 2],
      },
    },
    "3": null,
  };
  assert.doesNotThrow(() => remapMagikTextPrompt(prompt));
  assert.deepEqual(remapMagikTextPrompt(prompt), prompt);
  assert.doesNotThrow(() => remapMagikTextPrompt(null));
  assert.doesNotThrow(() => remapMagikTextPrompt([]));
});

test("wrapper installs once, remaps only API output, and preserves workflow/graph data", async () => {
  const sharedLink = ["1", 2];
  const prompt = {
    "1": {
      class_type: "Magik.Text",
      inputs: { count: 2, links: "[[0,1]]" },
    },
    "2": { class_type: "Other.Node", inputs: { value: sharedLink } },
  };
  const workflow = { nodes: [{ id: 2, inputs: { value: sharedLink } }] };
  const graphNode = {
    id: 1,
    comfyClass: "Magik.Text",
    outputs: [...panelNames(2), ...concatNames(1)].map((name) => ({ name })),
    links: { 7: { id: 7, origin_id: 1, origin_slot: 2 } },
  };
  const app = {
    graph: { _nodes: [graphNode] },
    graphToPrompt: async () => ({ output: prompt, workflow }),
  };
  const wrapped = installMagikTextPromptRemap(app);
  assert.equal(installMagikTextPromptRemap(app), wrapped);
  const result = await app.graphToPrompt();
  assert.equal(result.output["2"].inputs.value[1], 10);
  assert.equal(sharedLink[1], 2, "saved workflow link was not mutated");
  assert.deepEqual(workflow, { nodes: [{ id: 2, inputs: { value: ["1", 2] } }] });
  assert.equal(graphNode.links[7].origin_slot, 2, "graph link was not mutated");
  assert.deepEqual(graphNode.outputs.map((output) => output.name), ["text", "text2", "concat"]);
  assert.deepEqual(remapMagikTextPrompt(result.output), result.output);
});

test("wrapper infers compact graph layout when output names are unavailable", async () => {
  const prompt = {
    "1": { class_type: "Magik.Text", inputs: { count: 2, links: "[[0,1],[1,0]]" } },
    "2": { class_type: "Other.Node", inputs: { a: ["1", 2], b: ["1", 3] } },
  };
  const app = {
    graph: {
      _nodes: [
        {
          id: 1,
          comfyClass: "Magik.Text",
          outputs: [{}, {}, {}, {}],
          widgets: [{ name: "count", value: "2" }],
        },
      ],
    },
    graphToPrompt: async () => ({ output: prompt }),
  };
  installMagikTextPromptRemap(app);
  const result = await app.graphToPrompt();
  assert.equal(result.output["2"].inputs.a[1], 10);
  assert.equal(result.output["2"].inputs.b[1], 11);
});

test("wrapper uses the graph passed to graphToPrompt", async () => {
  const prompt = {
    "1": { class_type: "Magik.Text", inputs: { count: 2, links: "[[0,1]]" } },
    "2": { class_type: "Other.Node", inputs: { value: ["1", 2] } },
  };
  const compactNode = {
    id: 1,
    comfyClass: "Magik.Text",
    outputs: [...panelNames(2), ...concatNames(1)].map((name) => ({ name })),
  };
  const fixedNode = {
    id: 1,
    comfyClass: "Magik.Text",
    outputs: [...panelNames(10), ...concatNames(10)].map((name) => ({ name })),
  };
  const app = {
    graph: { _nodes: [fixedNode] },
    graphToPrompt: async () => ({ output: prompt }),
  };
  installMagikTextPromptRemap(app);
  const result = await app.graphToPrompt({ _nodes: [compactNode] });
  assert.equal(result.output["2"].inputs.value[1], 10);
});

test("missing editor/element still gets the pack serializer and preserves URLs", () => {
  const widget = { name: "text1", value: "see https://example.com/a", dynamicPrompts: true };
  const warnings = [];
  installTextWidgetSerializer(widget, null, processDynamicPrompt, {
    name: widget.name,
    onWarning: (error, context) => warnings.push({ error, context }),
  });
  assert.equal(widget.dynamicPrompts, false);
  assert.equal(typeof widget.serializeValue, "function");
  assert.equal("element" in widget, false);
  assert.equal(widget.serializeValue(), "see https://example.com/a");
  assert.equal(warnings.length, 0);
});

test("failed editor access falls back safely and reports the fallback", () => {
  const widget = { name: "text4", value: "https://example.com/raw", dynamicPrompts: true };
  const warnings = [];
  installTextWidgetSerializer(
    widget,
    () => {
      throw new Error("upgrade failed");
    },
    processDynamicPrompt,
    { name: widget.name, onWarning: (error, context) => warnings.push({ error, context }) }
  );
  assert.equal(widget.dynamicPrompts, false);
  assert.equal(widget.serializeValue(), "https://example.com/raw");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].context.expansionFailed, false);
});

test("deep nesting returns raw text with a visible warning instead of recursing", () => {
  const raw = "{".repeat(12);
  const widget = { name: "text2", value: raw, dynamicPrompts: true };
  const warnings = [];
  let expandCalls = 0;
  installTextWidgetSerializer(
    widget,
    null,
    (value) => {
      expandCalls++;
      return processDynamicPrompt(value);
    },
    {
      name: widget.name,
      maxNesting: 4,
      onWarning: (error, context) => warnings.push({ error, context }),
    }
  );
  assert.equal(widget.serializeValue(), raw);
  assert.equal(expandCalls, 0);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].context.expansionFailed, true);
  assert.match(warnings[0].error.message, /nesting/);
});

test("catchable recursion errors also return raw text and warn", () => {
  const widget = { name: "text3", value: "raw {text}", dynamicPrompts: true };
  const warnings = [];
  installTextWidgetSerializer(
    widget,
    null,
    () => {
      throw new RangeError("simulated recursion overflow");
    },
    { name: widget.name, onWarning: (error, context) => warnings.push({ error, context }) }
  );
  assert.equal(widget.serializeValue(), "raw {text}");
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].context.expansionFailed, true);
});
