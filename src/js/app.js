(function() {
  'use strict';

  const STORAGE_KEYS = {
    THEME: 'md-editor-theme',
    VIEW_MODE: 'md-editor-view-mode',
    CONTENT: 'md-editor-content',
    FILENAME: 'md-editor-filename',
    MATH_MODE: 'md-editor-math-mode',
    MATH_SPACING: 'md-editor-math-spacing',
    MARKDOWN_MODE: 'md-editor-markdown-mode',
    CODE_THEME: 'md-editor-code-theme',
    ZOOM: 'md-editor-zoom',
    SPLIT: 'md-editor-split'
  };

  // Document state (content, filename, view mode, split) is PER-TAB, kept in
  // sessionStorage. localStorage is shared by every tab of the origin, so
  // storing the document there let one tab's autosave overwrite another
  // tab's file — and reloading a tab restored whichever tab saved last.
  // sessionStorage is scoped to one tab (survives reload in that tab), so
  // each tab edits its own document and its own filename. Preferences
  // (theme, math mode/spacing, markdown mode, code theme, zoom) stay in
  // localStorage and remain shared across tabs. See docs/PER_TAB_STATE.md.
  const sessionStore = (() => {
    try {
      const store = window.sessionStorage;
      store.setItem('__md_probe__', '1');
      store.removeItem('__md_probe__');
      return store;
    } catch (_) {
      return null; // blocked/full storage: fall back to memory (still per-tab)
    }
  })();
  const memoryStore = new Map();
  let docStoreWarned = false;

  function docGet(key) {
    // Memory is only written when sessionStorage refused a value, so it
    // holds the newest copy whenever it has the key at all.
    if (memoryStore.has(key)) return memoryStore.get(key);
    if (sessionStore) {
      try { return sessionStore.getItem(key); } catch (_) { /* fall through */ }
    }
    return null;
  }

  function docSet(key, value) {
    if (sessionStore) {
      try {
        sessionStore.setItem(key, value);
        return;
      } catch (_) {
        if (!docStoreWarned) {
          docStoreWarned = true;
          console.warn('Per-tab storage unavailable or full; this tab keeps its document in memory only (reload will lose it).');
        }
      }
    }
    memoryStore.set(key, value);
  }

  // One-time upgrade path: versions before per-tab state kept the document
  // in localStorage. If this tab has no session document yet, adopt the
  // legacy one into this tab's session store, then delete the shared keys
  // so no other (new or reloaded) tab can adopt or be clobbered by it.
  function migrateLegacyDocumentState() {
    if (docGet(STORAGE_KEYS.CONTENT) !== null) return;
    const docKeys = [STORAGE_KEYS.CONTENT, STORAGE_KEYS.FILENAME,
      STORAGE_KEYS.VIEW_MODE, STORAGE_KEYS.SPLIT];
    const legacy = docKeys
      .map(key => [key, localStorage.getItem(key)])
      .filter(([, value]) => value !== null);
    if (!legacy.length) return;
    legacy.forEach(([key, value]) => docSet(key, value));
    legacy.forEach(([key]) => localStorage.removeItem(key));
  }

  const VIEW_MODES = {
    FOCUS: 'focus',
    SPLIT: 'split',
    VIEW_ONLY: 'view-only'
  };

  // Site mode is this app's Markdown flavor (GFM plus extracted math and
  // hover heading anchors). Standard mode is plain GFM: math delimiters stay
  // literal text and headings render without the anchor link.
  const MARKDOWN_MODES = {
    SITE: 'site',
    STANDARD: 'standard'
  };

  const MATH_MODES = {
    OFF: 'off',
    INLINE: 'inline',
    DISPLAY: 'display',
    DOLLARS: 'dollars',
    LATEX: 'latex',
    ALL: 'all'
  };

  const CODE_THEMES = {
    AUTO: 'auto',
    GITHUB: 'github',
    GITHUB_DARK: 'github-dark',
    MONOKAI: 'monokai',
    DRACULA: 'dracula',
    NORD: 'nord'
  };

  const HLJS_STYLE_BASE = 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.9.0/styles/';
  // Dracula is a third-party theme (not bundled with highlight.js core),
  // served from its official repo. Everything else comes from the pinned
  // @highlightjs/cdn-assets package.
  const CODE_THEME_URLS = {
    'github': HLJS_STYLE_BASE + 'github.min.css',
    'github-dark': HLJS_STYLE_BASE + 'github-dark.min.css',
    'monokai': HLJS_STYLE_BASE + 'monokai.min.css',
    'nord': HLJS_STYLE_BASE + 'nord.min.css',
    'dracula': 'https://cdn.jsdelivr.net/gh/dracula/highlightjs@master/dracula.css'
  };
  const HLJS_AUTO_LIGHT = CODE_THEMES.GITHUB;
  const HLJS_AUTO_DARK = CODE_THEMES.GITHUB_DARK;

  const DEBOUNCE_DELAY = 100;
  const ENHANCE_DELAY = 250;
  const ENHANCE_CHUNK = 6;
  const SAVE_DELAY = 1500;
  const MATH_CACHE_CAP = 200;
  const CODE_CACHE_CAP = 200;

  const ZOOM_DEFAULT = 1;
  const ZOOM_STEP = 0.1;
  const ZOOM_MIN = 0.5;
  const ZOOM_MAX = 2;

  // Display-math breathing room (rem), applied around display equations.
  // 1rem matches the app's normal paragraph rhythm; 0 lets equations sit
  // flush with the surrounding text.
  const MATH_SPACING_DEFAULT = 1;
  const MATH_SPACING_MIN = 0;
  const MATH_SPACING_MAX = 3;
  const MATH_SPACING_STEP = 0.25;

  // Draggable split: editor fraction clamps to [SPLIT_MIN, SPLIT_MAX];
  // pushing past either edge arms a snap-collapse of that pane.
  const SPLIT_DEFAULT = 0.5;
  const SPLIT_MIN = 0.2;
  const SPLIT_MAX = 0.8;
  const SPLIT_KEY_STEP = 0.02;

  // Max total length (chars) of a generated share link. The file travels in
  // the URL fragment (never sent to a server), so only browser/app limits
  // apply. Links are DEFLATE-compressed + base64url when beneficial; the
  // 15000-char cap is measured on the final link. Chat apps may truncate
  // very long links, so the modal still recommends saving the .md file.
  const SHARE_URL_MAX_LENGTH = 15000;
  const SHARE_COMPRESS_MIN = 256;            // skip compressing tiny docs
  const SHARE_FORMAT_VERSION = '1';          // #z=<version>.<payload> (DEFLATE)
  const SHARE_COMPRESSED_MAX = 30000;        // max base64url payload accepted
  const SHARE_DECOMPRESSED_MAX = 5 * 1024 * 1024; // 5 MB output ceiling

  // QR capacity ceiling. A share link is pure ASCII (compressed base64url
  // payload + percent-encoded filename + page URL), so QR byte mode (8-bit)
  // is what applies: Version 40 (the largest QR version, 177x177 modules)
  // holds 2953 bytes at error-correction level L and 2331 at M (Q/H hold
  // 1663/1273). The 15000-char link cap above is therefore far beyond any
  // QR code — QR is only offered when the final link fits, preferring M
  // and falling back to the denser L rather than failing outright.
  const QR_BYTE_CAPACITY = { L: 2953, M: 2331 };
  const QR_LIB_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';

  const state = {
    viewMode: VIEW_MODES.SPLIT,
    theme: 'light',
    content: '',
    filename: '',
    fileHandle: null,
    mathMode: MATH_MODES.DISPLAY,
    mathSpacing: MATH_SPACING_DEFAULT,
    markdownMode: MARKDOWN_MODES.SITE,
    codeTheme: CODE_THEMES.AUTO,
    zoom: ZOOM_DEFAULT,
    split: SPLIT_DEFAULT
  };

  const elements = {
    appMain: null,
    editor: null,
    editorPane: null,
    preview: null,
    previewPane: null,
    paneDivider: null,
    snapHint: null,
    btnBold: null,
    btnH1: null,
    btnItalic: null,
    btnList: null,
    btnLink: null,
    btnCode: null,
    btnFocus: null,
    btnSplit: null,
    btnViewOnly: null,
    btnZoomIn: null,
    btnZoomOut: null,
    btnZoomReset: null,
    btnOpen: null,
    btnSave: null,
    btnShare: null,
    btnShareCopy: null,
    btnShareQr: null,
    shareMenu: null,
    btnPdf: null,
    btnTheme: null,
    fileInput: null,
    filenameDisplay: null,
    shareModal: null,
    modalDialog: null,
    shareModalTitle: null,
    shareModalMessage: null,
    shareModalClose: null,
    qrCode: null,
    qrLink: null,
    qrCopyBtn: null,
    printQrPage: null,
    printQrCode: null,
    printQrLink: null,
    printQrNote: null,
    mathjaxScript: null,
    menuBtn: null,
    settingsMenu: null,
    mathMenuBtn: null,
    mathFlyout: null,
    mathSpacing: null,
    mathSpacingValue: null,
    codeMenuBtn: null,
    codeFlyout: null,
    btnStandardMode: null,
    hljsTheme: null,
    hljsScript: null
  };

  let debounceTimer = null;

  let mdParser = null;
  let standardParser = null;

  // Tracks slug usage per render so duplicate headings get unique ids
  // (setup, setup-1, setup-2). Cleared at the start of every renderPreview().
  let slugCounts = new Map();

  // Scroll-sync throttle state: latest pending source/target pair.
  // Applied on the next animation frame (latest-wins, nothing lost).
  let scrollSyncQueued = false;
  let scrollSyncSource = null;
  let scrollSyncTarget = null;

  // Math (LaTeX) state: placeholder records for the current render.
  let pendingMaths = [];

  // Render-output caches: MathJax and highlight.js are pure functions of
  // their input, so rendered HTML is cached by content and reused across
  // commits — typing in prose never re-typesets or re-highlights unchanged
  // regions. LRU-evicted, bounded (see *_CACHE_CAP).
  let mathCache = new Map();
  let codeCache = new Map();

  // Throttled persistence: renderPreview schedules a save instead of
  // writing the document to storage on every keystroke-commit.
  let saveTimer = null;

  // Render generations: every sync commit bumps renderGen; async enhance
  // stages abort when their generation goes stale, so slow work can never
  // overwrite (or append to) newer output.
  let renderGen = 0;
  let enhanceTimer = null;

  async function init() {
    cacheElements();
    await loadState();
    applyTheme();
    applyViewMode();
    applyZoom();
    applyMathMode();
    applyMathSpacing();
    applyMarkdownMode();
    applyCodeTheme();
    configureMarked();
    configureHljs();
    bindEvents();
    renderPreview();
    updateFilenameDisplay();
  }

  function configureMarked() {
    function extractText(tokens) {
      return tokens.map(t => {
        if (t.text && !t.tokens) return t.text;
        if (t.tokens) return extractText(t.tokens);
        return t.raw || '';
      }).join('');
    }

    function headingRenderer(showAnchor) {
      return function heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const rawText = extractText(tokens);
        const base = rawText.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'heading';
        const seen = slugCounts.get(base) || 0;
        slugCounts.set(base, seen + 1);
        const id = seen === 0 ? base : `${base}-${seen}`;
        const anchor = showAnchor
          ? `<a class="anchor" href="#${id}" aria-label="Link to this section">#</a>`
          : '';
        return `<h${depth} id="${id}">${anchor}${text}</h${depth}>\n`;
      };
    }

    function linkRenderer({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const titleAttr = title ? ` title="${title}"` : '';
      if (href && href.startsWith('#')) {
        return `<a href="${href}"${titleAttr}>${text}</a>`;
      }
      return `<a href="${href}"${titleAttr} target="_blank" rel="noopener noreferrer">${text}</a>`;
    }

    // Both modes are GFM. They differ only in the app's presentation and
    // math layers: site mode shows hover anchors and pre-extracts math;
    // Standard mode leaves math delimiters as literal text and renders
    // headings without anchors (IDs remain for in-preview TOC links).
    mdParser = new marked.Marked({
      gfm: true,
      renderer: { heading: headingRenderer(true), link: linkRenderer }
    });
    standardParser = new marked.Marked({
      gfm: true,
      renderer: { heading: headingRenderer(false), link: linkRenderer }
    });
  }

  function cacheElements() {
    elements.appMain = document.getElementById('appMain');
    elements.editor = document.getElementById('editor');
    elements.editorPane = document.getElementById('editorPane');
    elements.preview = document.getElementById('preview');
    elements.previewPane = document.getElementById('previewPane');
    elements.paneDivider = document.getElementById('paneDivider');
    elements.snapHint = document.getElementById('snapHint');
    elements.btnBold = document.getElementById('btnBold');
    elements.btnH1 = document.getElementById('btnH1');
    elements.btnItalic = document.getElementById('btnItalic');
    elements.btnList = document.getElementById('btnList');
    elements.btnLink = document.getElementById('btnLink');
    elements.btnCode = document.getElementById('btnCode');
    elements.btnFocus = document.getElementById('btnFocus');
    elements.btnSplit = document.getElementById('btnSplit');
    elements.btnViewOnly = document.getElementById('btnViewOnly');
    elements.btnZoomIn = document.getElementById('btnZoomIn');
    elements.btnZoomOut = document.getElementById('btnZoomOut');
    elements.btnZoomReset = document.getElementById('btnZoomReset');
    elements.btnOpen = document.getElementById('btnOpen');
    elements.btnSave = document.getElementById('btnSave');
    elements.btnShare = document.getElementById('btnShare');
    elements.btnShareCopy = document.getElementById('btnShareCopy');
    elements.btnShareQr = document.getElementById('btnShareQr');
    elements.shareMenu = document.getElementById('shareMenu');
    elements.btnPdf = document.getElementById('btnPdf');
    elements.btnTheme = document.getElementById('btnTheme');
    elements.fileInput = document.getElementById('fileInput');
    elements.filenameDisplay = document.getElementById('filenameDisplay');
    elements.shareModal = document.getElementById('shareModal');
    elements.modalDialog = document.querySelector('.modal-dialog');
    elements.shareModalTitle = document.getElementById('shareModalTitle');
    elements.shareModalMessage = document.getElementById('shareModalMessage');
    elements.shareModalClose = document.getElementById('shareModalClose');
    elements.qrCode = document.getElementById('qrCode');
    elements.qrLink = document.getElementById('qrLink');
    elements.qrCopyBtn = document.getElementById('qrCopyBtn');
    elements.printQrPage = document.getElementById('printQrPage');
    elements.printQrCode = document.getElementById('printQrCode');
    elements.printQrLink = document.getElementById('printQrLink');
    elements.printQrNote = document.getElementById('printQrNote');
    elements.mathjaxScript = document.getElementById('mathjaxScript');
    elements.menuBtn = document.getElementById('menuBtn');
    elements.settingsMenu = document.getElementById('settingsMenu');
    elements.mathMenuBtn = document.getElementById('mathMenuBtn');
    elements.mathFlyout = document.getElementById('mathFlyout');
    elements.mathSpacing = document.getElementById('mathSpacing');
    elements.mathSpacingValue = document.getElementById('mathSpacingValue');
    elements.codeMenuBtn = document.getElementById('codeMenuBtn');
    elements.codeFlyout = document.getElementById('codeFlyout');
    elements.btnStandardMode = document.getElementById('btnStandardMode');
    elements.hljsTheme = document.getElementById('hljsTheme');
    elements.hljsScript = document.getElementById('hljsScript');
  }

  async function loadState() {
    migrateLegacyDocumentState();
    state.theme = localStorage.getItem(STORAGE_KEYS.THEME) || 'light';
    state.viewMode = docGet(STORAGE_KEYS.VIEW_MODE) || VIEW_MODES.SPLIT;
    state.mathMode = localStorage.getItem(STORAGE_KEYS.MATH_MODE) || MATH_MODES.DISPLAY;
    if (!Object.values(MATH_MODES).includes(state.mathMode)) {
      state.mathMode = MATH_MODES.DISPLAY;
    }
    state.markdownMode = localStorage.getItem(STORAGE_KEYS.MARKDOWN_MODE) || MARKDOWN_MODES.SITE;
    if (!Object.values(MARKDOWN_MODES).includes(state.markdownMode)) {
      state.markdownMode = MARKDOWN_MODES.SITE;
    }
    state.codeTheme = localStorage.getItem(STORAGE_KEYS.CODE_THEME) || CODE_THEMES.AUTO;
    if (!Object.values(CODE_THEMES).includes(state.codeTheme)) {
      state.codeTheme = CODE_THEMES.AUTO;
    }
    const savedZoom = parseFloat(localStorage.getItem(STORAGE_KEYS.ZOOM));
    state.zoom = Number.isFinite(savedZoom)
      ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, savedZoom))
      : ZOOM_DEFAULT;
    const savedSplit = parseFloat(docGet(STORAGE_KEYS.SPLIT));
    state.split = Number.isFinite(savedSplit)
      ? Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, savedSplit))
      : SPLIT_DEFAULT;
    const savedMathSpacing = parseFloat(localStorage.getItem(STORAGE_KEYS.MATH_SPACING));
    state.mathSpacing = normalizeMathSpacing(savedMathSpacing);

    // Check if content was passed via URL hash (cross-origin import).
    // Supports both legacy #content= (percent-encoded) and compressed #z=1.
    let sharedContent = '';
    let sharedFilename = '';
    let shareError = null;
    try {
      const hash = window.location.hash.substring(1);
      if (hash) {
        const params = new URLSearchParams(hash);
        if (params.has('z')) {
          const packed = params.get('z') || '';
          const dot = packed.indexOf('.');
          if (dot < 0 || packed.slice(0, dot) !== SHARE_FORMAT_VERSION) {
            throw new Error('Unsupported shared-link version');
          }
          if (packed.length > SHARE_COMPRESSED_MAX) {
            throw new Error('Shared link payload is too large');
          }
          sharedContent = await decompressFromBase64Url(packed.slice(dot + 1));
        } else if (params.has('content')) {
          // URLSearchParams.get() already percent-decodes once. Do NOT wrap
          // it in decodeURIComponent(): a literal '%' in the content (e.g.
          // "100% sure") would throw URIError and silently drop the import.
          sharedContent = params.get('content') || '';
        }
        if (params.has('filename')) {
          sharedFilename = params.get('filename') || '';
        }
      }
    } catch (e) {
      console.error('Failed to parse shared link:', e);
      shareError = e;
    }

    if (sharedContent) {
      state.content = sharedContent;
      state.filename = sharedFilename || 'imported.md';
      // Shared links open on the rendered preview: the recipient gets a
      // readable copy first and can switch to Split/Focus to edit.
      // applyViewMode() (called after loadState in init) persists this.
      state.viewMode = VIEW_MODES.VIEW_ONLY;
      // Persist the imported content to THIS tab's session store only, so
      // receiving a share link in one tab never touches another tab's file.
      docSet(STORAGE_KEYS.CONTENT, state.content);
      docSet(STORAGE_KEYS.FILENAME, state.filename);
      // Clean up the hash in the browser address bar
      history.replaceState(null, document.title, window.location.pathname + window.location.search);
    } else {
      // This tab's own document (sessionStorage) — never another tab's.
      state.content = docGet(STORAGE_KEYS.CONTENT) || '';
      state.filename = docGet(STORAGE_KEYS.FILENAME) || '';
    }

    elements.editor.value = state.content;
    if (shareError) {
      openShareModal(
        'Could not open shared link',
        'The link may be corrupted, truncated, or from a newer version. Your local document is unchanged.'
      );
    }
  }

  function saveState() {
    docSet(STORAGE_KEYS.CONTENT, state.content);
    if (state.filename) {
      docSet(STORAGE_KEYS.FILENAME, state.filename);
    }
  }

  // Throttled persistence: commits schedule a save instead of writing the
  // whole document to storage on every keystroke. Explicit flows
  // (file open) still call saveState() directly. Writes go to this tab's
  // session store (see docSet), so tabs never overwrite each other.
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveState();
    }, SAVE_DELAY);
  }

  function flushSave() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    saveState();
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem(STORAGE_KEYS.THEME, state.theme);
    applyHljsTheme();
  }

  function toggleTheme() {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    applyTheme();
  }

  function applyViewMode() {
    const { editorPane, previewPane } = elements;

    editorPane.classList.remove('hidden');
    previewPane.classList.remove('hidden');

    switch (state.viewMode) {
      case VIEW_MODES.FOCUS:
        editorPane.classList.remove('hidden');
        previewPane.classList.add('hidden');
        break;
      case VIEW_MODES.SPLIT:
        editorPane.classList.remove('hidden');
        previewPane.classList.remove('hidden');
        break;
      case VIEW_MODES.VIEW_ONLY:
        editorPane.classList.add('hidden');
        previewPane.classList.remove('hidden');
        break;
    }

    // Remove hidden panes from keyboard focus and assistive tech.
    // `inert` blocks tab/focus traversal; `aria-hidden` hides from AT.
    // CSS `visibility: hidden` covers browsers without `inert` support.
    // If focus is inside the pane being hidden, the browser moves it to <body>.
    const editorHidden = editorPane.classList.contains('hidden');
    const previewHidden = previewPane.classList.contains('hidden');

    // Formatting tools act on the editor: disable them in view-only mode
    // instead of letting them edit a hidden textarea.
    [elements.btnBold, elements.btnH1, elements.btnItalic,
     elements.btnList, elements.btnLink, elements.btnCode]
      .forEach(btn => { if (btn) btn.disabled = editorHidden; });
    editorPane.inert = editorHidden;
    previewPane.inert = previewHidden;
    if (editorHidden) {
      editorPane.setAttribute('aria-hidden', 'true');
    } else {
      editorPane.removeAttribute('aria-hidden');
    }
    if (previewHidden) {
      previewPane.setAttribute('aria-hidden', 'true');
    } else {
      previewPane.removeAttribute('aria-hidden');
    }

    updateViewButtons();
    docSet(STORAGE_KEYS.VIEW_MODE, state.viewMode);
    applyDivider();
  }

  function setViewMode(mode) {
    if (!Object.values(VIEW_MODES).includes(mode)) return;
    state.viewMode = mode;
    applyViewMode();
  }

  function updateViewButtons() {
    const { btnFocus, btnSplit, btnViewOnly } = elements;
    const modes = [
      [btnFocus, state.viewMode === VIEW_MODES.FOCUS],
      [btnSplit, state.viewMode === VIEW_MODES.SPLIT],
      [btnViewOnly, state.viewMode === VIEW_MODES.VIEW_ONLY]
    ];
    modes.forEach(([btn, active]) => {
      if (!btn) return;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  // Shared content zoom for editor + preview (single level, both panes).
  function applyZoom() {
    document.documentElement.style.setProperty('--content-zoom', state.zoom);
    localStorage.setItem(STORAGE_KEYS.ZOOM, String(state.zoom));
    if (elements.btnZoomReset) {
      elements.btnZoomReset.textContent = Math.round(state.zoom * 100) + '%';
    }
    if (elements.btnZoomIn) elements.btnZoomIn.disabled = state.zoom >= ZOOM_MAX;
    if (elements.btnZoomOut) elements.btnZoomOut.disabled = state.zoom <= ZOOM_MIN;
  }

  function setZoom(value) {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 10) / 10));
    if (next === state.zoom) return;
    state.zoom = next;
    applyZoom();
  }

  function zoomIn() { setZoom(state.zoom + ZOOM_STEP); }
  function zoomOut() { setZoom(state.zoom - ZOOM_STEP); }
  function resetZoom() { setZoom(ZOOM_DEFAULT); }

  // Draggable split divider. In Split mode the divider is visible and the
  // saved fraction applies; other modes hide it and clear inline sizing.
  let dragState = null;
  let dragRafQueued = false;

  function applyDivider() {
    const { editorPane, previewPane, paneDivider } = elements;
    if (!paneDivider) return;
    if (state.viewMode !== VIEW_MODES.SPLIT) {
      paneDivider.classList.add('hidden');
      editorPane.style.flex = '';
      previewPane.style.flex = '';
      return;
    }
    paneDivider.classList.remove('hidden');
    applySplit();
  }

  function applySplit() {
    const { editorPane, previewPane, paneDivider } = elements;
    if (state.viewMode !== VIEW_MODES.SPLIT) return;
    const pct = state.split * 100;
    editorPane.style.flex = `0 0 ${pct}%`;
    previewPane.style.flex = '';
    if (paneDivider) paneDivider.setAttribute('aria-valuenow', String(Math.round(pct)));
    docSet(STORAGE_KEYS.SPLIT, String(state.split));
  }

  function setSplit(fraction) {
    state.split = Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, fraction));
    applySplit();
  }

  function resetSplit() {
    state.split = SPLIT_DEFAULT;
    applySplit();
    if (elements.paneDivider) elements.paneDivider.focus();
  }

  function fractionFromClientX(clientX) {
    const rect = elements.appMain.getBoundingClientRect();
    if (rect.width <= 0) return state.split;
    return (clientX - rect.left) / rect.width;
  }

  function updateSnapPreview(fraction) {
    const { appMain, snapHint } = elements;
    appMain.classList.remove('snap-collapse-editor', 'snap-collapse-preview');
    let armed = null;
    if (fraction < SPLIT_MIN) armed = 'editor';
    else if (fraction > SPLIT_MAX) armed = 'preview';
    if (armed) {
      appMain.classList.add(armed === 'editor' ? 'snap-collapse-editor' : 'snap-collapse-preview');
      snapHint.textContent = `Release to close ${armed === 'editor' ? 'editor' : 'preview'}`;
      snapHint.classList.remove('hidden');
    } else {
      snapHint.classList.add('hidden');
    }
    return armed;
  }

  function clearSnapPreview() {
    elements.appMain.classList.remove('snap-collapse-editor', 'snap-collapse-preview');
    elements.snapHint.classList.add('hidden');
  }

  function paintDrag(fraction) {
    // Live-follow the pointer even past the snap edge (down to a sliver)
    // so the collapse preview feels attached to the cursor. Writes are
    // guarded so unchanged values don't trigger useless style recalc.
    const live = Math.min(0.96, Math.max(0.04, fraction));
    const flexValue = `0 0 ${live * 100}%`;
    if (elements.editorPane.style.flex !== flexValue) {
      elements.editorPane.style.flex = flexValue;
    }
    if (elements.previewPane.style.flex !== '') {
      elements.previewPane.style.flex = '';
    }
    const armed = updateSnapPreview(fraction);
    dragState.armed = armed;
  }

  function startDividerDrag(clientX) {
    if (state.viewMode !== VIEW_MODES.SPLIT) return;
    dragState = { startSplit: state.split, fraction: fractionFromClientX(clientX), armed: null };
    elements.appMain.classList.add('dragging');
  }

  function moveDividerDrag(clientX) {
    if (!dragState) return;
    dragState.fraction = fractionFromClientX(clientX);
    if (dragRafQueued) return;
    dragRafQueued = true;
    requestAnimationFrame(() => {
      dragRafQueued = false;
      if (!dragState) return;
      paintDrag(dragState.fraction);
    });
  }

  function endDividerDrag(commit) {
    if (!dragState) return;
    const { fraction, startSplit } = dragState;
    dragState = null;
    elements.appMain.classList.remove('dragging');
    clearSnapPreview();
    if (!commit) {
      // Cancelled (Escape/pointercancel): restore the pre-drag split.
      state.split = startSplit;
      applySplit();
      return;
    }
    if (fraction < SPLIT_MIN) {
      setViewMode(VIEW_MODES.VIEW_ONLY);
    } else if (fraction > SPLIT_MAX) {
      setViewMode(VIEW_MODES.FOCUS);
    } else {
      setSplit(fraction);
    }
  }

  function handleDividerKeys(e) {
    if (state.viewMode !== VIEW_MODES.SPLIT) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = state.split + (e.key === 'ArrowRight' ? SPLIT_KEY_STEP : -SPLIT_KEY_STEP);
      if (next < SPLIT_MIN) {
        state.split = SPLIT_MIN;
        applySplit();
        updateSnapPreview(next);
      } else if (next > SPLIT_MAX) {
        state.split = SPLIT_MAX;
        applySplit();
        updateSnapPreview(next);
      } else {
        clearSnapPreview();
        setSplit(next);
      }
    } else if (e.key === 'Enter') {
      // Commit an armed keyboard snap.
      if (elements.appMain.classList.contains('snap-collapse-editor')) {
        clearSnapPreview();
        setViewMode(VIEW_MODES.VIEW_ONLY);
      } else if (elements.appMain.classList.contains('snap-collapse-preview')) {
        clearSnapPreview();
        setViewMode(VIEW_MODES.FOCUS);
      }
    } else if (e.key === 'Escape') {
      clearSnapPreview();
    }
  }

  // Order used by Ctrl+M to cycle through the math modes.
  const MATH_MODE_ORDER = [
    MATH_MODES.OFF,
    MATH_MODES.INLINE,
    MATH_MODES.DISPLAY,
    MATH_MODES.DOLLARS,
    MATH_MODES.LATEX,
    MATH_MODES.ALL
  ];

  function mathDelimitersActive() {
    switch (state.mathMode) {
      case MATH_MODES.INLINE: return { inlineDollar: true, displayDollar: false, latex: false };
      case MATH_MODES.DISPLAY: return { inlineDollar: false, displayDollar: true, latex: false };
      case MATH_MODES.DOLLARS: return { inlineDollar: true, displayDollar: true, latex: false };
      case MATH_MODES.LATEX: return { inlineDollar: false, displayDollar: false, latex: true };
      case MATH_MODES.ALL: return { inlineDollar: true, displayDollar: true, latex: true };
      default: return { inlineDollar: false, displayDollar: false, latex: false };
    }
  }

  function applyMathMode() {
    syncFlyoutSelection(elements.mathFlyout, state.mathMode);
    localStorage.setItem(STORAGE_KEYS.MATH_MODE, state.mathMode);
  }

  // Clamps a spacing value to the slider range and snaps it to a slider step,
  // so stored/imported values always map to a reachable position.
  function normalizeMathSpacing(value) {
    if (!Number.isFinite(value)) return MATH_SPACING_DEFAULT;
    const clamped = Math.min(MATH_SPACING_MAX, Math.max(MATH_SPACING_MIN, value));
    return Math.round(clamped / MATH_SPACING_STEP) * MATH_SPACING_STEP;
  }

  function formatMathSpacing(value) {
    return value + 'rem';
  }

  function applyMathSpacing() {
    const value = normalizeMathSpacing(state.mathSpacing);
    state.mathSpacing = value;
    if (elements.preview) {
      elements.preview.style.setProperty('--math-display-gap', value + 'rem');
    }
    if (elements.mathSpacing) {
      elements.mathSpacing.value = String(value);
      elements.mathSpacing.setAttribute('aria-valuetext', formatMathSpacing(value));
    }
    if (elements.mathSpacingValue) {
      elements.mathSpacingValue.textContent = formatMathSpacing(value);
    }
    localStorage.setItem(STORAGE_KEYS.MATH_SPACING, String(value));
  }

  // Marks the active option in a flyout (checkmark + aria-checked).
  function syncFlyoutSelection(flyout, value) {
    if (!flyout) return;
    flyout.querySelectorAll('[data-value]').forEach(opt => {
      const selected = opt.getAttribute('data-value') === value;
      opt.classList.toggle('selected', selected);
      opt.setAttribute('aria-checked', selected ? 'true' : 'false');
    });
  }

  function applyCodeTheme() {
    syncFlyoutSelection(elements.codeFlyout, state.codeTheme);
    localStorage.setItem(STORAGE_KEYS.CODE_THEME, state.codeTheme);
    applyHljsTheme();
  }

  function setCodeTheme(id) {
    if (!Object.values(CODE_THEMES).includes(id)) return;
    state.codeTheme = id;
    applyCodeTheme();
  }

  function currentHljsThemeUrl() {
    const id = state.codeTheme === CODE_THEMES.AUTO
      ? (state.theme === 'dark' ? HLJS_AUTO_DARK : HLJS_AUTO_LIGHT)
      : state.codeTheme;
    return CODE_THEME_URLS[id] || CODE_THEME_URLS[HLJS_AUTO_LIGHT];
  }

  // Single on-demand stylesheet: only the active theme CSS is fetched.
  function applyHljsTheme() {
    if (!elements.hljsTheme) return;
    const href = currentHljsThemeUrl();
    if (elements.hljsTheme.getAttribute('href') !== href) {
      elements.hljsTheme.setAttribute('href', href);
    }
  }

  function configureHljs() {
    if (!window.hljs || !window.hljs.configure) return;
    // The default matcher only accepts word chars, so `language-C++` would
    // resolve to just `C`. Allow +, #, . and - so C++/C# tags work.
    window.hljs.configure({ languageDetectRe: /language-([\w#+.-]+)/ });
  }

  function setMathMode(mode) {
    if (!Object.values(MATH_MODES).includes(mode)) return;
    state.mathMode = mode;
    applyMathMode();
    renderPreview();
  }

  function setMathSpacing(value) {
    state.mathSpacing = normalizeMathSpacing(parseFloat(value));
    applyMathSpacing();
  }

  function applyMarkdownMode() {
    const standard = state.markdownMode === MARKDOWN_MODES.STANDARD;
    if (elements.btnStandardMode) {
      elements.btnStandardMode.setAttribute('aria-checked', standard ? 'true' : 'false');
    }
    // Standard mode has no math rendering. Disable the Math row and its
    // slider, but keep the saved mode/spacing untouched so switching back
    // restores the same settings. Only the Math flyout closes; the menu
    // itself (and an open Code Themes flyout) stays put.
    if (elements.mathMenuBtn) {
      elements.mathMenuBtn.disabled = standard;
      elements.mathMenuBtn.setAttribute('aria-disabled', standard ? 'true' : 'false');
      if (standard) {
        elements.mathFlyout.classList.add('hidden');
        elements.mathMenuBtn.setAttribute('aria-expanded', 'false');
      }
    }
    if (elements.mathSpacing) {
      elements.mathSpacing.disabled = standard;
    }
    localStorage.setItem(STORAGE_KEYS.MARKDOWN_MODE, state.markdownMode);
  }

  function setMarkdownMode(mode) {
    if (!Object.values(MARKDOWN_MODES).includes(mode)) return;
    if (state.markdownMode === mode) return;
    state.markdownMode = mode;
    applyMarkdownMode();
    renderPreview();
  }

  function cycleMathMode() {
    const next = MATH_MODE_ORDER[(MATH_MODE_ORDER.indexOf(state.mathMode) + 1) % MATH_MODE_ORDER.length];
    setMathMode(next);
  }

  function isMenuOpen() {
    return !!elements.settingsMenu && !elements.settingsMenu.classList.contains('hidden');
  }

  function openMenu() {
    closeShareMenu();
    elements.settingsMenu.classList.remove('hidden');
    elements.menuBtn.setAttribute('aria-expanded', 'true');
  }

  function closeMenu(refocus) {
    if (!isMenuOpen()) return;
    closeFlyouts();
    elements.settingsMenu.classList.add('hidden');
    elements.menuBtn.setAttribute('aria-expanded', 'false');
    if (refocus && elements.menuBtn) elements.menuBtn.focus();
  }

  function toggleMenu() {
    if (isMenuOpen()) {
      closeMenu();
    } else {
      openMenu();
    }
  }

  function toggleFlyout(btn, flyout) {
    const willOpen = flyout.classList.contains('hidden');
    closeFlyouts();
    if (willOpen) {
      flyout.classList.remove('hidden');
      btn.setAttribute('aria-expanded', 'true');
    }
  }

  function closeFlyouts() {
    [elements.mathFlyout, elements.codeFlyout].forEach(f => {
      if (f) f.classList.add('hidden');
    });
    [elements.mathMenuBtn, elements.codeMenuBtn].forEach(b => {
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  }

  function handleOutsideMenu(e) {
    // Both the settings gear and the Share dropdown live in .menu-wrapper:
    // a press inside either wrapper leaves both alone (their toggle buttons
    // handle open/close); a press anywhere else closes whichever is open.
    if (e.target.closest && e.target.closest('.menu-wrapper')) return;
    closeMenu();
    closeShareMenu();
  }

  function handleMenuKeys(e) {
    // Range inputs own Arrow/Home/End so the spacing slider can be adjusted
    // from the keyboard instead of moving menu focus.
    if (e.target instanceof HTMLInputElement) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const menu = e.currentTarget || elements.settingsMenu;
    const items = Array.from(menu.querySelectorAll('button'))
      .filter(b => !b.disabled && b.offsetParent !== null);
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') items[(i + 1 + items.length) % items.length].focus();
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length].focus();
    else if (e.key === 'Home') items[0].focus();
    else items[items.length - 1].focus();
  }

  // Adds a Copy button to every fenced code block. Dependency-free on
  // purpose (plain DOM only): copying keeps working even if highlight.js
  // failed to load or is blocked.
  function addCopyButtons() {
    if (!elements.preview) return;
    elements.preview.querySelectorAll('pre code').forEach(code => {
      const pre = code.parentElement;
      if (!pre || pre.tagName !== 'PRE' || pre.classList.contains('has-copy-btn')) return;
      pre.classList.add('has-copy-btn');
      // Accessible name carries the language tag when present, so screen
      // reader users know what the block (and its button) refers to.
      const tag = codeTagName(code);
      pre.setAttribute('aria-label', tag ? tag + ' code' : 'Code block');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-btn';
      btn.textContent = 'Copy';
      btn.setAttribute('aria-label', 'Copy ' + (tag ? tag + ' ' : '') + 'code to clipboard');
      // Announces the "Copied!" confirmation to assistive tech.
      btn.setAttribute('aria-live', 'polite');
      btn.addEventListener('click', async () => {
        try {
          await copyText(code.textContent);
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
        } catch (e) {
          console.error('Copy failed:', e);
        }
      });
      pre.appendChild(btn);
    });
  }

  // Raw language tag from the fence info string, e.g. "C++", "cpp".
  function codeTagName(code) {
    const m = code.className.match(/language-([\w#+.-]+)/);
    return m ? m[1] : '';
  }

  // Content-addressed cache keys. The single-char prefix keeps (flag, tex)
  // pairs collision-free; language tags can't contain newlines.
  function mathCacheKey(tex, display) {
    return (display ? 'D' : 'I') + '\n' + tex;
  }

  function codeCacheKey(lang, text) {
    return lang.toLowerCase() + '\n' + text;
  }

  function cacheGet(map, key) {
    if (!map.has(key)) return undefined;
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);
    return value;
  }

  function cacheSet(map, key, value, cap) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > cap) {
      map.delete(map.keys().next().value);
    }
  }

  // Highlights one fenced code block, reusing cached output when the exact
  // (language, text) was rendered before. Called from the enhance pass,
  // chunk by chunk. Untagged/plaintext/nohighlight blocks keep plain
  // styling (handled by the caller guards).
  function highlightBlockCached(code) {
    if (code.classList.contains('nohighlight') || code.classList.contains('plaintext')) return;
    if (code.dataset.highlighted) return;
    const tag = codeTagName(code);
    if (!tag) return;
    const lang = tag.toLowerCase();
    if (!window.hljs || !window.hljs.getLanguage(lang)) return;
    const key = codeCacheKey(lang, code.textContent);
    const cached = cacheGet(codeCache, key);
    if (cached !== undefined) {
      code.innerHTML = cached;
    } else {
      let value;
      try {
        value = window.hljs.highlight(code.textContent, { language: lang, ignoreIllegals: true }).value;
      } catch (e) {
        console.error('Code highlighting failed:', e);
        return;
      }
      code.innerHTML = value;
      cacheSet(codeCache, key, value, CODE_CACHE_CAP);
    }
    code.classList.add('hljs');
    code.dataset.highlighted = 'yes';
  }

  // Splits markdown source into { text, isCode } segments so math
  // extraction never touches fenced code blocks or inline code spans.
  // Known limitation: indented (4-space) code blocks are not detected —
  // use fenced blocks for math-heavy documents.
  function splitCodeSegments(src) {
    const lines = src.split('\n');
    const segments = [];
    let segStart = 0;
    let fence = null;

    function push(upto, isCode) {
      if (upto > segStart) {
        segments.push({ text: lines.slice(segStart, upto).join('\n'), isCode });
      }
      segStart = upto;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!fence) {
        const open = line.match(/^ {0,3}(`{3,}|~{3,})/);
        if (open) {
          push(i, false);
          fence = { ch: open[1][0], len: open[1].length };
        }
      } else {
        const close = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === fence.ch && close[1].length >= fence.len) {
          push(i + 1, true);
          fence = null;
        }
      }
    }
    push(lines.length, !!fence);

    // Line-level only: callers rejoin with '\n'. (Inline code spans are
    // split one level down, per line, and rejoined with ''.)
    return segments;
  }

  // Splits plain text on CommonMark code spans: a run of N backticks is
  // closed by the first later run of exactly N backticks.
  function splitInlineCode(text, out) {
    const runs = [];
    const runRe = /`+/g;
    let m;
    while ((m = runRe.exec(text))) runs.push({ index: m.index, len: m[0].length });

    let pos = 0;
    let i = 0;
    while (i < runs.length) {
      let j = i + 1;
      while (j < runs.length && runs[j].len !== runs[i].len) j++;
      if (j >= runs.length) break;
      if (runs[i].index > pos) {
        out.push({ text: text.slice(pos, runs[i].index), isCode: false });
      }
      out.push({ text: text.slice(runs[i].index, runs[j].index + runs[j].len), isCode: true });
      pos = runs[j].index + runs[j].len;
      i = j + 1;
    }
    if (pos < text.length) out.push({ text: text.slice(pos), isCode: false });
  }

  // Replaces LaTeX spans in non-code text with placeholder tokens and
  // records { tex, display } for each. Tokens use private-use Unicode so
  // user-typed text can never collide with them, and they carry no
  // markdown meaning through marked or DOMPurify.
  function hasMathChars(src, flags) {
    // Microsecond pre-scan: skip the whole extraction pass when no math
    // delimiters can possibly match.
    if (flags.displayDollar && src.includes('$$')) return true;
    if (flags.latex && (src.includes('\\(') || src.includes('\\['))) return true;
    if (flags.inlineDollar && /\$(?!\s)/.test(src)) return true;
    return false;
  }

  function extractMath(src, flags) {
    const maths = [];
    // Fast path: no code spans possible without backticks — extract inline.
    if (!src.includes('`')) {
      return { text: extractMathDelimiters(src, flags, maths), maths };
    }
    const parts = splitCodeSegments(src).map(seg => {
      if (seg.isCode) return seg.text;
      return extractMathFromText(seg.text, flags, maths);
    });
    // Segments tile whole source lines, so '\n' restores each boundary
    // separator exactly (join('') would fuse lines and corrupt fences).
    return { text: parts.join('\n'), maths };
  }

  // Splits one line on inline code spans, extracts math from the non-code
  // pieces, and rejoins losslessly with ''.
  function extractMathFromText(text, flags, maths) {
    const pieces = [];
    splitInlineCode(text, pieces);
    return pieces.map(piece => {
      if (piece.isCode) return piece.text;
      return extractMathDelimiters(piece.text, flags, maths);
    }).join('');
  }

  function extractMathDelimiters(text, flags, maths) {
    function stash(tex, display) {
      const id = maths.length;
      maths.push({ tex, display });
      return '\uE000MATH' + id + '\uE001';
    }
    // Display $$ first so its dollars are never read as two inline opens.
    if (flags.displayDollar) {
      text = text.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (m, tex) => stash(tex, true));
    }
    if (flags.latex) {
      text = text.replace(/(?<!\\)\\\[([\s\S]+?)\\\]/g, (m, tex) => stash(tex, true));
      text = text.replace(/(?<!\\)\\\(([^\n]+?)\\\)/g, (m, tex) => stash(tex, false));
    }
    if (flags.inlineDollar) {
      // Single-line only (a runaway match across paragraphs stays literal),
      // no space adjacent to the dollars, closing $ not followed by a digit
      // (so "$5 and $10" is left alone), dollars next to another dollar or
      // a backslash never open/close (so "$$x$$" stays literal here).
      text = text.replace(/(?<!\$)(?<!\\)\$(?!\s)(?!\$)([^\n]+?)(?<!\s)(?<!\$)(?<!\\)\$(?!\d)/g, (m, tex) => stash(tex, false));
    }
    return text;
  }

  const MATH_TOKEN_RE = /\uE000MATH(\d+)\uE001/g;

  // Display math is block-level, but Markdown only gives it its own paragraph
  // when blank lines surround the source line. Without them, a line such as
  // "$$x$$" merges with the text above — and if the next line is "---", the
  // whole block becomes a setext heading and every formula inherits heading
  // font sizes. Isolate standalone display-math lines before parsing so they
  // keep normal text size and the spacing slider applies per equation.
  function isolateDisplayMathLines(source) {
    if (!pendingMaths.some(math => math.display)) return source;
    const lines = source.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!isDisplayMathOnlyLine(line)) {
        out.push(line);
        continue;
      }
      if (out.length && out[out.length - 1].trim() !== '') out.push('');
      out.push(line);
      if (i + 1 < lines.length && lines[i + 1].trim() !== '') out.push('');
    }
    return out.join('\n');
  }

  function isDisplayMathOnlyLine(line) {
    let hasDisplay = false;
    const rest = line.replace(MATH_TOKEN_RE, (token, id) => {
      const math = pendingMaths[Number(id)];
      if (math && math.display) {
        hasDisplay = true;
        return '';
      }
      return token;
    });
    return hasDisplay && rest.trim() === '';
  }

  // Swaps placeholder tokens back for real <span> nodes holding the raw
  // TeX wrapped in \(...\) / \[...\], then hands them to MathJax. Nodes
  // are built with textContent (never innerHTML), and typesetting happens
  // after DOMPurify — so the XSS guarantee is untouched. Tokens inside
  // <code>/<pre> are user-typed literals (extraction never runs there).
  function restoreMathPlaceholders() {
    const nodes = [];
    if (!pendingMaths.length || !elements.preview) return nodes;

    const walker = document.createTreeWalker(elements.preview, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) textNodes.push(current);

    textNodes.forEach(node => {
      MATH_TOKEN_RE.lastIndex = 0;
      if (!MATH_TOKEN_RE.test(node.nodeValue)) return;
      if (node.parentElement && node.parentElement.closest('code, pre')) return;

      MATH_TOKEN_RE.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = MATH_TOKEN_RE.exec(node.nodeValue))) {
        if (m.index > last) {
          frag.appendChild(document.createTextNode(node.nodeValue.slice(last, m.index)));
        }
        const math = pendingMaths[Number(m[1])];
        if (math) {
          const span = document.createElement('span');
          span.className = math.display ? 'math math-display' : 'math math-inline';
          const key = mathCacheKey(math.tex, math.display);
          span.dataset.mathKey = key;
          // Cache hit: inject the finished formula synchronously — no
          // MathJax call, no raw-TeX flash for unchanged regions.
          const cached = cacheGet(mathCache, key);
          if (cached !== undefined) {
            span.innerHTML = cached;
          } else {
            span.textContent = math.display ? '\\[' + math.tex + '\\]' : '\\(' + math.tex + '\\)';
          }
          frag.appendChild(span);
          nodes.push(span);
        } else {
          frag.appendChild(document.createTextNode(m[0]));
        }
        last = m.index + m[0].length;
      }
      if (last < node.nodeValue.length) {
        frag.appendChild(document.createTextNode(node.nodeValue.slice(last)));
      }
      node.parentNode.replaceChild(frag, node);
    });
    return nodes;
  }

  function yieldToMain() {
    // Lets the keystroke paint land before heavy work resumes. Idle-callback
    // waits for a real lull (with a cap); setTimeout is the fallback.
    return new Promise(resolve => {
      if (window.requestIdleCallback) {
        requestIdleCallback(() => resolve(), { timeout: 60 });
      } else {
        setTimeout(resolve, 0);
      }
    });
  }

  function scheduleEnhance(gen) {
    clearTimeout(enhanceTimer);
    enhanceTimer = setTimeout(() => runEnhance(gen), ENHANCE_DELAY);
  }

  async function runEnhance(gen) {
    if (gen !== renderGen) return;
    await yieldToMain();
    if (gen !== renderGen || !elements.preview) return;

    // Highlight in chunks so huge docs can't block typing; abort cleanly
    // when a newer commit lands mid-pass. Cached blocks skip the library.
    if (window.hljs) {
      const blocks = Array.from(elements.preview.querySelectorAll('pre code'));
      for (let i = 0; i < blocks.length; i += ENHANCE_CHUNK) {
        if (gen !== renderGen) return;
        blocks.slice(i, i + ENHANCE_CHUNK).forEach(highlightBlockCached);
        await yieldToMain();
      }
    }
    if (gen !== renderGen) return;

    // Re-query at fire time: only ever touches the current DOM. Cache-filled
    // spans already carry an mjx-container, so only new/edited formulas are
    // typeset — then their output fills the cache.
    if (window.MathJax && window.MathJax.typesetPromise) {
      const spans = Array.from(elements.preview.querySelectorAll('span.math'))
        .filter(n => !n.querySelector('mjx-container'));
      if (spans.length) {
        try {
          await window.MathJax.typesetPromise(spans);
          spans.forEach(n => {
            if (n.querySelector('mjx-container') && n.dataset.mathKey) {
              cacheSet(mathCache, n.dataset.mathKey, n.innerHTML, MATH_CACHE_CAP);
            }
          });
        } catch (e) {
          console.error('MathJax typeset failed:', e);
        }
      }
    }
    // MathJax still arriving is covered by onMathJaxReady → scheduleEnhance.
  }

  function onMathJaxReady() {
    // The MathJax global exists as soon as our config block runs, but
    // startup.promise only appears once the library itself executes.
    // Funnels through the normal enhance path so a late arrival typesets
    // exactly once, on the current DOM.
    if (!window.MathJax || !window.MathJax.startup || !window.MathJax.startup.promise) return;
    window.MathJax.startup.promise.then(() => scheduleEnhance(renderGen));
  }

  function renderPreview() {
    // Every commit bumps the generation: async enhance stages check it and
    // abort when stale, so slow work never touches newer output.
    const gen = ++renderGen;
    const content = elements.editor.value.trim();
    state.content = elements.editor.value;

    if (!content) {
      elements.preview.innerHTML = `
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
            <polyline points="14,2 14,8 20,8"/>
            <line x1="16" y1="13" x2="8" y2="13"/>
            <line x1="16" y1="17" x2="8" y2="17"/>
            <polyline points="10,9 9,9 8,9"/>
          </svg>
          <p>Start typing to see the preview</p>
        </div>
      `;
      return;
    }

    // Reset per-render so ids are stable across keystrokes and duplicates
    // within this document still dedup (setup, setup-1, ...).
    slugCounts.clear();

    // Site mode pulls LaTeX out before parsing so marked can't mangle it
    // (e.g. the `*` in `$a*b$` would otherwise become emphasis). Standard
    // mode skips the math layer entirely, so delimiters stay literal and
    // display-math lines are not isolated from surrounding Markdown.
    // The markdown render itself stays fully synchronous; only the math
    // pass below is async.
    pendingMaths = [];
    const standardMode = state.markdownMode === MARKDOWN_MODES.STANDARD;
    let source = content;
    if (!standardMode && state.mathMode !== MATH_MODES.OFF) {
      const flags = mathDelimitersActive();
      // Tier-0 fast path: skip extraction entirely when no math chars exist.
      if (hasMathChars(content, flags)) {
        const extracted = extractMath(content, flags);
        pendingMaths = extracted.maths;
        source = isolateDisplayMathLines(extracted.text);
      }
    }

    const html = (standardMode ? standardParser : mdParser).parse(source);
    const sanitized = DOMPurify.sanitize(html);

    // Preserve preview scroll across the full-DOM rebuild (the programmatic
    // set is absorbed by scroll sync's epsilon guard — no feedback loop).
    const paneTop = elements.previewPane.scrollTop;
    const paneLeft = elements.previewPane.scrollLeft;
    elements.preview.innerHTML = sanitized;
    elements.previewPane.scrollTop = paneTop;
    elements.previewPane.scrollLeft = paneLeft;

    const links = elements.preview.querySelectorAll('a[href]');
    links.forEach(link => {
      const href = link.getAttribute('href');
      if (href && !href.startsWith('#') && !link.getAttribute('target')) {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
      }
    });

    // Sync commit ends here: placeholders show raw TeX until enhance runs,
    // copy buttons are cheap DOM. Heavy work trails in scheduleEnhance().
    restoreMathPlaceholders();
    addCopyButtons();
    scheduleSave();

    // Only schedule heavy work when there is something to enhance
    // (an escaped "&lt;pre" in text may false-positive the string check —
    // harmless, the pass then simply finds nothing).
    if (pendingMaths.length || sanitized.includes('<pre')) {
      scheduleEnhance(gen);
    }
  }

  function debouncedRender() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      requestAnimationFrame(renderPreview);
    }, DEBOUNCE_DELAY);
  }

  function openFile() {
    elements.fileInput.click();
  }

  function handleFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    // Fallback open has no writable handle: drop any stale File System
    // Access handle so the next save doesn't silently overwrite a
    // previously picker-opened file with this file's content.
    state.fileHandle = null;

    const reader = new FileReader();
    reader.onload = (e) => {
      elements.editor.value = e.target.result;
      state.filename = file.name;
      state.content = e.target.result;
      updateFilenameDisplay();
      renderPreview();
      saveState();
    };
    reader.readAsText(file);
    elements.fileInput.value = '';
  }

  async function openFileWithPicker() {
    closeMenu();
    if (!window.showOpenFilePicker) {
      openFile();
      return;
    }
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: 'Markdown Files', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } }]
      });
      const file = await handle.getFile();
      const content = await file.text();
      elements.editor.value = content;
      state.filename = file.name;
      state.content = content;
      state.fileHandle = handle;
      updateFilenameDisplay();
      renderPreview();
      saveState();
    } catch (e) {
      if (e.name !== 'AbortError') console.error(e);
    }
  }

  async function saveFile() {
    closeMenu();
    const content = elements.editor.value;
    if (!content.trim()) return;

    const filename = state.filename || 'untitled.md';

    if (window.showSaveFilePicker) {
      try {
        let handle = state.fileHandle;
        if (!handle) {
          handle = await window.showSaveFilePicker({
            suggestedName: filename,
            types: [{ description: 'Markdown Files', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } }]
          });
          state.fileHandle = handle;
          state.filename = handle.name;
          updateFilenameDisplay();
        }
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
      } catch (e) {
        if (e.name !== 'AbortError') {
          fallbackSave(content, filename);
        }
      }
    } else {
      fallbackSave(content, filename);
    }
  }

  function fallbackSave(content, filename) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    // The download carries this name, so the badge/tab title should too
    // (this is the only save path in browsers without the File System API).
    state.filename = filename;
    updateFilenameDisplay();
    saveState();
  }

  // Share link compression (native DEFLATE, no dependencies). Payloads
  // are base64url-encoded so they add no percent-encoding bloat to the URL.
  let compressionSupport = null;

  function compressionSupported() {
    if (compressionSupport !== null) return compressionSupport;
    try {
      new CompressionStream('deflate');
      new DecompressionStream('deflate');
      compressionSupport = true;
    } catch (_) {
      compressionSupport = false;
    }
    return compressionSupport;
  }

  function bytesToBase64Url(bytes) {
    let binary = '';
    const CHUNK = 0x8000; // avoid call-stack blowups on large payloads
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(value) {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (value.length % 4)) % 4);
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function compressToBase64Url(text) {
    const stream = new Blob([new TextEncoder().encode(text)])
      .stream().pipeThrough(new CompressionStream('deflate'));
    return bytesToBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()));
  }

  async function decompressFromBase64Url(payload) {
    const stream = new Blob([base64UrlToBytes(payload)])
      .stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > SHARE_DECOMPRESSED_MAX) {
        await reader.cancel();
        throw new Error('Shared document exceeds the decompressed size limit');
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder().decode(out);
  }

  async function buildShareLink(content, filename) {
    // Strip any existing hash so the base works for both hosted
    // (https://…/index.html) and file:// URLs.
    const base = window.location.href.split('#')[0];
    const suffix = '&filename=' + encodeURIComponent(filename);
    const raw = base + '#content=' + encodeURIComponent(content) + suffix;

    // Try DEFLATE + base64url; pick whichever is shorter. Compression is
    // skipped for tiny docs and when the API is unavailable/throws.
    if (compressionSupported() && content.length >= SHARE_COMPRESS_MIN) {
      try {
        const packed = base + '#z=' + SHARE_FORMAT_VERSION + '.' +
          await compressToBase64Url(content) + suffix;
        if (packed.length < raw.length) return packed;
      } catch (e) {
        console.error('Share compression failed; using uncompressed link:', e);
      }
    }
    return raw;
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    // Fallback for non-secure contexts (e.g. file://): hidden textarea + execCommand.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }

  function isShareModalOpen() {
    return elements.shareModal && !elements.shareModal.classList.contains('hidden');
  }

  function openShareModal(title, message) {
    elements.shareModalTitle.textContent = title;
    elements.shareModalMessage.textContent = message;
    // Plain feedback modal: make sure no QR view from a previous open shows.
    [elements.qrCode, elements.qrLink, elements.qrCopyBtn].forEach(el => {
      if (el) el.classList.add('hidden');
    });
    if (elements.modalDialog) elements.modalDialog.classList.remove('qr-dialog');
    elements.shareModal.classList.remove('hidden');
    elements.shareModalClose.focus();
  }

  // Share dropdown (mirrors the settings gear menu): choosing "Copy link"
  // runs the existing shareFile flow; "QR code" generates a scannable code.
  function isShareMenuOpen() {
    return !!elements.shareMenu && !elements.shareMenu.classList.contains('hidden');
  }

  function openShareMenu() {
    closeMenu();
    elements.shareMenu.classList.remove('hidden');
    elements.btnShare.setAttribute('aria-expanded', 'true');
  }

  function closeShareMenu(refocus) {
    if (!isShareMenuOpen()) return;
    elements.shareMenu.classList.add('hidden');
    elements.btnShare.setAttribute('aria-expanded', 'false');
    if (refocus && elements.btnShare) elements.btnShare.focus();
  }

  function toggleShareMenu() {
    if (isShareMenuOpen()) {
      closeShareMenu();
    } else {
      openShareMenu();
    }
  }

  function closeShareModal() {
    if (elements.modalDialog) elements.modalDialog.classList.remove('qr-dialog');
    elements.shareModal.classList.add('hidden');
    if (elements.btnShare) elements.btnShare.focus();
  }

  async function shareFile() {
    closeMenu();
    closeShareMenu();
    const content = elements.editor.value;
    if (!content.trim()) {
      openShareModal('Nothing to share', 'The editor is empty. Write something first, then share it.');
      return;
    }

    const filename = state.filename || 'untitled.md';
    let link;
    try {
      link = await buildShareLink(content, filename);
    } catch (e) {
      console.error('Failed to build share link:', e);
      openShareModal('Could not create share link', 'An unexpected error occurred while creating the link. Save the .md file and send it instead.');
      return;
    }

    if (link.length > SHARE_URL_MAX_LENGTH) {
      openShareModal(
        'File too big to share with a link',
        'This file would make a ' + link.length.toLocaleString() + '-character link, ' +
        'but links are limited to ' + SHARE_URL_MAX_LENGTH.toLocaleString() + ' characters (even after compression). ' +
        'Save it as a .md file and send the file instead.'
      );
      return;
    }

    try {
      await copyText(link);
      flashShareButton();
    } catch (e) {
      // Last resort: put the link in the address bar so it can be copied manually.
      window.location.hash = link.substring(link.indexOf('#') + 1);
      openShareModal('Could not copy automatically', 'Your browser blocked copying, so the share link was placed in the address bar instead — copy it from there manually. Very long links may be truncated by chat apps; email or a browser paste is safest.');
    }
  }

  function flashShareButton() {
    const btn = elements.btnShare;
    if (!btn) return;
    const original = btn.innerHTML;
    btn.innerHTML = 'Copied!';
    setTimeout(() => { btn.innerHTML = original; }, 1500);
  }

  // QR sharing. The generator library (qrcode-generator, MIT) is loaded
  // lazily on first QR use so normal app loads pay nothing for it. It
  // exposes a global `qrcode(typeNumber, errorLevel)`; typeNumber 0 picks
  // the smallest version that fits, up to Version 40.
  let qrLibPromise = null;
  let currentQrLink = '';

  function loadQrLib() {
    if (window.qrcode) return Promise.resolve();
    if (qrLibPromise) return qrLibPromise;
    qrLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = QR_LIB_URL;
      script.onload = () => resolve();
      script.onerror = () => {
        qrLibPromise = null;
        reject(new Error('QR library failed to load'));
      };
      document.head.appendChild(script);
    });
    return qrLibPromise;
  }

  function qrByteLength(text) {
    return new TextEncoder().encode(text).length;
  }

  // Builds the QR SVG for a link, preferring medium error correction and
  // falling back to low (denser, less forgiving to scan) when only low
  // fits. Returns null when even Version 40-L cannot hold the link.
  // cellSize/margin are in px of the SVG's intrinsic grid: the on-screen
  // modal scales it (2 is plenty), but the browser rasterizes this SVG when
  // printing, so the PDF copy uses a much larger cell size to stay sharp at
  // 150mm instead of a blurry upscale.
  function buildQrSvg(link, cellSize = 2, margin = 8) {
    const bytes = qrByteLength(link);
    let level = 'M';
    if (bytes > QR_BYTE_CAPACITY.M) {
      if (bytes <= QR_BYTE_CAPACITY.L) {
        level = 'L';
      } else {
        return null;
      }
    }
    const qr = window.qrcode(0, level);
    qr.addData(link);
    qr.make();
    return { svg: qr.createSvgTag(cellSize, margin), level, bytes };
  }

  function openQrModal(link, built) {
    currentQrLink = link;
    elements.shareModalTitle.textContent = 'Scan to open';
    elements.shareModalMessage.textContent = built.level === 'L'
      ? 'This is a dense, low error-correction code — scan it in good light, close up. Point your phone camera at it to open this document.'
      : 'Point your phone camera at the code to open this document.';
    // Library-generated SVG from our own link string (no user markup).
    elements.qrCode.innerHTML = built.svg;
    elements.qrCode.classList.remove('hidden');
    elements.qrLink.textContent = link;
    elements.qrLink.classList.remove('hidden');
    elements.qrCopyBtn.classList.remove('hidden');
    elements.qrCopyBtn.textContent = 'Copy link';
    if (elements.modalDialog) elements.modalDialog.classList.add('qr-dialog');
    elements.shareModal.classList.remove('hidden');
    elements.shareModalClose.focus();
  }

  async function shareAsQr() {
    closeMenu();
    closeShareMenu();
    const content = elements.editor.value;
    if (!content.trim()) {
      openShareModal('Nothing to share', 'The editor is empty. Write something first, then share it.');
      return;
    }

    const filename = state.filename || 'untitled.md';
    let link;
    try {
      link = await buildShareLink(content, filename);
    } catch (e) {
      console.error('Failed to build share link:', e);
      openShareModal('Could not create share link', 'An unexpected error occurred while creating the link. Save the .md file and send it instead.');
      return;
    }

    if (link.length > SHARE_URL_MAX_LENGTH) {
      openShareModal(
        'File too big to share with a link',
        'This file would make a ' + link.length.toLocaleString() + '-character link, ' +
        'but links are limited to ' + SHARE_URL_MAX_LENGTH.toLocaleString() + ' characters (even after compression). ' +
        'Save it as a .md file and send the file instead.'
      );
      return;
    }

    const bytes = qrByteLength(link);
    if (bytes > QR_BYTE_CAPACITY.L) {
      openShareModal(
        'Link too long for a QR code',
        'This share link is ' + bytes.toLocaleString() + ' bytes, but a QR code holds at most ' +
        QR_BYTE_CAPACITY.L.toLocaleString() + ' bytes (largest version, low error correction; ' +
        QR_BYTE_CAPACITY.M.toLocaleString() + ' at the preferred medium level). ' +
        'Shorten the document and try again, use Copy link for longer links, or save the .md file and send that instead.'
      );
      return;
    }

    try {
      await loadQrLib();
      const built = buildQrSvg(link);
      if (!built) return; // unreachable given the byte check above; library threw otherwise
      openQrModal(link, built);
    } catch (e) {
      console.error('QR generation failed:', e);
      openShareModal('Could not create QR code', 'The QR code generator failed to load (it needs a network connection the first time). Use Copy link instead — that works offline.');
    }
  }

  // Export PDF via the browser's print pipeline: the @media print
  // stylesheet prints ONLY the preview (full paper width, forced light
  // palette, zoom 1), so the PDF keeps the exact preview formatting —
  // selectable text and vector MathJax — unlike canvas-screenshot
  // libraries (html2canvas/jsPDF), which rasterize the page and break on
  // MathJax's absolutely-positioned glyphs. The user picks "Save as PDF"
  // in the print dialog; browsers offer no silent JS-to-PDF file write.
  // Populates the print-only QR last page for exportPdf: the share link as
  // a clickable anchor, plus a big QR above it when the link fits QR
  // capacity. Too-long links (but still shareable) get a link-only page
  // with an explanatory note; links beyond the share cap, or any failure
  // building one, simply omit the extra page.
  async function preparePrintQr() {
    clearPrintQr();
    const content = elements.editor.value;
    const filename = state.filename || 'untitled.md';
    let link;
    try {
      link = await buildShareLink(content, filename);
    } catch (e) {
      console.error('Failed to build share link for PDF:', e);
      return;
    }
    if (link.length > SHARE_URL_MAX_LENGTH) return;

    const bytes = qrByteLength(link);
    elements.printQrLink.textContent = link;
    elements.printQrLink.href = link;
    elements.printQrPage.classList.add('has-qr');

    if (bytes > QR_BYTE_CAPACITY.L) {
      elements.printQrNote.textContent =
        'Share link is ' + bytes.toLocaleString() + ' bytes — too long for a QR code ' +
        '(max ' + QR_BYTE_CAPACITY.L.toLocaleString() + ' bytes). Open the link below instead:';
      return;
    }
    try {
      await loadQrLib();
      // Large module grid: this SVG is rasterized at print time, not shown
      // scaled on screen, so resolution comes from the intrinsic size.
      const built = buildQrSvg(link, 8, 32);
      if (built) {
        elements.printQrCode.innerHTML = built.svg;
      } else {
        elements.printQrNote.textContent = 'QR code unavailable — open the link below instead:';
      }
    } catch (e) {
      console.error('Print QR generation failed:', e);
      elements.printQrNote.textContent = 'QR code unavailable — open the link below instead:';
    }
  }

  function clearPrintQr() {
    if (!elements.printQrPage) return;
    elements.printQrPage.classList.remove('has-qr');
    elements.printQrCode.innerHTML = '';
    elements.printQrLink.textContent = '';
    elements.printQrLink.removeAttribute('href');
    elements.printQrNote.textContent = '';
  }

  async function exportPdf() {
    if (!elements.editor.value.trim()) {
      openShareModal('Nothing to export', 'The editor is empty. Write something first, then export it as a PDF.');
      return;
    }
    closeShareMenu();
    // Commit the latest keystrokes synchronously, persist, prepare the QR
    // last page, then give the trailing enhance pass (250ms) time to
    // typeset any new math and highlight code before the print snapshot.
    // The QR page is cleared by the afterprint listener (see bindEvents),
    // once the dialog closes or the user prints a second time via Ctrl+P.
    renderPreview();
    flushSave();
    await preparePrintQr();
    await new Promise(resolve => setTimeout(resolve, 450));
    window.print();
  }

  function undo() {
    elements.editor.focus();
    document.execCommand('undo');
    debouncedRender();
  }

  function redo() {
    elements.editor.focus();
    document.execCommand('redo');
    debouncedRender();
  }

  function updateFilenameDisplay() {
    const { filenameDisplay } = elements;
    if (state.filename) {
      filenameDisplay.textContent = state.filename;
      filenameDisplay.classList.add('visible');
    } else {
      filenameDisplay.classList.remove('visible');
    }
    // Tab title follows the file: filename when one is open/saved, else the
    // app name. This is the single place document.title is set.
    document.title = state.filename || 'MdViewer';
  }

  function insertFormat(before, after = '') {
    const { editor } = elements;
    editor.focus();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const selectedText = editor.value.substring(start, end);
    const replacement = before + (selectedText || 'text') + after;
    editor.setRangeText(replacement, start, end, 'select');
    if (!selectedText) {
      editor.selectionStart = start + before.length;
      editor.selectionEnd = start + before.length + 4;
    }
    debouncedRender();
  }

  function insertHeading() {
    const { editor } = elements;
    editor.focus();
    const start = editor.selectionStart;
    const lineStart = editor.value.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = editor.value.indexOf('\n', start);
    const actualEnd = lineEnd === -1 ? editor.value.length : lineEnd;
    const currentLine = editor.value.substring(lineStart, actualEnd);
    const cleanLine = currentLine.replace(/^#+\s*/, '');
    const replacement = '# ' + cleanLine;
    editor.setRangeText(replacement, lineStart, actualEnd, 'end');
    debouncedRender();
  }

  function insertList() {
    const { editor } = elements;
    editor.focus();
    const start = editor.selectionStart;
    const lineStart = editor.value.lastIndexOf('\n', start - 1) + 1;
    editor.setRangeText('- ', lineStart, lineStart, 'end');
    debouncedRender();
  }

  function bindEvents() {
    elements.editor.addEventListener('input', debouncedRender);

    elements.btnBold.addEventListener('click', () => insertFormat('**', '**'));
    elements.btnH1.addEventListener('click', insertHeading);
    elements.btnItalic.addEventListener('click', () => insertFormat('*', '*'));
    elements.btnList.addEventListener('click', insertList);
    elements.btnLink.addEventListener('click', () => insertFormat('[', '](url)'));
    elements.btnCode.addEventListener('click', () => insertFormat('`', '`'));

    elements.btnFocus.addEventListener('click', () => setViewMode(VIEW_MODES.FOCUS));
    elements.btnSplit.addEventListener('click', () => {
      // Re-clicking Split while already split resets the divider to 50/50.
      if (state.viewMode === VIEW_MODES.SPLIT) {
        resetSplit();
      } else {
        setViewMode(VIEW_MODES.SPLIT);
      }
    });
    elements.btnViewOnly.addEventListener('click', () => setViewMode(VIEW_MODES.VIEW_ONLY));
    elements.btnZoomIn.addEventListener('click', zoomIn);
    elements.btnZoomOut.addEventListener('click', zoomOut);
    elements.btnZoomReset.addEventListener('click', resetZoom);

    elements.btnOpen.addEventListener('click', openFileWithPicker);
    elements.btnSave.addEventListener('click', saveFile);
    elements.btnShare.addEventListener('click', toggleShareMenu);
    elements.btnShareCopy.addEventListener('click', shareFile);
    elements.btnShareQr.addEventListener('click', shareAsQr);
    elements.btnPdf.addEventListener('click', exportPdf);
    elements.fileInput.addEventListener('change', handleFileSelect);

    elements.menuBtn.addEventListener('click', toggleMenu);
    elements.paneDivider.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      elements.paneDivider.setPointerCapture(e.pointerId);
      startDividerDrag(e.clientX);
    });
    elements.paneDivider.addEventListener('pointermove', (e) => {
      moveDividerDrag(e.clientX);
    });
    elements.paneDivider.addEventListener('pointerup', () => {
      endDividerDrag(true);
    });
    elements.paneDivider.addEventListener('pointercancel', () => {
      endDividerDrag(false);
    });
    elements.paneDivider.addEventListener('dblclick', (e) => {
      e.preventDefault();
      resetSplit();
    });
    elements.paneDivider.addEventListener('keydown', handleDividerKeys);
    elements.mathMenuBtn.addEventListener('click', () => toggleFlyout(elements.mathMenuBtn, elements.mathFlyout));
    elements.mathSpacing.addEventListener('input', () => setMathSpacing(elements.mathSpacing.value));
    elements.codeMenuBtn.addEventListener('click', () => toggleFlyout(elements.codeMenuBtn, elements.codeFlyout));
    elements.mathFlyout.querySelectorAll('[data-value]').forEach(opt => {
      // Menu lingers: applying an option keeps the menu + flyout open so
      // more options can be tried. Focus stays on the picked option.
      opt.addEventListener('click', () => {
        setMathMode(opt.getAttribute('data-value'));
      });
    });
    elements.codeFlyout.querySelectorAll('[data-value]').forEach(opt => {
      opt.addEventListener('click', () => {
        setCodeTheme(opt.getAttribute('data-value'));
      });
    });
    elements.btnStandardMode.addEventListener('click', () => {
      setMarkdownMode(state.markdownMode === MARKDOWN_MODES.STANDARD
        ? MARKDOWN_MODES.SITE
        : MARKDOWN_MODES.STANDARD);
    });
    elements.settingsMenu.addEventListener('keydown', handleMenuKeys);
    elements.shareMenu.addEventListener('keydown', handleMenuKeys);
    document.addEventListener('pointerdown', handleOutsideMenu);
    if (elements.hljsScript) {
      elements.hljsScript.addEventListener('load', () => {
        configureHljs();
        // Late arrival: enhance whatever is on screen now.
        scheduleEnhance(renderGen);
      });
      // A missing/blocked library degrades silently by design (plain code,
      // working copy buttons) — but a wrong URL is a config bug, so be loud.
      elements.hljsScript.addEventListener('error', () => {
        console.error('highlight.js failed to load — code blocks will stay plain.');
      });
    }

    elements.qrCopyBtn.addEventListener('click', async () => {
      try {
        await copyText(currentQrLink);
        elements.qrCopyBtn.textContent = 'Copied!';
        setTimeout(() => { elements.qrCopyBtn.textContent = 'Copy link'; }, 1500);
      } catch (e) {
        console.error('Copy failed:', e);
      }
    });
    elements.shareModalClose.addEventListener('click', closeShareModal);
    elements.shareModal.addEventListener('click', (e) => {
      if (e.target === elements.shareModal) closeShareModal();
    });

    elements.btnTheme.addEventListener('click', toggleTheme);

    document.addEventListener('keydown', handleKeyboardShortcuts);

    elements.editor.addEventListener('keydown', handleTabKey);

    elements.preview.addEventListener('click', handlePreviewClick);

    // MathJax loads with `defer`, so it may arrive after init. Typeset any
    // nodes queued while it was still loading; the window-load flush covers
    // the case where the script finished before this listener attached.
    if (elements.mathjaxScript) {
      elements.mathjaxScript.addEventListener('load', onMathJaxReady);
    }
    window.addEventListener('load', onMathJaxReady);
    if (window.MathJax) onMathJaxReady();

    elements.editor.addEventListener('scroll', () => syncScroll(elements.editor, elements.previewPane));
    elements.previewPane.addEventListener('scroll', () => syncScroll(elements.previewPane, elements.editor));

    // Never lose a trailing throttled save when the tab goes away. The
    // flush is idempotent, so registering both is safe.
    window.addEventListener('pagehide', flushSave);
    // The print QR page only exists for the export that generated it.
    window.addEventListener('afterprint', clearPrintQr);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushSave();
    });
  }

  function getScrollFraction(el) {
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return 0;
    return Math.min(1, Math.max(0, el.scrollTop / max));
  }

  function setScrollFraction(el, fraction) {
    const max = el.scrollHeight - el.clientHeight;
    if (max <= 0) return;
    el.scrollTop = fraction * max;
  }

  // Proportional scroll sync: maps the source's scroll position (0-100%)
  // onto the target, so panes of different lengths stay aligned and the
  // longer pane scrolls faster. rAF-throttled (latest-wins); the epsilon
  // check makes programmatic echoes no-ops, so no feedback loop is possible.
  function syncScroll(source, target) {
    scrollSyncSource = source;
    scrollSyncTarget = target;
    if (scrollSyncQueued) return;
    scrollSyncQueued = true;
    requestAnimationFrame(() => {
      scrollSyncQueued = false;
      const src = scrollSyncSource;
      const dst = scrollSyncTarget;
      scrollSyncSource = scrollSyncTarget = null;
      if (!src || !dst) return;
      if (elements.editorPane.classList.contains('hidden') ||
          elements.previewPane.classList.contains('hidden')) return;
      const fraction = getScrollFraction(src);
      if (Math.abs(fraction - getScrollFraction(dst)) < 0.001) return;
      setScrollFraction(dst, fraction);
    });
  }

  function handlePreviewClick(e) {
    const link = e.target.closest('a');
    if (!link) return;

    const href = link.getAttribute('href');
    if (!href || !href.startsWith('#')) return;

    e.preventDefault();
    const targetId = href.slice(1);
    const target = elements.preview.querySelector(`[id="${targetId}"], [id="${decodeURIComponent(targetId)}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleKeyboardShortcuts(e) {
    // navigator.platform is deprecated: prefer User-Agent Client Hints,
    // fall back to userAgent, then legacy platform if present.
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) ||
      navigator.userAgent || navigator.platform || '';
    const isMac = platform.toUpperCase().indexOf('MAC') >= 0;
    const modifier = isMac ? e.metaKey : e.ctrlKey;
    const key = e.key.toLowerCase();

    if (modifier && key === 'o') {
      e.preventDefault();
      openFileWithPicker();
    }

    if (modifier && key === 's') {
      e.preventDefault();
      saveFile();
    }

    if (modifier && key === 'd') {
      e.preventDefault();
      toggleTheme();
    }

    if (modifier && key === 'b') {
      e.preventDefault();
      insertFormat('**', '**');
    }

    if (modifier && key === 'i') {
      e.preventDefault();
      insertFormat('*', '*');
    }

    if (modifier && key === 'k') {
      e.preventDefault();
      insertFormat('[', '](url)');
    }

    if (modifier && key === 'm') {
      e.preventDefault();
      // Math rendering is unavailable in Standard Markdown mode; keep the
      // saved math mode intact so switching back restores it.
      if (state.markdownMode !== MARKDOWN_MODES.STANDARD) cycleMathMode();
    }

    if (modifier && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
    }

    if ((modifier && key === 'y') || (modifier && e.shiftKey && key === 'z')) {
      e.preventDefault();
      redo();
    }

    if (e.key === 'Escape') {
      // An open modal consumes Escape first so dismissing it doesn't
      // also yank the view mode back to split.
      if (isShareModalOpen()) {
        e.preventDefault();
        closeShareModal();
        return;
      }
      if (isShareMenuOpen()) {
        e.preventDefault();
        closeShareMenu(true);
        return;
      }
      // A mid-drag Escape cancels the drag (restores pre-drag split)
      // instead of touching the view mode.
      if (dragState) {
        e.preventDefault();
        endDividerDrag(false);
        return;
      }
      if (isMenuOpen()) {
        e.preventDefault();
        closeMenu(true);
        return;
      }
      setViewMode(VIEW_MODES.SPLIT);
    }
  }

  function handleTabKey(e) {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = this.selectionStart;
      const end = this.selectionEnd;
      this.value = this.value.substring(0, start) + '  ' + this.value.substring(end);
      this.selectionStart = this.selectionEnd = start + 2;
      debouncedRender();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
