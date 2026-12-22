// Pure-DOM Live SUI Forms Engine & Dynamic Dialog panel renderer.
// Zero imports, zero unsafe sinks, XSS-safe textContent only.

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function formatDistance(distance, maxRange) {
  if (typeof distance === 'number' && Number.isFinite(distance)) {
    return `${Math.round(distance * 10) / 10}m / ${Math.round(maxRange * 10) / 10}m`;
  }
  if (typeof maxRange === 'number' && Number.isFinite(maxRange) && maxRange > 0) {
    return `max ${Math.round(maxRange * 10) / 10}m`;
  }
  return '';
}

export function mountSuiFormsEnginePanel(container, runtime, opts = {}) {
  if (!container) {
    throw new TypeError('container element is required');
  }
  const doc = opts.document ?? container.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A valid document with createElement is required');
  }

  const persistentBindings = [];
  const dynamicBindings = [];
  const emitPacket = typeof opts.onSendPacket === 'function' ? opts.onSendPacket : null;
  const onSubmit = typeof opts.onSubmit === 'function' ? opts.onSubmit : null;
  const onCancel = typeof opts.onCancel === 'function' ? opts.onCancel : null;

  function bind(node, event, handler, bucket = persistentBindings) {
    if (typeof node?.addEventListener === 'function') {
      node.addEventListener(event, handler);
      bucket.push({ node, event, handler });
    }
  }

  function clearDynamicBindings() {
    for (let i = 0; i < dynamicBindings.length; i += 1) {
      const { node, event, handler } = dynamicBindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    dynamicBindings.length = 0;
  }

  function clearPersistentBindings() {
    for (let i = 0; i < persistentBindings.length; i += 1) {
      const { node, event, handler } = persistentBindings[i];
      if (typeof node?.removeEventListener === 'function') {
        node.removeEventListener(event, handler);
      }
    }
    persistentBindings.length = 0;
  }

  const root = makeEl(doc, 'div', 'parity-sui-forms-engine');
  setData(root, 'parityFeature', 'sui-forms-engine');
  root.setAttribute('data-parity-feature', 'sui-forms-engine');

  // Header
  const header = makeEl(doc, 'header', 'psfe-header');
  const titleEl = makeEl(doc, 'h2', 'psfe-title', opts.title || 'SUI Forms');
  const countBadge = makeEl(doc, 'span', 'psfe-count-badge', '0 open');
  setData(countBadge, 'role', 'page-count');
  countBadge.setAttribute('data-role', 'page-count');
  const kindBadge = makeEl(doc, 'span', 'psfe-kind-badge', 'none');
  setData(kindBadge, 'role', 'page-kind');
  kindBadge.setAttribute('data-role', 'page-kind');
  header.appendChild(titleEl);
  header.appendChild(countBadge);
  header.appendChild(kindBadge);
  root.appendChild(header);

  // Out-of-range warning banner
  const rangeBanner = makeEl(doc, 'div', 'psfe-range-banner psfe-hidden', '');
  setData(rangeBanner, 'role', 'out-of-range-banner');
  rangeBanner.setAttribute('data-role', 'out-of-range-banner');
  rangeBanner.setAttribute('role', 'alert');
  root.appendChild(rangeBanner);

  // Multi-page switcher
  const switcherNav = makeEl(doc, 'nav', 'psfe-page-switcher');
  setData(switcherNav, 'role', 'page-switcher');
  switcherNav.setAttribute('data-role', 'page-switcher');
  switcherNav.setAttribute('aria-label', 'Open SUI Pages');
  root.appendChild(switcherNav);

  // Active dialog area
  const dialogSec = makeEl(doc, 'section', 'psfe-dialog');
  setData(dialogSec, 'role', 'active-dialog');
  dialogSec.setAttribute('data-role', 'active-dialog');

  const dialogTitle = makeEl(doc, 'h3', 'psfe-dialog-title', 'No active dialog');
  setData(dialogTitle, 'role', 'dialog-title');
  const dialogPrompt = makeEl(doc, 'p', 'psfe-prompt', '');
  setData(dialogPrompt, 'role', 'dialog-prompt');

  const widgetArea = makeEl(doc, 'div', 'psfe-widget-area');
  setData(widgetArea, 'role', 'widget-area');
  widgetArea.setAttribute('data-role', 'widget-area');

  const actionBar = makeEl(doc, 'div', 'psfe-actions');
  setData(actionBar, 'role', 'actions');
  actionBar.setAttribute('data-role', 'actions');

  const statusLine = makeEl(doc, 'p', 'psfe-status', '');
  setData(statusLine, 'role', 'status');
  statusLine.setAttribute('data-role', 'status');

  dialogSec.appendChild(dialogTitle);
  dialogSec.appendChild(dialogPrompt);
  dialogSec.appendChild(widgetArea);
  dialogSec.appendChild(actionBar);
  dialogSec.appendChild(statusLine);
  root.appendChild(dialogSec);

  let currentSnapshot = null;
  let selectedListIndices = new Map(); // pageId -> index
  let destroyed = false;
  let unsubscribe = null;

  function renderSwitcher(pages, selectedPageId) {
    clearChildren(switcherNav);
    const list = (Array.isArray(pages) ? pages : []).filter(
      (p) => p && typeof p === 'object' && !Array.isArray(p),
    );
    if (list.length === 0) {
      switcherNav.appendChild(makeEl(doc, 'span', 'psfe-empty-tabs', 'No open dialogs'));
      return;
    }
    for (let i = 0; i < list.length; i += 1) {
      const page = list[i];
      const active = page.pageId === selectedPageId;
      const cls = active ? 'psfe-tab psfe-tab-active' : 'psfe-tab';
      const rangeFlag = page.rangeStatus?.outOfRange ? ' [!]' : '';
      const tabLabel = `${page.title || page.pageName} (${page.kind})${rangeFlag}`;
      const tab = makeEl(doc, 'button', cls, tabLabel);
      tab.setAttribute('type', 'button');
      tab.setAttribute('aria-pressed', active ? 'true' : 'false');
      setData(tab, 'pageId', page.pageId);
      setData(tab, 'action', 'select-page');
      bind(tab, 'click', () => {
        if (destroyed) return;
        if (typeof runtime?.selectPage === 'function') {
          runtime.selectPage(page.pageId);
        }
      }, dynamicBindings);
      switcherNav.appendChild(tab);
    }
  }

  function renderWidgets(page) {
    clearChildren(widgetArea);
    if (!page || typeof page !== 'object' || Array.isArray(page)) {
      widgetArea.appendChild(makeEl(doc, 'p', 'psfe-empty', 'Waiting for SUI page...'));
      return;
    }

    // Listbox items
    const listItems = (Array.isArray(page.listItems) ? page.listItems : []).filter(
      (it) => it && typeof it === 'object' && !Array.isArray(it),
    );
    if (listItems.length > 0) {
      const listEl = makeEl(doc, 'ul', 'psfe-list');
      setData(listEl, 'role', 'listbox');
      listEl.setAttribute('role', 'listbox');
      const activeIdx = selectedListIndices.get(page.pageId) ?? 0;

      for (let i = 0; i < listItems.length; i += 1) {
        const item = listItems[i];
        const li = makeEl(doc, 'li', 'psfe-list-item');
        const isSel = i === activeIdx;
        const btn = makeEl(doc, 'button', isSel ? 'psfe-list-row psfe-selected' : 'psfe-list-row', item.value || item.name);
        btn.setAttribute('type', 'button');
        btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
        setData(btn, 'role', 'list-option');
        setData(btn, 'index', i);
        setData(btn, 'sourcePath', item.sourcePath || 'List.lstList');
        bind(btn, 'click', () => {
          if (destroyed) return;
          selectedListIndices.set(page.pageId, i);
          const listPath = item.sourcePath || 'List.lstList';
          if (typeof runtime?.setProperty === 'function') {
            try {
              runtime.setProperty(page.pageId, `${listPath}::SelectedRow`, String(i));
            } catch (err) {
              statusLine.textContent = err instanceof Error ? err.message : 'Selection failed.';
            }
          }
          if (currentSnapshot) render(currentSnapshot);
        }, dynamicBindings);
        li.appendChild(btn);
        listEl.appendChild(li);
      }
      widgetArea.appendChild(listEl);
    }

    // Text / form input fields
    const inputFields = (Array.isArray(page.inputFields) ? page.inputFields : []).filter(
      (f) => f && typeof f === 'object' && !Array.isArray(f),
    );
    for (let i = 0; i < inputFields.length; i += 1) {
      const field = inputFields[i];
      const group = makeEl(doc, 'div', 'psfe-field');
      const label = makeEl(doc, 'label', 'psfe-field-label', field.label || field.path);
      const input = makeEl(doc, field.multiline ? 'textarea' : 'input', 'psfe-input');
      if (!field.multiline) input.setAttribute('type', 'text');
      input.setAttribute('maxlength', String(field.maxLength || 512));
      input.setAttribute('aria-label', field.label || field.path);
      setData(input, 'role', 'text-input');
      setData(input, 'widgetPath', field.path);
      input.value = field.value ?? '';

      const onInputChange = (ev) => {
        if (destroyed) return;
        const val = String(ev?.target?.value ?? input.value ?? '');
        if (typeof runtime?.setProperty === 'function') {
          try {
            runtime.setProperty(page.pageId, `${field.path}::Text`, val);
          } catch (err) {
            statusLine.textContent = err instanceof Error ? err.message : 'Invalid input.';
          }
        }
      };
      bind(input, 'input', onInputChange, dynamicBindings);
      bind(input, 'change', onInputChange, dynamicBindings);

      group.appendChild(label);
      group.appendChild(input);
      widgetArea.appendChild(group);
    }

    // Transfer / slider controls
    const transferControls = (Array.isArray(page.transferControls) ? page.transferControls : []).filter(
      (c) => c && typeof c === 'object' && !Array.isArray(c),
    );
    for (let i = 0; i < transferControls.length; i += 1) {
      const ctrl = transferControls[i];
      const group = makeEl(doc, 'div', 'psfe-transfer');
      const label = makeEl(doc, 'label', 'psfe-field-label', ctrl.label || ctrl.path);
      const readout = makeEl(doc, 'span', 'psfe-slider-readout', String(ctrl.value));
      setData(readout, 'role', 'slider-value');
      setData(readout, 'widgetPath', ctrl.path);
      const slider = makeEl(doc, 'input', 'psfe-slider');
      slider.setAttribute('type', 'range');
      slider.setAttribute('min', String(ctrl.min));
      slider.setAttribute('max', String(ctrl.max));
      slider.setAttribute('step', '1');
      slider.setAttribute('aria-label', ctrl.label || ctrl.path);
      setData(slider, 'role', 'slider-input');
      setData(slider, 'widgetPath', ctrl.path);
      slider.value = String(ctrl.value);

      const onSlider = (ev) => {
        if (destroyed) return;
        const raw = String(ev?.target?.value ?? slider.value ?? ctrl.min);
        readout.textContent = raw;
        if (typeof runtime?.setProperty === 'function') {
          try {
            runtime.setProperty(page.pageId, `${ctrl.path}::Value`, raw);
          } catch (err) {
            statusLine.textContent = err instanceof Error ? err.message : 'Invalid slider value.';
          }
        }
      };
      bind(slider, 'input', onSlider, dynamicBindings);
      bind(slider, 'change', onSlider, dynamicBindings);

      group.appendChild(label);
      group.appendChild(slider);
      group.appendChild(readout);
      widgetArea.appendChild(group);
    }

    // Color picker control
    const cp = page.colorPicker && typeof page.colorPicker === 'object' && !Array.isArray(page.colorPicker)
      ? page.colorPicker
      : null;
    if (cp) {
      const group = makeEl(doc, 'div', 'psfe-colorpicker');
      const label = makeEl(doc, 'label', 'psfe-field-label', cp.label || 'Color');
      const input = makeEl(doc, 'input', 'psfe-color-input');
      input.setAttribute('type', 'range');
      input.setAttribute('min', '0');
      input.setAttribute('max', String(cp.max ?? 255));
      input.setAttribute('aria-label', cp.label || 'Color');
      setData(input, 'role', 'color-input');
      setData(input, 'widgetPath', cp.path);
      input.value = String(cp.value ?? '0');
      const readout = makeEl(doc, 'span', 'psfe-color-readout', String(cp.value ?? '0'));
      setData(readout, 'role', 'color-value');

      const onColor = (ev) => {
        if (destroyed) return;
        const val = String(ev?.target?.value ?? input.value ?? '0');
        readout.textContent = val;
        if (typeof runtime?.setProperty === 'function') {
          try {
            runtime.setProperty(page.pageId, `${cp.path}::SelectedColor`, val);
          } catch (err) {
            statusLine.textContent = err instanceof Error ? err.message : 'Invalid color.';
          }
        }
      };
      bind(input, 'input', onColor, dynamicBindings);
      bind(input, 'change', onColor, dynamicBindings);

      group.appendChild(label);
      group.appendChild(input);
      group.appendChild(readout);
      widgetArea.appendChild(group);
    }

    // Fallback summary labels for custom/messagebox pages without specialized widgets
    if (
      listItems.length === 0 &&
      inputFields.length === 0 &&
      transferControls.length === 0 &&
      !page.colorPicker &&
      !page.prompt
    ) {
      widgetArea.appendChild(makeEl(doc, 'p', 'psfe-label', page.title || page.pageName));
    }
  }

  function renderActions(page) {
    clearChildren(actionBar);
    if (!page || typeof page !== 'object' || Array.isArray(page)) return;

    const buttons = (Array.isArray(page.buttons) ? page.buttons : []).filter(
      (b) => b && typeof b === 'object' && !Array.isArray(b),
    );
    for (let i = 0; i < buttons.length; i += 1) {
      const b = buttons[i];
      const cls = b.kind === 'ok'
        ? 'psfe-btn psfe-btn-ok'
        : b.kind === 'cancel'
          ? 'psfe-btn psfe-btn-cancel'
          : 'psfe-btn psfe-btn-custom';
      const btn = makeEl(doc, 'button', cls, b.label || b.path);
      btn.setAttribute('type', 'button');
      setData(btn, 'action', b.kind || 'custom');
      setData(btn, 'buttonPath', b.path);

      bind(btn, 'click', () => {
        if (destroyed) return;
        try {
          let packet = null;
          if (b.kind === 'cancel') {
            if (typeof runtime?.buildCancel === 'function') {
              packet = runtime.buildCancel(page.pageId);
            }
            if (packet && emitPacket) emitPacket(packet);
            if (onCancel) onCancel({ pageId: page.pageId, packet });
            statusLine.textContent = `Cancelled page #${page.pageId}`;
          } else {
            if (typeof runtime?.buildSubmit === 'function') {
              packet = runtime.buildSubmit(page.pageId, b.path);
            }
            if (packet && emitPacket) emitPacket(packet);
            if (onSubmit) onSubmit({ pageId: page.pageId, button: b.path, packet });
            statusLine.textContent = `Submitted ${b.label || b.path} for #${page.pageId}`;
          }
        } catch (err) {
          statusLine.textContent = err instanceof Error ? err.message : 'Action failed.';
        }
      }, dynamicBindings);
      actionBar.appendChild(btn);
    }

    const closeBtn = makeEl(doc, 'button', 'psfe-btn psfe-btn-close', 'Close');
    closeBtn.setAttribute('type', 'button');
    setData(closeBtn, 'action', 'close');
    bind(closeBtn, 'click', () => {
      if (destroyed) return;
      if (typeof runtime?.closePage === 'function') {
        runtime.closePage(page.pageId);
      }
    }, dynamicBindings);
    actionBar.appendChild(closeBtn);
  }

  function render(snapshot) {
    if (destroyed) return;
    currentSnapshot = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : null;
    clearDynamicBindings();

    const pages = (Array.isArray(currentSnapshot?.pages) ? currentSnapshot.pages : []).filter(
      (p) => p && typeof p === 'object' && !Array.isArray(p),
    );
    const selectedPage = currentSnapshot?.selectedPage && typeof currentSnapshot.selectedPage === 'object' && !Array.isArray(currentSnapshot.selectedPage)
      ? currentSnapshot.selectedPage
      : null;

    countBadge.textContent = `${pages.length} open`;
    kindBadge.textContent = selectedPage ? selectedPage.kind : 'none';

    if (selectedPage?.rangeStatus?.outOfRange) {
      const distInfo = formatDistance(selectedPage.rangeStatus.distance, selectedPage.rangeStatus.maxRange);
      const reason = selectedPage.rangeStatus.reason === 'object_lost'
        ? 'Object lost'
        : selectedPage.rangeStatus.reason === 'invalid_position'
          ? 'Invalid position'
          : 'Out of range';
      rangeBanner.textContent = distInfo ? `Warning: ${reason} (${distInfo})` : `Warning: ${reason}`;
      rangeBanner.className = 'psfe-range-banner psfe-visible';
      rangeBanner.setAttribute('aria-hidden', 'false');
    } else {
      rangeBanner.textContent = '';
      rangeBanner.className = 'psfe-range-banner psfe-hidden';
      rangeBanner.setAttribute('aria-hidden', 'true');
    }

    renderSwitcher(pages, currentSnapshot?.selectedPageId ?? null);

    if (selectedPage) {
      dialogTitle.textContent = selectedPage.title || selectedPage.pageName;
      dialogPrompt.textContent = selectedPage.prompt || '';
      renderWidgets(selectedPage);
      renderActions(selectedPage);
    } else {
      dialogTitle.textContent = 'No active dialog';
      dialogPrompt.textContent = '';
      renderWidgets(null);
      renderActions(null);
    }
  }

  container.appendChild(root);

  if (typeof runtime?.getSnapshot === 'function') {
    render(runtime.getSnapshot());
  } else {
    render(null);
  }

  if (typeof runtime?.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => render(snap));
  }

  function update(snapshot) {
    render(snapshot);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicBindings();
    clearPersistentBindings();
    selectedListIndices.clear();
    currentSnapshot = null;
    if (typeof root.remove === 'function') {
      root.remove();
    } else if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
