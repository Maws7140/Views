# Drag-and-Drop Column Reordering: Search View + CMS View Fix Plan

> **Scope:** Bring full pointer-driven column reordering to Search View
> (`SearchRenderer` / `SearchView`) and fix known boundary/indicator glitches
> in the existing CMS View implementation (`CmsRenderer` / `CmsView`).

---

## 1  Current State

### 1.1  CMS View — has column drag (working, with glitches)

| Layer | What exists |
|-------|-------------|
| **CmsRenderer** | `handleReorderPointerDown` on each property header cell. Uses a horizontal-distance threshold (`REORDER_DRAG_THRESHOLD_PX = 6`) before capturing the pointer on the cell. Shows a 2 px accent-coloured `dropIndicatorEl` at the nearest boundary. Fires `onColumnOrderChange(fromIndex, toBoundary)` on `pointerup`. |
| **CmsRenderer internals** | `boundaryLeftsPx[]` filled in `applyColumnLayout` alongside grip positions. `boundaryForClientX` translates viewport x → scroll-container x then picks the closest boundary by absolute distance. `showDropBoundary` positions the indicator at that boundary's `left`. |
| **CmsView** | `persistColumnOrder(fromIndex, toBoundary)` splices `displayColumns`, rebuilds the full `order` array (preserving the title property that is not in `displayColumns`), writes it back with `config.set('order', next)`, and calls `onDataUpdated()`. |
| **CSS** | `.views-cms-header-cell.is-reorderable` gets `cursor: grab`. `.views-cms-header-cell.is-reordering` gets `cursor: grabbing; opacity: 0.6`. `.views-cms-drop-indicator` is absolutely positioned, accent-coloured, `pointer-events: none`, shown/hidden via `.is-visible`. |

### 1.2  Search View — no column drag

| Layer | What exists |
|-------|-------------|
| **SearchRenderer** | Has column **resize** (grips, pointer capture, `handleResizePointerDown`, `handleResizeDoubleClick`) but no reorder logic at all. Header cells are plain text divs (`syncHeader` creates `.views-ray-header-cell` with just `text`). No `dropIndicatorEl`. No `boundaryLeftsPx`. No `onColumnOrderChange` callback. |
| **SearchView** | Has `persistColumnWidth` but no `persistColumnOrder`. Column order is taken from `config.getOrder()` via `displayColumns()` — same mechanism CMS uses. |

---

## 2  CMS Boundary / Drop Glitches to Fix

### Bug 2.1 — Drop boundary range does not include a "past-the-last-column" boundary

`boundaryLeftsPx` is populated by the resize-grip loop in `applyColumnLayout`,
which places one boundary per grip.  There are `columns.length + 1` grips
(title + one per property column), so `boundaryLeftsPx.length` equals that.
However, `boundaryForClientX` picks the *nearest* boundary by absolute distance
from the full array.  The first grip is title|col-0, the last is
col-(N-2)|col-(N-1).  There is no boundary corresponding to "after the last
column" — so dragging a column far to the right snaps to `columns.length - 1`
instead of `columns.length`.  This means:

- **A column cannot be dropped at the very end of the table** — dragging far
  right snaps to the boundary *before* the last column rather than *after* it.

**Fix:** Append one extra entry to `boundaryLeftsPx` in `applyColumnLayout`,
positioned at `paddingLeftPx + totalTrackWidth + gapPx * totalGapCount +
gapPx / 2`, representing the right edge of the last column.  This entry does
**not** map to a resize grip; it is a virtual boundary only the reorder logic
uses.

### Bug 2.2 — Drop indicator height can stale when the page changes mid-drag

`syncResizeHandleHeight` collapses all handles and the drop indicator to `0px`
before re-measuring `scrollHeight`.  If a drag is in progress while
`applyColumnLayout` fires (a resize observer callback, a page change), the
indicator's height is set from the new `scrollHeight`, but there is no guard
ensuring a currently-visible indicator survives the collapse.

**Fix:** Skip the `dropIndicatorEl` collapse-and-remeasure inside
`syncResizeHandleHeight` when `dropIndicatorEl.classList.contains('is-visible')`,
or re-assert its height after the grips are measured.

### Bug 2.3 — No-op detection uses source-column index only

