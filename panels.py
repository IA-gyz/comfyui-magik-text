"""Panel-count handling for the dynamic text-panels node."""

import json
import math


def clamp_count(count, max_panels):
    """Clamp a (possibly messy) widget value to ``1..max_panels``."""
    try:
        n = int(count)
    except (TypeError, ValueError, OverflowError):
        return 1
    return max(1, min(max_panels, n))


def panel_outputs(count, texts, max_panels):
    """Return exactly ``max_panels`` outputs: the first ``count`` texts, then empty strings.

    Panels beyond ``count`` output an empty string even if their widget still
    holds text, so a removed panel is never output.
    """
    n = clamp_count(count, max_panels)
    out = []
    for i in range(max_panels):
        if i < n and i < len(texts):
            out.append(texts[i])
        else:
            out.append("")
    return out


def _integer_index(value):
    """Return an integer index using JavaScript ``Number.isInteger``-like rules."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            return None
        try:
            return int(value)
        except (OverflowError, ValueError):
            return None
    return None


def parse_links(raw, max_links, active_count=None):
    """Parse a link list into deduped 0-based integer index pairs.

    Pair order (drag source first) is preserved so the concatenation follows the
    drag direction; duplicates are detected regardless of order. Self-links,
    negative and malformed entries are dropped, and the result is capped at
    ``max_links``. Numeric values must be actual integers or finite integral
    floats: booleans, strings, null, fractional floats, NaN, and infinities are
    rejected rather than coerced.

    ``active_count`` optionally drops links that refer to a panel at or beyond
    that count. It is applied before the result cap so omitted links do not
    consume concat slots. Existing two-argument call signatures remain supported.
    """
    if isinstance(raw, (list, tuple)):
        data = raw
    else:
        try:
            data = json.loads(raw) if raw else []
        except (TypeError, ValueError, OverflowError):
            return []
    if not isinstance(data, (list, tuple)):
        return []
    seen = set()
    out = []
    for pair in data:
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            continue
        a = _integer_index(pair[0])
        b = _integer_index(pair[1])
        if a is None or b is None:
            continue
        if a == b or a < 0 or b < 0:
            continue
        if active_count is not None and (a >= active_count or b >= active_count):
            continue
        key = (min(a, b), max(a, b))
        if key in seen:
            continue
        seen.add(key)
        out.append((a, b))
        if len(out) >= max_links:
            break
    return out


def _concat_pairs(pairs, texts):
    """Join already parsed pairs, using empty strings for unavailable sides."""
    out = []
    for a, b in pairs:
        ta = texts[a] if 0 <= a < len(texts) else ""
        tb = texts[b] if 0 <= b < len(texts) else ""
        out.append(" ".join(part for part in (ta, tb) if part))
    return out


def concat_values(links, texts, max_links):
    """One value per link — the two texts joined with a single space, empty sides omitted."""
    return _concat_pairs(parse_links(links, max_links), texts)


def concat_outputs(links, texts, max_links):
    """``concat_values`` padded with empty strings up to ``max_links``."""
    out = concat_values(links, texts, max_links)
    while len(out) < max_links:
        out.append("")
    return out


def node_outputs(count, links, texts, max_panels):
    """Return the declared fixed layout: panel slots, then concat slots.

    The first ``max_panels`` entries contain the masked panel values; panels at or
    beyond the active count are empty. The following ``max_panels`` entries contain
    concat values in link order, with unused slots empty. Links are parsed strictly
    and restricted to the active panel count, so invalid or out-of-range links are
    omitted instead of occupying a concat slot. The total is always
    ``2 * max_panels`` to match the declared schema.
    """
    n = clamp_count(count, max_panels)
    vals = panel_outputs(count, texts, max_panels)
    pairs = parse_links(links, max_panels, active_count=n)
    out = vals + _concat_pairs(pairs, vals)
    out += [""] * (2 * max_panels - len(out))
    return out
