import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  emptyUserLayer,
  importUserLayer,
  loadUserLayerState,
  saveUserLayer,
  saveUserLayerResult,
  LEXICON_EVENT,
  LEXICON_KEY,
  LEXICON_REVISION_KEY,
} from "../web/prompt_lexicon.js";
import { createAnatomyWidget, UI_KEY } from "../web/prompt_anatomy_ui.js";

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

function storageFor(map, failKeys = []) {
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (failKeys.includes(key)) throw new Error("quota exceeded");
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function layerWith(label) {
  const layer = emptyUserLayer();
  layer.entries.push({
    id: `user.${label.toLowerCase()}`,
    section: "persona",
    label,
    weight: "medium",
    scope: "piece",
    terms: [label.toLowerCase()],
    patterns: [],
  });
  return layer;
}

function anatomyFor(storage, source = "a cat") {
  const dom = new JSDOM("<body></body>", { url: "https://example.test" });
  const api = createAnatomyWidget({
    document: dom.window.document,
    storage,
    getSource: () => source,
    title: "test",
    setInterval: () => 1,
    clearInterval: () => {},
    clipboard: async () => {},
  });
  api.open();
  return { dom, api };
}

function findButton(api, text) {
  const button = [...api.root.querySelectorAll("button")].find((b) => b.textContent === text || b.textContent.includes(text));
  assert.ok(button, `button not found: ${text}`);
  return button;
}

function resetLexicon(api) {
  findButton(api, "Reset mine").click();
  findButton(api, "Click again to reset").click();
}

function closeAnatomy(dom, api) {
  api.close();
  dom.window.close();
}

check("failed lexicon writes return false and preserve the last raw value", () => {
  const raw = JSON.stringify(layerWith("Keep"));
  const map = new Map([[LEXICON_KEY, raw]]);
  const storage = storageFor(map, [LEXICON_KEY, LEXICON_REVISION_KEY]);
  const state = loadUserLayerState(storage);
  assert.equal(state.valid, true);
  assert.equal(saveUserLayer(storage, emptyUserLayer(), state), false);
  assert.equal(map.get(LEXICON_KEY), raw);
  const result = saveUserLayerResult(storage, emptyUserLayer(), state);
  assert.equal(result.ok, false);
  assert.match(result.error, /quota exceeded/);
  assert.equal(map.get(LEXICON_KEY), raw);
});

check("corrupt lexicon JSON is preserved and locked until explicit valid reset", () => {
  const map = new Map([[LEXICON_KEY, "not json"]]);
  const storage = storageFor(map);
  const state = loadUserLayerState(storage);
  assert.equal(state.valid, false);
  assert.ok(state.problems.some((p) => p.includes("invalid JSON")));
  assert.equal(saveUserLayer(storage, emptyUserLayer(), state), false);
  assert.equal(map.get(LEXICON_KEY), "not json");
  const reset = saveUserLayerResult(storage, emptyUserLayer(), state, { force: true });
  assert.equal(reset.ok, true);
  assert.deepEqual(JSON.parse(map.get(LEXICON_KEY)), emptyUserLayer());
});

check("sanitize problems are reported and block automatic overwrite", () => {
  const raw = JSON.stringify({
    version: 1,
    entries: [{ id: "bad", section: "persona", label: "", weight: "medium", terms: [] }],
  });
  const map = new Map([[LEXICON_KEY, raw]]);
  const storage = storageFor(map);
  const state = loadUserLayerState(storage);
  assert.equal(state.valid, false);
  assert.ok(state.problems.some((p) => p.includes("label")));
  assert.equal(saveUserLayer(storage, emptyUserLayer(), state), false);
  assert.equal(map.get(LEXICON_KEY), raw);
  assert.equal(importUserLayer(raw).ok, false);
});

check("stale lexicon tabs cannot overwrite a newer whole-object snapshot", () => {
  const map = new Map();
  const storageA = storageFor(map);
  const storageB = storageFor(map);
  const stateA = loadUserLayerState(storageA);
  const stateB = loadUserLayerState(storageB);
  assert.equal(saveUserLayerResult(storageA, layerWith("A"), stateA).ok, true);
  const staleB = saveUserLayerResult(storageB, layerWith("B"), stateB);
  assert.equal(staleB.ok, false);
  assert.equal(staleB.conflict, true);
  assert.equal(JSON.parse(map.get(LEXICON_KEY)).entries[0].label, "A");

  const reloadedB = loadUserLayerState(storageB);
  assert.equal(saveUserLayerResult(storageB, layerWith("B"), reloadedB).ok, true);
  assert.equal(JSON.parse(map.get(LEXICON_KEY)).entries[0].label, "B");
  const staleA = saveUserLayerResult(storageA, layerWith("A2"), stateA);
  assert.equal(staleA.ok, false);
  assert.equal(staleA.conflict, true);
  assert.equal(JSON.parse(map.get(LEXICON_KEY)).entries[0].label, "B");
});

check("Anatomy failed reset rolls back, shows an error, and emits no success", () => {
  const raw = JSON.stringify(layerWith("Keep"));
  const map = new Map([[LEXICON_KEY, raw]]);
  const storage = storageFor(map, [LEXICON_KEY, LEXICON_REVISION_KEY]);
  const { dom, api } = anatomyFor(storage);
  let successes = 0;
  dom.window.addEventListener(LEXICON_EVENT, () => successes++);
  try {
    api.setTab("lexicon");
    resetLexicon(api);
    assert.match(api.state().status, /Save failed/);
    assert.match(api.state().storageError, /quota exceeded/);
    assert.match(api.root.textContent, /quota exceeded/);
    assert.equal(successes, 0);
    assert.equal(map.get(LEXICON_KEY), raw);
    assert.equal(api.layer().entries[0].id, "user.keep");
  } finally {
    closeAnatomy(dom, api);
  }
});

check("Anatomy surfaces parse and sanitize errors without rewriting raw data", () => {
  for (const [raw, expected] of [["not json", /invalid JSON/], [JSON.stringify({ entries: [{ id: "bad" }] }), /entry skipped/]]) {
    const map = new Map([[LEXICON_KEY, raw]]);
    const storage = storageFor(map);
    const { dom, api } = anatomyFor(storage, "");
    try {
      assert.match(api.state().storageError, expected);
      assert.match(api.root.textContent, expected);
      api.close();
      assert.equal(map.get(LEXICON_KEY), raw);
    } finally {
      if (api.root.isConnected) api.close();
      dom.window.close();
    }
  }
});

check("invalid Anatomy import is not applied; valid explicit reset emits one success", () => {
  const raw = JSON.stringify(layerWith("Keep"));
  const map = new Map([[LEXICON_KEY, raw]]);
  const storage = storageFor(map);
  const { dom, api } = anatomyFor(storage);
  let successes = 0;
  dom.window.addEventListener(LEXICON_EVENT, () => successes++);
  try {
    api.setTab("lexicon");
    findButton(api, "Import").click();
    const textarea = api.root.querySelector('textarea[aria-label="Lexicon JSON"]');
    textarea.value = "not json";
    textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    findButton(api, "Apply").click();
    assert.equal(map.get(LEXICON_KEY), raw);
    assert.match(api.root.textContent, /Import not applied/);
    assert.equal(successes, 0);
    resetLexicon(api);
    assert.equal(successes, 1);
    assert.deepEqual(JSON.parse(map.get(LEXICON_KEY)), emptyUserLayer());
  } finally {
    closeAnatomy(dom, api);
  }
});

check("Anatomy geometry rejects a stale whole-object write", () => {
  const map = new Map();
  const a = anatomyFor(storageFor(map));
  const b = anatomyFor(storageFor(map));
  try {
    a.api.setTab("lexicon");
    const newer = map.get(UI_KEY);
    assert.equal(JSON.parse(newer).tab, "lexicon");
    b.api.setTab("sorted");
    assert.equal(map.get(UI_KEY), newer);
    assert.equal(b.api.state().uiStorage.conflict, true);
    assert.match(b.api.state().uiStorageError, /stale layout/);
  } finally {
    closeAnatomy(a.dom, a.api);
    closeAnatomy(b.dom, b.api);
  }
});

check("Anatomy failed entry creation preserves the draft", () => {
  const map = new Map();
  const storage = storageFor(map, [LEXICON_KEY, LEXICON_REVISION_KEY]);
  const { dom, api } = anatomyFor(storage);
  let successes = 0;
  dom.window.addEventListener(LEXICON_EVENT, () => successes++);
  try {
    api.setTab("lexicon");
    const label = api.root.querySelector('input[aria-label="Label"]');
    const terms = api.root.querySelector('textarea[aria-label="Terms"]');
    assert.ok(label && terms);
    label.value = "My cat";
    label.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    terms.value = "cat";
    terms.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    findButton(api, "Create entry").click();
    assert.match(api.state().status, /Save failed/);
    assert.equal(successes, 0);
    assert.equal(api.root.querySelector('input[aria-label="Label"]').value, "My cat");
    assert.equal(api.root.querySelector('textarea[aria-label="Terms"]').value, "cat");
    assert.equal(map.has(LEXICON_KEY), false);
  } finally {
    closeAnatomy(dom, api);
  }
});

check("Anatomy export preserves corrupt raw data instead of a lossy backup", () => {
  const valid = layerWith("Keep").entries[0];
  const raw = JSON.stringify({
    version: 1,
    entries: [valid, { id: "bad", section: "persona", label: "", weight: "medium", terms: [] }],
  });
  const map = new Map([[LEXICON_KEY, raw]]);
  const { dom, api } = anatomyFor(storageFor(map), "");
  try {
    api.setTab("lexicon");
    findButton(api, "Export").click();
    const exported = api.root.querySelector('textarea[aria-label="Lexicon JSON"]').value;
    assert.equal(exported, raw);
    assert.match(api.root.textContent, /Raw stored value/);
    assert.equal(importUserLayer(exported).ok, false);
  } finally {
    closeAnatomy(dom, api);
  }
});

console.log(`\n${passed} storage tests passed`);
