# Views performance rework plan

Date: 2026-09-03

## Implementation checkpoint

The first safe foundation slice is now implemented but not deployed:

- per-view visibility settings, applied at the next plugin load;
- a shared, DOM-free `VirtualWindow` calculator with edge-case tests;
- one collision-free Kanban cell-key helper used by draw, reveal, and pruning;
- bounded p95 sampling in the opt-in performance telemetry;
- Graph model/frame, Tree update, and CMS update/row-render measurements;
- complete own-view exclusions for the global Table Color mutation observer;
- layout/paint containment and `content-visibility` for expensive Kanban, Search, CMS, and Tree rows.
- an off-by-default Kanban windowing flag with horizontal column windows,
  vertical card windows, keyed DOM reuse, bounded pools, full-list drop indexes,
  and the legacy renderer available as the immediate rollback path.

The user subsequently reported the opt-in Kanban path was live-tested and very
smooth. No trace, DOM-count, or percentile measurements were supplied, so that
qualitative validation does not replace the remaining benchmark gates. The
remaining high-risk renderer replacements are Search/CMS virtual grids,
Collection reconciliation, and Graph Worker/WebGL2. The new Kanban path still
needs live desktop/mobile trace and interaction validation before it becomes the
default.

## Decision

- Keep the plugin views. Do not couple them to Obsidian's private Kanban or Graph internals.
- Add per-view visibility controls so a user can hide overlapping view types, including the plugin Kanban, without removing its richer workflow.
- Reuse the architectural ideas that make the native views fast: two-axis virtualization, keyed controller reuse, bounded pools, strict containment, background layout work, GPU batching, and rendering only while dirty.
- Preserve the plugin's differentiators: Kanban swimlanes and manual order, Collection layouts, Timeline, Search, Tree, CMS editing, and shared value colors.

## Native reference findings

### Native Kanban

Obsidian 1.14's Kanban is direct DOM code. Its main performance advantages are:

- entire columns are virtualized horizontally;
- cards are virtualized vertically inside each independently scrolling column;
- columns and cards are absolutely positioned using measured geometry;
- keyed controllers are reconciled instead of rebuilding the board;
- removed card controllers enter a small bounded reuse pool;
- cards use strict CSS containment;
- drag state is optimistic, avoiding a full canonical refresh during a move;
- image thumbnails are queued, downsampled, and cached.

Private drag-manager, transaction, grouping, and property-rendering helpers are not public plugin APIs. Copying those calls would make the plugin brittle, so the rework should reproduce the patterns with public APIs rather than integrate with the private implementation.

### Native Graph

Native Graph uses PIXI/WebGL2 for drawing and a Worker for force simulation. It progressively creates graphics, shares/transfers position buffers, and stops rendering after the scene is idle.

The current plugin Graph is not yet WebGL: `GraphRenderer` requests a `CanvasRenderingContext2D`, and its force simulation runs on the UI thread. It already has useful foundations—Barnes-Hut forces, cooling, prewarming, LOD, cached colors, and label prioritization—but the rendering and simulation paths still need the actual GPU/Worker migration.

## Audit by view

| Surface | Current strengths | Primary bottleneck | Rework | Priority |
| --- | --- | --- | --- | --- |
| Kanban | Progressive first paint; IntersectionObserver; feature-rich cards, lanes, and ordering | All column/lane cells remain mounted; revealed cards only accumulate; full header/body rebuild; drag hit testing scans and measures many cards; manual-order writes are sequential | Horizontal column window + independent vertical card windows; keyed column/card controllers; bounded card pool; strict containment; spatial drag targets; queued thumbnails; batch order updates | P0 |
| Graph | Barnes-Hut layout, cooling, prewarm bounds, LOD | Canvas2D and simulation share the UI thread; every edge/node is redrawn; labels can approach quadratic overlap work; no viewport culling | Worker-owned layout with typed arrays; raw WebGL2 batched nodes/edges and Canvas2D fallback; viewport culling; cached text atlas or hybrid label layer; render only while dirty | P0 |
| Search | Incremental query narrowing; frame-budgeted append; viewport-bounded content resolution | Results DOM is cleared on updates; rows accumulate without an upper bound; scroll visibility checks read row layout | Shared fixed/estimated-height virtual grid; keyed row controllers and pool; stable result diffing; precomputed normalized search fields; retain bounded content resolution | P0 |
| Collection | Progressive append; offscreen retention placeholders; lazy images | Full structural rebuild after a large JSON signature; retained card DOM still relies on layout reads; expensive cards/images and many scrollbar controllers | Keyed section/card reconciliation; real grid/rail windows with bounded pools; shared thumbnail service; field-level invalidation; one scrollbar controller per active viewport | P0 |
| Timeline | Horizontal time virtualization; keyed lane/item reuse; render scheduler; existing metrics | Lane packing can be quadratic; every vertical lane remains mounted; no-date drawer is unbounded | Interval-based lane packing; vertical lane window; virtualized no-date drawer; preserve keyed horizontal renderer | P1 |
| Tree | Hidden renderers are destroyed; canvas modes avoid large DOM trees | Outline recursively renders every expanded row; canvases draw every placed node/edge; linear hit testing; layout rebuilt too often | Flattened visible projection + virtual outline rows; cache layout by topology/options; viewport culling and spatial index; WebGL only above a measured threshold | P1 |
| CMS | Pagination bounds normal pages; stable selection by path; fixed column sizing | Page DOM is fully rebuilt; page size `0` is unbounded; renderer duplicates Search table machinery | Adopt the shared virtual grid/reconciler; keep page controls as a data window; cache projections; retain conflict-safe batched writes | P1 |
| Table colors | Mutation batching, weak caches, signature checks, own-view exclusions, metrics | A document-body observer still receives nearly every UI mutation; some passes query whole roots/document | Observe active Bases/property containers; route added roots once; add missing own-view roots; move broad refreshes to idle; cache header/property maps | P1 cross-cutting |
| Calendar | Visible month is naturally bounded | Recreates static header, weekdays, grid, legend, and detail on each flush; selected-day detail can grow | Reuse the shell and keyed day cells; cache date projections; virtualize only oversized detail lists | P2 |
| Heatmap | Aggregated day model; bounded annual grid; tooltip names capped | Rebuilds the bounded grid and labels for routine updates | Keyed day cells; aggregation cache; style/text-only patches | P2 |
| Base view tabs | Debounced refresh and width measurement | Document-body observer; full tab rebuild; repeated width reads | Scope discovery to leaves/embeds; keyed tab buttons; cache widths until labels/font/container change | P2 cross-cutting |

