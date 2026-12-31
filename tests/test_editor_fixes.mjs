import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { stripCommentsWithMap } from "../web/prompt_comments.js";

const here = dirname(fileURLToPath(import.meta.url));
const editorPath = join(here, "..", "web", "magik_text_editor.js");
const editorSource = readFileSync(editorPath, "utf8");
const executableEditorSource = editorSource
  .replace(/^import .*;\r?\n/gm, "")
  .replace(/^export \{[^}]*\};\r?\n?/m, "");

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

function storageFor(map, failKeys = []) {
  return {
    // Browser localStorage exposes length/key() too; pruneOrphanPrefKeys enumerates.
    get length() {
      return map.size;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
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

function editorFor(map, failKeys = []) {
  const dom = new JSDOM("<body></body>", { url: "https://example.test" });
  const storage = storageFor(map, failKeys);
  const sandbox = {
    console,
    window: dom.window,
    document: dom.window.document,
    localStorage: storage,
    CustomEvent: dom.window.CustomEvent,
    app: { canvas: { ds: { scale: 1 } } },
    openAnatomyWidget: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(
    executableEditorSource +
      `\nglobalThis.__editorTest = {
        MagikTextEditor, makeUiScaleController, stripComments, highlight, saveCards,
        reloadCardsFromStorage, readCardsSnapshot, pruneOrphanPrefKeys,
        getCards: () => cards, getCardsMeta: () => cardsMeta, getCardsNotice: () => cardsNotice,
        CARDS_KEY, CARDS_REVISION_KEY, CARDS_EVENT, CARDS_RELOAD_EVENT, CARDS_ERROR_EVENT,
      };`,
    sandbox,
    { filename: editorPath },
  );
  return { dom, api: sandbox.__editorTest, storage };
}

function newEditor(harness) {
  const editor = new harness.api.MagikTextEditor("test");
  harness.dom.window.document.body.appendChild(editor.root);
  return editor;
}

function fire(target, type, properties = {}) {
  const win = target.defaultView || target.ownerDocument?.defaultView || target;
  const event = new win.Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(properties)) Object.defineProperty(event, key, { value, configurable: true });
  target.dispatchEvent(event);
}

function badgeHarness(harness, capture = false) {
  const editor = newEditor(harness);
  const doc = harness.dom.window.document;
  const linkBox = doc.createElement("div");
  const destination = doc.createElement("div");
  destination.className = "magik-text-editor";
  doc.body.append(linkBox, destination);
  const calls = { add: [], remove: [] };
  editor.linkBox = linkBox;
  editor.linkIndex = 0;
  editor.linkApi = {
    getLinks: () => [[0, 1]],
    addLink: (a, b) => calls.add.push([a, b]),
    removeLink: (a, b) => calls.remove.push([a, b]),
    resolveRoot: (root) => (root === destination ? 2 : -1),
  };
  doc.elementFromPoint = () => destination;
  editor.renderLinkBadges();
  const badges = [...linkBox.querySelectorAll(".magik-link-badge")];
  const self = badges.find((b) => b.textContent === "1");
  const linked = badges.find((b) => b.textContent === "2");
  assert.ok(self && linked);
  for (const badge of badges) {
    if (capture) {
      let captured = null;
      badge.setPointerCapture = (id) => (captured = id);
      badge.hasPointerCapture = (id) => captured === id;
      badge.releasePointerCapture = (id) => {
        if (captured === id) captured = null;
      };
    } else {
      badge.setPointerCapture = () => {
        throw new Error("capture unavailable");
      };
    }
  }
  return { editor, self, linked, destination, calls };
}

check("failed card writes retain good state and show a visible error without success", () => {
  const key = "magik-text.cards.v1";
  const map = new Map([[key, "[]"]]);
  const harness = editorFor(map, [key, `${key}.revision`]);
  const editor = newEditor(harness);
  let successes = 0;
  harness.dom.window.addEventListener(harness.api.CARDS_EVENT, () => successes++);
  try {
    assert.equal(harness.api.saveCards([{ name: "new", text: "text" }]), false);
    assert.equal(successes, 0);
    assert.equal(harness.api.getCards().length, 0);
    assert.equal(map.get(key), "[]");
    assert.match(editor.storageError.textContent, /quota exceeded/);
    assert.notEqual(editor.storageError.style.display, "none");
    assert.equal(editor.storageError.getAttribute("role"), "alert");
  } finally {
    harness.dom.window.close();
  }
});

check("corrupt cards are preserved until an explicit valid reset", () => {
  const key = "magik-text.cards.v1";
  const map = new Map([[key, "not json"]]);
  const harness = editorFor(map);
  let successes = 0;
  harness.dom.window.addEventListener(harness.api.CARDS_EVENT, () => successes++);
  try {
    assert.equal(harness.api.getCardsMeta().valid, false);
    assert.equal(harness.api.saveCards([{ name: "new", text: "text" }]), false);
    assert.equal(map.get(key), "not json");
    assert.equal(successes, 0);
    assert.equal(harness.api.saveCards([], { force: true }), true);
    assert.equal(map.get(key), "[]");
    assert.equal(successes, 1);
  } finally {
    harness.dom.window.close();
  }
});

check("stale card tabs cannot overwrite a newer snapshot", () => {
  const key = "magik-text.cards.v1";
  const map = new Map();
  const a = editorFor(map);
  const b = editorFor(map);
  let aSuccesses = 0;
  let bSuccesses = 0;
  a.dom.window.addEventListener(a.api.CARDS_EVENT, () => aSuccesses++);
  b.dom.window.addEventListener(b.api.CARDS_EVENT, () => bSuccesses++);
  try {
    assert.equal(a.api.saveCards([{ name: "A", text: "a" }]), true);
    const afterA = map.get(key);
    assert.equal(b.api.saveCards([{ name: "B", text: "b" }]), false);
    assert.equal(map.get(key), afterA);
    assert.equal(bSuccesses, 0);
    b.api.reloadCardsFromStorage();
    assert.equal(b.api.saveCards([{ name: "B", text: "b" }]), true);
    const afterB = map.get(key);
    assert.equal(a.api.saveCards([{ name: "A2", text: "a2" }]), false);
    assert.equal(map.get(key), afterB);
    assert.equal(aSuccesses, 1);
    assert.equal(bSuccesses, 1);
  } finally {
    a.dom.window.close();
    b.dom.window.close();
  }
});

check("only the initiating pointer can complete a badge click", () => {
  const harness = editorFor(new Map());
  const { editor, linked, destination, calls } = badgeHarness(harness);
  try {
    fire(linked, "pointerdown", { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fire(destination, "pointerup", { pointerId: 2, clientX: 20, clientY: 20 });
    assert.deepEqual(calls.remove, []);
    assert.deepEqual(calls.add, []);
    assert.ok(editor.activeBadgeDrag);
    fire(linked, "pointerup", { pointerId: 1, clientX: 0, clientY: 0 });
    assert.deepEqual(calls.remove, [[0, 1]]);
    assert.deepEqual(calls.add, []);
    assert.equal(editor.activeBadgeDrag, null);
  } finally {
    harness.dom.window.close();
  }
});

check("pointercancel, lost capture, and window blur clean up without actions", () => {
  const harness = editorFor(new Map());
  const { editor, self, destination, calls } = badgeHarness(harness, true);
  try {
    fire(self, "pointerdown", { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fire(self, "pointercancel", { pointerId: 1 });
    assert.equal(editor.activeBadgeDrag, null);
    fire(destination, "pointerup", { pointerId: 1, clientX: 20, clientY: 20 });
    assert.deepEqual(calls.add, []);

    fire(self, "pointerdown", { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fire(self, "lostpointercapture", { pointerId: 1 });
    assert.equal(editor.activeBadgeDrag, null);
    fire(destination, "pointerup", { pointerId: 1, clientX: 20, clientY: 20 });
    assert.deepEqual(calls.add, []);

    fire(self, "pointerdown", { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fire(harness.dom.window, "blur");
    assert.equal(editor.activeBadgeDrag, null);
    fire(destination, "pointerup", { pointerId: 1, clientX: 20, clientY: 20 });
    assert.deepEqual(calls.add, []);
    assert.deepEqual(calls.remove, []);
  } finally {
    harness.dom.window.close();
  }
});

check("document-level fallback move tracking turns an outside release into a drag", () => {
  const harness = editorFor(new Map());
  const { self, destination, calls } = badgeHarness(harness, false);
  try {
    fire(self, "pointerdown", { button: 0, pointerId: 7, clientX: 0, clientY: 0 });
    fire(destination, "pointermove", { pointerId: 7, clientX: 20, clientY: 20 });
    fire(destination, "pointerup", { pointerId: 7, clientX: 20, clientY: 20 });
    assert.deepEqual(calls.add, [[0, 2]]);
    assert.deepEqual(calls.remove, []);
  } finally {
    harness.dom.window.close();
  }
});

check("a far release that never delivered a move cancels instead of adding", () => {
  // NF-A (2026-12-31): a slip-click must not create a concat link.
  const harness = editorFor(new Map());
  const { editor, linked, destination, calls } = badgeHarness(harness);
  try {
    fire(linked, "pointerdown", { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fire(destination, "pointerup", { pointerId: 1, clientX: 5, clientY: 5 });
    assert.deepEqual(calls.add, []);
    assert.deepEqual(calls.remove, []);
    assert.equal(editor.activeBadgeDrag, null);
  } finally {
    harness.dom.window.close();
  }
});

check("resize drag is owned by one pointer and cancel rolls the height back", () => {
  // NF-B (2026-12-31): the resize handle mirrors the badge pointer rules.
  const harness = editorFor(new Map());
  const editor = newEditor(harness);
  try {
    const start = editor.height;
    fire(editor.handle, "pointerdown", { button: 0, pointerId: 1, clientY: 0 });
    fire(editor.handle, "pointermove", { pointerId: 2, clientY: 100 });
    assert.equal(editor.height, start, "second pointer must not resize");
    fire(editor.handle, "pointermove", { pointerId: 1, clientY: 100 });
    assert.ok(editor.height > start, "owner pointer resizes");
    fire(editor.handle, "pointerup", { pointerId: 2, clientY: 150 });
    assert.ok(editor.activeResizeDrag, "second pointer cannot end the drag");
    fire(editor.handle, "pointercancel", { pointerId: 1 });
    assert.equal(editor.activeResizeDrag, null);
    assert.equal(editor.height, start, "cancel rolls the height back");
  } finally {
    harness.dom.window.close();
  }
});

check("orphan preference keys are pruned and live ids are kept", () => {
  // NF-C (2026-12-31): a recycled node id must not inherit a dead node's styles.
  const map = new Map([
    ["magik-text.font.7.text", "37"],
    ["magik-text.height.7.text", "500"],
    ["magik-text.font.9.text", "20"],
    ["magik-text.cards.v1", "[]"],
  ]);
  const harness = editorFor(map);
  try {
    harness.api.pruneOrphanPrefKeys(new Set(["9"]));
    assert.ok(!map.has("magik-text.font.7.text"), "dead id pruned");
    assert.ok(!map.has("magik-text.height.7.text"), "all panel keys pruned");
    assert.ok(map.has("magik-text.font.9.text"), "live id kept");
    assert.ok(map.has("magik-text.cards.v1"), "unrelated keys untouched");
  } finally {
    harness.dom.window.close();
  }
});

check("a storage event reloads cards written by another tab", () => {
  // PST-2 (2026-12-31): exercise the listener, not a manual reload() call.
  const map = new Map();
  const harness = editorFor(map);
  newEditor(harness); // the storage listener is registered by the editor
  try {
    map.set(harness.api.CARDS_KEY, JSON.stringify([{ name: "b1", text: "from tab B" }]));
    const event = new harness.dom.window.Event("storage", { bubbles: false });
    Object.defineProperty(event, "key", { value: harness.api.CARDS_KEY });
    harness.dom.window.dispatchEvent(event);
    const cards = harness.api.getCards();
    assert.equal(cards.length, 1);
    assert.equal(cards[0].text, "from tab B");
  } finally {
    harness.dom.window.close();
  }
});

check("B14 comment composition preserves original line state and CR/LF", () => {
  const harness = editorFor(new Map());
  const strip = harness.api.stripComments;
  const cases = [
    ["/* x */# note\nb", "# note\nb"],
    ["a\n/* x\ny */# note\nb", "a\n# note\nb"],
    ["a\r# note\rb", "a\r\rb"],
    ["a\r\n# note\r\nb", "a\r\n\r\nb"],
    ["a/*/b", "a"],
  ];
  try {
    for (const [input, expected] of cases) {
      assert.equal(strip(input), expected, JSON.stringify(input));
      const mapped = stripCommentsWithMap(input);
      assert.equal(mapped.text, expected, JSON.stringify(input));
      assert.equal(mapped.map.length, mapped.text.length);
      mapped.map.forEach((originalIndex, index) => assert.equal(input[originalIndex], mapped.text[index]));
    }
  } finally {
    harness.dom.window.close();
  }
});

check("B14 syntax highlighting follows CR/LF and original line state", () => {
  const harness = editorFor(new Map());
  const cr = String.fromCharCode(13);
  const lf = String.fromCharCode(10);
  try {
    const highlight = harness.api.highlight;
    assert.equal(
      highlight(`a${cr}# note${cr}b`),
      `a${cr}<span class="magik-c"># note</span>${cr}b${lf}`
    );
    assert.equal(
      highlight(`a/* note */# color${lf}b`),
      `a<span class="magik-c">/* note */</span># color${lf}b${lf}`
    );
    assert.equal(
      highlight(`/* note */# color${lf}b`),
      `<span class="magik-c">/* note */</span># color${lf}b${lf}`
    );
    assert.equal(
      highlight(`a${lf}/* one${lf}two */# color${lf}b`),
      `a${lf}<span class="magik-c">/* one${lf}two */</span># color${lf}b${lf}`
    );
  } finally {
    harness.dom.window.close();
  }
});

check("UI-scale release keeps the exact computeSize height refit", () => {
  const harness = editorFor(new Map());
  const node = {
    properties: {},
    size: [500, 900],
    computeSize: () => [300, 444],
    setSize(value) {
      this.size = value;
    },
    setDirtyCanvas() {},
    graph: { change() {} },
  };
  const editor = { applyUiScale() {} };
  try {
    harness.api.makeUiScaleController(node, () => [editor]);
    editor.onUiScaleStep(2);
    assert.deepEqual(Array.from(node.size), [500, 444]);
    assert.equal(node.properties["magik-ui-scale"], 1);
  } finally {
    harness.dom.window.close();
  }
});

check("card edit rollback uses the latest saved value", () => {
  const key = "magik-text.cards.v1";
  const map = new Map([[key, JSON.stringify([{ name: "initial", text: "initial text" }])]]);
  const failKeys = [];
  const harness = editorFor(map, failKeys);
  const editor = newEditor(harness);
  try {
    editor.togglePanel();
    const name = editor.panel.querySelector(".magik-panel-name");
    const text = editor.panel.querySelector(".magik-panel-text");
    name.value = "second";
    fire(name, "input");
    text.value = "second text";
    fire(text, "input");
    assert.equal(JSON.parse(map.get(key))[0].name, "second");
    assert.equal(JSON.parse(map.get(key))[0].text, "second text");

    failKeys.push(key, `${key}.revision`);
    name.value = "third";
    fire(name, "input");
    assert.equal(name.value, "second");
    text.value = "third text";
    fire(text, "input");
    assert.equal(text.value, "second text");
    assert.equal(JSON.parse(map.get(key))[0].name, "second");
    assert.equal(JSON.parse(map.get(key))[0].text, "second text");
  } finally {
    harness.dom.window.close();
  }
});

check("card add draft survives reload and conflict rerenders", () => {
  const key = "magik-text.cards.v1";
  const map = new Map([[key, "[]"]]);
  const harness = editorFor(map);
  const editor = newEditor(harness);
  const storageEvent = (value) => {
    const event = new harness.dom.window.Event("storage");
    Object.defineProperty(event, "key", { value });
    harness.dom.window.dispatchEvent(event);
  };
  try {
    editor.togglePanel();
    let name = editor.panel.querySelector(".magik-panel-new .magik-panel-name");
    let text = editor.panel.querySelector(".magik-panel-new .magik-panel-text");
    name.value = "draft";
    fire(name, "input");
    text.value = "draft text";
    fire(text, "input");

    map.set(key, JSON.stringify([{ name: "other", text: "other" }]));
    map.set(`${key}.revision`, "other-revision");
    storageEvent(key);
    name = editor.panel.querySelector(".magik-panel-new .magik-panel-name");
    text = editor.panel.querySelector(".magik-panel-new .magik-panel-text");
    assert.equal(name.value, "draft");
    assert.equal(text.value, "draft text");

    map.set(key, JSON.stringify([{ name: "newer", text: "newer" }]));
    map.set(`${key}.revision`, "newer-revision");
    const add = [...editor.panel.querySelectorAll("button")].find((button) => button.textContent === "Add");
    assert.ok(add);
    add.click();
    name = editor.panel.querySelector(".magik-panel-new .magik-panel-name");
    text = editor.panel.querySelector(".magik-panel-new .magik-panel-text");
    assert.equal(name.value, "draft");
    assert.equal(text.value, "draft text");
    assert.equal(JSON.parse(map.get(key))[0].name, "newer");
  } finally {
    harness.dom.window.close();
  }
});

console.log(`\n${passed} editor regression tests passed`);
