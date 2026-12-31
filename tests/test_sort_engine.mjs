// Behavior smoke tests for the Anatomy sort engine (prompt_sort.js +
// prompt_segment.js through it). Closes the T1' gap from the 2026-12-31 audit:
// these modules previously had zero behavioral coverage.
import assert from "node:assert/strict";
import { sortPrompt, detectPromptType } from "../web/prompt_sort.js";
import { segment, protectedRanges } from "../web/prompt_segment.js";

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

check("sortPrompt classifies a typical image prompt", () => {
  const r = sortPrompt("a woman, 85mm portrait photo, foggy moody atmosphere");
  assert.equal(r.prompt_type, "image");
  const texts = (section) => r.sections[section].map((e) => e.text);
  assert.deepEqual(texts("persona"), ["a woman"]);
  assert.deepEqual(texts("camera_style"), ["85mm portrait photo"]);
  assert.deepEqual(texts("atmosphere_location"), ["foggy moody atmosphere"]);
  assert.equal(r.unsorted.length, 0);
});

check("sortPrompt keeps every source span exactly", () => {
  const src = "golden hour lighting, a cat sleeping, no text, no watermark";
  const r = sortPrompt(src);
  const all = Object.values(r.sections).flat().concat(r.unsorted).filter((e) => e.text);
  assert.ok(all.length >= 3);
  for (const entry of all) {
    assert.equal(src.slice(entry.start, entry.end), entry.text, `span mismatch for ${entry.text}`);
  }
  assert.ok(r.sections.avoid.length >= 2, "the avoid list is recognised");
});

check("empty and non-string input sort to nothing", () => {
  for (const value of ["", null, undefined, 42, {}]) {
    const r = sortPrompt(value);
    assert.equal(r.prompt_type, "unclear");
    assert.equal(r.unsorted.length, 0);
    for (const items of Object.values(r.sections)) assert.deepEqual(items, []);
  }
});

check("detectPromptType separates video and image cues", () => {
  assert.equal(detectPromptType("10 seconds, 24 fps, a pan shot"), "video");
  assert.equal(detectPromptType("85mm photo, 512x768"), "image");
  assert.equal(detectPromptType("a cat"), "unclear");
});

check("segment splits on commas outside quotes and brackets", () => {
  const texts = segment('a cat, "sitting, still", (close up, 85mm)').map((s) => s.text);
  assert.deepEqual(texts, ["a cat", '"sitting, still"', "(close up, 85mm)"]);
});

check("protectedRanges finds quote and bracket pairs", () => {
  const src = 'a "quoted, pair" and (nested, one)';
  const ranges = protectedRanges(src);
  assert.equal(ranges.length, 2);
  for (const [start, end] of ranges) {
    assert.ok('"('.includes(src[start]), `range starts at a delimiter: ${src.slice(start, end)}`);
    assert.ok('")'.includes(src[end - 1]), `range ends at a delimiter: ${src.slice(start, end)}`);
  }
});

console.log(`\n${passed} sort engine tests passed`);