## Correctness issues to fix during the rework

1. Kanban uses different composite cell keys in draw and reveal/prune paths (`column + NUL + lane` versus `column + space + lane`). Unify this behind one key helper before changing virtualization.
2. Extend Table Color's own-view exclusion list to every plugin-owned view root so plugin rendering cannot feed its global observer.
3. Treat unlimited CMS pages and Search “show all” as virtualized datasets, never as permission to mount every row.

## Shared performance substrate

Build shared primitives before independently optimizing each view:

1. **VirtualWindow** — range calculation with overscan, anchor preservation, estimated/measured sizes, and horizontal or vertical orientation.
2. **KeyedPool** — keyed controller reconciliation plus a bounded detached-controller pool.
3. **VirtualGrid** — pinned header, column sizing, row windowing, keyboard focus retention, and optional grouping. Search and CMS should share it.
4. **ThumbnailService** — concurrency-limited decoding, size-aware downsampling, object-URL cleanup, and LRU caching. Kanban and Collection should share it.
5. **LayoutWorker protocol** — versioned typed-array messages, cancellation, and stale-result rejection. Start with Graph; reuse only where profiling justifies it.
6. **DirtyScene scheduler** — render on data, camera, hover, selection, or animation changes; stop when idle.
7. **Performance telemetry** — extend `views.debug.performance` to Graph, Tree, CMS, tabs, model-building time, DOM counts, pool sizes, and frame percentiles.

## Delivery sequence

### Phase 0 — benchmark and guardrails

- Add deterministic fixtures at 100, 500, 1,000, and 3,000 entries.
- Record initial render, single-entry update, scroll/zoom/drag frame time, DOM nodes, heap trend, and time to settle.
- Add per-view visibility settings now. Default existing plugin views to visible so no workflow disappears during Early Access changes.
- Fix the Kanban cell-key bug and complete instrumentation before architecture changes.

### Phase 1 — highest-return UI work

1. Kanban two-axis virtualization and controller reuse.
2. Shared VirtualGrid, then migrate Search and CMS.
3. Collection keyed reconciliation, windowing, and thumbnails.

This phase attacks the largest DOM growth and rebuild costs without changing the data contracts.

### Phase 2 — actual Graph GPU migration

1. Separate graph model, simulation, and presentation state.
2. Move the existing force engine to a Worker and publish typed-array position snapshots.
3. Introduce a raw WebGL2 renderer for batched edges and nodes, retaining Canvas2D as a compatibility fallback.
4. Add viewport culling, dirty rendering, progressive buffer population, and label LOD.
5. Compare visual output and interactions against the current renderer before switching the default.

Raw WebGL2 is preferred initially over consuming Obsidian's private PIXI instance or adding a large renderer dependency. Re-evaluate only if text, accessibility overlays, or maintenance cost make a small explicit dependency worthwhile.

### Phase 3 — secondary views and global observers

- Timeline lane packing and vertical virtualization.
- Tree outline virtualization, canvas culling, and spatial hit testing.
- Table Color observer scoping and cached property maps.
- Keyed Calendar, Heatmap, and Base Tabs updates.

### Phase 4 — mobile and release hardening

- Test desktop and mobile thresholds, touch drag, keyboard navigation, zoom, theme changes, embeds, multiple simultaneous Bases, and plugin unload/reload.
- Verify listeners, observers, workers, textures, buffers, image URLs, and pooled controllers are released.
- Keep legacy renderers behind temporary settings until the new paths meet the benchmark gates.

## Acceptance gates

Use targets as regression gates, not as claims before measuring:

- DOM size stays bounded while scrolling large Kanban, Search, CMS, and Collection datasets.
- Desktop interaction frame p95 is at or below 16.7 ms; mobile p95 is at or below 33 ms in representative vaults.
- No task longer than 50 ms during steady scrolling, dragging, panning, or zooming.
- A single-entry data change does not rebuild an entire view.
- Graph main-thread frame work is independent of force-simulation size after Worker migration and settles to zero continuous frames when idle.
- Repeated navigation and view switching show no monotonic growth in observers, worker instances, GPU resources, object URLs, or detached DOM.
- Manual ordering performs the minimum required metadata writes and shows one coherent refresh.

## First implementation slice

The safest first slice is narrow and measurable:

1. add visibility controls;
2. add missing Graph/Tree/CMS/Tab metrics and the benchmark fixtures;
3. fix the Kanban composite key;
4. implement keyed Kanban columns plus bounded vertical card windows behind an opt-in setting; **implemented; user reports live validation as very smooth, quantitative trace still pending**
5. compare old/new traces before making the new renderer default.

That gives a native-quality Kanban foundation without giving up the plugin's richer Kanban, and it establishes primitives that reduce the cost of the remaining views.