The end handler skips writing when `boundary === index || boundary === index + 1`.
This is correct for a forward move.  For a backward move (e.g. column 3
dragged to boundary 1), both sides of the OR are false, so the write fires —
but `persistColumnOrder` in CmsView then computes `toBoundary > fromIndex ?
toBoundary - 1 : toBoundary`, which is `1`, and the splice is `[3] → insert
at 1`, which is a real move.  **This is actually correct.**  Confirmed: the
no-op detection is fine for all directions.  The perceived glitch is actually
Bug 2.1 (can't reach the end boundary), not a no-op misfire.

---

## 3  Changes for Search View Column Reordering

### 3.1  SearchRenderer additions

#### 3.1.1  New callback

```ts
// In SearchCallbacks:
onColumnOrderChange?(fromIndex: number, toBoundary: number): void;
```

Same signature as CMS: `fromIndex` indexes `model.columns`;
`toBoundary ∈ 0..columns.length` is a boundary index.

#### 3.1.2  New state

```ts
private readonly dropIndicatorEl: HTMLElement;
private boundaryLeftsPx: number[] = [];
```

Created in the constructor, appended in `renderResults` alongside the grips
and header:

```ts
this.dropIndicatorEl = document.createElement('div');
this.dropIndicatorEl.className = 'views-ray-drop-indicator';
this.dropIndicatorEl.setAttribute('aria-hidden', 'true');
```

#### 3.1.3  Populate `boundaryLeftsPx` in `applyColumnLayout`

After the existing grip-positioning loop, build a parallel boundary array.
For Search, grip `i` sits between track `i` and track `i + 1` (no checkbox
column like CMS), so each grip's `left` **is** a boundary position.  Add one
extra entry for the right edge of the last column (the "append" boundary).

```ts
this.boundaryLeftsPx = [];
// Each grip's left already computed above:
for (let i = 0; i < this.resizeHandleEls.length; i += 1) {
    this.boundaryLeftsPx.push(parseFloat(this.resizeHandleEls[i].style.left));
}
// Virtual "after last column" boundary:
let totalWidth = 0;
for (const w of this.columnWidthsPx) totalWidth += w;
const endBoundary = this.paddingLeftPx + totalWidth
    + this.gapPx * (this.columnWidthsPx.length - 1)
    + this.gapPx / 2;
this.boundaryLeftsPx.push(endBoundary);
```

#### 3.1.4  Make property/content header cells draggable

In `syncHeader`, each column cell (not the title cell) gets:

```ts
cellEl.classList.add('is-reorderable');
cellEl.setAttr('title', `${column.label} (drag to move this column)`);
cellEl.addEventListener('pointerdown', (event) =>
    this.handleReorderPointerDown(event, columnIndex, cellEl));
```

Where `columnIndex` is the column's position in `model.columns` (not the
track index).

#### 3.1.5  Port `handleReorderPointerDown`

Direct port from CmsRenderer with one structural difference: Search has no
checkbox track, so the mapping is simpler.

```ts
private handleReorderPointerDown(
    event: PointerEvent, index: number, cellEl: HTMLElement
): void {
    if (event.button !== 0) return;
    const startX = event.clientX;
    let dragging = false;

    const move = (moveEvent: PointerEvent): void => {
        if (!dragging) {
            if (Math.abs(moveEvent.clientX - startX) < REORDER_DRAG_THRESHOLD_PX) return;
            dragging = true;
            cellEl.setPointerCapture(moveEvent.pointerId);
            cellEl.addClass('is-reordering');
            this.dropIndicatorEl.addClass('is-visible');
        }
        this.showDropBoundary(this.boundaryForClientX(moveEvent.clientX));
    };
    const end = (endEvent: PointerEvent): void => {
        cellEl.removeEventListener('pointermove', move);
        cellEl.removeEventListener('pointerup', end);
        cellEl.removeEventListener('pointercancel', end);
        if (!dragging) return;
        cellEl.removeClass('is-reordering');
        this.dropIndicatorEl.removeClass('is-visible');
        if (endEvent.type === 'pointercancel') return;
        const boundary = this.boundaryForClientX(endEvent.clientX);
        if (boundary === index || boundary === index + 1) return;
        this.callbacks.onColumnOrderChange?.(index, boundary);
    };
    cellEl.addEventListener('pointermove', move);
    cellEl.addEventListener('pointerup', end);
    cellEl.addEventListener('pointercancel', end);
}
```

#### 3.1.6  Port `boundaryForClientX` and `showDropBoundary`

Identical to CMS versions, referencing `this.resultsEl` and
`this.boundaryLeftsPx`.

#### 3.1.7  Add `REORDER_DRAG_THRESHOLD_PX` constant

```ts
const REORDER_DRAG_THRESHOLD_PX = 6;
```

Same value as CMS — enough to distinguish intent from a stray wiggle,
small enough not to feel sluggish.

#### 3.1.8  `syncResizeHandleHeight` — include drop indicator

```ts
this.dropIndicatorEl.style.height = '0px';
// ... measure scrollHeight ...
this.dropIndicatorEl.style.height = height;
```

Match the CMS pattern so the indicator spans the full scrollable height.

#### 3.1.9  `renderResults` — re-append the drop indicator

After appending the header and grips:

