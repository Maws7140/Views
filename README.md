# Views

Views adds more ways to display [Obsidian Bases](https://help.obsidian.md/bases).

## CMS actions

CMS now includes **Actions / export / files** alongside its staged property editor,
with a visual step builder and optional advanced JSON editor.
Preview content/property workflows, rename/move/archive/duplicate/trash selected notes,
export CSV/JSON/Markdown/escaped HTML, save reusable workflows, or explicitly approve
JavaScript planners, installed Obsidian commands and desktop executables (including
Git). File-action history provides conflict-checked undo where possible; scripts and
external effects are not universally undoable. See [CMS workflows](docs/cms-workflows.md)
for the schema, examples, selection context, trust boundaries and storage limits.

## Charts

Choose **Views · Charts** in a base. Select a category property (or use the base's
Group by), then count notes or calculate sum, average, minimum, or maximum of a
numeric property. Bar, horizontal bar, line, pie, and donut layouts share the same
data. Missing numeric values are excluded from calculations, not treated as zero.
Pie and donut require non-negative values and a positive total. Select a category
in the chart or data table to open its contributing notes.

Line charts use categorical positions in the selected order, not a continuous
time axis. Base filters and limits still apply; charts do not query beyond them.

## List+

**Views · List+** presents base results as searchable, collapsible sections
with note icons and favorites. Pin a note to keep it in this view's Favorites.
Use **Customize sections** beside the search box to add, rename, reorder, or
remove sections. A section can include all base results, a folder and its
subfolders, or notes matching an exact property value. Cancel discards editor
changes; Save stores them in the base, without modifying note properties.

Before customization, sections follow the base's Group by. Favorites, custom
sections, and collapse state are per view. Rules never bypass the base's filters.
List+ is a Bases view that can be embedded or opened in a sidebar pane; it
does not replace Obsidian's application sidebar or add Notion's AI features.

Previously called Navigator. Its `views-navigator` type and saved section/favorite
keys are unchanged, so existing Bases keep working without migration.

## Explore

**Views · Explore** turns the current Base results into a vertical feed or horizontal
swipe strip. Choose Browse direction, Snap to notes, Feed height, and Show selected
properties in the view settings. Swipe/scroll normally, use Previous/Next, or focus
the feed and use arrow keys (Home/End jump to the first/last note).

Preview cards are windowed: only a small neighborhood is mounted. Vertical cards
show a fixed-height preview; horizontal cards let you scroll inside the note.
Read note opens the complete source. Markdown previews are capped at 24,000 characters;
other file types open in their native viewer rather than rendering inside the feed.

Customize actions sets per-view button labels, Lucide icons, order and behavior.
Like and Save default to the `favorite` and `saved` checkboxes. Buttons can toggle
a checkbox, set a scalar property, append a comment, or open the clicked note.
Comments append a new Markdown section to that note; there is no social network,
external service, script execution, or required Templater integration. Configuration
is staged until Save. Existing incompatible property types are not overwritten.

## Matrix

**Views · Matrix** groups the current Base results by Rows × Columns. Choose Note
cards or Aggregate values (count, sum, average, minimum, maximum). Non-count
calculations require a Numeric value property; missing measurements are excluded,
not treated as zero. Totals are calculated from all matching notes, not averages
of cell averages. Click a number to inspect the notes; drill-down includes notes
without a numeric measurement, so you can investigate missing data.

Cards can move between writable scalar note-property categories using drag/drop
or the touch/keyboard-accessible Move button. Both axis values are checked for
concurrent edits before either is updated. File/formula/list axes are display-only.
Moving to No value removes the property. List values are grouped as whole lists,
not expanded into multiple cells. Axis order follows the Base unless alphabetical
ordering is selected.

Large matrices show 12 rows × 12 columns per axis page, with five card previews per
cell and Show all for the rest. This bounds the Cartesian DOM without dropping data:
totals still cover all results and the axis controls expose every category.
