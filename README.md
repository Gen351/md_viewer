# Markdown Viewer Editor

A modern, minimal single-page Markdown editor with live preview, built with vanilla HTML, CSS, and JavaScript. No build step, no dependencies to install — just open `index.html` in your browser.

## Architecture Overview

The app is structured as a **single IIFE** (`src/js/app.js`) that encapsulates all logic. It follows a **state-driven, event-based** architecture:

```
User Input (keyboard/toolbar) → State Update → Debounce (100ms) → Render → Preview
                                                                              ↓
                                                        per-tab session persistence
```

### Initialization Sequence
1. `cacheElements()` — grabs all DOM references by ID
2. `loadState()` — restores preferences (theme, Markdown mode, math, code theme, zoom) from `localStorage`, and this tab's document (content, filename, view mode, split) from its per-tab `sessionStorage` (see [Per-Tab State](docs/PER_TAB_STATE.md)); a one-time migration adopts any legacy `localStorage` document into the first tab that loads
3. `applyTheme()` — sets `data-theme` attribute on `<html>`
4. `applyViewMode()` — toggles `.hidden` class on panes
5. `applyMathSpacing()` — restores the display-math spacing slider/`--math-display-gap`
6. `applyMarkdownMode()` — restores the Standard Markdown toggle and locks Math controls when active
7. `configureMarked()` — creates the site and standard `marked.Marked` instances with custom renderers (heading anchors/IDs, link targets)
8. `bindEvents()` — attaches all event listeners
9. `renderPreview()` — renders initial content
10. `updateFilenameDisplay()` — shows the filename badge if present and sets the tab title to the filename (or `MdViewer` when no file is open)

### State Management

All app state lives in a single `state` object:

| Property | Type | Description |
|----------|------|-------------|
| `viewMode` | `string` | `'focus'`, `'split'`, or `'view-only'` |
| `split` | `number` | Editor fraction in split mode, `0.2`–`0.8` (default `0.5`) |
| `theme` | `string` | `'light'` or `'dark'` |
| `content` | `string` | Current editor text |
| `filename` | `string` | Name of the opened/saved file |
| `fileHandle` | `FileSystemFileHandle \| null` | Handle for direct file writes (File System Access API) |
| `mathMode` | `string` | `'off'`, `'inline'`, `'display'`, `'dollars'`, `'latex'`, or `'all'` |
| `mathSpacing` | `number` | Display-equation spacing in rem, `0`–`3` (default `1`) |
| `markdownMode` | `string` | `'site'` (default) or `'standard'` (plain GFM) |
| `codeTheme` | `string` | `'auto'`, `'github'`, `'github-dark'`, `'monokai'`, `'dracula'`, or `'nord'` |
| `zoom` | `number` | Shared content zoom, `0.5`–`2.0` (default `1`) |

### Storage Keys

Document state is **per-tab** (`sessionStorage` — each tab keeps its own file, view mode, and split, so tabs can't overwrite each other's documents; see [Per-Tab State](docs/PER_TAB_STATE.md)). Preferences are shared across tabs (`localStorage`).

| Key (`sessionStorage`, per-tab) | Stores |
|-----|--------|
| `md-editor-view-mode` | This tab's view mode (`'focus'` / `'split'` / `'view-only'`) |
| `md-editor-split` | This tab's editor pane fraction for split mode |
| `md-editor-content` | This tab's editor content (auto-saved on commit, throttled) |
| `md-editor-filename` | This tab's opened/saved filename |

| Key (`localStorage`, shared) | Stores |
|-----|--------|
| `md-editor-theme` | Current theme (`'light'` / `'dark'`) |
| `md-editor-math-mode` | Selected math rendering mode |
| `md-editor-math-spacing` | Display-equation spacing in rem (`0`–`3`, default `1`) |
| `md-editor-markdown-mode` | Markdown flavor (`'site'` or `'standard'`) |
| `md-editor-code-theme` | Selected code highlighting theme |
| `md-editor-zoom` | Shared content zoom level |

### DOM Element IDs