```ts
this.resultsEl.appendChild(this.dropIndicatorEl);
```

#### 3.1.10  `destroy` — clean up

```ts
this.dropIndicatorEl.remove();
```

### 3.2  SearchView additions

#### 3.2.1  Wire the callback

In the constructor's callback object:

```ts
onColumnOrderChange: (fromIndex, toBoundary) =>
    this.persistColumnOrder(fromIndex, toBoundary),
```

#### 3.2.2  Add `persistColumnOrder`

Same algorithm as CmsView, adapted for Search's `displayColumns()` which
returns `DisplayColumn[]` (not just `BasesPropertyId[]`) and includes both
property and content columns.

**Key difference vs CMS:** Search columns can be `kind: 'property'` or
`kind: 'content'`.  Property columns live in `config.getOrder()`.  Content
columns live in `config.get('contentColumns')`.  A drag that moves a
property column relative to another property column only touches `order`.
A drag that moves a content column relative to another content column only
touches `contentColumns`.  **A drag that moves a content column past a
property column or vice versa changes neither** — the two lists are
independent and content columns always render after property columns.

For v1, the simplest correct approach:

1. **Property-only columns reorder within `order`** — same algorithm as CMS.
2. **Content-only columns reorder within `contentColumns`** — same splice
   algorithm, operating on `contentColumns` instead of `order`.
3. **Cross-kind drags (property ↔ content)** — disallowed.  The drag
   handler in `syncHeader` simply does not fire `onColumnOrderChange` when
   the source kind differs from the boundary's adjacent kind.  This is
   enforced by resolving what kind each boundary separates and rejecting a
   mismatch in the `end` handler.

Implementation:

```ts
private persistColumnOrder(fromIndex: number, toBoundary: number): void {
    const columns = this.displayColumns();
    const source = columns[fromIndex];
    if (!source) return;

    if (source.kind === 'property') {
        // Only property ↔ property reordering.
        const propColumns = columns
            .filter((c): c is Extract<DisplayColumn, { kind: 'property' }> => c.kind === 'property');
        const propFromIndex = propColumns.findIndex(c => c.property === source.property);
        // Map boundary back to property-only space:
        const propBoundary = this.mapBoundaryToPropertySpace(columns, toBoundary);
        if (propBoundary === null) return; // Cross-kind, ignore.

        const moved = [...this.displayColumns_properties()];
        const [col] = moved.splice(propFromIndex, 1);
        if (!col) return;
        moved.splice(propBoundary > propFromIndex ? propBoundary - 1 : propBoundary, 0, col);

        // Rebuild full order preserving title property.
        const displayed = new Set(this.displayColumns_properties());
        let cursor = 0;
        const next = this.config.getOrder().map((property) => {
            if (!displayed.has(property)) return property;
            return moved[cursor++] ?? property;
        });
        this.config.set('order', next);
    } else {
        // Content ↔ content reordering within contentColumns.
        const contentColumns = this.stringListConfig('contentColumns');
        const contentFromIndex = contentColumns.indexOf(source.raw);
        const contentBoundary = this.mapBoundaryToContentSpace(columns, toBoundary);
        if (contentBoundary === null) return;

        const moved = [...contentColumns];
        const [col] = moved.splice(contentFromIndex, 1);
        if (!col) return;
        moved.splice(contentBoundary > contentFromIndex ? contentBoundary - 1 : contentBoundary, 0, col);
        this.config.set('contentColumns', moved);
    }
    this.onDataUpdated();
}
```

Where `displayColumns_properties()` returns only the property subset
of `displayColumns()`, and the boundary-mapping helpers convert the
flat-column-list boundary to a property-only or content-only boundary by
counting how many columns of the same kind precede it.

### 3.3  CSS additions

```css
/* --- Search View column reorder --- */
.views-ray-header-cell.is-reorderable {
  cursor: grab;
  user-select: none;
}

.views-ray-header-cell.is-reordering {
  cursor: grabbing;
  color: var(--text-normal);
  opacity: 0.6;
}

.views-ray-drop-indicator {
  position: absolute;
  top: 0;
  width: 2px;
  transform: translateX(-50%);
  background-color: var(--interactive-accent);
  pointer-events: none;
  opacity: 0;
  z-index: 3;
}

.views-ray-drop-indicator.is-visible {
  opacity: 1;
}
```

Mirrors CMS styles exactly, with the `views-ray-` prefix.

---

## 4  CMS View Fixes (detailed)

### 4.1  Fix Bug 2.1 — add end-of-table boundary

In `CmsRenderer.applyColumnLayout`, after the grip-positioning loop, append
a virtual boundary for "after the last column":

