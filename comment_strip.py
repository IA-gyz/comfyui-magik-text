"""Prompt comment stripping.

Two comment forms are recognized and removed from the output:

- Line comments: a ``#`` that is the first non-whitespace character of a
  line comments out the rest of that line.
- Block comments: ``/* ... */`` comments out everything between the markers,
  including across multiple lines. An unterminated ``/*`` comments out the
  rest of the text.

Everything else (including ``#`` in the middle of a line) is kept as-is.
Surrounding whitespace and newlines are preserved; only the comment text
itself is removed. CR and LF are both line terminators. Line state is tracked
from the original input, including block-comment delimiters and terminators,
so removing a block comment cannot make a following mid-line ``#`` look like
a new line comment.

This is the backend copy of a rule set implemented in three places that must
stay in sync:

- ``comment_strip.py`` (this file) — backend stripping for node execution.
- ``stripComments()`` in ``web/magik_text_editor.js`` — frontend stats/preview path.
- ``stripCommentsWithMap()`` in ``web/prompt_comments.js`` — Anatomy widget;
  same rules plus an offset map back to the original text.

Parity tests: ``tests/test_comment_strip.py`` covers this file, and
``tests/test_web.mjs`` covers ``stripComments()`` in ``web/magik_text_editor.js``,
``processDynamicPrompt()`` in ``web/magik_text_panels.js``, and parity with
``prompt_comments.js``. If you change the rules, change all three plus the
matching fixtures.
"""


def strip_comments(text):
    """Return ``text`` with line and block comments removed."""
    if not text:
        return ""

    out = []
    i = 0
    n = len(text)
    line_start = True  # only whitespace seen since the last original line terminator

    while i < n:
        c = text[i]

        if line_start and c == "#":
            # Skip to the end of the line, keeping the line terminator itself.
            while i < n and text[i] != "\n" and text[i] != "\r":
                i += 1
            continue

        if c == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            stop = n if end == -1 else end + 2
            # Comments are not emitted, but their original characters still
            # determine whether a following # is at the original line start.
            for commented in text[i:stop]:
                if commented in "\r\n":
                    line_start = True
                elif commented not in " \t":
                    line_start = False
            i = stop
            continue

        out.append(c)
        if c in "\r\n":
            line_start = True
        elif c not in " \t":
            line_start = False
        i += 1

    return "".join(out)