| ID | Element | Purpose |
|----|---------|---------|
| `appMain` | `<main>` | Flex container for editor + preview panes |
| `editor` | `<textarea>` | Markdown input area |
| `editorPane` | `<div>` | Left pane wrapper (`.pane.editor-pane`) |
| `preview` | `<div>` | Rendered HTML output container |
| `previewPane` | `<div>` | Right pane wrapper (`.pane.preview-pane`) |
| `paneDivider` | `<div>` | Draggable split handle (`role="separator"`, Split mode only) |
| `snapHint` | `<div>` | Snap-collapse hint badge shown while a collapse is armed |
| `btnBold` | `<button>` | Bold formatting |
| `btnH1` | `<button>` | Heading 1 insertion |
| `btnItalic` | `<button>` | Italic formatting |
| `btnList` | `<button>` | Bullet list insertion |
| `btnLink` | `<button>` | Link insertion |
| `btnCode` | `<button>` | Inline code formatting |
| `btnFocus` | `<button>` | Focus view mode |
| `btnSplit` | `<button>` | Split view mode |
| `btnViewOnly` | `<button>` | View-only mode |
| `btnZoomOut` | `<button>` | Zoom content out (disabled at 50%) |
| `btnZoomReset` | `<button>` | Shows current zoom %, click resets to 100% |
| `btnZoomIn` | `<button>` | Zoom content in (disabled at 200%) |
| `btnOpen` | `<button>` | Open file picker |
| `btnSave` | `<button>` | Save file |
| `btnShare` | `<button>` | Share dropdown trigger (Copy link / QR code) |
| `shareMenu` | `<div>` | Share options menu (`.menu`, gear-menu style) |
| `btnShareCopy` | `<button>` | Copy share link (existing `shareFile` flow) |
| `btnShareQr` | `<button>` | Show share link as a QR code (`shareAsQr`) |
| `qrCode` | `<div>` | Generated QR SVG container inside the share modal |
| `qrLink` | `<p>` | Share link text under the QR code (`textContent`, click-selectable) |
| `qrCopyBtn` | `<button>` | Copy-link button inside the QR modal |
| `btnPdf` | `<button>` | Export preview as PDF (native print dialog) |
| `btnTheme` | `<button>` | Toggle light/dark theme |
| `shareModal` | `<div>` | Share feedback modal overlay (`.modal-overlay`) |
| `shareModalTitle` | `<h2>` | Modal title |
| `shareModalMessage` | `<p>` | Modal message |
| `shareModalClose` | `<button>` | Modal close button |
| `mathjaxScript` | `<script>` | MathJax library tag (load detection) |
| `menuBtn` | `<button>` | Settings menu (gear) trigger |
| `settingsMenu` | `<div>` | Settings menu panel (`.menu`) |
| `mathMenuBtn` | `<button>` | Math flyout parent row |
| `mathFlyout` | `<div>` | Math mode options (`.flyout`) |
| `mathSpacing` | `<input type="range">` | Display-math spacing slider (0–3rem) |
| `mathSpacingValue` | `<output>` | Live slider value readout |
| `codeMenuBtn` | `<button>` | Code Themes flyout parent row |
| `codeFlyout` | `<div>` | Code theme options (`.flyout`) |
| `btnStandardMode` | `<button>` | Standard Markdown toggle (`role="menuitemcheckbox"`) |
| `hljsTheme` | `<link>` | Active highlight.js theme stylesheet (swapped on demand) |
| `hljsScript` | `<script>` | highlight.js library tag (load detection) |
| `fileInput` | `<input type="file">` | Hidden file input (fallback for open) |
| `filenameDisplay` | `<span>` | Shows current filename badge |

## Features

### View Modes

Three mutually exclusive modes controlled by CSS class toggling:

| Mode | Editor Pane | Preview Pane | CSS Behavior |
|------|-------------|--------------|--------------|
| **Split** | Visible | Visible | Both `flex: 1` |
| **Focus** | Visible | Hidden | Preview gets `.hidden` → `flex: 0 0 0; opacity: 0; pointer-events: none` |
| **View-Only** | Hidden | Visible | Editor gets `.hidden` → same collapse behavior |

Mode is persisted per-tab (`sessionStorage`) and restored on load/reload of that tab. `Escape` key resets to Split.

### Content Zoom

`+` / `−` buttons beside the view-mode switcher scale the editor and preview together (single shared level via the `--content-zoom` variable, using the CSS `zoom` property so layout scales too). Steps of 10% between 50% and 200%; the `%` label between the buttons shows the current level and resets to 100% on click. Buttons disable at the limits. Persisted in `localStorage` (`md-editor-zoom`).

Hidden panes are also removed from keyboard focus and assistive tech: the pane gets `inert` + `aria-hidden` (with a CSS `visibility: hidden` fallback for browsers without `inert` support), so Tab traversal and screen readers never enter a hidden pane.

### Formatting Toolbar

Six toolbar buttons in the header center, separated from the view/zoom segmented control by a vertical divider. Each manipulates the textarea selection. In **View-Only** mode the toolbar is disabled (it would otherwise edit the hidden editor):

| Button | Behavior | Wraps Selection? | Placeholder |
|--------|----------|------------------|-------------|
| **Bold** | Inserts `**text**` | Yes | `text` |
| **H1** | Prepends `# ` to current line | No (line-level) | N/A |
| **Italic** | Inserts `*text*` | Yes | `text` |
| **Bullet List** | Inserts `- ` at cursor line start | No (line-level) | N/A |
| **Link** | Inserts `[text](url)` | Yes (wraps, leaves `url` editable) | `text` |
| **Inline Code** | Inserts `` `text` `` | Yes | `text` |

**Insertion logic** (`insertFormat`):
1. Gets `selectionStart` / `selectionEnd` from textarea
2. Extracts selected text (if any)
3. Builds replacement: `before + (selectedText || 'text') + after`
4. Uses `setRangeText()` to replace and auto-select the placeholder
5. Triggers debounced preview render

**Line-level operations** (`insertHeading`, `insertList`):
1. Finds current line boundaries via `lastIndexOf('\n')` and `indexOf('\n')`
2. Replaces the entire line content
3. Positions cursor at end of line

### Keyboard Shortcuts

All shortcuts detect the platform (User-Agent Client Hints, falling back to `navigator.userAgent` / legacy `navigator.platform`) to use `Cmd` on Mac, `Ctrl` on Windows/Linux.

