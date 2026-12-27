/*
 * Uiohjo OS — Advanced File Manager UI (Milestone 4).
 *
 * Implements:
 *   - B1: Favorites / Pinned Folders (stable node.id) & Customizable Sidebar
 *   - B2: File tags, color labels, descriptions, and custom folder icons
 *   - B3: Hidden-file visibility and file-extension visibility
 *   - B4: Properties dialog with recursive folder size & item counts
 *   - B5: Bulk Rename (live preview + conflict detection + Undo) & Duplicate Finder
 *   - B6: Recent & Frequently Used Folders (frecency ledger keyed by node.id)
 *   - B7: Multiple Tabs & Multiple File Manager Windows
 *   - B8: Dual Split Panes & 5 View Modes (Grid, List, Tree, Column, Gallery)
 *   - B9: Inline Preview Pane & Spacebar Quick Look Modal
 *   - B10: Editable Path Bar with Autocomplete & Clickable Breadcrumbs
 *   - B11: Customizable Toolbar persisted in OS.prefs
 *   - B12: Saved Searches & Live-Updating Smart Folders
 *   - B13: Multi-Selection Batch Metadata Editing integrated with OS.history
 *   - Trash / Recycle Bin (/Trash) with Restore, Empty, and Ctrl+Z Undo/Redo
 *
 * Plain JS, no build step, zero network dependencies.
 * Preserves all Milestone 2 & 3 selectors, IDs, and _filesApi contracts.
 */
