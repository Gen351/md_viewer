# Per-Tab Document State

How MdViewer keeps each browser tab's document isolated, and why.

## The bug

With the app open in two tabs:

1. Tab A opens `notes.md` and edits it.
2. Tab B opens `report.md` and edits it.
3. Reloading Tab A loads `report.md` (content *and* filename) instead of
   `notes.md` — whichever tab saved last wins.

Worse, the autosave made this a data-loss risk, not just a reload
annoyance: every tab periodically wrote its content + filename to shared
storage, and the per-tab `fileHandle` was the only thing tying a save to
the right file. After a reload (which drops the handle) a tab could save
one file's content over another file's name.

## Root cause

The document — `md-editor-content`, `md-editor-filename`,
`md-editor-view-mode`, `md-editor-split` — was stored in `localStorage`.
`localStorage` is shared by **all tabs of an origin**, so tabs overwrote
each other's document state continuously.

## The fix: document state is per-tab, preferences stay shared

| State | Store | Scope | Why |
|-------|-------|-------|-----|
| Content, filename | `sessionStorage` | This tab only | A tab's edits must never land in another tab's file |
| View mode, split ratio | `sessionStorage` | This tab only | Tab A in Focus, Tab B in View-Only, independently |
| Theme, math mode/spacing, Markdown mode, code theme, zoom | `localStorage` | All tabs | Preferences — one setting everywhere is the expected behavior |

`sessionStorage` survives a reload in the same tab (so the existing
"reload restores my document" behavior is preserved per tab) but is not
shared with, or visible to, other tabs. The throttled autosave
(`scheduleSave`, 1.5s trailing, flushed on `pagehide`/tab-hide) now writes
via `docSet()` to the tab's own session store, and the file handle was
already per-tab in memory — so content, filename, and handle now agree
within each tab, and a tab can only ever save over its own file.

Access goes through `docGet()` / `docSet()` in `src/js/app.js`, which fall
back to an in-memory map if `sessionStorage` is unavailable or full
(blocked cookies/storage, quota) — still per-tab, just not reload-proof in
that degraded case (a console warning is logged once).

### Consequences (intended)

- **New tab** starts blank (no document), with shared preferences applied.
- **Reload** restores that tab's own document, filename, view mode, split.
- **Duplicate tab** (browser "Duplicate") starts as a copy of the original
  tab's session, then diverges — standard `sessionStorage` semantics.
- **Share/import link** (`#z=` / `#content=`) affects only the tab it was
  opened in: it loads view-only there and writes to that tab's session.
- **Browser restart** does not restore documents (session storage is
  gone). Files survive via Open/Save as before; preferences survive via
  `localStorage`. This is the trade-off that makes the multi-tab bug
  impossible — there is no longer any shared document slot to fight over.
- Preferences do not live-update across already-open tabs (changing the
  theme in Tab A applies to Tab B on its next reload), same as before.

### One-time migration

Versions before this change kept the document in `localStorage`. On first
load after upgrading, `migrateLegacyDocumentState()` runs: if the tab has
no session document yet, it adopts the legacy `localStorage` document
(content/filename/view/split) into this tab's session store, then deletes
the legacy keys so no other tab can adopt or be clobbered by them. If two
tabs both start before either migrates, both may adopt the same legacy
document as their own starting copy — harmless, since they diverge from
that moment and can no longer overwrite each other.

## Files changed

- `src/js/app.js` — `docGet`/`docSet` + `migrateLegacyDocumentState()`;
  `loadState`, `saveState`, `applyViewMode`, `applySplit`, and the
  share-link import now read/write document state via the session store.
  All preference reads/writes unchanged (`localStorage`).
- `README.md` — state/storage tables and persistence notes updated.

## Manual test checklist

1. Open the app in two tabs. In Tab A open file `a.md`, type, wait >1.5s
   (autosave). In Tab B open file `b.md`, type, wait >1.5s.
2. Reload Tab A → still `a.md` with Tab A's edits. Reload Tab B → still
   `b.md`. (Previously each reload showed the other tab's file.)
3. In Tab A press Ctrl+S → writes `a.md` only; `b.md` on disk unchanged.
4. Open a third, new tab → blank editor, `MdViewer` tab title, but the
   theme/zoom/math preferences from the other tabs are applied.
5. Set Tab A to Focus, Tab B to View-Only, reload both → each keeps its
   own view mode.
6. Paste a share link into Tab B only → Tab B loads it view-only; Tab A
   and Tab C are unaffected; reload Tab B → still the shared document.
7. Duplicate Tab A → the copy starts identical, edits there don't appear
   in Tab A after either reloads.
8. Upgrade path: with old keys present (pre-fix build), first load adopts
   the old document; `md-editor-content` etc. are gone from
   `localStorage` (DevTools → Application) and present in
   `sessionStorage` instead.
