# Native Bases table icons

Views displays note icons beside the existing file-name and linked-note values in Obsidian's regular Table view. No extra icon column or custom table view is required. Native links keep their original text and navigation behavior.

## Choose an icon

- Select the icon beside a note in a native Bases table.
- Alternatively, use **Change note icon…** in the note's file menu, or run **Views: Change note icon** with a Markdown note active.
- Browse 395 named emojis by category or search words such as `education`, `coffee`, or `mood board`.
- Switch to **Icons** to search the Lucide icons available in Obsidian.
- **Show more** loads another batch of 120 choices. The initial grid stays bounded.
- Use arrow keys to move between grid choices. Enter or Space selects a focused choice.
- **Use custom** accepts an emoji, a Lucide name, or an existing supported installed icon-font descriptor.
- **Remove icon** deletes the note override, allowing a folder icon or the default page icon to appear.
- **Cancel** changes nothing. Save failures keep the picker open with an error.

The picker works offline. Emoji appearance follows the operating system's emoji font rather than downloading Notion artwork.

## Storage and settings

Icons are stored as a string in the Markdown note's `icon` frontmatter property, the same default property used by Collection and the other Views. Choosing an emoji stores the Unicode character; choosing a Lucide icon stores a name such as `lucide-book-open`.

Under **Settings → Views → General → Native table icons**:

- Turn table icons on or off without changing note data.
- Set a different note icon property if desired. Configure the same property in other Views if they should share it.
- Choose **None**, **Views folder rules**, or **Notebook Navigator** as the folder source.
- Enable or disable ancestor-folder inheritance.
- For folder rules, enter one `path=icon` mapping per line, such as `Projects=lucide-folder`. `/=lucide-vault` targets the vault root.

Native tables use the same note-first fallback chain as the existing Views. A note icon wins over inherited rules or Notebook Navigator assignments. Installed Notebook Navigator icon fonts continue to work through the existing shared renderer; the picker does not install external fonts or download providers.

Only Markdown notes receive editable table icons. Read-only file metadata, formulas, Base files and attachments are never rewritten by the picker. The file context menu and active-note command remain available even when table decorations are disabled.

## Validation

- `npm run build`
- `npm test`
- `node scripts/test-table-icons-live.mjs --live`, explicit opt-in SL smoke test using only `_Views icon verification/Sample.md` and its disposable native table. The fixture must already exist and be active in Vault. The script restores its note content and icon settings in `finally`.

The live test covers native table rendering, search, pagination, cancel, emoji and Lucide persistence, invalid input, remove, inherited folder rules, failed saves, toggle cleanup, recycled links and a custom frontmatter property.
