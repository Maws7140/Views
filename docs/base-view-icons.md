# Icons for named Base views

Each named view in a Base can have its own icon, independent of its layout type. Two Table views can use different icons without affecting each other or other Base files.

## Set or reset an icon

- Select the icon on a horizontal view tab. Selecting the tab's name still switches views.
- Alternatively, right-click a view tab and choose **Change view icon…**.
- With a tab focused, press **F2** to open the picker.
- In the native Views selector, select the icon beside the view's name. This also works with horizontal tabs turned off and lets you edit an inactive view.
- Choose an emoji, an installed Obsidian/Lucide icon, or a supported installed icon-font descriptor using the shared offline picker.
- **Reset to view default** removes the customization. **Cancel** changes nothing.

The customized icon appears in the horizontal tab, native Views selector, active selector button, and narrow-width overflow menu. Standalone and embedded Bases use the same assignment.

## Storage and behavior

The plugin stores a `viewsIcon` option on the individual view configuration inside the `.base` file using Obsidian's own config writer:

```yaml
views:
  - type: table
    name: All items
  - type: table
    name: Reading queue
    viewsIcon: lucide-book-open
```

This is distinct from a note's frontmatter `icon` and the existing `iconProperty` setting for row icons. It does not change the view type, filters, sorting or display name. Native rename and reorder keep the override on the same config, and native duplicate carries its source view's settings. Reset deletes only the override. Because the option is in the Base file, it travels with vault content rather than device-local plugin settings.

If a view or Base is replaced while its picker is open, the pending write is rejected rather than redirected to a different view. An invalid or unavailable icon falls back to the view-type icon. Native controller access is guarded; unsupported hosts show a notice rather than attempting a YAML rewrite.

## Validation

- `npm run build`
- `npm test`
- `node scripts/test-base-view-icons-live.mjs --live`

The explicit live smoke test requires a disposable `_Views view-icon verification/Views.base` with **All items**, **Reading queue**, and **Gallery** views open in SL Vault. It restores fixture content and tab preferences afterward. It covers cancel, per-view emoji persistence, inactive-view editing, Lucide search, native selector consistency, overflow, rename/reorder, tabs disabled, reset, and stale/deleted-view rejection.
