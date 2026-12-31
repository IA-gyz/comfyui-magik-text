from comfy_api.latest import ComfyExtension, io

from .comment_strip import strip_comments
from .panels import node_outputs

CATEGORY = "Magik/Text"
TEXT_COUNT = 7
PANEL_COUNT = 10

# Escape sequences the delimiter widget honors. Longest first so "\\n" is matched before "\n";
# the backslash escape is listed first so "\\n" (escaped backslash + n) is not read as a newline.
_DELIMITER_ESCAPES = (("\\\\", "\\"), ("\\n", "\n"), ("\\t", "\t"))


def _expand_escapes(value):
    """Replace ``\\n``/``\\t`` with a newline/tab, and ``\\\\`` with a single backslash.

    Single pass, so an escaped backslash (``\\\\``) yields a literal backslash and the
    characters after it are not re-scanned for escapes.
    """
    if not value:
        return value
    out = []
    i = 0
    n = len(value)
    while i < n:
        for escape, replacement in _DELIMITER_ESCAPES:
            if value.startswith(escape, i):
                out.append(replacement)
                i += len(escape)
                break
        else:
            out.append(value[i])
            i += 1
    return "".join(out)


def _clean(value):
    """Normalize a widget value to a string.

    The frontend can hand over the literal string ``'undefined'`` for unset widgets, and an
    API-style prompt may omit a widget entirely (``None``). Both become an empty string; any
    other value is converted with ``str()`` so a non-string widget value never reaches
    ``strip_comments``.

    The ``'undefined'`` guard only matches a value that is *entirely* the bare word
    (whitespace included) — the sentinel the frontend emits for an unset widget. Prompt text
    that merely contains the word ("the undefined object") is user content and is preserved.
    """
    if value is None:
        return ""
    if isinstance(value, str):
        return "" if value.strip() == "undefined" else value
    return str(value)


def _panel_names():
    """Widget/output names per panel. Panel 1 stays ``text`` so existing workflows keep working."""
    return ["text"] + [f"text{i}" for i in range(2, PANEL_COUNT + 1)]


def _wildcard_names():
    """Per-panel wildcard toggle names. Expansion itself happens frontend-side at queue time."""
    return ["wildcards"] + [f"wildcards{i}" for i in range(2, PANEL_COUNT + 1)]


def _collapse_names():
    """Per-panel collapse toggle names. Collapsed state is frontend-only."""
    return ["collapse"] + [f"collapse{i}" for i in range(2, PANEL_COUNT + 1)]


class MagikText(io.ComfyNode):
    """Multiline text with dynamic panels and fixed V3 output slots.

    The frontend shows ``count`` panels in its compact display layout. The
    backend schema and runtime return value instead always use the declared fixed
    layout: ``PANEL_COUNT`` panel outputs followed by ``PANEL_COUNT`` concat
    outputs. Panels beyond ``count`` output an empty string. Invalid or
    out-of-range links are omitted; valid concat values occupy the first concat
    slots and unused concat slots are empty.
    """

    @classmethod
    def define_schema(cls):
        names = _panel_names()
        inputs = [
            io.Int.Input("count", default=1, min=1, max=PANEL_COUNT,
                         tooltip="Number of visible text panels/outputs"),
        ]
        inputs += [
            io.String.Input(name, multiline=True, default="", dynamic_prompts=True)
            for name in names
        ]
        inputs += [
            io.Boolean.Input(
                name,
                default=True,
                optional=True,
                tooltip="When on, this panel's text is expanded with ComfyUI dynamic-prompt wildcards ({a|b} choices) at queue time",
            )
            for name in _wildcard_names()
        ]
        inputs += [
            io.Boolean.Input(
                name,
                default=False,
                optional=True,
                tooltip="When on, this panel is collapsed (editor hidden, only the toolbar shows)",
            )
            for name in _collapse_names()
        ]
        inputs.append(
            io.String.Input(
                "links",
                default="[]",
                multiline=False,
                optional=True,
                tooltip="Serialized list of panel index pairs to concatenate (managed by the frontend)",
            )
        )
        outputs = [io.String.Output(name) for name in names]
        outputs += [io.String.Output("concat" if i == 1 else f"concat{i}") for i in range(1, PANEL_COUNT + 1)]
        return io.Schema(
            node_id="Magik.Text",
            display_name="Magik Text",
            category=CATEGORY,
            inputs=inputs,
            outputs=outputs,
        )

    @classmethod
    def execute(cls, count=1, text="", text2="", text3="", text4="", text5="", text6="", text7="", text8="", text9="", text10="",
                wildcards=True, wildcards2=True, wildcards3=True, wildcards4=True, wildcards5=True,
                wildcards6=True, wildcards7=True, wildcards8=True, wildcards9=True, wildcards10=True,
                collapse=False, collapse2=False, collapse3=False, collapse4=False, collapse5=False,
                collapse6=False, collapse7=False, collapse8=False, collapse9=False, collapse10=False,
                links="[]"):
        raw = (text, text2, text3, text4, text5, text6, text7, text8, text9, text10)
        stripped = [strip_comments(_clean(t)) for t in raw]
        return io.NodeOutput(*node_outputs(count, links, stripped, PANEL_COUNT))


class MagikText7Concat(io.ComfyNode):
    """Concatenate seven text boxes with a delimiter. Empty boxes are kept as empty entries."""

    @classmethod
    def define_schema(cls):
        inputs = [
            io.String.Input(f"text{i}", multiline=True, default="", dynamic_prompts=True)
            for i in range(1, TEXT_COUNT + 1)
        ]
        inputs.append(io.String.Input("delimiter", default=",", multiline=False))
        outputs = [io.String.Output(f"text{i}") for i in range(1, TEXT_COUNT + 1)]
        outputs.append(io.String.Output("concat"))
        return io.Schema(
            node_id="Magik.Text7Concat",
            display_name="Magik Text 7x Concat",
            category=CATEGORY,
            inputs=inputs,
            outputs=outputs,
        )

    @classmethod
    def execute(cls, text1="", text2="", text3="", text4="", text5="", text6="", text7="", delimiter=","):
        texts = [strip_comments(_clean(t)) for t in (text1, text2, text3, text4, text5, text6, text7)]
        concat = _expand_escapes(_clean(delimiter)).join(texts)
        return io.NodeOutput(*texts, concat)


class MagikTextExtension(ComfyExtension):
    async def get_node_list(self):
        return [MagikText, MagikText7Concat]


async def comfy_entrypoint():
    return MagikTextExtension()