```ts
// After the existing loop:
let totalTrackWidth = 0;
for (const w of this.columnWidthsPx) totalTrackWidth += w;
const endLeft = this.paddingLeftPx + totalTrackWidth
    + this.gapPx * this.columnWidthsPx.length
    + this.gapPx / 2;
this.boundaryLeftsPx.push(endLeft);
```

This means `boundaryForClientX` can now return `columns.length`, which
`persistColumnOrder` already handles (it's the "at the end" case).

### 4.2  Fix Bug 2.2 — indicator height during drag

In `CmsRenderer.syncResizeHandleHeight`, skip the drop-indicator collapse
when a drag is in progress:

```ts
const indicatorVisible = this.dropIndicatorEl.classList.contains('is-visible');
if (!indicatorVisible) this.dropIndicatorEl.style.height = '0px';
// ... read scrollHeight ...
this.dropIndicatorEl.style.height = height;
```

Apply the same pattern in SearchRenderer's new `syncResizeHandleHeight`.

---

## 5  File Change Summary

| File | Changes |
|------|---------|
| `src/search/SearchRenderer.ts` | Add `REORDER_DRAG_THRESHOLD_PX` constant. Add `dropIndicatorEl`, `boundaryLeftsPx[]` fields. Populate boundaries in `applyColumnLayout`. Make header cells draggable in `syncHeader`. Port `handleReorderPointerDown`, `boundaryForClientX`, `showDropBoundary`. Include indicator in `syncResizeHandleHeight`, `renderResults`, `destroy`. Add `onColumnOrderChange` to `SearchCallbacks`. |
| `src/SearchView.ts` | Wire `onColumnOrderChange` callback. Add `persistColumnOrder` method with property/content partition logic. Add `displayColumns_properties` and boundary-mapping helpers. |
| `src/cms/CmsRenderer.ts` | `applyColumnLayout`: append end-of-table boundary to `boundaryLeftsPx`. `syncResizeHandleHeight`: guard drop-indicator collapse during active drag. |
| `styles.css` | Add `.views-ray-header-cell.is-reorderable`, `.views-ray-header-cell.is-reordering`, `.views-ray-drop-indicator`, `.views-ray-drop-indicator.is-visible` rules. |

No changes to `src/CmsView.ts` — the persistence logic there is already correct.

---

## 6  Testing Checklist

### Search View

- [ ] Property columns: drag column A past column C → A moves to after C, order persists across reload.
- [ ] Property columns: drag column C before column A → C moves before A.
- [ ] Content columns: drag content column X past content column Y → reorders within `contentColumns`, persists.
- [ ] Cross-kind drag (property → content region): no-op, no config write.
- [ ] Drop on own left or right boundary: no-op.
- [ ] Drop at the end of the column list: column moves to last position.
- [ ] Title column header is NOT draggable (title is always first, not in the reorderable set).
- [ ] Drag threshold: a 3 px wiggle does not start a drag; 7 px does.
- [ ] Drop indicator appears at every boundary, including the rightmost "append" boundary.
- [ ] Drop indicator height spans the full scrollable content, not just the viewport.
- [ ] Pointer cancel (system gesture, touch pan) cancels the drag without writing.
- [ ] Resize grips still work normally after adding reorder listeners.
- [ ] Virtual-window mode: drag works while only a subset of rows is mounted.

### CMS View

- [ ] Drag a column to the very end of the table (past the last column) → column moves to last position.
- [ ] Drop indicator does not flicker/collapse when a resize observer fires mid-drag.
- [ ] All existing CMS reorder tests still pass.

---

## 7  Design Decisions & Rationale

1. **Pointer events, not HTML5 drag-and-drop.** Same as CMS. The header lives
   inside a scroll container, and a native drag would require translating
   `dragover` viewport coordinates back through `scrollLeft` for no benefit.
   The delay threshold preserves touch panning.

2. **Property/content column separation.** Properties and content columns
   are stored in two separate config keys (`order` and `contentColumns`).
   Allowing cross-kind reordering would require either a new unified
   ordering key or storing interleaving indices, both of which are
   significant schema changes.  Keeping them separate means a v1 that
   works identically to CMS for the property block and extends cleanly
   to content columns within their own block.

3. **Boundary index, not destination index.** Carried over from CMS.
   A boundary is unambiguous: dragging column 2 onto boundaries 2 and 3
   are both no-ops (its left and right edges).  This eliminates the
   "left half / right half of a column header" ambiguity entirely.

4. **Shared constants** (`REORDER_DRAG_THRESHOLD_PX`, clamp values) are
   duplicated in each renderer, not extracted to a shared module, matching
   the existing codebase pattern where Search and CMS each own their own
   constants (width defaults, column clamping) even when the values are
   identical.

5. **No virtual-window interaction changes.** The reorder is entirely
   header-driven and does not interact with the row windowing system.
   The boundary positions depend only on the column layout, not on which
   rows are mounted.
