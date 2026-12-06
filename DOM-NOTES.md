# TradingView Settings dialog — DOM notes (live probe, 2026-12-02)

Probed with Scrapling (signed-out tradingview.com/chart/), Settings →
Trading tab. Raw captures: `~/workspace/tv-dom-probe/` (result.json,
block.html, dialog.png). Probe script:
`~/workspace/tools/scrapling/tv_settings_probe.py`.

## Structure

- Dialog root: `div.dialog-*.dialog-*.withSidebar-*`; content area is a
  table-like container `div.content-*.table-*` (e.g.
  `content-Ugyu1_6u table-Hadu904Z`) whose direct children are ALL setting
  cells, flattened (CSS grid, 2 columns). Class hash suffixes
  (`-Ugyu1_6u`, `-Hadu904Z`, …) are build hashes — match by prefix only.
- A setting block = a title cell (`cell-* checkableTitle-*`, some with
  `first-*` / `fill-*`) followed by value cells / `wrapRowInner-*` rows,
  until the next `checkableTitle-*` cell or a `groupSeparator-*` cell.

## Execution sound block (3 parts)

1. Title cell: `data-qa-id="property-dialog-item tradingSoundVolume"`,
   `cell-* checkableTitle-* first-*`; contains the custom checkbox
   (`label.checkbox-*` → `span.title-*` = "Execution sound").
2. Slider cell: same `data-qa-id="...tradingSoundVolume"`, plain `cell-*`;
   custom slider (NOT input[type=range]): `div.slider-*` with a
   `role="slider"` thumb, `aria-label="Execution sound"`, speaker icon svg.
3. Melody row: `div.wrapRowInner-*` wrapping two cells, both
   `data-qa-id="property-dialog-item tradingSoundMelody"` — an empty title
   cell (zero-width-space title) and a dropdown cell with
   `button[role="combobox"]#id_tradingSoundMelody_options-dropdown`
   (NOT a <select>); label = current sound name ("Calling", "Alarm Clock", …).

- Parts 2–3 render ONLY while the checkbox is ON.
- Next setting ("Show only rejection notifications"):
  `data-qa-id="property-dialog-item tradingNotifications"` — never touch.

## Fix recipe (for content.js)

- Primary anchor: hide all `[data-qa-id="property-dialog-item
  tradingSoundVolume"]` and `[data-qa-id="property-dialog-item
  tradingSoundMelody"]`; for melody cells also hide their `wrapRowInner-*`
  ancestor row so no empty row remains.
- Insert the Order voice panel into the table container, right before the
  first tradingSoundVolume element, with `grid-column: 1 / -1`.
- Fallback (if data-qa-id disappears): from the "Execution sound" label,
  climb to the `cell-* checkableTitle-*` cell; hide it and its following
  siblings inside the `table-*` container until the next `checkableTitle-*`
  or `groupSeparator-*` cell.
- Re-run on every dialog render (MutationObserver); also sweep again
  shortly after insertion, because parts 2–3 can render late (checkbox ON).
- Safety: if no anchor is found, hide nothing.
