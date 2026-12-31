import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { stripCommentsWithMap, originalRange } from "../web/prompt_comments.js";

const here = dirname(fileURLToPath(import.meta.url));
// After the magik_text.js split, stripComments lives in the editor module and
// processDynamicPrompt in the panels module.
const editorSrc = readFileSync(join(here, "..", "web", "magik_text_editor.js"), "utf8");
const panelsSrc = readFileSync(join(here, "..", "web", "magik_text_panels.js"), "utf8");

function extractTopLevelFunction(source, where, name, nextMarker) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name} not found in ${where}`);
  const end = source.indexOf(nextMarker, start);
  assert.notEqual(end, -1, `end marker not found after ${name}`);
  // Trailing newline: chunks are concatenated below, and a chunk that ends in a
  // comment line would otherwise swallow the next chunk's first line.
  return source.slice(start, end) + "\n";
}

const code =
  extractTopLevelFunction(editorSrc, "web/magik_text_editor.js", "stripComments", "\nlet cardsMeta") +
  extractTopLevelFunction(panelsSrc, "web/magik_text_panels.js", "processDynamicPrompt", "\nfunction setPanelVisible") +
  "\nglobalThis.stripComments = stripComments;\nglobalThis.processDynamicPrompt = processDynamicPrompt;\n";

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const { stripComments, processDynamicPrompt } = sandbox;

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

// stripComments mirrors tests/test_comment_strip.py
check("line comment removed, newline kept", () => assert.equal(stripComments("a\n# note\nb"), "a\n\nb"));
check("indented line comment keeps indent", () => assert.equal(stripComments("a\n   # note\nb"), "a\n   \nb"));
check("mid-line hash kept", () => assert.equal(stripComments("color #ff0000"), "color #ff0000"));
check("inline block comment", () => assert.equal(stripComments("a /* note */ b"), "a  b"));
check("unterminated block comment runs to end", () => assert.equal(stripComments("a /* never closed"), "a "));
check("empty", () => assert.equal(stripComments(""), ""));
check("slash is not a comment", () => assert.equal(stripComments("see https://example.com/a"), "see https://example.com/a"));

// prompt_comments.js:stripCommentsWithMap must strip exactly like stripComments
// (the three synchronized implementations — see the comments in each file).
const parityInputs = [
  "a\n# note\nb",
  "a\n   # note\nb",
  "color #ff0000",
  "a /* note */ b",
  "a /* never closed",
  "",
  "see https://example.com/a",
  "/* lead */x\n# t\ny /* mid */ z",
  "a/* note */# color\nb",
  "/* note */# color\nb",
  "a\n/* one\ntwo */# color\nb",
  "a\r# note\rb",
];
check("stripCommentsWithMap text matches stripComments", () => {
  for (const s of parityInputs) {
    assert.equal(stripCommentsWithMap(s).text, stripComments(s), JSON.stringify(s));
  }
});
check("B14 comment boundaries preserve original line state", () => {
  const cases = [
    ["a/* note */# color\nb", "a# color\nb"],
    ["/* note */# color\nb", "# color\nb"],
    ["a\n/* one\ntwo */# color\nb", "a\n# color\nb"],
    ["a\r# note\rb", "a\r\rb"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(stripComments(input), expected, JSON.stringify(input));
    assert.equal(stripCommentsWithMap(input).text, expected, JSON.stringify(input));
  }
});
check("stripCommentsWithMap map points at kept characters", () => {
  const { text, map } = stripCommentsWithMap("a\n# note\nb");
  assert.equal(text, "a\n\nb");
  assert.deepEqual(map, [0, 1, 8, 9]);
});
check("originalRange maps a stripped span back to the original", () => {
  // stripped [0,3) = "a\n\n" -> original [0,9) = "a\n# note\n" (comment included)
  const { map } = stripCommentsWithMap("a\n# note\nb");
  assert.deepEqual(originalRange(map, 0, 3), [0, 9]);
});
check("originalRange on empty input", () => {
  const { map } = stripCommentsWithMap("");
  assert.deepEqual(originalRange(map, 0, 1), [0, 0]);
});

// processDynamicPrompt
check("choice block picks an option", () => assert.ok(["a", "b"].includes(processDynamicPrompt("{a|b}")), "bad choice"));
check("nested choice block", () => assert.ok(["a", "b", "c"].includes(processDynamicPrompt("{a|{b|c}}")), "bad nested choice"));
check("escaped brace is literal", () => assert.equal(processDynamicPrompt("\\{not a choice}"), "{not a choice}"));
check("trailing backslash stays a backslash", () => assert.equal(processDynamicPrompt("photo\\"), "photo\\"));
check("block comment stripped before expansion", () => assert.equal(processDynamicPrompt("a /* gone */ b"), "a  b"));
check("url is not truncated", () => {
  const out = processDynamicPrompt("see https://example.com/a {x|y}");
  assert.ok(out.startsWith("see https://example.com/a "), out);
  assert.ok(["x", "y"].includes(out.slice(-1)), out);
});
check("line-start // comment stripped, newline kept", () => {
  const out = processDynamicPrompt("a\n// gone\nb {x|y}");
  assert.ok(out.startsWith("a\n\nb "), out);
});
check("mid-line // is kept", () => assert.equal(processDynamicPrompt("see https://example.com"), "see https://example.com"));

// B1: a choice the backend would comment out entirely is dropped from the choice set
// (picking it used to send an empty prompt ~50% of the time).
const sampleSet = (tpl, n) => {
  const seen = new Set();
  for (let k = 0; k < n; k++) seen.add(processDynamicPrompt(tpl));
  return [...seen].sort();
};
check("all-commented choice dropped (B1)", () => {
  for (let k = 0; k < 200; k++) assert.equal(processDynamicPrompt("{a|# note}"), "a");
});
check("leading all-commented choice dropped (B1)", () => {
  for (let k = 0; k < 200; k++) assert.equal(processDynamicPrompt("{# note|x}"), "x");
});
check("all-commented block resolves to empty string", () => {
  assert.equal(processDynamicPrompt("{# note}"), "");
});
check("option with an embedded comment line stays a valid choice", () => {
  const seen = sampleSet("{a|\n# note\nb}", 200);
  assert.ok(seen.includes("a"), JSON.stringify(seen));
  const commented = seen.filter((s) => s !== "a");
  assert.ok(commented.length <= 1, JSON.stringify(seen));
  for (const s of commented) assert.ok(s.includes("b"), JSON.stringify(s));
});
check("mid-line # option kept verbatim (backend keeps it too)", () => {
  const seen = sampleSet("{a|b# note}", 200);
  assert.deepEqual(seen, ["a", "b# note"]);
});
check("commented line inside a multi-line option is removed", () => {
  const seen = sampleSet("{a|b\n# note\nc}", 200);
  assert.deepEqual(seen, ["a", "b\n\nc"]);
});
check("genuine empty option kept for core parity", () => {
  const seen = sampleSet("{a|}", 400);
  assert.deepEqual(seen, ["", "a"]);
});

const withRandom = (value, fn) => {
  const original = vm.runInContext("Math.random", sandbox);
  sandbox.__originalRandom = original;
  vm.runInContext(`Math.random = () => ${value}`, sandbox);
  try {
    fn();
  } finally {
    vm.runInContext("Math.random = __originalRandom", sandbox);
    delete sandbox.__originalRandom;
  }
};

check("nested comment-only choices are dropped recursively (B1)", () => {
  withRandom(0.999999, () => {
    for (const tpl of ["{a|{# note}}", "{a|{{# note}}}", "{a|// note}", "{a|/* note */}"]) {
      assert.equal(processDynamicPrompt(tpl), "a", tpl);
    }
  });
});
check("a live nested branch keeps its outer option", () => {
  const seen = sampleSet("{a|{b|# note}}", 200);
  assert.deepEqual(seen, ["a", "b"]);
});
check("genuine empty nested options remain supported", () => {
  const seen = sampleSet("{a|{b|}}", 400);
  assert.deepEqual(seen, ["", "a", "b"]);
});
check("pathological choice nesting fails with a bounded error", () => {
  const deep = "{a|".repeat(100) + "x" + "}".repeat(100);
  assert.throws(() => processDynamicPrompt(deep), /nesting|work limit/);
});

check("a commented # line cannot open, close, split or unterminate anything", () => {
  const cases = {
    "# see /*\ncat, dog": ["cat, dog"],
    "# maybe {red\nblue sky} day": ["blue sky} day"],
    "# a } b\n{x|y}": ["x", "y"],
    "{\n# was |old\nnew\n}": ["new"],
    "/* note */ # kept": ["# kept"],
    "a /*\n*/# kept": ["a # kept"],
    "// note /*\nkept": ["kept"],
    "{a|// note /*\n}": ["a"],
  };
  for (const [input, allowed] of Object.entries(cases)) {
    for (let k = 0; k < 100; k++) {
      const out = stripComments(processDynamicPrompt(input)).trim();
      assert.ok(allowed.includes(out), `${JSON.stringify(input)} -> ${JSON.stringify(out)}`);
    }
  }
});

check("removing a comment cannot create a new one", () => {
  for (const input of ["*//*\t/*/*/*", "*//**/*/ a", "a //* x */* b"]) {
    assert.equal(stripComments(processDynamicPrompt(input)), stripComments(input), JSON.stringify(input));
  }
});

console.log(`\n${passed} tests passed`);
