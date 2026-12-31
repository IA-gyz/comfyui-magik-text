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
  removes it and its output (values of the panels after it shift up, and their
  output wires move with them). A panel cannot be closed while its own output, or a
  concat that uses it, is connected, or while the input of it or any later panel is
  connected. Each panel also has a ⧉ duplicate
  button; duplicating adds a copy of the panel (text, wildcards, collapsed state
  and styles, with a distinct title) as a new panel after the last one, up to 10 panels. Each panel also has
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
  of the panels after it up, so outputs keep matching their titles. The first
  panel keeps the name `text`, so existing single-text workflows keep working
  unchanged. Panels beyond the current count output an empty string, and
  comments are stripped from every panel output like in the other nodes.
- **Magik Text 7x Concat** (`Magik.Text7Concat`) — seven multiline text boxes
  (`text1`–`text7`) plus a `delimiter`. Outputs each box individually and a
  `concat` output joining all seven with the delimiter. Empty boxes are kept
  as empty entries. Use `\n` (or `\t`) in the delimiter for a newline (tab); escapes work
  anywhere in it, e.g. `, \n`. Write `\\` for a literal backslash.

## Workflow and API compatibility

The frontend continues to use its compact display layout and the existing `links`
widget format. The V3 backend schema and execution result always use ten panel
slots followed by ten concat slots (`text`…`text10`, `concat`…`concat10`).
Hidden panels are empty and invalid or out-of-range links are omitted. The
frontend remaps only the returned API prompt's outgoing concat links to those
fixed backend slots; it does not rewrite saved workflow JSON or graph links.
When writing API-format prompts by hand, use the fixed backend output indices.
Wildcard expansion remains frontend-only.

Cards, lexicon, and Anatomy geometry persistence use revision checks and storage
events to reject stale snapshots and report conflicts. `localStorage` has no
atomic compare-and-set operation, so a true simultaneous cross-tab write race
still cannot be guaranteed; reload or report the conflict rather than assuming
atomic safety.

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
  Font size, alignment, color, height and spellcheck are saved in the workflow
  (the `magik_styles` node property), so they are copied with the node, move with
  their text when a panel is closed, and are copied by the duplicate button.
  Workflows saved earlier fall back to the old browser localStorage values until
  saved again. The word-wrap toggle is session-only.
  There is also a per-node UI size setting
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
  per node in the node's `magik-ui-scale` property, so it travels with the workflow. Until a node writes that
  property, it uses the legacy global local-storage value as a fallback. Independent of
  the per-panel font size. The status bar shows
  line/word/character counts, including the character count after comments
  are removed
- **cards**: the card strip below the toolbar holds buttons with predefined
  text. Clicking a card inserts its text into the editor at the cursor,
  replacing any selection. The `＋` button opens a panel to add,
  edit and remove cards. Cards are shared by all Magik text editors and stored
  in the browser's local storage.
- **wildcards toggle** (`wild` button in each panel's toolbar, on by default):
  when on, the pack expands nested `{a|b|c}` choices and escapes at queue time,
  strips block comments, `#` line comments and line-start `//` comments, and
  preserves URLs and mid-line `//`. `#` and block comments are also stripped by
  backend output processing. When off, the widget value bypasses choice expansion; backend
  comment stripping still applies.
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
CR and LF both terminate lines. Line state is determined from the original
input, including text inside block comments: for example, `a/* note */# color`
keeps `# color` as mid-line literal text, while a `#` after an actual CR/LF
starts a comment. The full text, comments included, is stored in the workflow,
so you can keep commenting and uncommenting freely.

## Changelog

### 1.2.0

- **Lexicon imports**: shared/imported lexicons can no longer freeze the tab —
  patterns with catastrophic backtracking ((a+)+b, (a|ab)+, ...) are now refused
  on import, entry edit, and compile (the gate is a heuristic that blocks the
  known shapes).
- **Badge clicks**: releasing a link badge a few pixels off its press point,
  without ever moving, no longer creates a concat link — it cancels instead.
- **Resize handle**: panel resizing now ignores secondary pointers and cancels
  cleanly on touch cancellation or window focus loss, restoring the old height.
- **Stale browser settings**: the old per-node font/height/etc. browser
  preferences left behind by deleted nodes are cleaned up after a workflow
  loads, so a new node never silently inherits a deleted node's look.
- **Robustness**: a post-load size refit that gives up now logs why; `undefined`
  is only treated as an unset-widget sentinel when it is the entire value
  (prompt text containing the word survives).

### 1.1.0

- **Workflow reload**: connected outputs no longer stop panels, titles and links
  from being restored. Nothing is rewired when the saved outputs already match.
- **Output updates**: only outputs that change are added or removed; surviving
  wires, reroutes included, are left connected.
- **Closing a panel**: wires on later outputs now move with their text.
- **Panel styles** are saved in the workflow and move or copy with their panel.
- **Duplicate** gives the new panel a distinct title and copies its styles.
- **Wildcards**: commented `#` lines no longer affect braces or choices, and
  removing a block comment can no longer create a new one.
- **Undo**: Ctrl+Z works after Enter, Tab, comment toggles and card insertion.
- **Warnings** appear as toasts, and report the correct node ID.
- **Development**: added `package.json` (`npm install`, `npm test`).

### Earlier

Some behavior described here has been replaced by 1.1.0.

- **Duplicate copies the font size too**: the ⧉ button now also copies the
  origin panel's per-panel font size to the new panel (stored under the new
  panel's own key).
- **Bug fixes**: wildcard choice analysis is recursive and comment-aware,
  including nested comment-only options; genuine empty options remain
  supported. Safe text serializers preserve URLs and contain pathological
  recursion, with visible fallback warnings. Badge dragging handles pointer
  cancellation and fallback movement, output rebuilds preserve surviving wires
  by identity, and reload sizing performs a post-mount refit without growing
  width.
- **Persistence fixes**: failed card/lexicon writes no longer report success;
  corrupt raw data is preserved until explicit reset/import; revision checks
  and storage events report stale-tab conflicts. A true simultaneous
  `localStorage` write race remains non-atomic and requires browser testing.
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
- **Output links survive a browser refresh**: output rebuilds snapshot wires
  before mutation and match panel/concat identity, including ordered concat
  pairs, then reconnect surviving links with their requested IDs. API-only slot
  remapping does not alter saved workflow or graph data.
- **Wire safety hardening**: compact concat identity uses positional fallback
  only when it agrees with saved pair evidence. Ambiguous, conflicting, or
  malformed-link states preserve wires and block later drop/rebuild edits until
  repaired. Numeric target slots are strict, and duplicated font size is
  persisted only after a successful panel commit.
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
- **Concat outputs are compact in the frontend**: linking panels adds the joined
  output right after the last panel instead of exposing all 10 panel slots
  (`3-text3`… `10-text10`). Links survive panel add/remove/close. Backend V3
  execution uses the fixed 10+10 output layout, with API-only link remapping.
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
npm install   # once, for jsdom (used by two of the test files)
npm test
```

`tests/test_web.mjs` extracts `stripComments` from `web/magik_text_editor.js` and
`processDynamicPrompt` from `web/magik_text_panels.js` and checks them against the
same rules as the Python tests,
plus parity between `stripComments` and `web/prompt_comments.js`
(`stripCommentsWithMap`/`originalRange`, used by the Anatomy widget).
