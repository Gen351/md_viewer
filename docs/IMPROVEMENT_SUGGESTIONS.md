# Improvement Suggestions

Prioritized ideas for making MdViewer better UI- and use-case-wise.
**None of these are implemented yet** — this is a decision list, not a spec.
Effort key: S = <~30 lines, M = a small feature, L = new subsystem.

## P1 — cheap, high value

1. **Drag-and-drop a `.md` file onto the window** (S).
   The single biggest missing affordance: today opening always means the
   file picker or Ctrl+O. A `dragover`/`drop` handler reusing the existing
   file-read path, plus a subtle full-window drop highlight, covers the
   "I just downloaded notes, let me view them" case in one gesture.

2. **A "New" document action** (S).
   There is currently no way to start blank: clearing the textarea keeps the
   old filename in the badge/tab. Add a New button (and maybe Ctrl+Shift+N)
   that clears content + filename + `fileHandle`, so the saved name resets
   to `untitled.md` instead of silently overwriting the previous file's name.

3. **Unsaved-changes dot in the tab title** (S).
   `filename.md • MdViewer` when there are edits since the last save/open,
   plain `filename.md` right after saving. The app autosaves to per-tab
   session storage, so the dot really means "not yet written to its file" —
   label it that way in the tooltip. Pairs with the filename tab title.

4. **Status bar at the bottom** (S).
   Word/character/line count plus cursor line:column, updated inside the
   existing debounced render (not per keystroke). Writers ask "how long is
   this?" constantly; it also exposes zoom level and autosave state
   ("Saved locally 14:02") in one quiet strip. Keep it 24px, muted text.

5. **Print stylesheet** (S).
   `@media print`: hide header/editor/divider, show only `.preview` at full
   width, black-on-white regardless of app theme. Turns "view-only" into
   "actually readable on paper / save-as-PDF" for ~20 lines of CSS.

6. **Save-As shortcut** (S).
   Ctrl+Shift+S forces the save picker even when a `fileHandle` exists.
   Today Ctrl+S silently overwrites the opened file — correct default, but
   there is no escape hatch for "same content, different file".

## P2 — small features

7. **Find in editor** (M). Ctrl+F is the browser's (wrong target here).
   A minimal find bar (input + next/prev + count, highlight via
   `setSelectionRange` + scroll) over the textarea; the preview already
   has native find. Skip replace unless find proves popular.

8. **Outline / document map** (M). A toggleable panel listing preview
   headings (the slug IDs already exist for anchors/TOC links); click
   scrolls the preview. This is the natural navigation for long docs and
   costs no new parsing — read the rendered `<h1>`–`<h6>` after a render,
   throttle with the existing debounce.

9. **Empty-state actions** (S). The preview empty state ("Start typing…")
   and an empty editor are dead ends. Add two small buttons — *Open a file*
   and *Load a sample* (a tiny built-in demo exercising headings, a table,
   code, and math) — so first-run users discover features instead of a
   blank page.

10. **Keyboard shortcut help** (S). A `?` button / Ctrl+/ opening the
    existing modal listing shortcuts. The app already has ~10 shortcuts;
    most users will only learn the ones in `title` tooltips by accident.

11. **Recent files (names only)** (M). Persist the last few opened
    filenames + content snippets in `localStorage` for a "Recent" menu
    flyout. Note the limit honestly: a `FileSystemFileHandle` can be kept
    in IndexedDB, but a plain `FileReader` open cannot be reopened without
    the picker, so recent entries from fallback opens can only restore
    the autosaved copy.

## P3 — bigger / deliberate trade-offs

12. **Lazy-load MathJax and highlight.js** (M, perf). Both scripts are
    `defer`-loaded on every visit even for plain-prose docs that never use
    math or fenced code. Loading them on first need (or `requestIdleCallback`)
    cuts first paint for the common case; the trade-off is a slightly more
    complex enhance path. The tier-0 fast paths already make plain docs
    pay ~zero runtime cost — this only saves the network/parse cost.

13. **Editor-first stacking on mobile** (S, UX decision). The ≤768px layout
    puts the preview on top and the editor below (reading-first). For
    someone typing on a phone that inverts the task. Worth a deliberate
    choice: editor on top while typing, or a small floating
    Editor/Preview toggle instead of split stacking. Needs a real-device
    test before changing.

14. **Pane captions** (S). Tiny "Editor" / "Preview" labels help first-time
    users map the split. Only worth it if they stay whisper-quiet (muted,
    0.6875rem, inside the existing pane padding) — or as part of the
    status bar idea (#4).

15. **Reconcile sharing before any hosted-backend work** (decision, not code).
    The current Share is an offline hash-link (`#content=` / `#z=`) — the
    whole document lives in the URL. That is fine for `file://` use but
    means links leak into browser history, chat logs, and server access
    logs if ever hosted. When/if a hosted short-link backend arrives,
    decide explicitly: replace the hash share, or keep it as the
    no-account fallback. Don't let the two quietly coexist.

## Guardrails (keep regardless)

- No framework/bundler; every suggestion above is vanilla + existing patterns.
- The 100ms debounce + tiered enhance pipeline is why typing stays lag-free —
  anything added to the render path must ride the existing debounce or the
  trailing enhance pass, never run per-keystroke.
- DOMPurify stays on all rendered output; new UI text goes through
  `textContent`, not `innerHTML`, where it carries user data (filenames).