| Shortcut | Handler | Notes |
|----------|---------|-------|
| `Ctrl+B` | `insertFormat('**', '**')` | Overrides native bold in textarea |
| `Ctrl+I` | `insertFormat('*', '*')` | Overrides native italic |
| `Ctrl+K` | `insertFormat('[', '](url)')` | Inserts link template |
| `Ctrl+O` | `openFileWithPicker()` | Opens file picker dialog |
| `Ctrl+S` | `saveFile()` | Opens save dialog or writes to existing handle |
| `Ctrl+Z` | `document.execCommand('undo')` | Triggers textarea undo, re-renders preview |
| `Ctrl+Y` | `document.execCommand('redo')` | Triggers textarea redo, re-renders preview |
| `Ctrl+Shift+Z` | `document.execCommand('redo')` | Alternate redo shortcut |
| `Ctrl+D` | `toggleTheme()` | Switches between light/dark |
| `Ctrl+M` | `cycleMathMode()` | Cycles math mode: Off → $ → $$ → $+$$ → LaTeX → All (disabled in Standard Markdown mode) |
| `Escape` | Closes share modal if open, else the Share dropdown, else settings menu, else `setViewMode('split')` | Closes modal/menu or resets to split view |
| `Tab` | Inserts 2 spaces | Overrides native tab focus behavior |

Shortcut handlers call `e.preventDefault()` to suppress default browser behavior.

### File Operations

**Open** (`openFileWithPicker`):
1. Checks for `window.showOpenFilePicker` support
2. If available: opens native file picker, reads file via `handle.getFile()` → `file.text()`, stores `fileHandle` for future saves
3. If unavailable: falls back to hidden `<input type="file">` + `FileReader`
4. On success: updates editor content, filename, state, preview, and this tab's session store

**Save** (`saveFile`):
1. Checks for `window.showSaveFilePicker` support
2. If `state.fileHandle` exists (file was opened via picker): writes directly to the same file without prompting
3. If no handle: opens `showSaveFilePicker` dialog with suggested filename, stores the returned handle for future saves
4. Writes content via `handle.createWritable()` → `writable.write()` → `writable.close()`
5. On abort: silently ignores
6. On error or unsupported browser: falls back to `fallbackSave()`

**Fallback Save** (`fallbackSave`):
- Creates a `Blob` with `text/markdown;charset=utf-8` MIME type
- Generates object URL, creates temporary `<a>` element with `download` attribute
- Programmatically clicks it, then removes element and revokes URL
- Adopts the download filename as `state.filename` (badge, tab title, and persisted name), since this is the only save path in browsers without the File System Access API

**Export PDF** (`exportPdf`):
- Uses the browser's native print pipeline (`window.print()`) instead of a canvas-screenshot library (e.g. html2canvas + jsPDF): the preview is real HTML/CSS with MathJax typeset in the DOM, so printing produces a true vector PDF — selectable text, crisp math and code — whereas canvas rasterization turns everything into pixels and breaks on MathJax's absolutely-positioned glyphs and modern CSS color functions
- The `@media print` stylesheet prints **only the preview**: header, editor, divider, and modal are hidden, the preview expands to full paper width at zoom 1 (screen zoom ignored) with `@page` margins (18mm/16mm), and a forced light palette is applied regardless of the on-screen theme (highlight.js token colors are kept exact). Heading/copy-button affordances are hidden and blocks avoid page-break splits where practical
- Before printing, the latest render is committed synchronously and the trailing enhance pass is given a moment to finish MathJax typesetting / code highlighting, so the PDF never captures raw TeX placeholders. The user saves the PDF from the print dialog ("Save as PDF") — browsers expose no silent JS-to-PDF file write
- The PDF ends with a **QR page**: a large QR code (up to 150mm wide, white quiet zone) with the share link printed below it as a clickable link. The page is generated on demand by the PDF button (same link/QR-capacity logic as Share → QR code) and cleared on `afterprint`, so a plain Ctrl+P does not add it. If the link exceeds QR capacity (2,953 bytes) the last page is link-only with an explanatory note; documents whose links exceed the 15,000-char share cap get no extra page

### Sharing & Link Import

The **Share** button opens a dropdown (same menu pattern as the settings gear) with two choices: **Copy link** and **QR code**.

**Copy link** (`shareFile`):
1. Builds a share link from the page URL plus a URL fragment. Content is **DEFLATE-compressed** (native `CompressionStream`, no dependencies) and **base64url-encoded** as `#z=1.<payload>&filename=<encoded>` when that produces a shorter link; tiny docs or unsupported browsers fall back to the legacy `#content=<encoded>&filename=<encoded>` form
2. Content travels only in the fragment — never sent to any server — so links work for both hosted and `file://` URLs
3. If the final link would exceed `SHARE_URL_MAX_LENGTH` (15,000 chars, after compression), a modal explains the file is too big to share by link and suggests saving the `.md` file instead. Very long links may be truncated by chat apps (e.g. Discord) — email or a direct browser paste is safer
4. Copies the link via `navigator.clipboard`, with a hidden-textarea + `execCommand('copy')` fallback for non-secure contexts like `file://`
5. If the clipboard is blocked, the link is placed in the address bar and a modal tells the user to copy it manually
6. On success the Share button flashes "Copied!" for 1.5s

**QR code** (`shareAsQr`): builds the same link, then renders it as a scannable QR code in the share modal (with the link text and a Copy button alongside).

