# ComfyUI Magik Text

Custom nodes for multiline prompt text in ComfyUI, with a rich JS text editor
and support for comments inside prompts.

## Nodes

- **Magik Text** (`Magik.Text`) — a multiline text box with a dynamic number of
  panels. Every panel is a full text editor (with cards, comments and
  highlighting) and has its own output. The node has a menu row at the very top
  (above the first panel) holding the global UI-size slider, the panel count,
  the `fit all` auto-fit button and the ＋ add-panel button (the node's
  right-click menu can also add/remove panels); each new panel adds one output,
  up to 10. Each panel has a prominent title row of
  its own just under its toolbar, with `Fit Panel` and `Fit Text` buttons on the
  right: `Fit Panel` auto-sizes the panel's height to its text, `Fit Text`
  adjusts the panel's font size so the text fits the panel height without
  scrolling. `Anatomy` opens the prompt sorter for that panel (see
  [Anatomy](#anatomy-prompt-sorter)). Each panel has its own ✕ close button; closing a panel
  removes it and its output (values of the panels above shift up). A panel
  cannot be closed while its own output, or the output of any later panel (which would shift up), is connected. Each panel also has a ⧉ duplicate
  button; duplicating adds a copy of the panel (text, wildcards, collapsed state,
  title and font size) as a new panel after the last one, up to 10 panels. Each panel also has
  a colored badge button labeled with the panel's index (1, 2, …): press and drag
  from one panel's badge onto another panel to concatenate them — the node gains a
  new output, placed right after the last panel's output, labeled with the joined
  panel names (e.g. `bob + alice`) whose value is
  the two panels' texts joined with a
  single space, computed live at queue time (comments stripped, panels beyond the
  count read as empty). Both concatenated panels then show the two badges side by
  side; click a linked badge without dragging to remove the link. Links are stored
  in the workflow (up to 10). Panels that are
  in use — their output is connected to another node's input, or their text field
  is converted to an input and linked — are highlighted with a prominent glowing
  border and title, so connected panels stand out at a glance. Every output label is
  prefixed with its 1-based index, e.g. `3-bob` for a panel titled `bob` in third
  position (matching the index badges). Each panel has an editable title
  field (left of its toolbar); renaming it renames the panel's output, and the
  name is saved in the workflow. Closing a panel shifts the titles and values
  of the panels above it up, so outputs keep matching their titles. The first
  panel keeps the name `text`, so existing single-text workflows keep working
  unchanged. Panels beyond the current count output an empty string, and
  comments are stripped from every panel output like in the other nodes.
- **Magik Text 7x Concat** (`Magik.Text7Concat`) — seven multiline text boxes
  (`text1`–`text7`) plus a `delimiter`. Outputs each box individually and a
  `concat` output joining all seven with the delimiter. Empty boxes are kept
  as empty entries. Use `\n` (or `\t`) in the delimiter for a newline (tab); escapes work
  anywhere in it, e.g. `, \n`. Write `\\` for a literal backslash.

## Text editor

The text boxes are rendered by a custom JS editor instead of the default
textarea. It provides:

- syntax highlighting for comments, prompt weights `(text:1.2)`, alternates
  `[a|b]` and embeddings `<lora:...>`
- comment toggling with the toolbar buttons or keyboard:
  `Ctrl+/` (or `Cmd+/`) toggles `#` line comments on the selected lines,
  `Ctrl+Shift+/` (or `Shift+Alt+A`, which works on any keyboard layout) toggles a
  `/* ... */` block comment around the selection
- `Tab` / `Shift+Tab` to indent or unindent (two spaces), `Enter` keeps the
  indentation of the previous line
- spellcheck toggle (`abc` button in the toolbar, on by default, persisted per panel):
  native browser spellcheck — misspelled words get squiggles and right-clicking one offers
  corrections. Prompt syntax (`<lora:...>`, `(text:1.2)`, `[a|b]`) is also checked, so
  turn it off per panel if that is noisy for you
- word-wrap toggle, a per-panel font-size setting (`A−` / `A+` in the toolbar, default 24 px, min 8 px, no upper limit),
  a per-panel text alignment (`L` button cycles left / center / right) and a per-panel font color
  (the color picker in the toolbar),
  and a per-panel height (drag the handle at the bottom of a panel, min 120 px, no upper limit,
  or press `Fit Panel` on the panel's title row to grow/shrink the panel to fit its text;
  `fit all` in the menu row does this for every panel at once. `Fit Text` on the title row
  instead sets the font size so the text best fits the current panel height with no scrolling).
  Font size, alignment, color, height, spellcheck and the word-wrap toggle are stored per panel in the node's properties, i.e. inside the
  workflow (so they travel with it, survive copy/paste, follow a panel when panels above it are closed, and are copied
  by the duplicate button). Values saved by older versions in local storage are imported once when such a workflow is
  loaded. There is also a per-node UI size setting
  (the `ui` slider in the menu row at the top of each node, stepping through
  75% / 85% / 100% / 115% / 130% / 150% / 175% / 200% / 300% / 400% / … / 1000%;
  the new size is applied when the slider is released — while dragging, only the
  label updates, so rescaling does not flicker): one value per node that scales the whole panel UI
  (toolbar, cards, text and handle) of that node at once through a single CSS variable, so every editor in the
  node scales identically and panel heights stay unchanged (no gaps between
  panels) — panel heights never rescale with the slider; the node re-fits to its
  content when the slider is released. The one exception is very
  large UI sizes: a panel's height never drops below its (scaled) toolbar/title/cards plus a small text area, so it grows
  only as much as needed to keep the text visible, and collapsed panels scale with the UI size too. Persisted
  per node in the node's properties, i.e. inside the workflow (so it travels with it and survives copy/paste);
  the old global local-storage value is imported once as each node's initial value. Independent of
  the per-panel font size. The status bar shows
  line/word/character counts, including the character count after comments
  are removed
- **cards**: the card strip below the toolbar holds buttons with predefined
  text. Clicking a card inserts its text into the editor at the cursor,
  replacing any selection. The `＋` button opens a panel to add,
  edit and remove cards. Cards are shared by all Magik text editors and stored
  in the browser's local storage.
- **wildcards toggle** (`wild` button in each panel's toolbar, on by default):
  when on, the panel's text is expanded with ComfyUI's dynamic-prompt rules
  at queue time — `{a|b|c}` picks one option at random (nesting and `\{`
  escapes work, `/* */` and `//` comments are stripped, exactly like ComfyUI's
  built-in dynamic prompts). When off, the text is sent verbatim.
- **panel title**: each panel has its own prominent title row (full-width, bold, larger
  font) just under its toolbar; renaming the title changes the **label** of the
  corresponding output slot to `<index>-<title>` (1-based index, e.g. `3-bob`; the
  output's internal name stays `text`, `text2`, …).
- **collapsible panels**: the `▾` button in each panel's toolbar collapses the
  panel (only the toolbar and title row stay visible, sized to the scaled UI,
  not a fixed sliver; the node shrinks accordingly; the collapsed row is
  highlighted and clicking it expands the panel again). The
  state is stored per panel in the workflow and restored on reload / tab switch.

## Anatomy (prompt sorter)

The `Anatomy` button on a panel's title row opens a floating panel that sorts that
panel's prompt into six sections, without any LLM: **Scene** (what happens, and when),
**Persona** (who or what, and how they look), **Atmosphere & location**, **Camera & style**,
**Other** (audio, dialogue, references and technical settings, sub-grouped by label) and
**Avoid**. It sorts the text the node actually outputs (comments removed) and re-sorts
while you type. Text no rule recognizes is listed as **Unsorted**, never dropped.

- **Sorted tab**: one card per section with a label pill per item, per-card `Copy` and
  `Copy all`. `Source` shows your prompt with every item underlined in its section color;
  clicking an item highlights it there, and `⌖` selects the same words in the panel.
- **Fixing a result**: `⚑` on any item shows which lexicon term matched (`✕` stops it
  matching) and lets you pick words and add them as a term to any entry.
- **Lexicon tab**: every entry with its terms, an on/off switch per entry, new entries,
  `Export` / `Import` as JSON, and `Reset mine`. Your changes are stored in the browser
  (`magik-text.anatomy-lexicon.v1`, like the cards) on top of the shipped defaults, so an
  update never overwrites them. Syntax and fields: [anatomy-lexicon.md](anatomy-lexicon.md).
- The panel uses the UI size of the node it was opened from (that node's `ui` slider, also
  while you move it), can be dragged and resized, and remembers its position
  (`magik-text.anatomy-ui.v1`). `Esc` closes it. It always opens fully inside the window (at 100%
  about a quarter of a laptop screen; a large UI size is capped so the panel can still fit),
  re-fits when you resize the window, and closes itself when its panel is deleted or the
  workflow is switched.

## Comments

Commented parts of a prompt are **not part of the output**. Two comment forms
are recognized and stripped by the node at execution time:

- **Line comment** — a `#` as the first non-whitespace character of a line
  comments out the rest of that line:

  ```
  a beautiful landscape
  # this line is ignored
  dramatic lighting
  ```

- **Block comment** — `/* ... */` comments out everything between the markers,
  across as many lines as needed. An unterminated `/*` comments out the rest
  of the text:

  ```
  a beautiful landscape, /* alternate idea: at night */ dramatic lighting
  ```

A `#` in the middle of a line (e.g. a hex color) is kept as-is. Only the
comment text is removed; surrounding whitespace and newlines are preserved.
The full text, comments included, is stored in the workflow, so you can keep
commenting and uncommenting freely.

## Changelog

- **Duplicate copies the font size too**: the ⧉ button now also copies the
  origin panel's per-panel font size to the new panel (stored under the new
  panel's own key).
- **Bug fixes**: a wildcard choice that is entirely a `#` comment (e.g.
  `{a|# note}`) is no longer picked — it used to send an empty prompt about
  half the time, and an all-commented block `{# note}` now resolves to an
  empty prompt; `Magik Text 7x Concat` text keeps `//` mid-line (URLs are no
  longer truncated to `https:` at queue time) by using the same comment rules
  as the panel node; pathological input (e.g. thousands of nested `{`) no
  longer aborts the entire queue — the raw text is sent instead, with a
  console warning; dragging a panel badge and releasing outside the window no
  longer leaves the drag armed, so a later unrelated click can't create or
  remove a link by accident; a Magik Text node keeps its saved height when the
  workflow is reloaded instead of ratcheting taller on every load (the node
  re-fits to its content when the UI-size slider is released, so saved heights
  stay in sync with the scaled chrome).
- **Bug fixes**: the panel title box no longer reverts a legitimate rename after panels are
  closed or duplicated (it compared against the title captured when the node was created);
  links that point past the last panel are dropped instead of concatenating an empty value;
  `Magik Text 7x Concat` no longer raises when a text box is missing from an API prompt, and
  its delimiter honors `\\` for a literal backslash.
- **Anatomy prompt sorter**: new `Anatomy` button on every panel's title row opens a
  floating, deterministic (no LLM) sorter with an editable lexicon; see
  [Anatomy](#anatomy-prompt-sorter). Tuned on MiniMax H3 style prompts (timelines,
  reference tags, dialogue, audio lists, constraints).
- **Collapsed panels are no longer a thin sliver**: the title row stays
  visible when collapsed and the collapsed height follows the scaled chrome
  (menu row + toolbar + title row, min 48 px) instead of a fixed 48 px.
- **UI scale is per node now** (was one global value for every Magik Text node
  in the workflow): each node's `ui` slider sets that node's scale, stored in
  the node's properties so it travels with the workflow; the old global
  local-storage value is imported once per node.
- **Output links survive a browser refresh**: the output-slot rebuild now
  matches slots by name and does nothing when the saved layout already matches,
  so reloads no longer disconnect links.
- **UI-scale slider no longer flickers while dragging**: the new scale is
  applied only when the slider is released (`change`); during the drag only the
  percentage label updates.
- **Panels are never too short to reach the resize handle**: a panel's height
  is now at least its (UI-scaled) menu/toolbar/cards/title rows plus a small
  text area, and the node grows to fit on creation — previously a freshly
  created node/panel could clip the bottom handle.
- **Auto-fit buttons**: each panel's title row has `Fit Panel` (resizes the
  panel, grow or shrink, to fit its text) and `Fit Text` (sets the panel's font
  size so the text fits the current panel height without scrolling) on the
  right; the top menu row has a `fit all` button that fits every panel's height
  at once. The global `ui` slider now goes up to 1000% (was 200%).
- **Concat outputs are compact**: linking panels adds the joined output right
  after the last panel instead of exposing all 10 panel slots (`3-text3`…
  `10-text10`). Links survive panel add/remove/close, and old workflows using
  the padded layout are migrated automatically on load.
- Closing a panel is blocked while its own output **or any later panel's**
  output is connected (their values shift up on close).
- The **Magik Text 7x Concat** `delimiter` honors `\t` and `\n` anywhere in it
  (e.g. `, \n`), not only when the whole delimiter is `\n`.
- The test suite runs as documented below (`python -m unittest discover -s
  tests`); `test_magik_text.py` now lives in `tests/` alongside the other
  tests.

## Install

Clone into ComfyUI's `custom_nodes` directory:

```bash
git clone https://github.com/IA-gyz/comfyui-magik-text.git
```

## Development

Run the Python tests (comment stripping, panels, node classes) with:

```bash
python -m unittest discover -s tests -v
```

Run the JavaScript tests (Node 22.7 or newer) with:

```bash
for t in tests/test_*.mjs; do node "$t"; done
```

`tests/test_web.mjs` extracts `stripComments` from `web/magik_text_editor.js` and
`processDynamicPrompt` from `web/magik_text_panels.js` and checks them against the
same rules as the Python tests,
plus parity between `stripComments` and `web/prompt_comments.js`
(`stripCommentsWithMap`/`originalRange`, used by the Anatomy widget).
