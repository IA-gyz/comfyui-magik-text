# Anatomy lexicon

The prompt sorter is driven by data, not code. Defaults live in `web/prompt_sort_lexicon.js`;
your changes are a small separate **user layer** (`magik-text.anatomy-lexicon.v1` in localStorage,
a sibling key of the cards) that is merged on top, so updates to the defaults never overwrite your terms.

## Entries

```js
{ id: "atmos.location", section: "atmosphere_location", label: "Location",
  weight: "medium", scope: "piece", terms: ["forest", "cliff~"], patterns: [] }
```

| field | meaning |
|---|---|
| `section` | `scene` `persona` `atmosphere_location` `camera_style` `other` `avoid` |
| `label` | what the item is called in the UI ("Hair", "Lens", "Camera move") |
| `weight` | `strong` 3, `medium` 2, `weak` 0.6, or a number |
| `scope` | `piece`: the whole clause around the match becomes the item. `match`: only the matched text (tokens like `4K`, `16:9`) |
| `terms` | plain words/phrases, see below |
| `patterns` | raw regex strings, an escape hatch for things terms cannot say |
| `splitBefore` | a match also starts a new clause (used for action verbs and poses) |
| `enabled: false` | switch the entry off |

A clause is classified when its summed score reaches **2**. Each entry counts once per clause, so
one `medium` term is enough, but a `weak` term never is on its own (three distinct weak words
still stay below 2). A weak hint is accepted only right after an item with the same label.
When two entries tie, the **earlier one in the list wins the label**, so order matters.

## Term syntax

| write | matches |
|---|---|
| `close-up` | `close-up`, `close up`, `closeup` (a hyphen between letters is optional or a space) |
| `sound design` | `sound design`, `sound-design` |
| `walk~` | `walk walks walked walking` (also `move~` -> `moves moved moving`, `carry~` -> `carries`) |
| `bioluminescen*` | anything starting with that stem |
| `#mm`, `# fps`, `f/#` | `#` is a number: `35mm`, `24 fps`, `f/1.4` |
| anything else | literal, whole words only, case-insensitive |

## Lists and headers

`joiners` (where a clause may be split), `tail_preps`, `avoid_starts` ("no", "avoid", "negative prompt:"),
`determiners`, `stopwords`, `tail_stops`, `video_cues`, `image_cues`. A **header** such as `Camera:` or
`Audio:` states the section for the rest of that sentence.

## Editing in the node

Open `Anatomy` on a panel. On any sorted item, `⚑` shows **why** it got its label (the entry and
the matched word, with `✕` to stop that term matching) and lets you add the words you pick to an
entry. The **Lexicon** tab lists every entry: switch entries on or off, add or remove terms
(a removed shipped term is struck through and can be restored), create new entries, and
export or import your changes as JSON. Everything lands in the user layer below.

## Editing from code

```js
import { loadUserLayer, saveUserLayer, addTerm, removeTerm, compileWithUser, exportUserLayer, importUserLayer } from "./prompt_lexicon.js";
import { DEFAULT_LEXICON } from "./prompt_sort_lexicon.js";
import { sortPrompt } from "./prompt_sort.js";

let layer = loadUserLayer(localStorage);
layer = addTerm(layer, "persona.subject", "courier");      // extend a shipped entry
layer = removeTerm(layer, "atmos.location", "bay", DEFAULT_LEXICON);   // suppress a shipped term
saveUserLayer(localStorage, layer);   // returns ok/fail only; for conflict details use saveUserLayerResult(...)
const result = sortPrompt(text, compileWithUser(DEFAULT_LEXICON, layer));
```

`compileLexicon(...).errors` lists anything that was skipped (bad pattern, unknown section, ...);
a broken entry never stops the others from working.

## Tips

- Start with `terms`. Reach for `patterns` only when you need a number, an optional word, or a lookahead.
- A new action verb: add `tumble~` to `scene.action`. A new subject noun: add it to `persona.subject`.
- If a word keeps stealing clauses, remove it or move it to a `weak` entry rather than raising other weights.
- Verbs that double as nouns (`wave`, `bow`, `close`) are left out of the defaults on purpose.