- **Capacity calculation:** a share link is pure ASCII (page URL + base64url payload + percent-encoded filename), so QR *byte mode* applies. The largest QR version (40, 177×177 modules) holds **2,953 bytes at error-correction level L and 2,331 at M** (Q/H hold 1,663/1,273) — far below the 15,000-char link cap, so only shorter links can be QR codes at all. The effective payload budget is `2331 − len(page URL) − len("#z=1.") − len("&filename=" + encoded filename)` bytes; after base64url's ~4/3 inflation that is roughly 1.7 KB of DEFLATE output for a typical hosted URL, i.e. on the order of 4–8 KB of typical Markdown (exact value depends on how compressible the text is)
- Medium error correction (M) is preferred; if the link only fits at low correction (L), the code is generated at L with a "dense code — scan close up" note. Beyond 2,953 bytes a modal explains the limit with the actual byte count and suggests shortening the document, Copy link, or Save
- Generation uses **qrcode-generator 1.4.4** (MIT, jsDelivr CDN), **lazy-loaded on first QR use** so ordinary page loads pay nothing; if it can't load (offline), a modal falls back to Copy link. The code is rendered as scalable SVG on a white quiet zone, so it scans identically in light and dark themes

**Link import** (`loadState`, on load):
1. Checks whether the URL hash carries `z` (compressed, versioned) or `content` / `filename` params (`URLSearchParams` decodes exactly once — a second `decodeURIComponent` would break legacy content containing literal `%`)
2. If found: imports content + filename into state, opens **view-only** mode (the recipient sees a rendered copy first and can switch to Split/Focus to edit), persists to this tab's `sessionStorage` only (other tabs are untouched), and strips the hash with `history.replaceState` so refreshing the page does not overwrite later edits
3. If a compressed link is corrupted, truncated, or unsupported, a modal is shown and the existing local document is left unchanged
4. Legacy `#content=` links still load unchanged. This is also the cross-origin hand-off used by other apps to send text in.

### Scroll Sync

Scrolling either pane proportionally scrolls the other (`syncScroll`):
- Maps the source's scroll fraction (0–100%) onto the target, so panes of different lengths stay aligned and the longer pane scrolls faster
- Throttled with `requestAnimationFrame` (latest-wins); an epsilon check makes programmatic echoes no-ops, so a feedback loop is impossible
- Disabled entirely while either pane is hidden (Focus / View-Only modes)

### Standard Markdown Mode

The **Standard Markdown** toggle at the bottom of the gear menu (directly below **Code Themes**) switches the preview from this app's Markdown flavor to plain **GitHub-flavored Markdown (GFM)**. It is off by default; the choice persists in `localStorage` (`md-editor-markdown-mode`) and re-renders immediately without closing the menu.

| Behavior | Site mode (default) | Standard Markdown |
|----------|---------------------|-------------------|
| Tables, strikethrough, task lists, bare-URL autolinks | Yes (GFM) | Yes (GFM) |
| `$…$`, `$$…$$`, `\(…\)`, `\[…\]` math | Rendered per the selected Math mode | Literal text |
| Standalone display-math line isolation | Yes (prevents accidental setext headings) | No (standard Markdown rules apply) |
| Hover `#` heading anchors | Yes | No — heading IDs remain for in-preview TOC links |
| External links open in a new tab | Yes | Yes |
| Syntax highlighting + Copy buttons | Yes | Yes |
| DOMPurify sanitization | Yes | Yes |

In Standard mode the **Math** row and its spacing slider are disabled and `Ctrl+M` does nothing. The saved math mode and spacing are kept, so turning the toggle off restores them exactly. If a `---` follows a paragraph without a blank line in Standard mode, it is a setext heading underline — that is standard Markdown behavior, not a bug.

### Math (LaTeX) Rendering

Optional LaTeX math via **MathJax v3** (`tex-chtml`, pinned), enabled via the **Math submenu** in the settings menu (gear icon, header-right; default **$$**, so `$$...$$` display math works out of the box while single `$` stays literal text for currency — switch to **$** or **$ + $$** for inline math). This entire layer is skipped in **Standard Markdown** mode:

| Mode | Active delimiters |
|------|-------------------|
| Off | none |
| `$` | `$…$` inline (`$H_{in}$`) |
| `$$` | `$$…$$` display (centered block) |
| `$ + $$` | both dollar forms |
| `\( \)` / `\[ \]` | LaTeX-style only (immune to currency false positives) |
| All | everything above |

`Ctrl+M` cycles the modes. The choice persists in `localStorage` (`md-editor-math-mode`).

