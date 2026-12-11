# Semantic property and identity icons

Views can label what a column *is* and what a value *refers to*, instead of placing
icons for decoration. The three kinds of icon stay separate:

| Icon | Meaning | Where it appears |
| --- | --- | --- |
| Property icon | The kind of data in the column | Table column header, left of the property name |
| Identity icon | Which folder or tag a value points at | Folder and tag values only |
| Value icon | A specific value of one specific property | Plain scalar property values |
| Repeated column icon | The column's own property icon, once per row | Every cell of a column that was switched on |

A value icon is scoped to its property. `Done` on `Status` and `Done` on `Project`
are two different values with two different icons.

## Precedence

Every lookup resolves in this order, and stops at the first hit:

1. An explicit Views override for that property, folder, tag or value.
2. The selected identity provider's own assignment.
3. Obsidian's native type icon for the property, or a restrained fallback
   (`folder-closed` for folders).

There is no inheritance between property and value icons, and no guessing from
words in a title: a folder called `Money` gets `folder-closed` until someone
assigns it something.

Folder inheritance is separate from note icon inheritance. With
**Inherit folder identity icons** on, a folder without its own assignment uses its
nearest assigned ancestor. Off, only the exact folder counts. Neither setting
changes whether notes borrow their folder's icon.

## Providers

- **Notebook Navigator** (default) reads that plugin's own folder, tag and property
  assignments through its public API.
- **Iconic** reads Iconic's `{icon}` assignment maps.
- **Views overrides only** ignores both.

Views never merges two providers and never writes into another plugin's settings.
Provider reads are guarded: if the plugin is absent, is loading, or has no entry,
the next tier applies.

Note that Iconic and Notebook Navigator store icons in different shapes and for
different property scopes. Only one of them is consulted at a time, chosen by the
setting above, so switching provider changes fallbacks but never deletes overrides.

## Choosing icons

- Right-click a column header and choose **Change property icon…**.
- Right-click a folder value, or click the folder identity icon, and choose
  **Change folder icon…**.
- Right-click a tag and choose **Change tag icon…**.
- Right-click a plain scalar value and choose **Set value icon…**.

All four open the same searchable picker as note and view-tab icons, so emoji,
Lucide names and installed icon-font names behave the same everywhere. Each has a
reset action that returns the identity to the provider or native default.

These menu items are added to the menu Obsidian already opened. Native items
(column hiding, sorting, summarising, property editing, tag actions) are untouched.

## Repeating the column icon in every cell

By default a column shows its icon only in the header. Right-click a column header
and choose **Repeat this icon in every cell** to put that same icon in front of every
row: `tags` for a tag column, `clock` for a modified-time column, `check-square` for a
checkbox column.

- The toggle is per column and off by default, so nothing repeats unless asked for.
- One icon per cell, not one per tag pill.
- Empty cells stay empty: a row with no value, no tag pill and no control keeps no
  repeated icon, so the icon is a content signal rather than column decoration.
  Real values still count, including `false` and `0`.
- The header keeps exactly one icon. When Obsidian redraws a header it appends its
  own type icon next to the injected one, so the injected icon now clears any
  native leftovers instead of letting the same glyph appear twice.
- The icon never takes a click: it is inert, so tag links, note links, editors and
  checkboxes behave exactly as before.
- A specific value icon wins over the repeated type icon in that cell.
- The choice is stored per property in `cellIcons` inside the assignments file, so it
  travels with the vault like the other assignments.

## Storage

Overrides live in one vault file:

```
Meta/Views/Icon assignments.json
```

```json
{
  "version": 1,
  "enabled": true,
  "provider": "notebook-navigator",
  "inheritFolderIcons": true,
  "properties": { "note.status": "flag" },
  "folders": { "Projects/Articles": "newspaper" },
  "tags": { "research/icons": "microscope" },
  "values": { "note.status": { "s:Done": "check" } },
  "cellIcons": { "file.tags": true, "file.mtime": true }
}
```

Because it is ordinary vault content, explicit overrides sync between machines like
notes do. Per-device plugin settings still hold the `tableIcons` options and the
note icon property, which are deliberately device-local.

Value keys carry their type so `1`, `"1"` and `true` never collide: `s:` string,
`n:` number, `b:` boolean. A broken or future-version file is left in place and
reported in a notice instead of being overwritten, so a newer machine cannot lose
assignments to an older one.

## What stays native

- Sorting, column resizing, column hiding, summarising and property editing are
  unchanged; header icons are inserted into the header's own icon slot and can be
  handed back at any time.
- Tags keep their links and their click behaviour. A tag icon sits inside the pill;
  clicking it still navigates to the tag.
- Link and note values are never decorated, so navigation and the per-row note icon
  from `docs/table-icons.md` are unaffected.
- Date, datetime and checkbox cells get no value icons on purpose: their own
  controls already communicate what they are. They can still carry a repeated
  column icon when that column is switched on and the cell holds a value.
- Summaries and value colour seeds ignore identity glyphs, so an icon cannot change
  the accent colour of a cell.

Turning off **Enable property and identity icons** removes every injected icon and
restores the native header icons immediately, without touching the assignments file.
