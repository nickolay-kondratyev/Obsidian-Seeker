# Seeker

**Find anything in your vault — even when you don't remember the exact words.**

Seeker is hybrid search for Obsidian. It combines meaning-based (semantic) search with classic keyword search, so it finds buried notes in large, messy vaults. Everything runs inside Obsidian on your device: no API keys, no servers, and your notes never leave your machine.

![Seeker search with the results board](https://raw.githubusercontent.com/nickolay-kondratyev/Obsidian-Seeker/main/docs/images/search-results-board.png)

## Features

- **Hybrid search** — semantic + keyword ranking, tuned and evaluated for relevance on vaults of tens of thousands of notes.
- **Semantic search on or off** — a switch in the search box. Off means text search only, and the embedding model is never loaded. See [below](#semantic-search-on-or-off).
- **Results board** (desktop) — your results as colored tiles beside the list: green for notes you opened or changed just now, blue for older ones (you can change the colors), with shapes for their tags. See [below](#results-board).
- **Similar notes** panel — the notes most like the one you are reading, as a map plus a ranked list. See [below](#similar-notes).
- **Inline filters** with autosuggestions — narrow by tag, folder, property, date or folder note right in the search box. No syntax to learn: click the search icon to pick a filter from a menu. See [below](#filters).
- **Direct matches and simple search** — pin notes by a frontmatter id, and list every note that mentions a ticket id without loading the embedding model. See [below](#direct-matches-and-simple-search).
- **Last visited files** — open search and your last visited files are already listed: press `Enter` to go back to the last one. See [Before you type](#before-you-type).
- **Recently opened** — find the notes you looked at today or this week with the **Search: opened today** / **Search: opened in last 7 days** commands, or the `opened-after:` filter. Opens on your other devices count too. See [Commands](#commands).
- **52 languages** (plus code).
- **Notes, Bases and Canvas** — indexes markdown notes, Bases (`.base`) and Canvas boards (`.canvas`). Opening a Canvas result jumps to the matching card when it can.
- **Text inside images** (OCR) — screenshots, whiteboard photos and scanned pages become searchable. See [below](#image-ocr).
- **File dates on every result** — each result shows how long ago the file was last modified and created (on this device), e.g. `33m ago`, `2:33h ago`, `5 days 3h ago`. Lists ordered by last opened (the empty search box, filters only) also show when you last opened each file. Hover for the exact time in ISO 8601 in your local time zone (e.g. `2026-12-15T09:41:03+01:00`).
- **Folder and file names count** — `tom links kindle` finds `person/Tom/links/send-to-kindle.md`.
- **Mobile support** with an index that syncs across your devices.

## Getting started

1. Install the Seeker plugin in your vault and enable it.
2. In Seeker's settings, click **Build index**. Seeker scans your vault (typically 1–3 minutes; longer for very large vaults).
3. Click the binoculars icon in the left ribbon (or run the **Search** command) and start typing.

The first index downloads the embedding model once per device (see [Network use](#network-use)).

## Commands

| Command | What it does |
|---|---|
| **Search** | Search the whole vault. The binoculars icon in the left ribbon does the same. |
| **Search in current folder** | Search only the active note's folder and its subfolders. Opens search with the folder pre-activated as a `path:"Folder/*"` filter pill you can remove; type words straight after it. |
| **Search: opened today** | List the notes you opened today (on any of your devices), most recent first. Opens search with `opened-after:0d` pre-activated as a filter pill; type words straight away to search within them. |
| **Search: opened in last 7 days** | Same, for today and the 7 days before it (`opened-after:7d`). |
| **Custom search commands** | Create your own saved searches — see [below](#custom-search-commands). |
| **Open similar notes** | Open the Similar notes panel in the right sidebar. Running it again brings the panel forward. |

### Custom search commands

Run **Custom search commands** from the command palette (or open **Settings → Seeker → Commands** and click **Manage commands**). Give a command a name and a query — words, filters, or both — and save it. Each saved command appears in the palette as **Search: \<name\>** and opens the search window with its filters already active as pills and any words pre-filled — type straight away to add to the query.

| Name | Query | What it finds |
|---|---|---|
| Opened since yesterday | `opened-after:1d` | Notes you opened since yesterday (also notes modified in that time, unless you turn that off — see [Filters](#filters)) |
| Work notes | `path:"Work/*"` | Notes under the Work folder and its subfolders |
| Open drafts | `[status:draft] -done` | Notes with `status: draft` that do not mention "done" |
| Recent meetings | `tag:#meeting after:7d` | Meeting notes modified in the last 7 days |
| Folder notes | `is:folder-note` | Only notes named like their folder |

Combine words and filters in the same query, e.g. `tag:#project path:"Work/*" roadmap`. Rename a command and its palette hotkey still works; delete its row and save to remove the command.

Inside the search window:

| Key | Action |
|---|---|
| `↑` `↓` | Move through results. When the search box is empty: through your recent searches and last visited files |
| `Enter` | Open the selected file, or re-run the selected recent search. After a tag (`#blocks`): filter by the tag as you typed it |
| `Cmd/Ctrl + Enter` | Open in a new tab (configurable in settings) |
| `Tab` | Accept the autosuggestion. For tags, `Ctrl+Space` does the same |
| `Shift + Enter` | Insert a link to the result into the current note |
| `Cmd/Ctrl + N` | Create a note at the top of the vault, named after the typed words (filters left out), or open it if it exists. Empty box: an untitled note |
| **copy link** (footer) | Copy a shareable `obsidian://` link that reopens this search |
| `Esc` | Close |

With the mouse: click opens, `Cmd/Ctrl`-click opens in a new tab, `Shift`-click inserts a link.

## Search window size and position

On desktop, drag the top edge of the search window to move it, or its sides, bottom or bottom corners to resize it. It reopens the way you left it on that device. To go back to the default, double-click the top edge or use **Settings → Display → Reset window**.

## Results board

On desktop, the search window shows a board next to the list, with one tile per result in the same order:

- **Color = when you last touched the note**, that is, opened or changed it. Green: in the last 20 minutes. It then fades to blue, which means an hour ago or more. Change both colors and times under **Settings → Tile colors**; your changes show on the next search.
- **Shape = its tags**, such as a triangle for `#fail`. See [Shapes](#shapes).
- Hover over a tile to select that result in the list. Click it to open the note.

The board shows when the Obsidian window is wide enough, and hides when you make the search window narrow. Drag the divider to resize it, double-click the divider to reset it. Turn it off under **Settings → Display → Show results board**.

### Shapes

A note with one of these tags gets a shape on its tile:

| Tags | Shape | Color |
|---|---|---|
| `#fail`, `#failure` | Triangle | Red |
| `#decision` | Diamond | Orange |
| `#wait` | Square | Dark blue |
| `#important`, `#imp` | Circle | Black |
| `#action` | Square | Lime |
| `#stuck` | Hexagon | Red |
| `#pinned` | Star | Pink |

- **Several rules match?** The shapes are nested, and the first rule in the list is the outermost.
- **Whole tags only**, in upper or lower case: `#wait` does not match `#waiting` or `#wait/reply`.
- **Change them** under **Settings → Shapes**: tags, shape, color and order. Your changes show on the next search.

The Ticket Explorer plugin can use the same rules. Other plugins can read them too: see the [API](https://github.com/nickolay-kondratyev/Obsidian-Seeker/blob/main/API.md).

## Similar notes

![Similar notes panel](https://raw.githubusercontent.com/nickolay-kondratyev/Obsidian-Seeker/main/docs/images/similar-notes.png)

Run **Open similar notes** to open a side panel that follows the note you are reading and shows the notes most like it — as a map (desktop) and a ranked list. Click any note to open it.

- **Instant** — it reuses the index Seeker already built; no extra model work.
- **Two ways to compare** (tuning icon): **Best matching section** (default) finds notes that share a strong section with yours; **Whole note average** compares the notes as a whole.
- **Map only** — drag the line between the map and the list to resize them; drag it to the bottom (or untick **Show note list** under the tuning icon) to hide the list. Double-click the line to reset.
- It only does work while the panel is visible.
- It needs [semantic search](#semantic-search-on-or-off) to be on. When it is off, the panel says so.

### Before you type

With an empty search box, Seeker lists your recent searches and, below them, the files you visited last. Files modified last fill the rest of the list. The note you are in is left out. The first file is selected, so `Enter` opens it. Until the vault is indexed, the window shows how to index it instead.

For the visits, Seeker uses the [Visit History](https://community.obsidian.md/plugins/visit-history) plugin when it is installed and enabled. It counts visits by everyone who uses the vault, on all devices. Without it, Seeker uses its own record of the files you opened, and a small info icon in the search box explains how to get the plugin. Seeker waits at most one second for the plugin; when it answers later, the same icon says that visits can be missing from the list. The same visits decide what `opened-after:` finds, and the order when you type only filters (`#project`, `parsing/`, `after:7d`).

## Semantic search on or off

The **Semantic** switch at the end of the search box turns meaning-based search on or off (keyboard: `Ctrl+S`, or `Cmd+S` on Mac, while the search window is open). The current search runs again at once, and Seeker remembers your choice. The same switch is under **Settings → Model & performance**. It is on by default.

While it is off:

- Seeker never loads the embedding model, so it needs no memory for it and no download.
- Only notes that contain your words are listed, ranked by text match, title and recency. Filters, direct matches and file names work as before.
- New and changed notes are indexed for text, so you find them at once.
- [Similar notes](#similar-notes) are not available.

When you turn it on again, Seeker embeds the notes that changed in the meantime in the background.

## Fast searches (no model)

Seeker uses its embedding model only when your words need it. These searches skip it, so they also work before the model has loaded, or offline:

| You type | Example | What you get |
|---|---|---|
| Only filters and tags, in any mix | `#project`, `path:"Work/*"`, `created-after:2026-11-26 #project work/`, `filter:budget` | The matching notes, last visited first, then last modified (see [Before you type](#before-you-type)) |
| Only an id, with **Simple search** turned on | `tid_724_e` | Exact matches, then mentions (see [Direct matches and simple search](#direct-matches-and-simple-search)) |

Anything else uses the model, unless [semantic search is off](#semantic-search-on-or-off). With a filter, the filter goes first and only the notes that pass it are ranked: `#project roadmap` ranks the `#project` notes for "roadmap". The one shortcut is an [exact file name](#exact-file-names): that file is listed at once, while the full search still runs.

These filter searches appear as you type, even while Seeker is indexing; notes still being indexed join the list when that is done. A search that excludes or requires a word (`-draft`, `f:budget`) takes a moment longer, because Seeker has to read the note text.

## Filters

Type these in the search box alongside your words. Autosuggestions help you complete them. While the last filter is not finished (`filter:`, `fm:status:`, `path:"My Fo`), the search window asks you to finish it and does not search. A search made only of filters and tags lists the matching notes [without the embedding model](#fast-searches-no-model).

Or click (tap on mobile) the search icon at the left of the search box: it opens a menu of these filters. Pick one, then pick a value (a tag, a folder, a date…) and the filter is added next to what you already typed. Each row also shows the syntax, so you can type it directly next time.

| Filter | Example | Meaning |
|---|---|---|
| Tag | `#project`, `#area/work` | Notes with a tag that starts with what you typed: `#blocks` finds `#blocks`, `#blocks/urgent` and `#blocks-some-stuff`. Capitals don't matter. `Enter` or `Space` keeps the tag as you typed it, even when only longer tags exist; to take a suggested tag, press `Tab` or `Ctrl+Space`, click it, or go to it with the arrow keys and press `Enter`. Type several to get notes with any of them. Tags with no other words list the notes right away, last visited first (see [Fast searches](#fast-searches-no-model)). With other words, the search ranks only the tagged notes. Tags in frontmatter and in the note text both count. |
| Folder | `path:"Work/*"` | Notes under a folder |
| Folder word | `parsing/`, `projects/parsing/` | Only notes under that folder. See [Folder shortcuts and aliases](#folder-shortcuts-and-aliases). |
| Property | `[status:draft]`, `[status:"done"]` | Frontmatter contains / exactly equals the value |
| Property starts with | `fm:status:open`, `frontmatter:status:!closed` | `fm:` is short for `frontmatter:`. The property starts with the value: `open` also finds `open_p1`, and in a list one item is enough. `!` leaves those notes out: `!closed` hides `closed` and `closed_dropped`, and keeps notes without that property. Capitals don't matter. Quote a value with spaces: `fm:status:"in progress"`. Several filters: a note must pass all. `fm:tags:` also counts tags in the note text. Once committed (Space or Enter), it shows as a `frontmatter:` pill; a typed quoted value with spaces stays as text and filters the same. |
| Number property | `[rating>3]` | Numeric comparison on a number property |
| Date | `after:2026-01-01`, `before:2026-06`, `after:7d` | By the note's date (file modified time, or the date property picked under **Recency bonus** in settings). Spans count back from today: `7d` days, `2w` weeks, `3m` months, `1y` years — `after:7d` is the last 7 days. The menu also offers last 7 / 30 / 90 days. |
| Created | `created-after:2026-11-01`, `created-after:7d` | Notes created on or after the date — same dates and spans as `after:`, and `0d` is today. Uses the note's `created` property; without one, the date property picked under **Recency bonus** in settings; without either, the file's creation time on this device, which can be the day sync delivered the file. The file's modified time never counts. |
| Last opened | `opened-after:2026-11-01`, `opened-after:7d` | Notes you opened on or after the date — same dates and spans as `after:`, and `0d` is today. On its own it lists the most recently opened first. Opens on your other devices count once sync delivers them. Seeker records opens from when you installed or updated to a version with this filter; with the Visit History plugin it also knows earlier visits (see [Before you type](#before-you-type)). By default it also lists notes **modified** in that time, so edits made outside Obsidian (by someone else, git, or a script) show up too; turn off **Opened-after includes modified notes** under **Settings → Relevance → Advanced relevance settings** to list only opened notes. The menu offers today / last 7 / last 30 days. |
| Folder notes | `is:folder-note` | Only notes named like the folder they sit in, e.g. `Projects/Alpha/Alpha.md` (capitals don't matter). A note next to its folder (`Projects/Alpha.md` beside `Projects/Alpha/`) does not count, and neither do images. On its own it lists the last visited folder notes first, then the last modified. |
| File type | `.canvas`, `.md` | Only canvases, or only markdown notes. Type it as its own word anywhere in the box (`readme.md` is still a normal search word). Type both to allow both. `.ca` + Tab completes to `.canvas`. On its own it lists the last visited of those files first, then the last modified. |
| Contains word | `filter:budget`, `f:budget`, `f:"two words"` | Only notes whose title or text contains the whole word (capitals don't matter; singular and plural count as the same). Quoted words must stand next to each other. Several filters: a note must pass all. It turns into a pill as you type; Space or Enter returns to the search text, and ← / → or a click goes back into the pill to edit the word. |
| Exclude | `-draft` | Leave out notes containing the word |

### Folder shortcuts and aliases

Type a folder word ending in `/` to show only notes under that folder: `parsing/` matches `parsing/a.md`, `parsing/sub/a.md` and `Projects/parsing/a.md`, but not `myparsing/a.md` or a root file `parsing.md`. A nested path like `projects/parsing/` matches only notes under that contiguous folder path, at any depth. Capitals don't matter, and typing several folder words shows notes under any of them. The word is removed from the search text and combines with your other filters. Once committed (Space, or Enter on desktop), it shows as a removable pill in the search box, so an active folder filter is visible and can be removed with one click.

Under **Settings → Seeker → Folder aliases** you can map a short folder word to another folder. With `cth/` → `comm-to-human/`, typing `cth/` matches notes under both `cth/` and `comm-to-human/`. Aliases can point at other aliases. Typing the target folder (`comm-to-human/`) matches only that folder. Folder names with spaces cannot be typed as one word: add an alias for them (e.g. `dn/` → `Daily notes/`) or use `path:"Daily notes/*"`.

### Search aliases

Under **Settings → Seeker → Search aliases** you can give a short word a longer search text. With `cth` → `comm-to-human/`, type `cth` and press `Tab` or `Ctrl+Space`: the word is replaced by the `comm-to-human/` folder filter, shown as a removable pill. The search text can be any filter (`#project`, `f:budget`, `after:7d`), several of them, or plain words. Capitals in the alias don't matter.

For notes you opened today, add `today` → `opened-after:0d`: `0d` means since the start of today, counted on the day you use the alias. `week` → `opened-after:7d` gives the last 7 days. By default, `opened-after:` also lists notes modified in that time (see [Filters](#filters)).

Until you press one of these keys, the alias stays a normal search word. If you have moved into the suggestion list (arrow keys or pointer), `Tab` (for tags also `Ctrl+Space`) accepts the highlighted suggestion instead.

On a Mac, `Ctrl+Space` may be taken by the system to switch the keyboard language. `Tab` works without any change. To use `Ctrl+Space` in Seeker (aliases and tag suggestions), turn that shortcut off in the macOS keyboard settings.

## Exact file names

Type the exact name of a file (`tmp` for `tmp.md`; capitals don't matter) and it is listed right away, marked **File name match**, while the rest of the search runs below it. It stays first when the other results arrive, so you can press Enter at once. This works even while the model loads or before the vault is indexed. It also works with filters; a note that is not indexed yet is then listed only if the filters are about its path, file type or last-opened time, because tags, properties, dates and words come from the index. It lists at most five files that share the name.

A pasted path works too: the absolute path (`/Users/me/MyVault/inbox/tmp.md`), the path inside the vault (`inbox/tmp.md`), or only its last part (`projects/inbox/tmp.md` for `work/projects/inbox/tmp.md`). An absolute path is recognized by the name of the vault folder, so it also works when it was copied on another device.

It works with filters too: `opened-after:7d tmp` lists `tmp.md` only if it passes that filter (see [Filters](#filters)). A filtered match must be indexed. It appears a moment later when the index is still being read, or when the search excludes or requires a word (`-draft`, `f:budget`).

## Direct matches and simple search

Under **Settings → Seeker → Direct matches** you can give Seeker a pattern for an id used in your notes. The default rule matches ticket ids such as `tid_724_e` against the note's `id` property: searching `tid_724_e` shows the note with `id: tid_724_e` first, marked **Direct match**, above the normal hybrid results. It is listed as soon as you type the id; the other results follow.

Turn on **Simple search** for a rule to answer search queries that are only a matching id, plus optional filters (`tid_724_e`, `tid_724_e #action`, `tid_724_e path:"Work/*"`), without loading the embedding model — it works on a cold start, offline, or after a failed model load. Simple search shows:

1. notes whose property equals the id (**Direct match**),
2. notes that mention the id in their title, text, or property values (**Mentions**),
3. the other notes matching your filters, most recent first.

All filters (`#tag`, `path:`, dates, `-term`, `filter:word`) still apply. With the toggle off, the same query runs hybrid search as before.

While simple search is active, the search window shows a **Simple search** indicator (exact matches first, then mentions — no embedding model) and hides the results board so results use the full width. The board returns for other searches.

## Image OCR

Seeker can read the text in your images so it turns up in search. It is **on by default**; toggle it under **Settings → Index (advanced) → Index text in images (OCR)**.

- **Only desktops do the work.** A desktop reads images in the background; phones and tablets never do. They use the text a desktop already extracted and synced, so images become searchable everywhere without draining a phone's battery.
- **Each image is read once.** The text is cached as one small file per image under `<your index folder>/ocr/` inside the vault, so it syncs with everything else and no image is read twice across your devices.
- **Formats:** `png`, `jpg`, `webp`, `gif` and `bmp`. `svg` and `heic`/`heif` are skipped (the settings tab shows how many).
- **Languages:** by default your Obsidian language plus English. You can set an explicit list of [tesseract language codes](https://tesseract-ocr.github.io/tessdoc/Data-Files-in-different-versions.html) (e.g. `eng deu fra`) in settings. Changing languages does not re-read cached images — use **Rebuild OCR cache** for that.
- **Managing the cache:** the settings tab shows how many images are cached and how much space they use. **Clear OCR cache** removes them all; **Rebuild OCR cache** re-reads every image.

## Excluding notes

Two settings under **Settings → Index (advanced)** keep notes out of search:

- **Honor excluded folders** (on by default) — skips whatever you listed in Obsidian's **Settings → Files & Links → Excluded files**.
- **Exclude archive folders** (off by default) — skips every note inside a folder with your archive folder name, at any depth. The name defaults to `_archive`; change it in **Archive folder name**, shown once the toggle is on. Matching ignores capitalization and needs the whole folder name: with `_archive`, both `_archive/old.md` and `Projects/_Archive/2024/plan.md` are skipped, while `Projects/_archive.md` and `my_archive/plan.md` are not. Changes update the index in the background; no reindex needed.

## How it works

Seeker embeds your notes with a local embedding model (by default the IBM Granite multilingual model, ~100 MB) and blends those semantic scores with a keyword (BM25) ranker. Each note's folder path and file name are part of what the model reads, so where a note lives counts toward matches (moving a note re-embeds it). Indexing, embedding and ranking all happen inside Obsidian.

The original Seek documentation also applies to Seeker: the [user guide](https://publish.obsidian.md/rmm/Seek+Documentation/About+Seek) and [relevance tuning and evaluation](https://publish.obsidian.md/rmm/Seek+Documentation/Seek+Evaluation+%26+Development).

## Performance: use your GPU

Seeker indexes on your GPU (WebGPU) when it can and falls back to the CPU otherwise. Search works either way, but indexing on the CPU is much slower. If Seeker is on the CPU, the top of its settings tab says so and a pop-up appears when a full reindex starts.

### WebGPU on Linux

Obsidian on Linux often ships with WebGPU disabled. The fix is a few launch flags — see the step-by-step guide: [WebGPU on Linux](https://github.com/nickolay-kondratyev/Obsidian-Seeker/blob/main/README_WEBGPU_LINUX.md).

## Network use

Seeker runs the embedding model locally, but downloads the model and its runtime **once per device**, the first time you index a vault:

- **Model weights** from **Hugging Face** (`huggingface.co`) — the IBM Granite multilingual embedding model (~100 MB, quantized).
- **The transformers.js runtime** (the library that runs the model) from the **jsDelivr CDN** (`cdn.jsdelivr.net`).

With **image OCR** on (desktop only), the OCR engine and language data are also downloaded **once per device**:

- **The tesseract.js runtime and its WebAssembly core** from the **jsDelivr CDN** (`cdn.jsdelivr.net`).
- **Language packs** (one per language, a few MB each) from the **tessdata CDN** (`tessdata.projectnaptha.com`).

These assets are cached on-device afterward, so there are no repeat downloads and Seeker works fully offline once they are in place. Only these assets are ever fetched. No note content, image data, query text, or usage data is transmitted.

## Privacy and local logging

Seeker writes diagnostic logs (indexing progress, search activity, and errors) to local files inside your vault to help debug performance and relevance. These logs stay on your device and are never transmitted. You can also generate a search and relevance diagnostics report of your recent searches, with note titles and metadata (no note content); it is written to Seeker's local plugin folder.

Seeker also logs how long each search takes: the time to the first results and to the full results, by kind of search (frontmatter match, file name, tag, filter, semantic). These entries contain no query text. The **Generate logging report** button in Settings shows the typical (p50) and slow (p95) times.

Seeker sends no logs or data about your index or your queries to anyone.

## For developers

Building, testing and releasing: see [README_DEVELOPERS.md](https://github.com/nickolay-kondratyev/Obsidian-Seeker/blob/main/README_DEVELOPERS.md).

## License and attribution

Seeker is a fork of [Obsidian-Seek](https://github.com/ryan-manor/Obsidian-Seek) by Ryan Manor, maintained by [nickolaykondratyev](https://github.com/nickolay-kondratyev) at [nickolay-kondratyev/Obsidian-Seeker](https://github.com/nickolay-kondratyev/Obsidian-Seeker). The fork was started to add Canvas and image OCR support and to flag clearly when indexing is not using the GPU, since the original does not take outside contributions ([context](https://github.com/ryan-manor/Obsidian-Seek/issues/6)).

Like the original, Seeker is released under the MIT License (see [LICENSE](https://github.com/nickolay-kondratyev/Obsidian-Seeker/blob/main/LICENSE)). The original copyright notice is retained alongside the fork's.

It builds on:

- [transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0) — on-device model inference.
- [IBM Granite embedding models](https://huggingface.co/ibm-granite) (Apache-2.0) — the embedding model.
- [MiniSearch](https://github.com/lucaong/minisearch) (MIT) — keyword (BM25) search.
- [tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) — on-device image OCR (desktop only).