(function () {
  'use strict';
  if (window.__byogOSFilesUI) return;

  var keysRegistered = false;
  var extraWinCounter = 1;
  var extraWinZ = 60;
  var activeInstance = null;

  function registerFilesCommands() {
    if (keysRegistered) return;
    var OS = window.BYOG_OS_KERNEL;
    if (!OS || !OS.keys || typeof OS.keys.registerCommand !== 'function') return;
    keysRegistered = true;
    OS.keys.registerCommand({
      id: 'files.undo', title: 'Files: Undo last file operation', defaultChord: 'Ctrl+Z', scope: 'files',
      run: function () { if (activeInstance) activeInstance.undo(); }
    });
    OS.keys.registerCommand({
      id: 'files.redo', title: 'Files: Redo file operation', defaultChord: 'Ctrl+Y', scope: 'files',
      run: function () { if (activeInstance) activeInstance.redo(); }
    });
    OS.keys.registerCommand({
      id: 'files.newTab', title: 'Files: Open new tab', defaultChord: 'Ctrl+T', scope: 'files',
      run: function () { if (activeInstance) activeInstance.newTab(); }
    });
    OS.keys.registerCommand({
      id: 'files.closeTab', title: 'Files: Close current tab', defaultChord: 'Ctrl+W', scope: 'files',
      run: function () { if (activeInstance) activeInstance.closeTab(); }
    });
    OS.keys.registerCommand({
      id: 'files.editPath', title: 'Files: Edit location path', defaultChord: 'Ctrl+L', scope: 'files',
      run: function () { if (activeInstance) activeInstance.startPathEdit(); }
    });
    OS.keys.registerCommand({
      id: 'files.toggleHidden', title: 'Files: Toggle hidden files', defaultChord: 'Ctrl+H', scope: 'files',
      run: function () { if (activeInstance) activeInstance.toggleHidden(); }
    });
    OS.keys.registerCommand({
      id: 'files.splitPane', title: 'Files: Toggle split pane', defaultChord: 'Ctrl+\\', scope: 'files',
      run: function () { if (activeInstance) activeInstance.toggleSplitPane(); }
    });
  }

  function isAudioNode(n, extFn) {
    if (!n || n.type === 'dir') return false;
    var e = extFn(n.path);
    return /^(mp3|wav|ogg|m4a|flac|aac|webm)$/.test(e) || /^audio\//.test(n.mime || '');
  }

  function renderPreviewContent(container, node, H, Ops, large) {
    container.textContent = '';
    if (!node) {
      container.appendChild(H.el('div', 'byog-os-preview-empty', 'Select a file or folder to preview.'));
      return;
    }
    var k = H.kind(node);
    var stage = H.el('div', 'byog-os-preview-stage' + (large ? ' is-large' : ''));
    if (node.type === 'dir') {
      var ico = H.icon(H.nodeIcon(node));
      ico.className = 'byog-os-preview-folder-ico';
      stage.appendChild(ico);
      var stats = H.FS.recursiveStats(node.path);
      stage.appendChild(H.el('div', 'byog-os-preview-folder-meta',
        stats.folders + (stats.folders === 1 ? ' folder' : ' folders') + ' \u00b7 ' +
        stats.files + (stats.files === 1 ? ' file' : ' files') + ' \u00b7 ' +
        Ops.formatBytes(stats.bytes)));
    } else if (k === 'image' && node.data) {
      var img = H.el('img', 'byog-os-preview-img');
      img.src = node.data;
      img.alt = H.base(node.path);
      stage.appendChild(img);
    } else if (H.FS.isVideo(node) && node.data) {
      var vid = H.el('video', 'byog-os-preview-img');
      vid.controls = true; vid.playsInline = true;
      vid.setAttribute('data-title', H.base(node.path));
      vid.src = node.data;
      stage.appendChild(vid);
    } else if (isAudioNode(node, H.ext) && node.data) {
      var aud = H.el('audio', 'byog-os-preview-audio');
      aud.controls = true;
      aud.setAttribute('data-title', H.base(node.path));
      aud.src = node.data;
      stage.appendChild(aud);
    } else if (k === 'game' && node.data) {
      // Selecting a file must not run it: no scripts, links or requests here
      var ifr = window.BYOG_OS_KERNEL.security.frame(String(node.data).slice(0, 200000), 'Preview of ' + H.base(node.path));
      ifr.className = 'byog-os-preview-frame';
      stage.appendChild(ifr);
    } else if (k === 'text') {
      var pre = H.el('pre', 'byog-os-preview-text');
      var txt = String(node.data || '');
      pre.textContent = txt.length > (large ? 60000 : 12000) ? txt.slice(0, large ? 60000 : 12000) + '\n\u2026 (truncated)' : (txt || '(Empty file)');
      stage.appendChild(pre);
    } else {
      var fico = H.icon(H.nodeIcon(node));
      fico.className = 'byog-os-preview-folder-ico';
      stage.appendChild(fico);
      stage.appendChild(H.el('div', 'byog-os-preview-folder-meta', (node.mime || 'Binary file') + ' \u00b7 ' + Ops.formatSize(node)));
    }
    container.appendChild(stage);
  }

  function buildFilesInstance(app, api, H, opts) {
    opts = opts || {};
    var isPrimary = opts.isPrimary !== false;
    var startPath = opts.startPath || '/Documents';
    var FS = H.FS;
    var el = H.el;
    var button = H.button;
    var icon = H.icon;
    var nodeIcon = H.nodeIcon;
    var openNode = H.openNode;
    var dialog = H.dialog;
    var alertDlg = H.alertDlg;
    var kind = H.kind;
    var norm = H.norm;
    var parent = H.parent;
    var base = H.base;
    var ext = H.ext;
    var Ops = window.__byogOSFilesOps;
    var OS = window.BYOG_OS_KERNEL;

    registerFilesCommands();

    function idIfPrimary(id) { return isPrimary ? id : ''; }
    function setId(node, id) { if (isPrimary && id) node.id = id; return node; }

    var prefs = Ops ? Ops.loadPrefs() : { view: 'grid', sortBy: 'name', sortDir: 'asc' };
    var showHidden = OS && OS.prefs ? !!OS.prefs.get('files.showHidden', false) : false;
    var showExtensions = OS && OS.prefs ? OS.prefs.get('files.showExtensions', true) !== false : true;
    var previewOpen = OS && OS.prefs ? !!OS.prefs.get('files.previewPane', false) : false;
    var splitOpen = OS && OS.prefs ? !!OS.prefs.get('files.splitPane', false) : false;
    var sidebarSections = OS && OS.prefs ? (OS.prefs.get('files.sidebarSections', { places: true, favorites: true, recent: true, smart: true }) || {}) : { places: true, favorites: true, recent: true, smart: true };

    // ----------------------- Tab State (B7) -----------------------
    var tabCounter = 1;
    function makeTab(initialPath, virtualView) {
      var p = norm(initialPath || '/Documents');
      return {
        id: 'tab-' + (tabCounter++),
        cwd: p,
        virtualView: virtualView || null, // null | 'trash' | 'recent' | 'smart:<id>'
        hist: Ops ? Ops.createHistory(p) : null,
        selSet: {},
        anchorPath: null,
        focusPath: null,
        searchQuery: '',
        expandedDirs: { '/': true }
      };
    }

    var tabs = [makeTab(startPath, null)];
    var activeTabId = tabs[0].id;
    function getTab() {
      for (var i = 0; i < tabs.length; i++) if (tabs[i].id === activeTabId) return tabs[i];
      return tabs[0];
    }

    // Secondary split pane state (B8)
    var splitPane = {
      cwd: '/Pictures',
      hist: Ops ? Ops.createHistory('/Pictures') : null,
      selSet: {},
      anchorPath: null,
      focusPath: null
    };
    var activePane = 'primary'; // 'primary' | 'secondary'

    // ----------------------- Root Layout -----------------------
    var root = el('div', 'byog-os-app byog-os-files');

    // Tab bar (B7)
    var tabBar = el('div', 'byog-os-files-tabs');
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'File manager tabs');
    var tabList = el('div', 'byog-os-files-tablist');
    var bNewTab = button('byog-os-files-tab-add', '+', 'New tab');
    setId(bNewTab, 'byog-os-files-newtab');
    tabBar.appendChild(tabList);
    tabBar.appendChild(bNewTab);

    // Primary action toolbar (B11 customizable)
    var tb = el('div', 'byog-os-toolbar');
    var actionBtns = {};
    function makeToolBtn(actionId, text, label, domId) {
      var b = button('byog-os-tool', text, label);
      b.setAttribute('data-tool-action', actionId);
      setId(b, domId);
      actionBtns[actionId] = b;
      return b;
    }
    var bNewF = makeToolBtn('newfolder', 'New folder', 'New folder', 'byog-os-files-newfolder');
    var bNew = makeToolBtn('newfile', 'New file', 'New file', 'byog-os-files-newfile');
    var bImp = makeToolBtn('import', 'Import\u2026', 'Import files from device', 'byog-os-files-import');
    var bCopy = makeToolBtn('copy', 'Copy', 'Copy selected', 'byog-os-files-copy');
    var bCut = makeToolBtn('cut', 'Cut', 'Cut selected', 'byog-os-files-cut');
    var bPaste = makeToolBtn('paste', 'Paste', 'Paste into folder', 'byog-os-files-paste');
    var bRen = makeToolBtn('rename', 'Rename', 'Rename selected', 'byog-os-files-rename');
    var bDel = makeToolBtn('delete', 'Delete', 'Delete selected', 'byog-os-files-delete');
    var bUndo = makeToolBtn('undo', 'Undo', 'Undo last operation (Ctrl+Z)', 'byog-os-files-undo');
    var bRedo = makeToolBtn('redo', 'Redo', 'Redo operation (Ctrl+Y)', 'byog-os-files-redo');
    var bBulkRen = makeToolBtn('bulkrename', 'Bulk rename', 'Bulk rename selected or folder items', 'byog-os-files-bulkrename');
    var bDupes = makeToolBtn('duplicates', 'Duplicates', 'Find duplicate files', 'byog-os-files-duplicates');
    var bProps = makeToolBtn('properties', 'Properties', 'Properties & metadata', 'byog-os-files-properties');
    var bQuickLook = makeToolBtn('quicklook', 'Quick Look', 'Quick Look preview (Space)', 'byog-os-files-quicklook');
    var bPreview = makeToolBtn('preview', 'Preview', 'Toggle preview pane', 'byog-os-files-preview');
    var bSplit = makeToolBtn('split', 'Split', 'Toggle dual split pane', 'byog-os-files-split');
    var bNewWin = makeToolBtn('newwindow', 'New window', 'Open new Files window', 'byog-os-files-newwindow');

    var bCustomTb = button('byog-os-tool byog-os-tool--icon', '\u2699', 'Customize toolbar & view options');
    setId(bCustomTb, 'byog-os-files-customize');

    var viewGroup = el('span', 'byog-os-tool-group');
    viewGroup.setAttribute('role', 'group');
    viewGroup.setAttribute('aria-label', 'View mode');
    var bGrid = button('byog-os-tool', 'Grid', 'Grid view'); setId(bGrid, 'byog-os-files-view-grid');
    var bList = button('byog-os-tool', 'List', 'List / Details view'); setId(bList, 'byog-os-files-view-list');
    var bTree = button('byog-os-tool', 'Tree', 'Tree view'); setId(bTree, 'byog-os-files-view-tree');
    var bCol = button('byog-os-tool', 'Columns', 'Column view'); setId(bCol, 'byog-os-files-view-column');
    var bGal = button('byog-os-tool', 'Gallery', 'Gallery view'); setId(bGal, 'byog-os-files-view-gallery');
    viewGroup.appendChild(bGrid); viewGroup.appendChild(bList); viewGroup.appendChild(bTree); viewGroup.appendChild(bCol); viewGroup.appendChild(bGal);

    var sortSel = el('select', 'byog-os-files-sort');
    setId(sortSel, 'byog-os-files-sort');
    sortSel.setAttribute('aria-label', 'Sort by');
    [['name', 'Name'], ['type', 'Type'], ['size', 'Size'], ['mtime', 'Modified']].forEach(function (pair) {
      var opt = el('option', '', pair[1]); opt.value = pair[0]; sortSel.appendChild(opt);
    });
    var bSortDir = button('byog-os-tool byog-os-files-sortdir', '\u2191', 'Toggle sort direction');
    setId(bSortDir, 'byog-os-files-sortdir');

    var imp = el('input'); imp.type = 'file'; imp.multiple = true; imp.hidden = true; setId(imp, 'byog-os-files-input');

    var tbActionsWrap = el('div', 'byog-os-toolbar-actions');
    var tbRight = el('div', 'byog-os-toolbar-right');
    tbRight.appendChild(viewGroup);
    tbRight.appendChild(sortSel);
    tbRight.appendChild(bSortDir);
    tbRight.appendChild(bCustomTb);
    tb.appendChild(tbActionsWrap);
    tb.appendChild(tbRight);
    tb.appendChild(imp);

    function applyToolbarCustomization() {
      tbActionsWrap.textContent = '';
      var enabled = Ops ? Ops.getToolbarActions() : Object.keys(actionBtns);
      enabled.forEach(function (id) {
        if (actionBtns[id]) tbActionsWrap.appendChild(actionBtns[id]);
      });
    }
    applyToolbarCustomization();

    // Navigation bar: Back, Forward, Up, Editable Breadcrumbs/Path Bar (B10), Search
    var navBar = el('div', 'byog-os-files-nav');
    var navBtns = el('span', 'byog-os-tool-group');
    var bBack = button('byog-os-tool', '\u2190', 'Back'); setId(bBack, 'byog-os-files-back');
    var bFwd = button('byog-os-tool', '\u2192', 'Forward'); setId(bFwd, 'byog-os-files-forward');
    var bUp = button('byog-os-tool', '\u2191', 'Parent folder'); setId(bUp, 'byog-os-files-up');
    navBtns.appendChild(bBack); navBtns.appendChild(bFwd); navBtns.appendChild(bUp);

    var pathWrap = el('div', 'byog-os-pathwrap');
    var crumbs = el('nav', 'byog-os-crumbs');
    setId(crumbs, 'byog-os-files-crumbs');
    crumbs.setAttribute('aria-label', 'Current location');
    var bEditPath = button('byog-os-path-editbtn', '\u270e', 'Edit path (Ctrl+L)');
    setId(bEditPath, 'byog-os-files-path-edit');
    var pathForm = el('form', 'byog-os-path-form');
    pathForm.hidden = true;
    var pathInput = el('input', 'byog-os-path-input');
    pathInput.type = 'text';
    setId(pathInput, 'byog-os-files-path-input');
    pathInput.setAttribute('aria-label', 'Edit folder path');
    pathInput.setAttribute('autocomplete', 'off');
    var pathListId = 'byog-os-path-ac-' + (isPrimary ? 'main' : extraWinCounter);
    pathInput.setAttribute('list', pathListId);
    var pathDatalist = el('datalist');
    pathDatalist.id = pathListId;
    pathForm.appendChild(pathInput);
    pathForm.appendChild(pathDatalist);
    pathWrap.appendChild(crumbs);
    pathWrap.appendChild(bEditPath);
    pathWrap.appendChild(pathForm);

    var searchWrap = el('div', 'byog-os-files-searchwrap');
    var searchIn = el('input', 'byog-os-files-search');
    searchIn.type = 'search';
    setId(searchIn, 'byog-os-files-search');
    searchIn.placeholder = 'Search folder\u2026';
    searchIn.setAttribute('aria-label', 'Search files in current folder and subfolders');
    var searchClear = button('byog-os-files-search-clear', '\u00d7', 'Clear search');
    setId(searchClear, 'byog-os-files-search-clear');
    searchClear.hidden = true;
    searchWrap.appendChild(searchIn); searchWrap.appendChild(searchClear);
    navBar.appendChild(navBtns); navBar.appendChild(pathWrap); navBar.appendChild(searchWrap);

    // Main body: Sidebar + Primary Content (+ optional Secondary Split Pane) + optional Preview Pane
    var main = el('div', 'byog-os-files-main');
    var side = el('aside', 'byog-os-files-side');
    side.setAttribute('aria-label', 'Sidebar');
    var sideInner = el('div', 'byog-os-files-side-inner');
    side.appendChild(sideInner);

    var panesWrap = el('div', 'byog-os-files-panes');

    // Primary pane
    var content = el('div', 'byog-os-files-content is-active-pane');

    // Search banner (with Save Search button for B12)
    var searchBar = el('div', 'byog-os-files-searchbar');
    searchBar.hidden = true;
    var searchText = el('span', '');
    var searchBarBtns = el('span', 'byog-os-tool-group');
    var bSaveSearch = button('byog-os-tool', 'Save search', 'Save as Smart Folder');
    setId(bSaveSearch, 'byog-os-files-search-save');
    var bExitSearch = button('byog-os-tool', 'Exit search');
    setId(bExitSearch, 'byog-os-files-search-exit');
    searchBarBtns.appendChild(bSaveSearch);
    searchBarBtns.appendChild(bExitSearch);
    searchBar.appendChild(searchText);
    searchBar.appendChild(searchBarBtns);

    // Trash banner
    var trashBar = el('div', 'byog-os-files-trashbar');
    trashBar.hidden = true;
    var trashBarText = el('span', '');
    var trashBarBtns = el('span', 'byog-os-tool-group');
    var bRestoreSel = button('byog-os-tool', 'Restore', 'Restore selected items');
    setId(bRestoreSel, 'byog-os-files-trash-restore');
    var bRestoreAll = button('byog-os-tool', 'Restore all', 'Restore all items from Trash');
    setId(bRestoreAll, 'byog-os-files-trash-restoreall');
    var bEmptyTrash = button('byog-os-tool byog-os-tool--danger', 'Empty Trash', 'Permanently delete all items in Trash');
    setId(bEmptyTrash, 'byog-os-files-trash-empty');
    trashBarBtns.appendChild(bRestoreSel);
    trashBarBtns.appendChild(bRestoreAll);
    trashBarBtns.appendChild(bEmptyTrash);
    trashBar.appendChild(trashBarText);
    trashBar.appendChild(trashBarBtns);

    // List header (for List view)
    var listHead = el('div', 'byog-os-files-listhead');
    listHead.setAttribute('role', 'row');
    listHead.hidden = true;
    var cols = [
      ['name', 'Name', 'byog-os-fcol--name'],
      ['type', 'Type', 'byog-os-fcol--type'],
      ['size', 'Size', 'byog-os-fcol--size'],
      ['mtime', 'Modified', 'byog-os-fcol--mtime']
    ];
    var colBtns = {};
    cols.forEach(function (c) {
      var cb = button('byog-os-fcol-btn ' + c[2], c[1]);
      cb.setAttribute('data-sort', c[0]);
      cb.addEventListener('click', function () {
        if (prefs.sortBy === c[0]) prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc';
        else { prefs.sortBy = c[0]; prefs.sortDir = 'asc'; }
        if (Ops) Ops.savePrefs(prefs);
        render();
      });
      colBtns[c[0]] = cb;
      listHead.appendChild(cb);
    });

    var grid = el('div', 'byog-os-files-grid');
    grid.tabIndex = 0;
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-multiselectable', 'true');
    grid.setAttribute('aria-label', 'Folder contents');

    content.appendChild(searchBar);
    content.appendChild(trashBar);
    content.appendChild(listHead);
    content.appendChild(grid);

    // Secondary Split Pane (B8)
    var splitContent = el('div', 'byog-os-files-content byog-os-files-splitpane');
    splitContent.hidden = !splitOpen;
    var splitNav = el('div', 'byog-os-split-nav');
    var bSplitUp = button('byog-os-tool', '\u2191', 'Split pane parent folder');
    var splitPathLabel = el('span', 'byog-os-split-path', '/Pictures');
    var bSplitClose = button('byog-os-tool', '\u00d7', 'Close split pane');
    splitNav.appendChild(bSplitUp);
    splitNav.appendChild(splitPathLabel);
    splitNav.appendChild(bSplitClose);
    var splitGrid = el('div', 'byog-os-files-splitgrid');
    splitGrid.tabIndex = 0;
    splitGrid.setAttribute('role', 'listbox');
    splitGrid.setAttribute('aria-multiselectable', 'true');
    splitGrid.setAttribute('aria-label', 'Secondary split pane contents');
    splitContent.appendChild(splitNav);
    splitContent.appendChild(splitGrid);

    panesWrap.appendChild(content);
    panesWrap.appendChild(splitContent);

    // Inline Preview Pane (B9)
    var previewAside = el('aside', 'byog-os-files-preview');
    previewAside.setAttribute('aria-label', 'File preview');
    previewAside.hidden = !previewOpen;

    main.appendChild(side);
    main.appendChild(panesWrap);
    main.appendChild(previewAside);

    // Status bar
    var status = el('div', 'byog-os-statusbar');
    var statusText = el('span', 'byog-os-status-text');
    var statusFlags = el('span', 'byog-os-status-flags');
    var bToggleHidden = button('byog-os-status-toggle', 'Hidden: Off', 'Toggle hidden files (Ctrl+H)');
    setId(bToggleHidden, 'byog-os-files-toggle-hidden');
    var bToggleExt = button('byog-os-status-toggle', 'Ext: On', 'Toggle file extensions');
    setId(bToggleExt, 'byog-os-files-toggle-ext');
    statusFlags.appendChild(bToggleHidden);
    statusFlags.appendChild(bToggleExt);

    var clipPill = el('span', 'byog-os-clip-pill');
    setId(clipPill, 'byog-os-files-clip-pill');
    clipPill.hidden = true;
    var clipLabel = el('span', 'byog-os-clip-text');
    var clipClearBtn = button('byog-os-clip-clear', 'Clear', 'Clear clipboard');
    clipClearBtn.addEventListener('click', function () { if (Ops) Ops.clipboard.clear(); });
    clipPill.appendChild(clipLabel); clipPill.appendChild(clipClearBtn);
    status.appendChild(statusText);
    status.appendChild(statusFlags);
    status.appendChild(clipPill);

    root.appendChild(tabBar);
    root.appendChild(tb);
    root.appendChild(navBar);
    root.appendChild(main);
    root.appendChild(status);
    app.body.appendChild(root);

    // ----------------------- Selection Helpers -----------------------
    function paneState(which) {
      return (which || activePane) === 'secondary' && splitOpen ? splitPane : getTab();
    }

    function orderedPaths(which) {
      var targetGrid = (which || activePane) === 'secondary' && splitOpen ? splitGrid : grid;
      return Array.from(targetGrid.querySelectorAll('.byog-os-fitem[data-path]')).map(function (x) { return x.getAttribute('data-path'); });
    }

    function getSelected(which) {
      var st = paneState(which);
      return Object.keys(st.selSet).filter(function (p) { return st.selSet[p] && FS.exists(p); });
    }

    function setActivePane(which) {
      activePane = (which === 'secondary' && splitOpen) ? 'secondary' : 'primary';
      content.classList.toggle('is-active-pane', activePane === 'primary');
      splitContent.classList.toggle('is-active-pane', activePane === 'secondary');
      syncActionButtons();
      renderPreviewPane();
    }

    function syncSelectionUI(which) {
      var w = which || activePane;
      var st = paneState(w);
      var targetGrid = w === 'secondary' ? splitGrid : grid;
      targetGrid.querySelectorAll('.byog-os-fitem[data-path]').forEach(function (item) {
        var p = item.getAttribute('data-path');
        var on = !!st.selSet[p];
        item.classList.toggle('is-selected', on);
        item.setAttribute('aria-selected', on ? 'true' : 'false');
        item.classList.toggle('is-focused', st.focusPath === p);
      });
      syncActionButtons();
      updateStatus();
      renderPreviewPane();
    }

    function clearSelection(which) {
      var st = paneState(which);
      st.selSet = {}; st.anchorPath = null; st.focusPath = null;
      syncSelectionUI(which);
    }

    function selectOnly(p, which) {
      var st = paneState(which);
      st.selSet = {};
      if (p) { st.selSet[p] = true; st.anchorPath = p; st.focusPath = p; }
      else { st.anchorPath = null; st.focusPath = null; }
      syncSelectionUI(which);
    }

    function toggleSelect(p, which) {
      var st = paneState(which);
      if (st.selSet[p]) delete st.selSet[p]; else st.selSet[p] = true;
      st.anchorPath = p; st.focusPath = p;
      syncSelectionUI(which);
    }

    function selectRange(toPath, additive, which) {
      var st = paneState(which);
      var list = orderedPaths(which);
      var toIdx = list.indexOf(toPath);
      if (toIdx < 0) return;
      var fromIdx = st.anchorPath ? list.indexOf(st.anchorPath) : -1;
      if (fromIdx < 0) { selectOnly(toPath, which); return; }
      if (!additive) st.selSet = {};
      var lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx);
      for (var i = lo; i <= hi; i++) st.selSet[list[i]] = true;
      st.focusPath = toPath;
      syncSelectionUI(which);
    }

    function selectAll(which) {
      var st = paneState(which);
      var list = orderedPaths(which);
      st.selSet = {};
      list.forEach(function (p) { st.selSet[p] = true; });
      if (list.length) { st.anchorPath = list[0]; st.focusPath = list[list.length - 1]; }
      syncSelectionUI(which);
    }

    function reconcileSelection(st) {
      var clean = {};
      Object.keys(st.selSet).forEach(function (p) { if (st.selSet[p] && FS.exists(p)) clean[p] = true; });
      st.selSet = clean;
      if (st.anchorPath && !FS.exists(st.anchorPath)) st.anchorPath = null;
      if (st.focusPath && !FS.exists(st.focusPath)) st.focusPath = null;
    }

    // ----------------------- Navigation -----------------------
    function go(dir, opts) {
      opts = opts || {};
      var tab = getTab();
      if (dir === '/Trash') {
        tab.virtualView = 'trash';
        tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
        if (tab.searchQuery) { tab.searchQuery = ''; searchIn.value = ''; searchClear.hidden = true; }
        render();
        return;
      }
      if (dir === '/Recent') {
        tab.virtualView = 'recent';
        tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
        if (tab.searchQuery) { tab.searchQuery = ''; searchIn.value = ''; searchClear.hidden = true; }
        render();
        return;
      }
      if (typeof dir === 'string' && dir.indexOf('smart:') === 0) {
        tab.virtualView = dir;
        tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
        if (tab.searchQuery) { tab.searchQuery = ''; searchIn.value = ''; searchClear.hidden = true; }
        render();
        return;
      }
      var target = norm(dir || '/');
      if (!FS.get(target) || FS.get(target).type !== 'dir') {
        target = Ops ? Ops.nearestExistingDir(FS, target) : '/';
      }
      tab.virtualView = null;
      tab.cwd = target;
      if (tab.hist && !opts.fromHistory) tab.hist.push(target);
      tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
      if (tab.searchQuery && !opts.keepSearch) {
        tab.searchQuery = '';
        searchIn.value = '';
        searchClear.hidden = true;
      }
      // Record frecency keyed by stable node.id (B6)
      var dirNode = FS.get(target);
      if (dirNode && dirNode.id && target !== '/' && FS.frecency) {
        FS.frecency.record(dirNode.id);
      }
      setActivePane('primary');
      render();
      if (app.open && !root.querySelector('.byog-os-dlg') && document.activeElement !== searchIn && document.activeElement !== pathInput) {
        try { grid.focus({ preventScroll: true }); } catch (e) {}
      }
    }

    function goSplit(dir) {
      var target = norm(dir || '/');
      if (!FS.get(target) || FS.get(target).type !== 'dir') target = '/';
      splitPane.cwd = target;
      if (splitPane.hist) splitPane.hist.push(target);
      splitPane.selSet = {}; splitPane.anchorPath = null; splitPane.focusPath = null;
      renderSplitPane();
    }

    function exitSearch() {
      var tab = getTab();
      if (!tab.searchQuery && !searchIn.value) return;
      tab.searchQuery = '';
      searchIn.value = '';
      searchClear.hidden = true;
      tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
      render();
    }

    // ----------------------- Editable Path Bar (B10) -----------------------
    function updatePathAutocomplete(prefix) {
      pathDatalist.textContent = '';
      var dirs = FS.all().filter(function (n) {
        return n && n.type === 'dir' && !FS.isTrashed(n.path) && (showHidden || !Ops.isHidden(n));
      }).map(function (n) { return n.path; }).sort();
      var q = String(prefix || '').toLowerCase();
      dirs.filter(function (p) { return !q || p.toLowerCase().indexOf(q) !== -1; }).slice(0, 25).forEach(function (p) {
        var o = el('option');
        o.value = p;
        pathDatalist.appendChild(o);
      });
    }

    function startPathEdit() {
      var tab = getTab();
      crumbs.hidden = true;
      bEditPath.hidden = true;
      pathForm.hidden = false;
      pathInput.value = tab.virtualView === 'trash' ? '/Trash' : tab.virtualView === 'recent' ? '/Recent' : tab.cwd;
      updatePathAutocomplete(pathInput.value);
      pathInput.focus();
      pathInput.select();
    }

    function endPathEdit() {
      pathForm.hidden = true;
      crumbs.hidden = false;
      bEditPath.hidden = false;
    }

    pathInput.addEventListener('input', function () { updatePathAutocomplete(pathInput.value); });
    pathInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); endPathEdit(); grid.focus(); }
    });
    pathInput.addEventListener('blur', function () {
      setTimeout(function () { if (document.activeElement !== pathInput) endPathEdit(); }, 120);
    });
    pathForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var raw = pathInput.value.trim();
      endPathEdit();
      if (!raw) return;
      if (raw.toLowerCase() === '/trash') { go('/Trash'); return; }
      if (raw.toLowerCase() === '/recent') { go('/Recent'); return; }
      var np = norm(raw);
      var node = FS.get(np);
      if (node && node.type === 'dir' && !FS.isTrashed(np)) {
        go(np);
      } else {
        alertDlg(app, 'Folder not found', 'No folder exists at \u201c' + np + '\u201d.');
      }
    });
    bEditPath.addEventListener('click', startPathEdit);
    crumbs.addEventListener('click', function (e) {
      if (e.target === crumbs) startPathEdit();
    });

    // ----------------------- Tabs UI (B7) -----------------------
    function tabTitle(t) {
      if (t.virtualView === 'trash') return 'Trash';
      if (t.virtualView === 'recent') return 'Recent';
      if (t.virtualView && t.virtualView.indexOf('smart:') === 0) {
        var sid = t.virtualView.slice(6);
        var sf = Ops.getSmartFolders().filter(function (x) { return x.id === sid; })[0];
        return sf ? sf.name : 'Smart Folder';
      }
      return t.cwd === '/' ? 'Home' : base(t.cwd);
    }

    function renderTabs() {
      tabList.textContent = '';
      tabs.forEach(function (t) {
        var isAct = t.id === activeTabId;
        var btn = el('div', 'byog-os-files-tab' + (isAct ? ' is-active' : ''));
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
        btn.setAttribute('data-tab-id', t.id);
        btn.tabIndex = isAct ? 0 : -1;
        var lbl = el('span', 'byog-os-files-tab-label', tabTitle(t));
        btn.appendChild(lbl);
        if (tabs.length > 1) {
          var closeB = button('byog-os-files-tab-close', '\u00d7', 'Close tab');
          closeB.addEventListener('click', function (e) { e.stopPropagation(); closeTab(t.id); });
          btn.appendChild(closeB);
        }
        btn.addEventListener('click', function () { switchTab(t.id); });
        btn.addEventListener('auxclick', function (e) { if (e.button === 1 && tabs.length > 1) { e.preventDefault(); closeTab(t.id); } });
        // Drag files onto a tab to transfer into that tab's folder!
        if (Ops && !t.virtualView) {
          Ops.dnd.bindDropTarget(btn, function () { return t.virtualView ? null : t.cwd; }, {
            getFS: function () { return FS; },
            onDone: function () { render(); },
            onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
          });
        }
        tabList.appendChild(btn);
      });
    }

    function newTab(path, virtualView) {
      var cur = getTab();
      var t = makeTab(path || cur.cwd || '/Documents', virtualView || null);
      tabs.push(t);
      activeTabId = t.id;
      searchIn.value = '';
      searchClear.hidden = true;
      render();
      return t.id;
    }

    function switchTab(id) {
      var found = tabs.filter(function (t) { return t.id === id; })[0];
      if (!found) return;
      activeTabId = found.id;
      searchIn.value = found.searchQuery || '';
      searchClear.hidden = !found.searchQuery;
      setActivePane('primary');
      render();
    }

    function closeTab(id) {
      if (tabs.length <= 1) return false;
      var targetId = id || activeTabId;
      var idx = -1;
      for (var i = 0; i < tabs.length; i++) if (tabs[i].id === targetId) { idx = i; break; }
      if (idx === -1) return false;
      tabs.splice(idx, 1);
      if (activeTabId === targetId) {
        activeTabId = tabs[Math.max(0, idx - 1)].id;
      }
      var cur = getTab();
      searchIn.value = cur.searchQuery || '';
      searchClear.hidden = !cur.searchQuery;
      render();
      return true;
    }

    bNewTab.addEventListener('click', function () { newTab(); });

    // ----------------------- Sidebar (B1, B6, B12) -----------------------
    var PLACES = [
      ['Home', '/'],
      ['Desktop', '/Desktop'],
      ['Documents', '/Documents'],
      ['Pictures', '/Pictures'],
      ['Games', '/Games']
    ];

    function renderSidebar() {
      sideInner.textContent = '';
      var tab = getTab();
      var secs = sidebarSections || { places: true, favorites: true, recent: true, smart: true };

      if (secs.places !== false) {
        var hPlaces = el('div', 'byog-os-side-head', 'Places');
        sideInner.appendChild(hPlaces);
        PLACES.forEach(function (pair) {
          var b = button('byog-os-place', pair[0]);
          b.setAttribute('data-path', pair[1]);
          b.classList.toggle('is-current', !tab.virtualView && !tab.searchQuery && tab.cwd === pair[1]);
          b.addEventListener('click', function () { go(pair[1]); });
          if (Ops) {
            Ops.dnd.bindDropTarget(b, pair[1], {
              getFS: function () { return FS; },
              onDone: function () { render(); },
              onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
            });
          }
          sideInner.appendChild(b);
        });
        // Trash in Places with live badge count
        var trashCount = FS.trashList ? FS.trashList().length : 0;
        var bTrash = button('byog-os-place byog-os-place--trash', 'Trash' + (trashCount ? ' (' + trashCount + ')' : ''));
        bTrash.setAttribute('data-path', '/Trash');
        bTrash.classList.toggle('is-current', tab.virtualView === 'trash');
        bTrash.addEventListener('click', function () { go('/Trash'); });
        sideInner.appendChild(bTrash);
      }

      // Favorites / Pinned folders (keyed by stable node.id — B1)
      if (secs.favorites !== false && Ops) {
        var favs = Ops.resolveFavorites(FS);
        var hFav = el('div', 'byog-os-side-head', 'Favorites');
        sideInner.appendChild(hFav);
        if (!favs.length) {
          sideInner.appendChild(el('div', 'byog-os-side-empty', 'Pin folders via right-click'));
        } else {
          favs.forEach(function (fav) {
            var row = el('div', 'byog-os-side-row');
            var b = button('byog-os-place byog-os-place--fav', '\u2605 ' + fav.name);
            b.setAttribute('data-path', fav.path);
            b.setAttribute('data-node-id', fav.id);
            b.classList.toggle('is-current', !tab.virtualView && !tab.searchQuery && tab.cwd === fav.path);
            b.addEventListener('click', function () { go(fav.path); });
            Ops.dnd.bindDropTarget(b, function () {
              var live = FS.getById(fav.id);
              return live ? live.path : null;
            }, {
              getFS: function () { return FS; },
              onDone: function () { render(); },
              onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
            });
            var unpin = button('byog-os-side-x', '\u00d7', 'Unpin ' + fav.name);
            unpin.addEventListener('click', function (e) { e.stopPropagation(); Ops.unpinFolder(fav.id); renderSidebar(); });
            row.appendChild(b);
            row.appendChild(unpin);
            sideInner.appendChild(row);
          });
        }
      }

      // Recent & Frequently used folders (B6)
      if (secs.recent !== false && FS.frecency) {
        var hRec = el('div', 'byog-os-side-head', 'Recent');
        sideInner.appendChild(hRec);
        var bRecView = button('byog-os-place', 'Recent folders');
        bRecView.setAttribute('data-virtual', 'recent');
        bRecView.classList.toggle('is-current', tab.virtualView === 'recent');
        bRecView.addEventListener('click', function () { go('/Recent'); });
        sideInner.appendChild(bRecView);
        FS.frecency.top(4).forEach(function (entry) {
          var b = button('byog-os-place byog-os-place--sub', base(entry.node.path));
          b.setAttribute('data-path', entry.node.path);
          b.setAttribute('data-node-id', entry.node.id);
          b.title = entry.node.path + ' (' + entry.visits + ' visits)';
          b.classList.toggle('is-current', !tab.virtualView && !tab.searchQuery && tab.cwd === entry.node.path);
          b.addEventListener('click', function () { go(entry.node.path); });
          sideInner.appendChild(b);
        });
      }

      // Smart Folders / Saved Searches (B12)
      if (secs.smart !== false && Ops) {
        var hSmart = el('div', 'byog-os-side-head');
        hSmart.appendChild(el('span', '', 'Smart Folders'));
        var bAddSmart = button('byog-os-side-add', '+', 'New Smart Folder');
        bAddSmart.addEventListener('click', function () { openSmartFolderDialog(); });
        hSmart.appendChild(bAddSmart);
        sideInner.appendChild(hSmart);
        Ops.getSmartFolders().forEach(function (sf) {
          var row = el('div', 'byog-os-side-row');
          var vKey = 'smart:' + sf.id;
          var b = button('byog-os-place byog-os-place--smart', sf.name);
          b.setAttribute('data-smart-id', sf.id);
          b.classList.toggle('is-current', tab.virtualView === vKey);
          b.addEventListener('click', function () { go(vKey); });
          row.appendChild(b);
          if (!sf.builtIn) {
            var delB = button('byog-os-side-x', '\u00d7', 'Delete saved search ' + sf.name);
            delB.addEventListener('click', function (e) {
              e.stopPropagation();
              Ops.deleteSmartFolder(sf.id);
              if (tab.virtualView === vKey) go('/');
              else renderSidebar();
            });
            row.appendChild(delB);
          }
          sideInner.appendChild(row);
        });
      }

      var sideFoot = el('div', 'byog-os-side-foot');
      var bCustSide = button('byog-os-side-cust', 'Customize sidebar\u2026');
      bCustSide.addEventListener('click', openCustomizeSidebarDialog);
      sideFoot.appendChild(bCustSide);
      sideInner.appendChild(sideFoot);
    }

    // ----------------------- Breadcrumbs -----------------------
    function renderCrumbs() {
      var tab = getTab();
      crumbs.textContent = '';
      if (tab.virtualView) {
        var label = tabTitle(tab);
        var vb = button('byog-os-crumb is-current', label);
        crumbs.appendChild(vb);
        return;
      }
      var segs = [{ label: 'Home', path: '/' }];
      if (tab.cwd !== '/') {
        var acc = '';
        tab.cwd.slice(1).split('/').forEach(function (part) {
          acc += '/' + part;
          segs.push({ label: part, path: acc });
        });
      }
      segs.forEach(function (seg, idx) {
        var isLast = idx === segs.length - 1;
        var cb = button('byog-os-crumb' + (isLast ? ' is-current' : ''), seg.label);
        cb.setAttribute('data-path', seg.path);
        cb.addEventListener('click', function () {
          if (tab.searchQuery) exitSearch();
          if (seg.path !== tab.cwd) go(seg.path);
        });
        if (Ops) {
          Ops.dnd.bindDropTarget(cb, seg.path, {
            getFS: function () { return FS; },
            onDone: function () { render(); },
            onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
          });
        }
        crumbs.appendChild(cb);
        if (!isLast) crumbs.appendChild(el('span', 'byog-os-crumb-sep', '\u203a'));
      });
    }

    // ----------------------- Action Buttons & Status -----------------------
    function paintClipboard() {
      var tab = getTab();
      if (!Ops) { clipPill.hidden = true; return; }
      Ops.clipboard.reconcile(FS);
      var has = Ops.clipboard.hasItems();
      clipPill.hidden = !has;
      if (has) clipLabel.textContent = Ops.clipboard.summary();
      bPaste.disabled = !has || !!tab.searchQuery || !!tab.virtualView;
      grid.querySelectorAll('.byog-os-fitem[data-path]').forEach(function (item) {
        item.classList.toggle('is-cut', Ops.clipboard.isCut(item.getAttribute('data-path')));
      });
      if (splitOpen) {
        splitGrid.querySelectorAll('.byog-os-fitem[data-path]').forEach(function (item) {
          item.classList.toggle('is-cut', Ops.clipboard.isCut(item.getAttribute('data-path')));
        });
      }
    }

    function syncActionButtons() {
      var tab = getTab();
      var paths = getSelected();
      var count = paths.length;
      var inTrash = activePane === 'primary' && tab.virtualView === 'trash';
      var inVirtual = activePane === 'primary' && !!tab.virtualView;

      bCopy.disabled = !count || inTrash;
      bCut.disabled = !count || inTrash || paths.some(function (p) { return p === '/Desktop'; });
      bRen.disabled = count !== 1 || inTrash || paths[0] === '/Desktop';
      bDel.disabled = !count || paths.some(function (p) { return p === '/Desktop' || p === '/'; });
      bPaste.disabled = !(Ops && Ops.clipboard.hasItems()) || !!tab.searchQuery || inVirtual;
      bNewF.disabled = inVirtual;
      bNew.disabled = inVirtual;
      bImp.disabled = inVirtual;
      bProps.disabled = !count;
      bQuickLook.disabled = !count;
      bBulkRen.disabled = inTrash;
      bUndo.disabled = !(Ops && Ops.history.canUndo());
      bRedo.disabled = !(Ops && Ops.history.canRedo());
      if (Ops) {
        bUndo.title = Ops.history.canUndo() ? 'Undo: ' + Ops.history.peekUndo() : 'Nothing to undo';
        bRedo.title = Ops.history.canRedo() ? 'Redo: ' + Ops.history.peekRedo() : 'Nothing to redo';
      }

      bBack.disabled = inVirtual || !(tab.hist && tab.hist.canBack(FS));
      bFwd.disabled = inVirtual || !(tab.hist && tab.hist.canForward(FS));
      bUp.disabled = inVirtual || tab.cwd === '/';

      bGrid.classList.toggle('is-active', prefs.view === 'grid');
      bList.classList.toggle('is-active', prefs.view === 'list');
      bTree.classList.toggle('is-active', prefs.view === 'tree');
      bCol.classList.toggle('is-active', prefs.view === 'column');
      bGal.classList.toggle('is-active', prefs.view === 'gallery');
      bPreview.classList.toggle('is-active', previewOpen);
      bSplit.classList.toggle('is-active', splitOpen);

      sortSel.value = prefs.sortBy;
      bSortDir.textContent = prefs.sortDir === 'desc' ? '\u2193' : '\u2191';
      bSortDir.title = prefs.sortDir === 'desc' ? 'Descending (click to flip)' : 'Ascending (click to flip)';
      bToggleHidden.textContent = 'Hidden: ' + (showHidden ? 'On' : 'Off');
      bToggleHidden.classList.toggle('is-on', showHidden);
      bToggleExt.textContent = 'Ext: ' + (showExtensions ? 'On' : 'Off');
      bToggleExt.classList.toggle('is-on', showExtensions);

      if (inTrash) {
        var tAll = FS.trashList ? FS.trashList() : [];
        bRestoreSel.disabled = !count;
        bRestoreAll.disabled = !tAll.length;
        bEmptyTrash.disabled = !tAll.length;
      }

      Object.keys(colBtns).forEach(function (k) {
        colBtns[k].classList.toggle('is-sorted', prefs.sortBy === k);
        colBtns[k].setAttribute('data-dir', prefs.sortBy === k ? prefs.sortDir : '');
      });
    }

    function updateStatus() {
      var tab = getTab();
      var totalShown = orderedPaths('primary').length;
      var selCount = getSelected().length;
      var summary = totalShown + (totalShown === 1 ? ' item' : ' items');
      if (selCount) summary += ' \u00b7 ' + selCount + ' selected';
      if (tab.virtualView === 'trash') summary = 'Trash \u00b7 ' + summary;
      else if (tab.virtualView === 'recent') summary = 'Recent folders \u00b7 ' + summary;
      else if (tab.virtualView && tab.virtualView.indexOf('smart:') === 0) summary = tabTitle(tab) + ' \u00b7 ' + summary;
      else if (!FS.persistent()) summary += ' \u00b7 temporary storage';
      statusText.textContent = summary;
    }

    // ----------------------- Item Element Builder -----------------------
    function buildItemElement(n, optsItem) {
      optsItem = optsItem || {};
      var which = optsItem.pane || 'primary';
      var st = paneState(which);
      var meta = Ops ? Ops.getMeta(n) : {};
      var isList = optsItem.viewMode === 'list';
      var it = el('button', 'byog-os-fitem' + (isList ? ' byog-os-fitem--list' : '') + (optsItem.extraClass ? ' ' + optsItem.extraClass : ''));
      it.type = 'button';
      it.draggable = !optsItem.noDrag;
      it.setAttribute('role', 'option');
      it.setAttribute('data-path', n.path);
      it.setAttribute('data-kind', kind(n));
      it.setAttribute('data-node-id', n.id || '');
      var isSel = !!st.selSet[n.path];
      it.setAttribute('aria-selected', isSel ? 'true' : 'false');
      if (isSel) it.classList.add('is-selected');
      if (st.focusPath === n.path) it.classList.add('is-focused');
      if (Ops && Ops.clipboard.isCut(n.path)) it.classList.add('is-cut');
      if (Ops && Ops.isHidden(n)) it.classList.add('is-hidden-file');

      var shownName = Ops ? Ops.displayName(n, showExtensions) : base(n.path);

      // Color label dot (B2)
      var colorDot = null;
      if (meta.color && Ops) {
        var hex = Ops.colorHex(meta.color);
        if (hex && hex !== 'transparent') {
          colorDot = el('span', 'byog-os-fcolor');
          colorDot.style.backgroundColor = hex;
          colorDot.title = 'Label: ' + meta.color;
        }
      }

      if (isList) {
        var nameCell = el('span', 'byog-os-fcol byog-os-fcol--name');
        var ico = icon(nodeIcon(n));
        ico.className = 'byog-os-ficon';
        nameCell.appendChild(ico);
        if (colorDot) nameCell.appendChild(colorDot);
        var nmWrap = el('span', 'byog-os-fname-wrap');
        nmWrap.appendChild(el('span', 'byog-os-fname', shownName));
        if (Array.isArray(meta.tags) && meta.tags.length) {
          var tWrap = el('span', 'byog-os-ftags');
          meta.tags.slice(0, 3).forEach(function (tg) { tWrap.appendChild(el('span', 'byog-os-ftag', tg)); });
          nmWrap.appendChild(tWrap);
        }
        if (optsItem.subLocation) nmWrap.appendChild(el('span', 'byog-os-floc', optsItem.subLocation));
        nameCell.appendChild(nmWrap);
        it.appendChild(nameCell);
        it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--type', Ops ? Ops.itemTypeLabel(n, FS) : kind(n)));
        it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--size', Ops ? Ops.formatSize(n) : '\u2014'));
        it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--mtime', Ops ? Ops.formatMtime(n.mtime) : '\u2014'));
      } else {
        var icoWrap = el('span', 'byog-os-ficon-wrap');
        if (kind(n) === 'image' && n.data) {
          var th = el('img', 'byog-os-fthumb'); th.src = n.data; th.alt = ''; th.draggable = false;
          icoWrap.appendChild(th);
        } else {
          icoWrap.appendChild(icon(nodeIcon(n)));
        }
        if (colorDot) icoWrap.appendChild(colorDot);
        it.appendChild(icoWrap);
        it.appendChild(el('span', 'byog-os-fname', shownName));
        if (Array.isArray(meta.tags) && meta.tags.length) {
          var tgRow = el('span', 'byog-os-ftags');
          meta.tags.slice(0, 2).forEach(function (tg) { tgRow.appendChild(el('span', 'byog-os-ftag', tg)); });
          it.appendChild(tgRow);
        }
        if (optsItem.subLocation) it.appendChild(el('span', 'byog-os-floc', optsItem.subLocation));
      }

      it.addEventListener('click', function (e) {
        e.stopPropagation();
        activeInstance = publicApi;
        setActivePane(which);
        if (e.shiftKey) selectRange(n.path, e.ctrlKey || e.metaKey, which);
        else if (e.ctrlKey || e.metaKey) toggleSelect(n.path, which);
        else selectOnly(n.path, which);
        if (optsItem.onSelect) optsItem.onSelect(n);
      });

      it.addEventListener('dblclick', function (e) {
        e.stopPropagation();
        if (optsItem.onOpen) { optsItem.onOpen(n); return; }
        if (FS.isTrashed(n.path)) { openProperties([n.path]); return; }
        if (n.type === 'dir') {
          if (which === 'secondary') goSplit(n.path);
          else go(n.path);
        } else {
          openNode(n);
        }
      });

      it.addEventListener('contextmenu', function (e) {
        e.preventDefault(); e.stopPropagation();
        setActivePane(which);
        if (!st.selSet[n.path]) selectOnly(n.path, which);
        openItemContextMenu(n, e.clientX, e.clientY, which);
      });

      if (Ops && !optsItem.noDrag && !FS.isTrashed(n.path)) {
        it.addEventListener('dragstart', function (e) {
          setActivePane(which);
          var dragPaths = st.selSet[n.path] ? getSelected(which) : [n.path];
          if (!st.selSet[n.path]) selectOnly(n.path, which);
          Ops.dnd.start(e, dragPaths, 'files');
        });
        it.addEventListener('dragend', function () { Ops.dnd.end(); });
        if (n.type === 'dir') {
          Ops.dnd.bindDropTarget(it, n.path, {
            getFS: function () { return FS; },
            onDone: function () { render(); },
            onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
          });
        }
      }

      return it;
    }

    // ----------------------- Render Primary View Modes (B8) -----------------------
    function getPrimaryRows(tab) {
      if (tab.virtualView === 'trash') {
        var tList = FS.trashList ? FS.trashList() : [];
        return tList.map(function (n) {
          var orig = (n.meta && n.meta.origPath) ? parent(n.meta.origPath) : '/';
          return { node: n, subLocation: 'From ' + Ops.formatLocation(orig) };
        });
      }
      if (tab.virtualView === 'recent') {
        var rec = FS.frecency ? FS.frecency.recent(20) : [];
        return rec.map(function (r) {
          return { node: r.node, subLocation: r.visits + (r.visits === 1 ? ' visit' : ' visits') + ' \u00b7 ' + Ops.formatLocation(parent(r.node.path)) };
        });
      }
      if (tab.virtualView && tab.virtualView.indexOf('smart:') === 0) {
        var sid = tab.virtualView.slice(6);
        var sf = Ops.getSmartFolders().filter(function (x) { return x.id === sid; })[0];
        if (!sf) return [];
        return Ops.evaluateSmartFolder(FS, sf.query, { showHidden: showHidden }).map(function (h) {
          return { node: h.node, subLocation: Ops.formatLocation(h.dir) };
        });
      }
      if (tab.searchQuery && Ops) {
        return Ops.search(FS, tab.cwd, tab.searchQuery, { showHidden: showHidden }).map(function (h) {
          return { node: h.node, subLocation: Ops.formatLocation(h.dir) };
        });
      }
      var list = FS.list(tab.cwd);
      if (Ops) {
        list = Ops.filterVisible(list, showHidden);
        list = Ops.sortNodes(list, prefs.sortBy, prefs.sortDir, FS);
      }
      return list.map(function (n) { return { node: n, subLocation: '' }; });
    }

    function renderTreeView(tab) {
      grid.className = 'byog-os-files-grid is-tree';
      var treeWrap = el('div', 'byog-os-tree');
      function appendBranch(dirPath, depth) {
        var kids = FS.list(dirPath);
        if (Ops) {
          kids = Ops.filterVisible(kids, showHidden);
          kids = Ops.sortNodes(kids, prefs.sortBy, prefs.sortDir, FS);
        }
        kids.forEach(function (n) {
          var row = el('div', 'byog-os-tree-row');
          row.style.paddingLeft = (depth * 18 + 6) + 'px';
          if (n.type === 'dir') {
            var isExp = !!tab.expandedDirs[n.path];
            var chev = button('byog-os-tree-chev', isExp ? '\u25be' : '\u25b8', isExp ? 'Collapse' : 'Expand');
            chev.addEventListener('click', function (e) {
              e.stopPropagation();
              tab.expandedDirs[n.path] = !tab.expandedDirs[n.path];
              render();
            });
            row.appendChild(chev);
          } else {
            row.appendChild(el('span', 'byog-os-tree-spacer', ''));
          }
          var itemEl = buildItemElement(n, { viewMode: 'list', pane: 'primary', extraClass: 'byog-os-fitem--tree' });
          row.appendChild(itemEl);
          treeWrap.appendChild(row);
          if (n.type === 'dir' && tab.expandedDirs[n.path]) {
            appendBranch(n.path, depth + 1);
          }
        });
      }
      appendBranch(tab.cwd, 0);
      if (!treeWrap.childNodes.length) {
        grid.appendChild(el('p', 'byog-os-empty', 'This folder is empty.'));
      } else {
        grid.appendChild(treeWrap);
      }
    }

    function renderColumnView(tab) {
      grid.className = 'byog-os-files-grid is-column';
      var miller = el('div', 'byog-os-miller');
      var chain = ['/'];
      if (tab.cwd !== '/') {
        var acc = '';
        tab.cwd.slice(1).split('/').forEach(function (part) { acc += '/' + part; chain.push(acc); });
      }
      chain.forEach(function (dirPath, colIdx) {
        var col = el('div', 'byog-os-miller-col');
        col.setAttribute('data-col-dir', dirPath);
        col.appendChild(el('div', 'byog-os-miller-head', dirPath === '/' ? 'Home' : base(dirPath)));
        var kids = FS.list(dirPath);
        if (Ops) {
          kids = Ops.filterVisible(kids, showHidden);
          kids = Ops.sortNodes(kids, prefs.sortBy, prefs.sortDir, FS);
        }
        var nextInChain = chain[colIdx + 1] || '';
        if (!kids.length) {
          col.appendChild(el('div', 'byog-os-miller-empty', 'Empty'));
        } else {
          kids.forEach(function (n) {
            var it = buildItemElement(n, {
              viewMode: 'list',
              pane: 'primary',
              extraClass: 'byog-os-fitem--miller' + (n.path === nextInChain ? ' is-miller-branch' : ''),
              onSelect: function (node) {
                if (node.type === 'dir' && node.path !== tab.cwd) {
                  go(node.path);
                }
              }
            });
            col.appendChild(it);
          });
        }
        miller.appendChild(col);
      });
      // If a file is selected, show a quick summary column at the right
      var selNow = getSelected('primary');
      if (selNow.length === 1) {
        var selNode = FS.get(selNow[0]);
        if (selNode && selNode.type === 'file') {
          var infoCol = el('div', 'byog-os-miller-col byog-os-miller-col--preview');
          infoCol.appendChild(el('div', 'byog-os-miller-head', base(selNode.path)));
          var pv = el('div', 'byog-os-miller-preview');
          renderPreviewContent(pv, selNode, H, Ops, false);
          infoCol.appendChild(pv);
          miller.appendChild(infoCol);
        }
      }
      grid.appendChild(miller);
    }

    function renderGalleryView(tab, rows) {
      grid.className = 'byog-os-files-grid is-gallery';
      if (!rows.length) {
        grid.appendChild(el('p', 'byog-os-empty', 'This folder is empty.'));
        return;
      }
      var selNow = getSelected('primary');
      var heroNode = (selNow.length && FS.get(selNow[0])) || rows[0].node;
      var heroWrap = el('div', 'byog-os-gallery-hero');
      renderPreviewContent(heroWrap, heroNode, H, Ops, false);
      var heroCap = el('div', 'byog-os-gallery-cap');
      heroCap.appendChild(el('strong', '', Ops.displayName(heroNode, showExtensions)));
      heroCap.appendChild(el('span', '', Ops.itemTypeLabel(heroNode, FS) + ' \u00b7 ' + (heroNode.type === 'dir' ? Ops.formatBytes(FS.recursiveStats(heroNode.path).bytes) : Ops.formatSize(heroNode))));
      heroWrap.appendChild(heroCap);
      grid.appendChild(heroWrap);

      var strip = el('div', 'byog-os-gallery-strip');
      rows.forEach(function (row) {
        strip.appendChild(buildItemElement(row.node, {
          viewMode: 'grid',
          pane: 'primary',
          subLocation: row.subLocation,
          extraClass: 'byog-os-fitem--strip'
        }));
      });
      grid.appendChild(strip);
    }

    function renderPreviewPane() {
      previewAside.hidden = !previewOpen;
      if (!previewOpen) return;
      previewAside.textContent = '';
      var paths = getSelected();
      if (!paths.length) {
        previewAside.appendChild(el('div', 'byog-os-preview-empty', 'Select an item to inspect its preview and metadata.'));
        return;
      }
      if (paths.length > 1) {
        var totalBytes = 0;
        paths.forEach(function (p) { var n = FS.get(p); if (n) totalBytes += FS.recursiveStats(p).bytes; });
        previewAside.appendChild(el('h4', 'byog-os-preview-title', paths.length + ' items selected'));
        previewAside.appendChild(el('p', 'byog-os-preview-sub', 'Total size: ' + Ops.formatBytes(totalBytes)));
        var bBatch = button('byog-os-btn', 'Batch edit metadata\u2026');
        bBatch.addEventListener('click', function () { openProperties(paths); });
        previewAside.appendChild(bBatch);
        return;
      }
      var n = FS.get(paths[0]);
      if (!n) return;
      var header = el('div', 'byog-os-preview-head');
      header.appendChild(el('h4', 'byog-os-preview-title', Ops.displayName(n, showExtensions)));
      previewAside.appendChild(header);

      var stageWrap = el('div', 'byog-os-preview-body');
      renderPreviewContent(stageWrap, n, H, Ops, false);
      previewAside.appendChild(stageWrap);

      var dl = el('dl', 'byog-os-preview-meta');
      function addRow(k, v) { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); }
      addRow('Type', Ops.itemTypeLabel(n, FS));
      if (n.type === 'dir') {
        var st = FS.recursiveStats(n.path);
        addRow('Contents', st.folders + ' folders, ' + st.files + ' files');
        addRow('Total size', Ops.formatBytes(st.bytes));
      } else {
        addRow('Size', Ops.formatSize(n));
      }
      addRow('Modified', Ops.formatMtime(n.mtime));
      var m = Ops.getMeta(n);
      if (m.color) addRow('Label', m.color);
      if (Array.isArray(m.tags) && m.tags.length) addRow('Tags', m.tags.join(', '));
      if (m.description) addRow('Notes', m.description);
      previewAside.appendChild(dl);

      var act = el('div', 'byog-os-preview-actions');
      var bOpen = button('byog-os-tool', 'Open');
      bOpen.addEventListener('click', function () { if (n.type === 'dir') go(n.path); else openNode(n); });
      var bQL = button('byog-os-tool', 'Quick Look');
      bQL.addEventListener('click', function () { openQuickLook(n.path); });
      var bPr = button('byog-os-tool', 'Properties');
      bPr.addEventListener('click', function () { openProperties([n.path]); });
      act.appendChild(bOpen); act.appendChild(bQL); act.appendChild(bPr);
      previewAside.appendChild(act);
    }

    function renderSplitPane() {
      splitContent.hidden = !splitOpen;
      if (!splitOpen) return;
      if (!FS.get(splitPane.cwd) || FS.get(splitPane.cwd).type !== 'dir') {
        splitPane.cwd = Ops ? Ops.nearestExistingDir(FS, splitPane.cwd) : '/';
      }
      reconcileSelection(splitPane);
      splitPathLabel.textContent = splitPane.cwd === '/' ? 'Home (/)' : splitPane.cwd;
      bSplitUp.disabled = splitPane.cwd === '/';
      splitGrid.setAttribute('data-byog-drop-dir', splitPane.cwd);
      splitGrid.textContent = '';
      var kids = FS.list(splitPane.cwd);
      if (Ops) {
        kids = Ops.filterVisible(kids, showHidden);
        kids = Ops.sortNodes(kids, prefs.sortBy, prefs.sortDir, FS);
      }
      if (!kids.length) {
        splitGrid.appendChild(el('p', 'byog-os-empty', 'This folder is empty.'));
        return;
      }
      kids.forEach(function (n) {
        splitGrid.appendChild(buildItemElement(n, { viewMode: 'list', pane: 'secondary' }));
      });
    }

    function render() {
      var tab = getTab();
      if (!tab.virtualView) {
        if (tab.hist) tab.cwd = tab.hist.reconcile(FS);
        else if (!FS.get(tab.cwd) || FS.get(tab.cwd).type !== 'dir') tab.cwd = '/';
      }
      reconcileSelection(tab);
      renderTabs();
      renderSidebar();
      renderCrumbs();

      grid.setAttribute('data-byog-drop-dir', (tab.searchQuery || tab.virtualView) ? '' : tab.cwd);

      var rows = getPrimaryRows(tab);
      if (tab.searchQuery && !tab.virtualView) {
        searchBar.hidden = false;
        searchText.textContent = rows.length + (rows.length === 1 ? ' match' : ' matches') + ' for \u201c' + tab.searchQuery + '\u201d in ' + (tab.cwd === '/' ? 'Home' : base(tab.cwd));
      } else {
        searchBar.hidden = true;
      }

      if (tab.virtualView === 'trash') {
        trashBar.hidden = false;
        trashBarText.textContent = rows.length ? (rows.length + (rows.length === 1 ? ' item in Trash' : ' items in Trash')) : 'Trash is empty.';
      } else {
        trashBar.hidden = true;
      }

      grid.textContent = '';
      var isStructuredSpecial = !tab.searchQuery && !tab.virtualView;
      var effectiveView = (tab.searchQuery || tab.virtualView) && (prefs.view === 'tree' || prefs.view === 'column') ? 'list' : prefs.view;

      listHead.hidden = effectiveView !== 'list';

      if (effectiveView === 'tree' && isStructuredSpecial) {
        renderTreeView(tab);
      } else if (effectiveView === 'column' && isStructuredSpecial) {
        renderColumnView(tab);
      } else if (effectiveView === 'gallery') {
        renderGalleryView(tab, rows);
      } else {
        grid.className = 'byog-os-files-grid' + (effectiveView === 'list' ? ' is-list' : '');
        if (!rows.length) {
          var emptyMsg = tab.virtualView === 'trash' ? 'Trash is empty.'
            : tab.virtualView === 'recent' ? 'No recently visited folders yet.'
            : (tab.virtualView && tab.virtualView.indexOf('smart:') === 0) ? 'No files match this Smart Folder.'
            : tab.searchQuery ? 'No files or folders match \u201c' + tab.searchQuery + '\u201d.'
            : 'This folder is empty.';
          grid.appendChild(el('p', 'byog-os-empty', emptyMsg));
        } else {
          rows.forEach(function (row) {
            grid.appendChild(buildItemElement(row.node, {
              viewMode: effectiveView === 'list' ? 'list' : 'grid',
              pane: 'primary',
              subLocation: row.subLocation
            }));
          });
        }
      }

      renderSplitPane();
      paintClipboard();
      syncActionButtons();
      updateStatus();
      renderPreviewPane();
    }

    // ----------------------- Dialogs: Quick Look (B9), Properties (B4/B13), Bulk Rename (B5), Duplicates (B5), Smart Folder (B12), Customize (B1/B11) -----------------------
    function makeModal(title, wide) {
      var back = el('div', 'byog-os-dlg');
      var card = el('div', 'byog-os-dlg-card byog-os-m4-modal' + (wide ? ' is-wide' : ''));
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', title);
      var head = el('div', 'byog-os-m4-modal-head');
      head.appendChild(el('h3', '', title));
      var bClose = button('byog-os-m4-modal-x', '\u00d7', 'Close dialog');
      head.appendChild(bClose);
      var body = el('div', 'byog-os-m4-modal-body');
      var foot = el('div', 'byog-os-dlg-act');
      card.appendChild(head);
      card.appendChild(body);
      card.appendChild(foot);
      back.appendChild(card);
      app.body.appendChild(back);
      var releaseTrap = OS && OS.a11y && OS.a11y.trapFocus ? OS.a11y.trapFocus(card) : null;
      var closed = false;
      function close() {
        if (closed) return;
        closed = true;
        if (releaseTrap) { if (typeof releaseTrap.release === 'function') releaseTrap.release(true); else if (typeof releaseTrap === 'function') releaseTrap(); }
        back.remove();
        try { grid.focus({ preventScroll: true }); } catch (e) {}
      }
      bClose.addEventListener('click', close);
      back.addEventListener('click', function (e) { if (e.target === back) close(); });
      back.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      });
      return { back: back, card: card, body: body, foot: foot, close: close };
    }

    // B9: Spacebar Quick Look Modal
    function openQuickLook(path) {
      var list = orderedPaths();
      var idx = path ? list.indexOf(path) : (list.length ? 0 : -1);
      if (idx < 0 && path && FS.exists(path)) { list = [path]; idx = 0; }
      if (idx < 0) return;

      var modal = makeModal('Quick Look', true);
      modal.card.classList.add('byog-os-quicklook');
      var titleEl = modal.card.querySelector('h3');
      var stage = el('div', 'byog-os-ql-stage');
      var info = el('div', 'byog-os-ql-info');
      modal.body.appendChild(stage);
      modal.body.appendChild(info);

      var bPrev = button('byog-os-btn byog-os-btn--ghost', '\u2190 Prev');
      var bNext = button('byog-os-btn byog-os-btn--ghost', 'Next \u2192');
      var bOpen = button('byog-os-btn', 'Open');
      var bDone = button('byog-os-btn byog-os-btn--ghost', 'Close');
      modal.foot.appendChild(bPrev); modal.foot.appendChild(bNext); modal.foot.appendChild(bOpen); modal.foot.appendChild(bDone);

      function showAt(i) {
        idx = Math.max(0, Math.min(i, list.length - 1));
        var n = FS.get(list[idx]);
        if (!n) return;
        titleEl.textContent = 'Quick Look \u2014 ' + Ops.displayName(n, showExtensions);
        renderPreviewContent(stage, n, H, Ops, true);
        info.textContent = Ops.itemTypeLabel(n, FS) + ' \u00b7 ' +
          (n.type === 'dir' ? Ops.formatBytes(FS.recursiveStats(n.path).bytes) : Ops.formatSize(n)) +
          ' \u00b7 Modified ' + Ops.formatMtime(n.mtime) +
          (list.length > 1 ? ' (' + (idx + 1) + ' of ' + list.length + ')' : '');
        bPrev.disabled = idx <= 0;
        bNext.disabled = idx >= list.length - 1;
      }
      showAt(idx);

      bPrev.addEventListener('click', function () { showAt(idx - 1); });
      bNext.addEventListener('click', function () { showAt(idx + 1); });
      bOpen.addEventListener('click', function () {
        var n = FS.get(list[idx]);
        modal.close();
        if (n) { if (n.type === 'dir') go(n.path); else openNode(n); }
      });
      bDone.addEventListener('click', modal.close);
      modal.back.addEventListener('keydown', function (e) {
        if (e.key === ' ') { e.preventDefault(); modal.close(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); showAt(idx - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); showAt(idx + 1); }
      });
      if (OS && OS.a11y) OS.a11y.announce('Quick Look opened');
    }

    // B4 & B13: Properties & Batch Metadata Dialog
    function openProperties(paths) {
      var list = (paths && paths.length ? paths : getSelected()).filter(function (p) { return FS.exists(p); });
      if (!list.length) return;
      var multi = list.length > 1;
      var first = FS.get(list[0]);
      var modal = makeModal(multi ? 'Batch Properties (' + list.length + ' items)' : 'Properties \u2014 ' + base(first.path), false);
      modal.card.classList.add('byog-os-props-dlg');

      var dl = el('dl', 'byog-os-props-dl');
      function row(k, v) { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); }
      if (!multi) {
        row('Name', base(first.path));
        row('Location', first.meta && first.meta.origPath ? first.meta.origPath + ' (in Trash)' : parent(first.path));
        row('Type', Ops.itemTypeLabel(first, FS) + (first.mime ? ' (' + first.mime + ')' : ''));
        if (first.type === 'dir') {
          var st = FS.recursiveStats(first.path);
          row('Contents', st.folders + (st.folders === 1 ? ' folder, ' : ' folders, ') + st.files + (st.files === 1 ? ' file' : ' files'));
          row('Recursive size', Ops.formatBytes(st.bytes) + ' (' + st.bytes.toLocaleString() + ' bytes)');
        } else {
          var b = first.data ? first.data.length : 0;
          row('Size', Ops.formatBytes(b) + ' (' + b.toLocaleString() + ' bytes)');
        }
        row('Modified', Ops.formatMtime(first.mtime));
        row('Node ID', first.id || '\u2014');
      } else {
        var sumBytes = 0, sumFiles = 0, sumDirs = 0;
        list.forEach(function (p) {
          var n = FS.get(p);
          if (!n) return;
          if (n.type === 'dir') sumDirs++; else sumFiles++;
          sumBytes += FS.recursiveStats(p).bytes;
        });
        row('Selected', list.length + ' items (' + sumDirs + ' folders, ' + sumFiles + ' files)');
        row('Combined size', Ops.formatBytes(sumBytes) + ' (' + sumBytes.toLocaleString() + ' bytes)');
      }
      modal.body.appendChild(dl);

      // Metadata form (B2 + B13)
      var meta0 = !multi ? Ops.getMeta(first) : {};
      var formSec = el('div', 'byog-os-props-form');

      // Color label swatches
      var chosenColor = !multi ? (meta0.color || '') : '__unchanged__';
      var colorLabel = el('label', 'byog-os-props-label', 'Color label');
      var swatches = el('div', 'byog-os-swatches');
      Ops.COLOR_LABELS.forEach(function (c) {
        var sw = button('byog-os-swatch' + (chosenColor === c.id ? ' is-picked' : ''), c.id ? '' : '\u2205', c.label);
        sw.setAttribute('data-color', c.id);
        if (c.id) sw.style.backgroundColor = c.hex;
        sw.addEventListener('click', function () {
          chosenColor = c.id;
          swatches.querySelectorAll('.byog-os-swatch').forEach(function (x) { x.classList.toggle('is-picked', x === sw); });
        });
        swatches.appendChild(sw);
      });
      formSec.appendChild(colorLabel);
      formSec.appendChild(swatches);

      // Tags input
      var tagLabel = el('label', 'byog-os-props-label', multi ? 'Add tags (comma-separated)' : 'Tags (comma-separated)');
      var tagIn = el('input', 'byog-os-input');
      tagIn.type = 'text';
      tagIn.setAttribute('data-props-field', 'tags');
      tagIn.placeholder = 'e.g. work, favorite, project';
      tagIn.value = !multi && Array.isArray(meta0.tags) ? meta0.tags.join(', ') : '';
      formSec.appendChild(tagLabel);
      formSec.appendChild(tagIn);

      var remTagIn = null;
      if (multi) {
        var remLabel = el('label', 'byog-os-props-label', 'Remove tags (comma-separated, optional)');
        remTagIn = el('input', 'byog-os-input');
        remTagIn.type = 'text';
        remTagIn.setAttribute('data-props-field', 'removeTags');
        remTagIn.placeholder = 'Tags to remove from all selected';
        formSec.appendChild(remLabel);
        formSec.appendChild(remTagIn);
      }

      // Description
      var descLabel = el('label', 'byog-os-props-label', multi ? 'Set description (leave blank to keep existing)' : 'Description');
      var descIn = el('textarea', 'byog-os-input byog-os-props-desc');
      descIn.rows = 2;
      descIn.setAttribute('data-props-field', 'description');
      descIn.value = !multi ? (meta0.description || '') : '';
      formSec.appendChild(descLabel);
      formSec.appendChild(descIn);

      // Custom folder icon picker (when single folder or all selected are folders)
      var chosenIcon = !multi ? (meta0.icon || '') : '__unchanged__';
      var allDirs = list.every(function (p) { var n = FS.get(p); return n && n.type === 'dir'; });
      if (allDirs) {
        var icoLabel = el('label', 'byog-os-props-label', 'Custom folder icon');
        var icoGrid = el('div', 'byog-os-icon-picker');
        Ops.FOLDER_ICONS.forEach(function (fi) {
          var ib = button('byog-os-icon-opt' + (chosenIcon === fi.id ? ' is-picked' : ''), '', fi.label);
          ib.setAttribute('data-folder-icon', fi.id);
          ib.title = fi.label;
          var im = el('img'); im.src = fi.src; im.alt = fi.label;
          ib.appendChild(im);
          ib.addEventListener('click', function () {
            chosenIcon = fi.id;
            icoGrid.querySelectorAll('.byog-os-icon-opt').forEach(function (x) { x.classList.toggle('is-picked', x === ib); });
          });
          icoGrid.appendChild(ib);
        });
        formSec.appendChild(icoLabel);
        formSec.appendChild(icoGrid);
      }

      // Hidden toggle
      var hidWrap = el('label', 'byog-os-checkrow');
      var hidIn = el('input'); hidIn.type = 'checkbox';
      hidIn.setAttribute('data-props-field', 'hidden');
      hidIn.checked = !multi && !!meta0.hidden;
      hidWrap.appendChild(hidIn);
      hidWrap.appendChild(el('span', '', multi ? 'Mark all selected as hidden' : 'Hidden file / folder'));
      formSec.appendChild(hidWrap);

      modal.body.appendChild(formSec);

      var bCancel = button('byog-os-btn byog-os-btn--ghost', 'Cancel');
      var bSave = button('byog-os-btn', 'Save metadata');
      bSave.setAttribute('data-props-save', '1');
      modal.foot.appendChild(bCancel);
      modal.foot.appendChild(bSave);

      bCancel.addEventListener('click', modal.close);
      bSave.addEventListener('click', function () {
        var changes = {};
        if (!multi) {
          changes.tags = Ops.normalizeTags(tagIn.value);
          changes.color = chosenColor;
          changes.description = descIn.value;
          changes.hidden = hidIn.checked;
          if (allDirs) changes.icon = chosenIcon;
        } else {
          var addT = Ops.normalizeTags(tagIn.value);
          if (addT.length) changes.addTags = addT;
          var remT = remTagIn ? Ops.normalizeTags(remTagIn.value) : [];
          if (remT.length) changes.removeTags = remT;
          if (chosenColor !== '__unchanged__') changes.color = chosenColor;
          if (descIn.value.trim()) changes.description = descIn.value;
          if (hidIn.checked) changes.hidden = true;
          if (allDirs && chosenIcon !== '__unchanged__') changes.icon = chosenIcon;
        }
        Ops.applyMetaEdit(FS, list, changes).then(function () {
          modal.close();
          render();
        }, function (err) {
          alertDlg(app, 'Could not save metadata', err && err.message || String(err));
        });
      });
    }

    // B5: Bulk Rename Dialog
    function openBulkRename(paths) {
      var tab = getTab();
      var targets = (paths && paths.length ? paths : getSelected()).filter(function (p) { return FS.exists(p) && p !== '/Desktop' && p !== '/'; });
      if (!targets.length && !tab.virtualView) {
        targets = FS.list(tab.cwd).map(function (n) { return n.path; }).filter(function (p) { return p !== '/Desktop'; });
      }
      if (!targets.length) {
        alertDlg(app, 'Bulk rename', 'Select items or open a non-empty folder first.');
        return;
      }

      var modal = makeModal('Bulk Rename (' + targets.length + ' items)', true);
      modal.card.classList.add('byog-os-bulkrename-dlg');

      var controls = el('div', 'byog-os-br-controls');
      var modeSel = el('select', 'byog-os-input');
      modeSel.setAttribute('data-br-field', 'mode');
      [['replace', 'Find & Replace'], ['pattern', 'Pattern / Counter'], ['affix', 'Prefix / Suffix'], ['case', 'Change Case']].forEach(function (m) {
        var o = el('option', '', m[1]); o.value = m[0]; modeSel.appendChild(o);
      });
      var fieldsWrap = el('div', 'byog-os-br-fields');
      controls.appendChild(el('label', 'byog-os-props-label', 'Rename mode'));
      controls.appendChild(modeSel);
      controls.appendChild(fieldsWrap);
      modal.body.appendChild(controls);

      var previewTable = el('div', 'byog-os-br-preview');
      modal.body.appendChild(previewTable);

      var bCancel = button('byog-os-btn byog-os-btn--ghost', 'Cancel');
      var bApply = button('byog-os-btn', 'Apply rename');
      bApply.setAttribute('data-br-apply', '1');
      modal.foot.appendChild(bCancel);
      modal.foot.appendChild(bApply);

      var currentSpec = { mode: 'replace', find: '', replace: '', regex: false, caseSensitive: false, pattern: '{name}_{nn}{ext}', start: 1, step: 1, prefix: '', suffix: '', caseMode: 'lower' };
      var currentPlan = [];

      function updatePreview() {
        currentPlan = Ops.previewBulkRename(FS, targets, currentSpec);
        previewTable.textContent = '';
        var conflicts = 0, changes = 0;
        currentPlan.forEach(function (item) {
          if (item.conflict || item.error) conflicts++;
          if (!item.unchanged && !item.conflict && !item.error) changes++;
          var row = el('div', 'byog-os-br-row' + (item.conflict || item.error ? ' is-conflict' : item.unchanged ? ' is-same' : ' is-changed'));
          row.appendChild(el('span', 'byog-os-br-old', item.oldName));
          row.appendChild(el('span', 'byog-os-br-arrow', '\u2192'));
          row.appendChild(el('span', 'byog-os-br-new', item.newName + (item.error ? ' (' + item.error + ')' : '')));
          previewTable.appendChild(row);
        });
        bApply.disabled = !changes || conflicts > 0;
        bApply.textContent = conflicts ? ('Resolve ' + conflicts + ' conflict' + (conflicts > 1 ? 's' : '')) : ('Rename ' + changes + (changes === 1 ? ' item' : ' items'));
      }

      function renderFields() {
        fieldsWrap.textContent = '';
        var m = modeSel.value;
        currentSpec.mode = m;
        if (m === 'replace') {
          var fIn = el('input', 'byog-os-input'); fIn.placeholder = 'Find text'; fIn.value = currentSpec.find; fIn.setAttribute('data-br-field', 'find');
          var rIn = el('input', 'byog-os-input'); rIn.placeholder = 'Replace with'; rIn.value = currentSpec.replace; rIn.setAttribute('data-br-field', 'replace');
          fIn.addEventListener('input', function () { currentSpec.find = fIn.value; updatePreview(); });
          rIn.addEventListener('input', function () { currentSpec.replace = rIn.value; updatePreview(); });
          fieldsWrap.appendChild(fIn); fieldsWrap.appendChild(rIn);
        } else if (m === 'pattern') {
          var pIn = el('input', 'byog-os-input'); pIn.placeholder = '{name}_{nn}{ext}'; pIn.value = currentSpec.pattern; pIn.setAttribute('data-br-field', 'pattern');
          var sIn = el('input', 'byog-os-input'); sIn.type = 'number'; sIn.value = String(currentSpec.start); sIn.title = 'Start number'; sIn.setAttribute('data-br-field', 'start');
          pIn.addEventListener('input', function () { currentSpec.pattern = pIn.value; updatePreview(); });
          sIn.addEventListener('input', function () { currentSpec.start = Number(sIn.value) || 1; updatePreview(); });
          fieldsWrap.appendChild(pIn);
          fieldsWrap.appendChild(sIn);
          fieldsWrap.appendChild(el('div', 'byog-os-br-hint', 'Tokens: {name}, {ext}, {n}, {nn}, {nnn}, {date}, {parent}'));
        } else if (m === 'affix') {
          var preIn = el('input', 'byog-os-input'); preIn.placeholder = 'Prefix'; preIn.value = currentSpec.prefix; preIn.setAttribute('data-br-field', 'prefix');
          var sufIn = el('input', 'byog-os-input'); sufIn.placeholder = 'Suffix'; sufIn.value = currentSpec.suffix; sufIn.setAttribute('data-br-field', 'suffix');
          preIn.addEventListener('input', function () { currentSpec.prefix = preIn.value; updatePreview(); });
          sufIn.addEventListener('input', function () { currentSpec.suffix = sufIn.value; updatePreview(); });
          fieldsWrap.appendChild(preIn); fieldsWrap.appendChild(sufIn);
        } else if (m === 'case') {
          var cSel = el('select', 'byog-os-input'); cSel.setAttribute('data-br-field', 'caseMode');
          [['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Title Case']].forEach(function (cp) {
            var o = el('option', '', cp[1]); o.value = cp[0]; cSel.appendChild(o);
          });
          cSel.value = currentSpec.caseMode;
          cSel.addEventListener('change', function () { currentSpec.caseMode = cSel.value; updatePreview(); });
          fieldsWrap.appendChild(cSel);
        }
        updatePreview();
      }

      modeSel.addEventListener('change', renderFields);
      renderFields();

      bCancel.addEventListener('click', modal.close);
      bApply.addEventListener('click', function () {
        Ops.executeBulkRename(FS, currentPlan).then(function () {
          modal.close();
          render();
        }, function (err) {
          alertDlg(app, 'Bulk rename failed', err && err.message || String(err));
        });
      });
    }

    // B5: Duplicate Finder Dialog
    function openDuplicates(scopeDir) {
      var dir = scopeDir || (getTab().virtualView ? '/' : getTab().cwd);
      var modal = makeModal('Find Duplicate Files', true);
      modal.card.classList.add('byog-os-dupes-dlg');

      var scopeBar = el('div', 'byog-os-dupes-scope');
      var bCur = button('byog-os-tool', 'Scan ' + (dir === '/' ? 'All Files' : base(dir)));
      var bAll = button('byog-os-tool', 'Scan Entire VFS');
      var summaryEl = el('span', 'byog-os-dupes-summary');
      scopeBar.appendChild(bCur); scopeBar.appendChild(bAll); scopeBar.appendChild(summaryEl);
      modal.body.appendChild(scopeBar);

      var listWrap = el('div', 'byog-os-dupes-list');
      modal.body.appendChild(listWrap);

      var bClose = button('byog-os-btn byog-os-btn--ghost', 'Close');
      var bTrashDupes = button('byog-os-btn byog-os-btn--danger', 'Move checked to Trash');
      bTrashDupes.setAttribute('data-dupes-trash', '1');
      modal.foot.appendChild(bClose);
      modal.foot.appendChild(bTrashDupes);

      var checked = {};
      function scan(rootPath) {
        checked = {};
        var groups = Ops.findDuplicates(FS, rootPath);
        listWrap.textContent = '';
        if (!groups.length) {
          summaryEl.textContent = 'No duplicate files found.';
          listWrap.appendChild(el('p', 'byog-os-empty', 'Every file in ' + (rootPath === '/' ? 'Home' : rootPath) + ' has unique content.'));
          bTrashDupes.disabled = true;
          return;
        }
        var totalWaste = groups.reduce(function (acc, g) { return acc + g.wastedBytes; }, 0);
        summaryEl.textContent = groups.length + (groups.length === 1 ? ' duplicate group' : ' duplicate groups') + ' \u00b7 ' + Ops.formatBytes(totalWaste) + ' reclaimable';
        groups.forEach(function (g) {
          var grp = el('div', 'byog-os-dupe-group');
          grp.appendChild(el('div', 'byog-os-dupe-head', g.nodes.length + ' identical files \u00b7 ' + Ops.formatBytes(g.size) + ' each'));
          g.nodes.forEach(function (n, idx) {
            var row = el('label', 'byog-os-checkrow byog-os-dupe-row');
            var cb = el('input'); cb.type = 'checkbox';
            // Keep oldest copy unchecked by default; check extra duplicates
            cb.checked = idx > 0;
            if (cb.checked) checked[n.path] = true;
            cb.addEventListener('change', function () {
              if (cb.checked) checked[n.path] = true; else delete checked[n.path];
              bTrashDupes.disabled = !Object.keys(checked).length;
            });
            row.appendChild(cb);
            row.appendChild(el('span', 'byog-os-dupe-path', n.path + (idx === 0 ? ' (oldest)' : '')));
            grp.appendChild(row);
          });
          listWrap.appendChild(grp);
        });
        bTrashDupes.disabled = !Object.keys(checked).length;
      }

      bCur.addEventListener('click', function () { scan(dir); });
      bAll.addEventListener('click', function () { scan('/'); });
      scan(dir);

      bClose.addEventListener('click', modal.close);
      bTrashDupes.addEventListener('click', function () {
        var toTrash = Object.keys(checked);
        if (!toTrash.length) return;
        Ops.trashItems(FS, toTrash).then(function () {
          scan(dir);
          render();
        }, function (err) {
          alertDlg(app, 'Could not trash duplicates', err && err.message || String(err));
        });
      });
    }

    // B12: Smart Folder Builder Dialog
    function openSmartFolderDialog(prefillQuery) {
      var modal = makeModal('Save Smart Folder', false);
      var fName = el('input', 'byog-os-input'); fName.placeholder = 'Smart folder name (e.g. Urgent Notes)'; fName.setAttribute('data-sf-field', 'name');
      var fQuery = el('input', 'byog-os-input'); fQuery.placeholder = 'Filename contains (optional)'; fQuery.value = (prefillQuery && prefillQuery.name) || ''; fQuery.setAttribute('data-sf-field', 'query');
      var fExt = el('input', 'byog-os-input'); fExt.placeholder = 'Extensions (e.g. txt, md, png)'; fExt.value = (prefillQuery && prefillQuery.ext) || ''; fExt.setAttribute('data-sf-field', 'ext');
      var fTag = el('input', 'byog-os-input'); fTag.placeholder = 'Tag contains (optional)'; fTag.value = (prefillQuery && prefillQuery.tag) || ''; fTag.setAttribute('data-sf-field', 'tag');
      var fColor = el('select', 'byog-os-input'); fColor.setAttribute('data-sf-field', 'color');
      Ops.COLOR_LABELS.forEach(function (c) { var o = el('option', '', c.id ? 'Label: ' + c.label : 'Any color label'); o.value = c.id; fColor.appendChild(o); });

      modal.body.appendChild(el('label', 'byog-os-props-label', 'Name')); modal.body.appendChild(fName);
      modal.body.appendChild(el('label', 'byog-os-props-label', 'Name / description contains')); modal.body.appendChild(fQuery);
      modal.body.appendChild(el('label', 'byog-os-props-label', 'Extensions')); modal.body.appendChild(fExt);
      modal.body.appendChild(el('label', 'byog-os-props-label', 'Tag')); modal.body.appendChild(fTag);
      modal.body.appendChild(el('label', 'byog-os-props-label', 'Color label')); modal.body.appendChild(fColor);

      var bCancel = button('byog-os-btn byog-os-btn--ghost', 'Cancel');
      var bSave = button('byog-os-btn', 'Save Smart Folder');
      bSave.setAttribute('data-sf-save', '1');
      modal.foot.appendChild(bCancel); modal.foot.appendChild(bSave);
      bCancel.addEventListener('click', modal.close);
      bSave.addEventListener('click', function () {
        var name = fName.value.trim();
        if (!name) { fName.focus(); return; }
        var q = {};
        if (fQuery.value.trim()) q.name = fQuery.value.trim();
        if (fExt.value.trim()) q.ext = fExt.value.trim();
        if (fTag.value.trim()) q.tag = fTag.value.trim();
        if (fColor.value) q.color = fColor.value;
        var created = Ops.saveSmartFolder({ name: name, query: q });
        modal.close();
        if (created) go('smart:' + created.id);
      });
    }

    // B11: Customize Toolbar & View Options Dialog
    function openCustomizeToolbarDialog() {
      var modal = makeModal('Customize Toolbar & View', false);
      var current = Ops.getToolbarActions();
      var chosen = {};
      current.forEach(function (id) { chosen[id] = true; });

      modal.body.appendChild(el('p', 'byog-os-props-label', 'Show toolbar actions:'));
      var list = el('div', 'byog-os-cust-grid');
      Ops.ALL_TOOLBAR_ACTIONS.forEach(function (act) {
        var row = el('label', 'byog-os-checkrow');
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!chosen[act.id];
        cb.setAttribute('data-tb-opt', act.id);
        cb.addEventListener('change', function () { if (cb.checked) chosen[act.id] = true; else delete chosen[act.id]; });
        row.appendChild(cb);
        row.appendChild(el('span', '', act.label));
        list.appendChild(row);
      });
      modal.body.appendChild(list);

      var bReset = button('byog-os-btn byog-os-btn--ghost', 'Reset defaults');
      var bCancel = button('byog-os-btn byog-os-btn--ghost', 'Cancel');
      var bSave = button('byog-os-btn', 'Save');
      modal.foot.appendChild(bReset); modal.foot.appendChild(bCancel); modal.foot.appendChild(bSave);

      bReset.addEventListener('click', function () {
        Ops.setToolbarActions(Ops.DEFAULT_TOOLBAR_ACTIONS.slice());
        applyToolbarCustomization();
        modal.close();
      });
      bCancel.addEventListener('click', modal.close);
      bSave.addEventListener('click', function () {
        var next = Ops.ALL_TOOLBAR_ACTIONS.map(function (a) { return a.id; }).filter(function (id) { return !!chosen[id]; });
        if (!next.length) next = Ops.DEFAULT_TOOLBAR_ACTIONS.slice();
        Ops.setToolbarActions(next);
        applyToolbarCustomization();
        modal.close();
      });
    }

    // B1: Customize Sidebar Dialog
    function openCustomizeSidebarDialog() {
      var modal = makeModal('Customize Sidebar', false);
      var draft = {
        places: sidebarSections.places !== false,
        favorites: sidebarSections.favorites !== false,
        recent: sidebarSections.recent !== false,
        smart: sidebarSections.smart !== false
      };
      [['places', 'Places (Home, Desktop, Documents, Trash)'], ['favorites', 'Favorites (Pinned Folders)'], ['recent', 'Recent & Frequent Folders'], ['smart', 'Smart Folders (Saved Searches)']].forEach(function (pair) {
        var row = el('label', 'byog-os-checkrow');
        var cb = el('input'); cb.type = 'checkbox'; cb.checked = draft[pair[0]];
        cb.addEventListener('change', function () { draft[pair[0]] = cb.checked; });
        row.appendChild(cb);
        row.appendChild(el('span', '', pair[1]));
        modal.body.appendChild(row);
      });
      var bCancel = button('byog-os-btn byog-os-btn--ghost', 'Cancel');
      var bSave = button('byog-os-btn', 'Save');
      modal.foot.appendChild(bCancel); modal.foot.appendChild(bSave);
      bCancel.addEventListener('click', modal.close);
      bSave.addEventListener('click', function () {
        sidebarSections = draft;
        if (OS && OS.prefs) OS.prefs.set('files.sidebarSections', draft);
        renderSidebar();
        modal.close();
      });
    }

    // ----------------------- Core File Actions (with Undo/Trash) -----------------------
    function currentDirForPane() {
      return activePane === 'secondary' && splitOpen ? splitPane.cwd : getTab().cwd;
    }

    function newFolder() {
      var dir = currentDirForPane();
      dialog(app, { title: 'New folder', value: 'New Folder', ok: 'Create' }).then(function (name) {
        if (!name) return;
        var p = norm(name, dir);
        FS.mkdir(p).then(function () {
          if (Ops) {
            Ops.history.push({
              label: 'Create folder ' + base(p),
              undo: function () { return FS.exists(p) ? FS.remove(p, true) : Promise.resolve(); },
              redo: function () { return !FS.exists(p) ? FS.mkdir(p) : Promise.resolve(); }
            });
          }
          render();
        }).catch(function (e) { alertDlg(app, 'Could not create folder', e.message); });
      });
    }

    function newFile() {
      var dir = currentDirForPane();
      dialog(app, { title: 'New text file', value: 'untitled.txt', ok: 'Create' }).then(function (name) {
        if (!name) return;
        var p = norm(name, dir);
        FS.create(p, '', 'text/plain').then(function () {
          if (Ops) {
            Ops.history.push({
              label: 'Create file ' + base(p),
              undo: function () { return FS.exists(p) ? FS.remove(p, true) : Promise.resolve(); },
              redo: function () { return !FS.exists(p) ? FS.create(p, '', 'text/plain') : Promise.resolve(); }
            });
          }
          render();
        }).catch(function (e) { alertDlg(app, 'Could not create file', e.message); });
      });
    }

    function copySelected() {
      var paths = getSelected();
      if (!paths.length || !Ops) return;
      Ops.clipboard.set('copy', paths);
    }

    function cutSelected() {
      var paths = getSelected().filter(function (p) { return p !== '/Desktop' && p !== '/'; });
      if (!paths.length || !Ops) return;
      Ops.clipboard.set('cut', paths);
    }

    function pasteInto(destDir) {
      if (!Ops || !Ops.clipboard.hasItems()) return;
      var clip = Ops.clipboard.get();
      Ops.performTransfer(FS, clip.paths, destDir, { mode: clip.mode }).then(function (res) {
        if (clip.mode === 'cut') Ops.clipboard.clear();
        render();
        if (res && res.transferred && res.transferred.length) {
          var st = paneState();
          st.selSet = {};
          res.transferred.forEach(function (t) { if (parent(t.to) === st.cwd) st.selSet[t.to] = true; });
          syncSelectionUI();
        }
      }, function (err) {
        alertDlg(app, 'Could not paste', err && err.message || String(err));
      });
    }

    function renamePath(p) {
      var n = FS.get(p);
      if (!n || n.path === '/Desktop') return;
      dialog(app, { title: 'Rename', value: base(n.path), ok: 'Rename' }).then(function (name) {
        if (!name || name === base(n.path)) return;
        var dst = norm(name, parent(n.path));
        var op = Ops ? Ops.renameWithHistory(FS, n.path, dst) : FS.move(n.path, dst);
        op.then(function () {
          selectOnly(dst);
          render();
        }).catch(function (e) { alertDlg(app, 'Could not rename', e.message); });
      });
    }

    function deletePaths(paths) {
      var tab = getTab();
      var inTrash = activePane === 'primary' && tab.virtualView === 'trash';
      var list = (paths || []).filter(function (p) { return p && p !== '/' && p !== '/Desktop' && FS.exists(p); });
      if (!list.length) return;
      var title = inTrash
        ? (list.length === 1 ? 'Permanently delete \u201c' + Ops.displayName(FS.get(list[0]), true) + '\u201d?' : 'Permanently delete ' + list.length + ' items?')
        : (list.length === 1 ? 'Move \u201c' + base(list[0]) + '\u201d to Trash?' : 'Move ' + list.length + ' items to Trash?');
      var text = inTrash
        ? 'This permanently removes the selected items and cannot be undone.'
        : 'Items moved to Trash can be restored from Trash or undone with Ctrl+Z.';
      dialog(app, { title: title, text: text, ok: 'Delete', danger: true }).then(function (ok) {
        if (!ok) return;
        var prom = inTrash
          ? FS.emptyTrash(list)
          : (Ops ? Ops.trashItems(FS, list) : FS.removeMany(list));
        prom.then(function () {
          clearSelection();
          if (Ops) Ops.clipboard.reconcile(FS);
          render();
        }).catch(function (e) { alertDlg(app, 'Could not delete', e.message); });
      });
    }

    function restoreSelectedFromTrash(all) {
      var list = all ? (FS.trashList ? FS.trashList().map(function (n) { return n.path; }) : []) : getSelected('primary');
      if (!list.length) return;
      Ops.restoreItems(FS, list).then(function () {
        clearSelection('primary');
        render();
      }, function (e) { alertDlg(app, 'Could not restore', e.message); });
    }

    function emptyAllTrash() {
      var count = FS.trashList ? FS.trashList().length : 0;
      if (!count) return;
      dialog(app, {
        title: 'Empty Trash (' + count + (count === 1 ? ' item)?' : ' items)?'),
        text: 'All items in Trash will be permanently deleted.',
        ok: 'Empty Trash',
        danger: true
      }).then(function (ok) {
        if (!ok) return;
        FS.emptyTrash().then(function () { clearSelection('primary'); render(); })
          .catch(function (e) { alertDlg(app, 'Could not empty Trash', e.message); });
      });
    }

    function openMenu(items, x, y) { api.showMenu(x, y, items, 'Files'); }
    function openItemContextMenu(n, x, y, which) {
      var selPaths = getSelected(which);
      var multi = selPaths.length > 1;
      var inTrash = FS.isTrashed(n.path);
      if (inTrash) {
        openMenu([
          { label: multi ? 'Restore ' + selPaths.length + ' items' : 'Restore', fn: function () { restoreSelectedFromTrash(false); } },
          { label: 'Properties\u2026', fn: function () { openProperties(selPaths); } },
          '-',
          { label: multi ? 'Delete permanently (' + selPaths.length + ')' : 'Delete permanently', fn: function () { deletePaths(selPaths); } }
        ], x, y);
        return;
      }
      var items = [];
      if (!multi) {
        items.push({ label: n.type === 'dir' ? 'Open folder' : 'Open', fn: function () { if (n.type === 'dir') { if (which === 'secondary') goSplit(n.path); else go(n.path); } else openNode(n); } });
        if (n.type === 'dir') {
          items.push({ label: 'Open in new tab', fn: function () { newTab(n.path); } });
          items.push({ label: 'Open in new window', fn: function () { openNewFilesWindow(n.path); } });
          var pinned = Ops && Ops.isFavorite(n.id);
          items.push({ label: pinned ? 'Unpin from Favorites' : 'Pin to Favorites', fn: function () { Ops.toggleFavorite(FS, n.path); renderSidebar(); } });
        }
        if (n.type === 'file' && H.askOpener) items.push({ label: 'Open with\u2026', fn: function () { H.askOpener(app, n).catch(function (e) { alertDlg(app, 'Something went wrong', e.message); }); } });
        items.push({ label: 'Quick Look', fn: function () { openQuickLook(n.path); } });
        if (kind(n) === 'image') items.push({ label: 'Set as wallpaper', fn: function () { if (window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.prefs) window.BYOG_OS_KERNEL.prefs.set('desktop.wallpaperMode', 'preset'); api.set('wall', 'photo'); api.set('wallPath', n.path); api.setWallImage(n.data); } });
        items.push('-');
      }
      items.push({ label: multi ? 'Copy ' + selPaths.length + ' items' : 'Copy', fn: copySelected });
      if (!selPaths.some(function (p) { return p === '/Desktop'; })) {
        items.push({ label: multi ? 'Cut ' + selPaths.length + ' items' : 'Cut', fn: cutSelected });
      }
      if (!multi && n.type === 'dir' && Ops && Ops.clipboard.hasItems()) {
        items.push({ label: 'Paste into folder', fn: function () { pasteInto(n.path); } });
      }
      if (!multi && n.path !== '/Desktop') {
        items.push({ label: 'Rename', fn: function () { renamePath(n.path); } });
      }
      if (multi || n.path !== '/Desktop') {
        items.push({ label: 'Bulk rename\u2026', fn: function () { openBulkRename(selPaths); } });
      }
      if (OS && OS.a11y && typeof OS.a11y.openTransferDialog === 'function') {
        items.push({ label: 'Move to folder\u2026', fn: function () { OS.a11y.openTransferDialog({ mode: 'move', paths: selPaths, defaultDir: parent(n.path) }); } });
        items.push({ label: 'Copy to folder\u2026', fn: function () { OS.a11y.openTransferDialog({ mode: 'copy', paths: selPaths, defaultDir: parent(n.path) }); } });
      }
      if (OS && OS.vault && !selPaths.some(function (p) { return p === '/Desktop' || p === '/' || FS.isTrashed(p); })) items.push({ label: 'Add to a vault\u2026', fn: function () { OS.registry.open('vault', { add: selPaths }); } });
      if (OS && OS.automation) {
        var extra = OS.automation.actionsFor(selPaths.map(function (p) { return FS.get(p); }));
        if (extra.length) items.push.apply(items, ['-'].concat(extra, '-'));
      }
      items.push({ label: multi ? 'Batch Properties & Tags\u2026' : 'Properties & Tags\u2026', fn: function () { openProperties(selPaths); } });
      if (!selPaths.some(function (p) { return p === '/Desktop' || p === '/'; })) {
        items.push('-');
        items.push({ label: multi ? 'Move ' + selPaths.length + ' items to Trash' : 'Move to Trash', fn: function () { deletePaths(selPaths); } });
      }
      openMenu(items, x, y);
    }

    // ----------------------- Multi-Window Spawner (B7) -----------------------
    function openNewFilesWindow(initialPath) {
      var desk = document.getElementById('byog-os-desktop') || document.querySelector('.byog-os-desktop');
      if (!desk) return null;
      var winNum = ++extraWinCounter;
      var frame = el('section', 'byog-os-win byog-os-win--app byog-os-win--files byog-os-win--files-extra');
      frame.setAttribute('role', 'region');
      frame.setAttribute('aria-label', 'Files (' + winNum + ')');
      frame.setAttribute('data-files-window', String(winNum));

      var bar = el('header', 'byog-os-titlebar');
      var titleEl = el('span', 'byog-os-title', 'Files');
      var controls = el('div', 'byog-os-winctrls');
      var bClose = button('byog-os-winbtn byog-os-winbtn--close', '\u00d7', 'Close window');
      controls.appendChild(bClose);
      bar.appendChild(titleEl);
      bar.appendChild(controls);

      var winBody = el('div', 'byog-os-winbody');
      var grip = el('div', 'byog-os-grip');
      frame.appendChild(bar);
      frame.appendChild(winBody);
      frame.appendChild(grip);

      var W = window.innerWidth || 1200, Hh = (window.innerHeight || 800) - 44;
      var geo = {
        x: Math.max(20, Math.min(W - 760, 120 + (winNum % 5) * 32)),
        y: Math.max(20, Math.min(Hh - 500, 48 + (winNum % 5) * 28)),
        w: Math.min(820, W - 40),
        h: Math.min(540, Hh - 40)
      };
      function placeExtra() {
        frame.style.left = geo.x + 'px';
        frame.style.top = geo.y + 'px';
        frame.style.width = geo.w + 'px';
        frame.style.height = geo.h + 'px';
      }
      function focusExtra() {
        var maxZ = extraWinZ;
        document.querySelectorAll('.byog-os-win').forEach(function (w) { var z = parseInt(w.style.zIndex, 10) || 0; if (z > maxZ) maxZ = z; });
        extraWinZ = Math.max(maxZ + 2, 120);
        frame.style.zIndex = String(extraWinZ);
      }
      placeExtra();
      focusExtra();

      frame.addEventListener('pointerdown', focusExtra, true);
      bar.addEventListener('pointerdown', function (e) {
        if (e.target.closest('button') || e.button > 0) return;
        e.preventDefault();
        var sx = e.clientX, sy = e.clientY, gx = geo.x, gy = geo.y;
        function mv(ev) { geo.x = gx + ev.clientX - sx; geo.y = Math.max(0, gy + ev.clientY - sy); placeExtra(); }
        function up() { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      });
      grip.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        var sx = e.clientX, sy = e.clientY, gw = geo.w, gh = geo.h;
        function mv(ev) { geo.w = Math.max(420, gw + ev.clientX - sx); geo.h = Math.max(300, gh + ev.clientY - sy); placeExtra(); }
        function up() { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
      });

      var childApp = { id: 'files-' + winNum, title: 'Files', open: true, body: winBody, frame: frame };
      bClose.addEventListener('click', function () {
        childApp.open = false;
        frame.remove();
      });

      ((app.frame && app.frame.parentNode) || desk).appendChild(frame);
      focusExtra();
      var childRoot = buildFilesInstance(childApp, api, H, { isPrimary: false, startPath: initialPath || getTab().cwd });
      return { frame: frame, root: childRoot, close: function () { childApp.open = false; frame.remove(); } };
    }

    // ----------------------- Wire Buttons & Events -----------------------
    bNewF.addEventListener('click', newFolder);
    bNew.addEventListener('click', newFile);
    bImp.addEventListener('click', function () { imp.click(); });
    bCopy.addEventListener('click', copySelected);
    bCut.addEventListener('click', cutSelected);
    bPaste.addEventListener('click', function () { pasteInto(currentDirForPane()); });
    bRen.addEventListener('click', function () { var s = getSelected(); if (s.length === 1) renamePath(s[0]); });
    bDel.addEventListener('click', function () { deletePaths(getSelected()); });
    bUndo.addEventListener('click', function () { if (Ops) Ops.history.undo().then(render); });
    bRedo.addEventListener('click', function () { if (Ops) Ops.history.redo().then(render); });
    bBulkRen.addEventListener('click', function () { openBulkRename(); });
    bDupes.addEventListener('click', function () { openDuplicates(); });
    bProps.addEventListener('click', function () { openProperties(); });
    bQuickLook.addEventListener('click', function () { var s = getSelected(); if (s.length) openQuickLook(s[0]); });
    bPreview.addEventListener('click', function () {
      previewOpen = !previewOpen;
      if (OS && OS.prefs) OS.prefs.set('files.previewPane', previewOpen);
      syncActionButtons();
      renderPreviewPane();
    });
    bSplit.addEventListener('click', function () {
      splitOpen = !splitOpen;
      if (OS && OS.prefs) OS.prefs.set('files.splitPane', splitOpen);
      if (!splitOpen) setActivePane('primary');
      render();
    });
    bNewWin.addEventListener('click', function () { openNewFilesWindow(getTab().cwd); });
    bCustomTb.addEventListener('click', openCustomizeToolbarDialog);

    bSplitUp.addEventListener('click', function () { if (splitPane.cwd !== '/') goSplit(parent(splitPane.cwd)); });
    bSplitClose.addEventListener('click', function () {
      splitOpen = false;
      if (OS && OS.prefs) OS.prefs.set('files.splitPane', false);
      setActivePane('primary');
      render();
    });

    bRestoreSel.addEventListener('click', function () { restoreSelectedFromTrash(false); });
    bRestoreAll.addEventListener('click', function () { restoreSelectedFromTrash(true); });
    bEmptyTrash.addEventListener('click', emptyAllTrash);

    bToggleHidden.addEventListener('click', function () {
      showHidden = !showHidden;
      if (OS && OS.prefs) OS.prefs.set('files.showHidden', showHidden);
      render();
    });
    bToggleExt.addEventListener('click', function () {
      showExtensions = !showExtensions;
      if (OS && OS.prefs) OS.prefs.set('files.showExtensions', showExtensions);
      render();
    });

    // The same choices are in Settings; changes made there show here at once.
    if (OS && OS.prefs) {
      OS.prefs.watch('files.showHidden', function (v) { if (v !== showHidden) { showHidden = v; render(); } });
      OS.prefs.watch('files.showExtensions', function (v) { if (v !== showExtensions) { showExtensions = v; render(); } });
      OS.prefs.watch('files.previewPane', function (v) { if (v !== previewOpen) { previewOpen = v; syncActionButtons(); renderPreviewPane(); } });
      OS.prefs.watch('files.view', function (v) { if (v !== prefs.view) { prefs.view = v; render(); } });
    }
    function setViewMode(v) {
      prefs.view = v;
      if (Ops) Ops.savePrefs(prefs);
      render();
    }
    bGrid.addEventListener('click', function () { setViewMode('grid'); });
    bList.addEventListener('click', function () { setViewMode('list'); });
    bTree.addEventListener('click', function () { setViewMode('tree'); });
    bCol.addEventListener('click', function () { setViewMode('column'); });
    bGal.addEventListener('click', function () { setViewMode('gallery'); });

    sortSel.addEventListener('change', function () {
      prefs.sortBy = sortSel.value;
      if (Ops) Ops.savePrefs(prefs);
      render();
    });
    bSortDir.addEventListener('click', function () {
      prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc';
      if (Ops) Ops.savePrefs(prefs);
      render();
    });

    bBack.addEventListener('click', function () {
      var tab = getTab();
      var prev = tab.hist && tab.hist.back(FS);
      if (prev) go(prev, { fromHistory: true });
    });
    bFwd.addEventListener('click', function () {
      var tab = getTab();
      var next = tab.hist && tab.hist.forward(FS);
      if (next) go(next, { fromHistory: true });
    });
    bUp.addEventListener('click', function () {
      var tab = getTab();
      if (!tab.virtualView && tab.cwd !== '/') go(parent(tab.cwd));
    });

    searchIn.addEventListener('input', function () {
      var tab = getTab();
      tab.searchQuery = searchIn.value.trim();
      searchClear.hidden = !searchIn.value;
      tab.selSet = {}; tab.anchorPath = null; tab.focusPath = null;
      render();
    });
    searchIn.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); exitSearch(); grid.focus(); }
    });
    searchClear.addEventListener('click', function () { exitSearch(); searchIn.focus(); });
    bExitSearch.addEventListener('click', function () { exitSearch(); grid.focus(); });
    bSaveSearch.addEventListener('click', function () {
      var tab = getTab();
      openSmartFolderDialog({ name: tab.searchQuery });
    });

    imp.addEventListener('change', function () {
      var picked = Array.from(imp.files || []); imp.value = '';
      var dir = currentDirForPane();
      window.BYOG_OS_KERNEL.security.vet(picked).then(function (files) { files.forEach(function (f) {
        if (f.size > 64 * 1024 * 1024) { alertDlg(app, 'File too big', f.name + ' is larger than 64 MB.'); return; }
        var r = new FileReader();
        r.onload = function () {
          FS.write(FS.uniqueName(dir, f.name), String(r.result || ''), f.type || 'application/octet-stream')
            .then(render)
            .catch(function (e) { alertDlg(app, 'Could not import', e.message); });
        };
        if (/^text\/|json|xml|javascript|csv/.test(f.type) || /\.(txt|md|json|csv|html|htm|css|js|xml|log)$/i.test(f.name)) r.readAsText(f);
        else r.readAsDataURL(f);
      }); });
    });

    // Drop targets for primary and split grids
    if (Ops) {
      Ops.dnd.bindDropTarget(grid, function () { var t = getTab(); return (t.searchQuery || t.virtualView) ? null : t.cwd; }, {
        getFS: function () { return FS; },
        guard: function () { var t = getTab(); return !t.searchQuery && !t.virtualView; },
        onDone: function () { render(); },
        onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
      });
      Ops.dnd.bindDropTarget(splitGrid, function () { return splitPane.cwd; }, {
        getFS: function () { return FS; },
        onDone: function () { render(); },
        onError: function (err) { alertDlg(app, 'Could not move or copy', err && err.message || String(err)); }
      });
    }

    // Empty-space click clears selection
    grid.addEventListener('click', function (e) {
      setActivePane('primary');
      if (e.target === grid) clearSelection('primary');
    });
    splitGrid.addEventListener('click', function (e) {
      setActivePane('secondary');
      if (e.target === splitGrid) clearSelection('secondary');
    });
    root.addEventListener('pointerdown', function () { activeInstance = publicApi; }, true);

    // Keyboard shortcuts inside Files
    root.addEventListener('keydown', function (e) {
      activeInstance = publicApi;
      if (root.querySelector('.byog-os-dlg')) return;
      var inInput = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA');
      var mod = e.ctrlKey || e.metaKey;
      var key = e.key;
      var tab = getTab();

      if (mod && key.toLowerCase() === 'l') { e.preventDefault(); startPathEdit(); return; }
      if (inInput) return;

      if (mod && key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); if (Ops) Ops.history.undo().then(render); return; }
      if ((mod && key.toLowerCase() === 'y') || (mod && e.shiftKey && key.toLowerCase() === 'z')) { e.preventDefault(); if (Ops) Ops.history.redo().then(render); return; }
      if (mod && key.toLowerCase() === 't') { e.preventDefault(); newTab(); return; }
      if (mod && key.toLowerCase() === 'w' && tabs.length > 1) { e.preventDefault(); closeTab(); return; }
      if (mod && key.toLowerCase() === 'h') { e.preventDefault(); bToggleHidden.click(); return; }
      if (mod && key === '\\') { e.preventDefault(); bSplit.click(); return; }
      if (mod && key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
      if (mod && key.toLowerCase() === 'c') { e.preventDefault(); copySelected(); return; }
      if (mod && key.toLowerCase() === 'x') { e.preventDefault(); cutSelected(); return; }
      if (mod && key.toLowerCase() === 'v') { e.preventDefault(); if (!tab.searchQuery && !tab.virtualView) pasteInto(currentDirForPane()); return; }

      if (key === ' ') {
        var selNow = getSelected();
        if (selNow.length) { e.preventDefault(); openQuickLook(selNow[0]); return; }
      }
      if (key === 'Escape') {
        if (getSelected().length) clearSelection();
        else if (tab.searchQuery) exitSearch();
        return;
      }
      if (key === 'F2') {
        var s2 = getSelected();
        if (s2.length === 1) { e.preventDefault(); renamePath(s2[0]); }
        return;
      }
      if (e.altKey && key === 'Enter') {
        var sp = getSelected();
        if (sp.length) { e.preventDefault(); openProperties(sp); }
        return;
      }
      if (key === 'Delete') {
        var sd = getSelected();
        if (sd.length) { e.preventDefault(); deletePaths(sd); }
        return;
      }
      if (e.altKey && key === 'ArrowLeft') { e.preventDefault(); bBack.click(); return; }
      if (e.altKey && key === 'ArrowRight') { e.preventDefault(); bFwd.click(); return; }
      if (key === 'Backspace' && !tab.searchQuery && !tab.virtualView) { e.preventDefault(); bUp.click(); return; }
      if (key === 'Enter') {
        var se = getSelected();
        if (se.length === 1) {
          var node = FS.get(se[0]);
          if (node) {
            e.preventDefault();
            if (node.type === 'dir') { if (activePane === 'secondary') goSplit(node.path); else go(node.path); }
            else openNode(node);
          }
        }
        return;
      }
      if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowUp') {
        var list = orderedPaths();
        if (!list.length) return;
        e.preventDefault();
        var st = paneState();
        var curIdx = st.focusPath ? list.indexOf(st.focusPath) : -1;
        var delta = (key === 'ArrowRight' || key === 'ArrowDown') ? 1 : -1;
        var nextIdx = curIdx < 0 ? (delta > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, curIdx + delta));
        var nextPath = list[nextIdx];
        if (e.shiftKey) selectRange(nextPath, false);
        else selectOnly(nextPath);
        var tg = activePane === 'secondary' ? splitGrid : grid;
        var elIt = tg.querySelector('.byog-os-fitem[data-path="' + nextPath.replace(/"/g, '\\"') + '"]');
        if (elIt && elIt.scrollIntoView) elIt.scrollIntoView({ block: 'nearest' });
      }
    });

    // Empty-space context menu
    grid.addEventListener('contextmenu', function (e) {
      if (e.target.closest('.byog-os-fitem')) return;
      e.preventDefault();
      var tab = getTab();
      if (tab.virtualView === 'trash') {
        openMenu([
          { label: 'Restore all', fn: function () { restoreSelectedFromTrash(true); } },
          { label: 'Empty Trash', fn: emptyAllTrash }
        ], e.clientX, e.clientY);
        return;
      }
      if (tab.virtualView) return;
      var hasClip = Ops && Ops.clipboard.hasItems() && !tab.searchQuery;
      var menuItems = [
        { label: 'New folder', fn: newFolder },
        { label: 'New text file', fn: newFile },
        { label: 'Import from device\u2026', fn: function () { imp.click(); } }
      ];
      if (hasClip) {
        menuItems.push('-');
        menuItems.push({ label: 'Paste', fn: function () { pasteInto(tab.cwd); } });
      }
      menuItems.push('-');
      menuItems.push({ label: 'Bulk rename folder items\u2026', fn: function () { openBulkRename(); } });
      menuItems.push({ label: 'Find duplicates here\u2026', fn: function () { openDuplicates(tab.cwd); } });
      menuItems.push({ label: 'Folder properties\u2026', fn: function () { openProperties([tab.cwd]); } });
      openMenu(menuItems, e.clientX, e.clientY);
    });

    // ----------------------- Public _filesApi (Preserves M2 + Adds M4) -----------------------
    var publicApi = {
      // M2 preserved API
      setView: function (v) { setViewMode(/^(grid|list|tree|column|gallery)$/.test(v) ? v : 'grid'); },
      getView: function () { return prefs.view; },
      setSort: function (by, dir) {
        if (by) prefs.sortBy = by;
        if (dir) prefs.sortDir = dir;
        if (Ops) Ops.savePrefs(prefs);
        render();
      },
      getPrefs: function () { return { view: prefs.view, sortBy: prefs.sortBy, sortDir: prefs.sortDir }; },
      go: go,
      getCwd: function () { return getTab().cwd; },
      getSelectedPaths: function () { return getSelected(); },
      // M4 additive API
      newTab: newTab,
      closeTab: closeTab,
      switchTab: switchTab,
      getTabs: function () { return tabs.map(function (t) { return { id: t.id, cwd: t.cwd, virtualView: t.virtualView, active: t.id === activeTabId }; }); },
      setSplitPane: function (on, secondaryDir) {
        splitOpen = !!on;
        if (secondaryDir) splitPane.cwd = norm(secondaryDir);
        if (OS && OS.prefs) OS.prefs.set('files.splitPane', splitOpen);
        render();
      },
      getSplitPane: function () { return { open: splitOpen, cwd: splitPane.cwd, activePane: activePane }; },
      toggleSplitPane: function () { bSplit.click(); },
      setPreviewPane: function (on) {
        previewOpen = !!on;
        if (OS && OS.prefs) OS.prefs.set('files.previewPane', previewOpen);
        syncActionButtons(); renderPreviewPane();
      },
      getPreviewPane: function () { return previewOpen; },
      openQuickLook: openQuickLook,
      openProperties: openProperties,
      openBulkRename: openBulkRename,
      openDuplicates: openDuplicates,
      openNewWindow: openNewFilesWindow,
      openTrash: function () { go('/Trash'); },
      openRecent: function () { go('/Recent'); },
      openSmartFolder: function (id) { go('smart:' + id); },
      setShowHidden: function (on) { showHidden = !!on; if (OS && OS.prefs) OS.prefs.set('files.showHidden', showHidden); render(); },
      toggleHidden: function () { bToggleHidden.click(); },
      setShowExtensions: function (on) { showExtensions = !!on; if (OS && OS.prefs) OS.prefs.set('files.showExtensions', showExtensions); render(); },
      startPathEdit: startPathEdit,
      undo: function () { return Ops ? Ops.history.undo().then(function (r) { render(); return r; }) : Promise.resolve({ ok: false }); },
      redo: function () { return Ops ? Ops.history.redo().then(function (r) { render(); return r; }) : Promise.resolve({ ok: false }); },
      getActivePane: function () { return activePane; }
    };

    root._filesApi = publicApi;
    if (isPrimary) activeInstance = publicApi;

    app.where = function () { return { tabs: tabs.map(function (t) { return t.virtualView ? { view: t.virtualView } : { path: t.cwd }; }), tab: tabs.indexOf(getTab()) }; }; // for saved workspaces
    app.onArg = function (arg) {
      if (arg && Array.isArray(arg.tabs)) FS.ready(function () { // tabs as where() gave them, in place of the ones that are open
        tabs = arg.tabs.map(function (t) { return makeTab(t.path || '/Documents', t.view || null); }); switchTab((tabs[arg.tab] || tabs[0]).id);
      });
      if (arg && arg.path) go(arg.path);
      if (arg && arg.action === 'newfolder') FS.ready(newFolder);
      if (arg && arg.action === 'trash') go('/Trash');
    };

    if (Ops) {
      Ops.clipboard.watch(function () { if (app.open) paintClipboard(); });
      Ops.history.watch(function () { if (app.open) syncActionButtons(); });
    }
    FS.watch(function () { if (app.open) render(); });
    app.onOpen = function () { FS.ready(render); }; // files may have changed while the window was closed
    FS.ready(render);
    return root;
  }

  window.__byogOSFilesUI = {
    buildFilesApp: function (app, api, helpers) {
      return buildFilesInstance(app, api, helpers, { isPrimary: true, startPath: '/Documents' });
    }
  };
})();