**Display spacing:** the bottom of the Math flyout has a **Display math spacing** slider (0–3rem, 0.25rem steps; default 1rem, matching the app's normal paragraph rhythm). It updates a `--math-display-gap` custom property on the preview live, so dragging previews immediately without a re-render. `0` makes equations flush with adjacent text; `3` is a deliberately generous maximum that stays within the preview. The slider value is the exact gap on both sides of a standalone equation: the adjacent margin-top/bottom of the neighboring blocks (paragraphs, headings, lists, quotes, code) is zeroed around equation paragraphs, so margin collapsing can't impose a floor the slider can't go below. The value persists in `localStorage` (`md-editor-math-spacing`), and the slider's Arrow/Home/End keys adjust the value instead of moving menu focus.

**Standalone display math (site mode only):** a source line containing only `$$…$$` (or `\[…\]`) is normalized to its own Markdown paragraph before parsing. This keeps equations at normal text size and gives each one the slider spacing. Without this, a display-math line directly above `---` is valid Markdown for a **setext heading**, so the preceding text and formulas become one `<h2>` and the formulas inherit heading font sizes. Standard mode deliberately skips this normalization.

**How it stays fast and correct:**
- Before parsing, `extractMath()` pulls LaTeX spans into private-use Unicode placeholders (`U+E000…U+E001`, zero markdown meaning), so `marked` can't mangle them (the `*` in `$a*b$` would otherwise become emphasis). Markdown rendering stays fully synchronous on the 100ms debounce.
- Fenced code blocks and `` `code spans` `` are never touched. Known limitation: indented (4-space) code blocks are not detected — use fenced blocks in math-heavy docs.
- After sanitize + `innerHTML`, `restoreMathPlaceholders()` swaps tokens for `<span>` nodes built with `textContent` (never `innerHTML`), then `MathJax.typesetPromise()` typesets **only those nodes**, asynchronously. Markdown is already on screen; formulas fill in as each typeset resolves, and stale typesets from older keystrokes mutate detached nodes and evaporate harmlessly.
- Delimiter rules: no space adjacent to `$`, closing `$` not followed by a digit (so `$5 and $10` is left alone), `\$` never opens/closes, inline `$` is single-line only, and `$$x$$` stays literal unless a `$$` mode is active.
- MathJax runs with `startup.typeset: false` so it never scans the whole page; bad TeX renders inline-red instead of crashing the preview; if the CDN is unreachable (offline), raw `$…$` text simply stays visible.

### Code Highlighting

Fenced code blocks with an explicit language tag are syntax-highlighted via **highlight.js v11** (common bundle, pinned), e.g. ```` ```cpp ```` or ```` ```python ````. Untagged blocks and `plaintext` / `nohighlight` blocks keep plain styling.

- The tag after the fence picks the language; a custom matcher also accepts `+`, `#`, `.` and `-`, so ```` ```C++ ```` and ```` ```C# ```` resolve through the official alias table (`c++`→cpp, `c#`→csharp). Canonical lowercase tags are still recommended.
- Highlighting runs post-sanitize on `pre code` nodes only (tagged + supported), so it never touches math spans or inline code and the XSS posture is unchanged. Highlighted blocks take the theme's full styling (background included); untagged blocks keep the app's own code-block styling. If the library fails to load (offline/blocked), blocks stay plain with working Copy buttons, and a clear error is logged to the console.
- Every fenced block gets a **Copy** button (top-right; hover/focus reveal on desktop, always visible on touch) that copies the raw code with clipboard + `execCommand` fallback and flashes "Copied!". Copy buttons are dependency-free (plain DOM, work even if highlight.js fails) and accessible: each block carries its language tag as `aria-label`, and the confirmation is announced via `aria-live`.
- **Code Themes** submenu (gear menu): `Auto (app theme)` default plus GitHub Light/Dark, Monokai, Dracula, Nord. A single on-demand stylesheet is swapped (`Auto` follows the app theme in `applyTheme()`); the choice persists in `localStorage` (`md-editor-code-theme`). Each theme brings its own background, so every choice stays readable in either app mode. Dracula is third-party (official repo); the rest ship with the pinned package.

### Settings Menu

Everyday actions live directly in header-right — **Open**, **Save** (the accent-filled primary button), **Share**, and the icon-only theme toggle — so they are one click away. The **gear menu** holds settings only: a **Math ▸** flyout (the six math modes plus the **Display math spacing** slider at the bottom), a **Code Themes ▸** flyout, and the **Standard Markdown** toggle. Both flyouts open leftward so they never clip off the viewport edge (on ≤480px screens they expand inline instead). Picking a math mode or code theme applies it and moves the ✓ checkmark but leaves the menu open, so more options can be tried; the Standard Markdown toggle likewise keeps the menu open. The Math row is disabled while Standard mode is active, and keyboard navigation skips it. The menu closes only on outside click, on `Escape` (before the split-view reset), or on the gear button; arrow keys navigate rows (the range input keeps its own Arrow/Home/End behavior); focus returns to the gear on dismiss.

### Live Preview Rendering Pipeline

Two tiers: a fast synchronous commit on every keystroke, plus a trailing async enhance pass for the heavy work.

```
textarea input event
    ↓
debouncedRender() — clears previous timer, sets 100ms timeout
    ↓
requestAnimationFrame(renderPreview()) — batches to next paint
    ↓
TIER 1 — sync commit (every keystroke):
  Tier-0 fast paths (backtick / math-char scans skip whole passes)
    ↓
  extractMath() — site mode only; pulls LaTeX into placeholders (skipped if no math chars)
    ↓
  parser.parse(source) — mdParser, or standardParser in Standard mode (both marked.Marked)
    ↓
  DOMPurify.sanitize(html) — strips dangerous tags/attributes (XSS prevention)
    ↓
  preview.innerHTML = sanitized, scroll position preserved — updates DOM
    ↓
  Post-render: inject target="_blank" on all external <a> links
    ↓
  restoreMathPlaceholders() + addCopyButtons() — cheap DOM
  (cache hits inject finished formulas synchronously)
    ↓
  scheduleSave() — throttled per-tab session persistence (1.5s trailing)
    ↓
TIER 2 — async enhance (trailing 250ms after typing pauses):
  highlight code blocks in chunks (6 per chunk, yields between;
  cached blocks skip the library)
    ↓
  MathJax.typesetPromise() on new/edited math spans only,
  then their output fills the cache
```

**Empty state**: When content is empty/whitespace-only, renders an SVG icon + "Start typing to see the preview" message instead of calling the parser.

**Debouncing**: 100ms delay prevents excessive parsing on rapid keystrokes. Timer is cleared on each new input event. The enhance pass trails 250ms behind the last commit and re-schedules on every keystroke, so no heavy work runs mid-typing.

**requestAnimationFrame**: Ensures DOM updates happen on the next paint cycle, avoiding layout thrashing.

**Generations (non-interference)**: every sync commit bumps `renderGen`; each async checkpoint aborts when its generation goes stale. Enhance re-queries the live DOM at fire time (never stale node references), in-flight MathJax on detached nodes evaporates harmlessly, and there is exactly one commit timer plus one enhance timer. Persistence is throttled separately (`scheduleSave`, 1.5s trailing, flushed on `pagehide`/tab-hide), so only committed content persists without a disk write per keystroke.

**Render-output caches**: MathJax and highlight.js are pure functions of their input, so rendered HTML is cached by content (`tex + display flag`, `language + code text`; LRU, 200 entries each) and reused across commits — typing in prose never re-typesets or re-highlights unchanged regions. Cached output was verified ID-free and deterministic, so duplication is safe; error outputs cache too (deterministic per input, re-rendered only if the source changes).

**Tier-0 fast paths**: no backtick → code splitting skipped (single passthrough segment); no math delimiters for the active mode → extraction skipped; restore/highlight/enhance no-op on empty results. Plain-prose documents pay zero feature overhead.

### Theming System

Implemented via **CSS custom properties** scoped to `:root` and `[data-theme="dark"]`:

Scrollbars follow the theme too: `color-scheme` switches with the theme (plus `scrollbar-color` for Firefox and `::-webkit-scrollbar` rules for Chromium/Safari, tinted with theme vars on the editor, preview pane, and code blocks).

| Variable | Light | Dark | Usage |
|----------|-------|------|-------|
| `--bg-app` | `#f3f4f7` | `#101216` | App background behind the panes |
| `--bg-primary` | `#fcfcfd` | `#171a20` | Editor surface (soft off-white, never pure white) |
| `--bg-secondary` | `#f3f4f6` | `#1d2027` | Preview pane background |
| `--bg-tertiary` | `#e9ecf0` | `#262b33` | Hover fills, table headers |
| `--bg-header` | `#fcfcfd` | `#171a20` | Header fallback background (the glass `--glass-bg` renders on top) |
| `--text-primary` | `#20242e` | `#e7e9ee` | Main text color |
| `--text-secondary` | `#4d5565` | `#a9b0bc` | Secondary text |
| `--text-muted` | `#7c8494` | `#7e8694` | Placeholder, filename badge, list markers |
| `--border-color` | `#e1e4ea` | `#2c313b` | Borders, dividers |
| `--border-light` | `#eceef2` | `#242832` | Hairlines (header, h1 rule, code borders) |
| `--accent` | `#5e6ad2` | `#7c86e3` | Active buttons, links, Save button |
| `--accent-hover` | `#4f5cc4` | `#8f97ec` | Button hover state |
| `--selection-bg` / `--selection-fg` | `var(--accent)` / `#fff` | `var(--accent)` / `#15171c` | Text selection highlight (full-strength accent) |
| `--glass-bg` | `rgba(255,255,255,0.65)` | `rgba(15,23,42,0.65)` | Frosted-glass header surface (fixed, `blur(12px) saturate(180%)`) |
| `--glass-border` | `rgba(255,255,255,0.35)` | `rgba(255,255,255,0.1)` | Header hairline border |
| `--glass-highlight` | `rgba(255,255,255,0.5)` | `rgba(255,255,255,0.12)` | Inner top-edge highlight on glass surfaces/controls |
| `--glass-btn-bg` / `--glass-btn-hover` | `rgba(255,255,255,0.42)` / `0.64` | `rgba(255,255,255,0.06)` / `0.12` | Glass pills (segmented control, Open/Share/theme/gear, filename pill; `blur(8px)`) |
| `--glass-active-bg` | `rgba(255,255,255,0.88)` | `rgba(255,255,255,0.16)` | Active segmented-control segment |
| `--accent-glass` (+ `--accent-glass-border`) | `rgba(94,106,210,0.88)` | `rgba(99,111,214,0.82)` | Save button / logo: tinted translucent accent glass |
| `--header-overlay` | `3rem` (desktop), `0` (≤768px) | — | Fixed-header height the panes' top padding clears |
| `--code-bg` | `#eef0f3` | `#22262f` | Inline code and code blocks |
| `--shadow-sm` | `0 1px 2px rgba(16,24,40,0.06)` | `0 1px 2px rgba(0,0,0,0.35)` | Active segmented button, images |
| `--shadow-md` | `0 12px 32px -8px rgba(16,24,40,0.18), 0 2px 8px rgba(16,24,40,0.08)` | `0 12px 32px -8px rgba(0,0,0,0.55), 0 2px 8px rgba(0,0,0,0.35)` | Menu, modal, snap hint |
| `--radius-sm` | `6px` | — | Buttons, badges |
| `--radius-md` | `10px` | — | Code blocks, images, segmented pill |
| `--radius-lg` | `14px` | — | Modal |
| `--transition` | `0.16s ease` | — | Paint-only transitions (background/color/border) |
| `--font-mono` | JetBrains Mono (Google Fonts), fallback SF Mono, Fira Code, Cascadia Code, Consolas | — | Editor (ligatures on), code |
| `--font-sans` | Inter (Google Fonts), fallback system UI stack | — | UI text, preview |

UI type loads Inter (400–700) and JetBrains Mono (400/500/600 + italic) from Google Fonts with `display=swap`; offline or blocked, the system stacks take over with no layout dependency on the network.

**Theme toggle logic**:
- Button swaps `data-theme` attribute on `<html>` between `'light'` and `'dark'`
- Sun/moon icons swap visibility via CSS (`[data-theme="dark"] .icon-sun { display: block }`)
- All themed properties transition smoothly via `transition: background/var(--transition), color/var(--transition)`

### Undo / Redo

Uses `document.execCommand('undo')` and `document.execCommand('redo')` on the textarea element. The browser's native undo stack tracks all textarea modifications (typing, toolbar insertions, Tab). After each undo/redo, `debouncedRender()` is called to sync the preview.

### Navigation & Anchors

**Heading anchor links**: Every heading in the rendered preview gets an auto-generated `id` (slugified from heading text) and a hover-reveal `#` anchor link positioned to its left. Hovering a heading makes the anchor visible; clicking it smooth-scrolls to that section. Standard Markdown mode keeps the IDs — so `#` TOC links still work — but omits the visible anchor link.

**Table of Contents support**: Markdown TOCs with `#` fragment links (e.g., `[Section](#section)`) trigger smooth scrolling within the preview pane. The `handlePreviewClick` event handler intercepts clicks on `a[href^="#"]`, prevents default navigation, and calls `scrollIntoView({ behavior: 'smooth' })` on the target element.

**External links**: All non-fragment links (`href` not starting with `#`) are forced to open in a new browser tab via `target="_blank" rel="noopener noreferrer"`. This is applied as a post-render step after DOMPurify sanitization, ensuring it survives any sanitizer stripping of `target` attributes.

**Slug generation**: Heading IDs are generated from raw heading text by lowercasing, stripping non-alphanumeric characters (except hyphens and spaces), collapsing whitespace into single hyphens, and trimming leading/trailing hyphens. Empty slugs default to `'heading'`. Duplicate slugs within one document get numeric suffixes (`setup`, `setup-1`, `setup-2`); the counter resets on every render so IDs stay stable across keystrokes.

### Security

- All rendered Markdown passes through **DOMPurify.sanitize()** before insertion into the DOM
- Prevents XSS from malicious Markdown content (script tags, event handlers, javascript: URLs)
- Uses DOMPurify v3.0.6 from jsDelivr CDN

## Tech Stack

- **HTML5** — Semantic structure, ARIA labels, hidden file input
- **CSS3** — Custom properties for theming, flexbox layout, sticky header, responsive media query at `768px`
- **Vanilla JavaScript (ES6+)** — IIFE pattern, strict mode, arrow functions, async/await, template literals, destructuring
- **marked.js** (latest release, jsDelivr CDN, unpinned) — Markdown-to-HTML parser via two `new marked.Marked()` instances: site mode (heading anchors + math layer) and Standard GFM mode (no anchors, no math extraction), sharing link handling
- **MathJax** (pinned v3.2.2, jsDelivr CDN, deferred) — LaTeX math typesetting via targeted async `MathJax.typesetPromise()` on extracted math nodes only
- **highlight.js** (pinned v11.9.0 common bundle via `@highlightjs/cdn-assets`, jsDelivr CDN, deferred) — code syntax highlighting via `hljs.highlightElement()` on tagged fenced blocks; theme via a single swappable stylesheet; copy buttons and plain code need no library
- **DOMPurify** (CDN v3.0.6) — HTML sanitization via `DOMPurify.sanitize()`

## Getting Started

1. Clone or download the repository
2. Open `index.html` directly in a browser
3. Start writing

No server, no `npm install`, no build tooling required.

## Browser Support

| Feature | Chromium (Chrome, Edge, Opera) | Firefox | Safari |
|---------|-------------------------------|---------|--------|
| File System Access API (save dialog) | Full support | Not supported | Not supported |
| File System Access API (open dialog) | Full support | Not supported | Not supported |
| Direct file writes | Full support | Not supported | Not supported |
| Fallback download mode | Available | Used | Used |
| Editing and preview | Full support | Full support | Full support |
| `document.execCommand` (undo/redo) | Supported | Supported | Supported |

## Project Structure

```
md_viewer/
├── index.html              # Single-page entry point, CDN scripts, header UI
├── src/
│   ├── css/
│   │   └── styles.css      # All styles: theme vars, layout, components, responsive
│   └── js/
│       └── app.js          # All application logic in a single IIFE
├── docs/
│   ├── DEVELOPMENT_PLAN.md # Phased build plan (completed)
│   ├── IMPROVEMENT_SUGGESTIONS.md # Prioritized UI/use-case suggestions (not yet implemented)
│   ├── PER_TAB_STATE.md # Per-tab document state design (sessionStorage vs shared prefs)
│   └── MARKDOWN_VIEWER_EDITOR.md  # Initial design brief
├── README.md               # This file
└── AGENTS.md               # AI agent instructions and project conventions
```

## Key Implementation Details

### Layout
- Header: fixed (`position: fixed; top: 0`, z-index 100) 48px frosted-glass bar (`--glass-bg` + `backdrop-filter: blur(12px) saturate(180%)`, translucent hairline border + soft ambient shadow) overlaid on the panes — editor/preview top padding offsets by `--header-overlay` (3rem) so content starts below it and scrolls *underneath* the blur; at ≤768px the header returns to an in-flow sticky two-row bar and the offset is 0. Three-section flex layout (`header-left`, `header-center`, `header-right`): logo mark + title + filename pill (which also drives the tab title — filename, else `MdViewer`) on the left; formatting toolbar plus a frosted segmented view-mode/zoom pill in the center; glass Open/Save/Share (Save is tinted accent glass), theme toggle, and the settings gear on the right
- `header-left` and `header-right` both have `flex: 1` (with `min-width: 0` so the filename truncates instead of squeezing the controls) to center `header-center`
- Main area: `display: flex` column on `body` (`100dvh`, `overflow: hidden`) with `.app-main { flex: 1; min-height: 0 }` — the page itself never scrolls, so no phantom outer scrollbar; panes scroll internally
- Panes: `flex: 1` with `overflow: hidden`; hidden panes collapse via `flex: 0 0 0`
- Split divider (`#paneDivider`, Split mode only): drag to resize 20–80% (flex applies instantly so the handle tracks the pointer 1:1 — panes carry no flex transition at all, since animating it reflowed the whole preview every frame on view switches); pushing past either edge arms a Windows-snap-style collapse preview (dying pane fades, survivor glows, hint badge) committed on release to the matching view mode; double-click the divider (or re-click the Split toolbar button while already split) resets to 50/50; `Escape` mid-drag cancels; keyboard arrows nudge, `Enter` commits an armed snap
- Preview pane: `scroll-behavior: smooth` for anchor-based smooth scrolling
- Responsive: at `≤1100px` the Open/Save/Share labels collapse to icon-only; at `≤768px` the header wraps (title + file/theme actions on row one, a horizontally scrollable toolbar/segmented row below, 40px touch targets) and panes stack vertically; at `≤480px` flyouts expand inline inside the menu

### Heading Anchors
- Site mode: each heading gets a `position: relative` container with an `.anchor` link absolutely positioned to the left
- Standard Markdown mode: headings still get slug IDs for TOC links, but no anchor element is emitted
- Anchors are hidden by default (`opacity: 0`) and revealed on heading hover (`opacity: 1`)
- Anchor color uses `--accent`, transition uses `--transition`
- Slug IDs are generated client-side from heading text (lowercase, strip non-word chars, collapse spaces to hyphens)

### Event Model
- `document.addEventListener('keydown', ...)` for global shortcuts (delegated, not on specific elements)
- `elements.editor.addEventListener('input', ...)` for live preview triggering
- `elements.editor.addEventListener('keydown', handleTabKey)` for Tab interception
- `elements.preview.addEventListener('click', handlePreviewClick)` for TOC smooth-scroll navigation
- Settings menu: `menuBtn` toggles the panel, flyout parents toggle side panels, option buttons and the Standard Markdown toggle apply without closing; document `pointerdown` closes on outside clicks; `settingsMenu` handles arrow-key navigation, skipping disabled rows and range inputs (so the spacing slider keeps Arrow/Home/End); the spacing slider updates on `input`
- Split divider: `pointerdown` (with pointer capture) starts a drag, `pointermove` updates via rAF, `pointerup` commits resize or snap, `pointercancel` aborts; `dblclick` resets; divider `keydown` handles arrows/`Enter`/`Escape`
- Toolbar buttons and view buttons use individual `addEventListener('click', ...)`
- File input uses `change` event

### Content Flow
1. User types or clicks toolbar button
2. Textarea value changes
3. `input` event fires → `debouncedRender()`
4. After 100ms debounce → `requestAnimationFrame(renderPreview)`
5. `renderPreview()` commits synchronously: reads textarea value, extracts math in site mode (fast-pathed; skipped in Standard mode), parses Markdown via `mdParser` or `standardParser`, sanitizes, updates preview DOM (scroll preserved), restores math placeholders, adds copy buttons
6. Post-render: all external `<a>` links get `target="_blank" rel="noopener noreferrer"` injected
7. `scheduleSave()` persists content + filename to this tab's `sessionStorage` (throttled: 1.5s trailing write, flushed on tab hide/close) — never to shared storage, so concurrent tabs edit independent documents
8. 250ms after the last commit → `runEnhance()`: chunked code highlighting, then MathJax typesetting of live spans only (both generation-guarded)

---

P.S. This app was initially built by **opencode**, an AI-powered CLI coding assistant developed by [Anomaly](https://github.com/anomalyco/opencode), powered by **Qwen 3.6**, and later extended using **Qwen 3.8:27B**. LaTeX math support was added afterwards with **Muse Spark** (not Qwen 3.8).
