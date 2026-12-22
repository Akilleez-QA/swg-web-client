// Pure-DOM Live Radial Context Menu & Object Actions panel.
// Pure ESM DOM renderer with zero external dependencies.
// Every game-provided string is rendered strictly via textContent.

function clearNode(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function setData(node, key, value) {
  if (!node.dataset) node.dataset = {};
  node.dataset[key] = String(value);
}

function makeEl(doc, tag, attrs = null, text = null) {
  const el = doc.createElement(tag);
  if (attrs) {
    const keys = Object.keys(attrs);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'className') {
        el.className = value;
      } else if (key === 'disabled') {
        el.disabled = Boolean(value);
      } else if (key === 'hidden') {
        el.hidden = Boolean(value);
      } else if (key === 'tabIndex') {
        el.tabIndex = value;
      } else if (key === 'dataset' && typeof value === 'object') {
        const dkeys = Object.keys(value);
        for (let j = 0; j < dkeys.length; j += 1) {
          setData(el, dkeys[j], value[dkeys[j]]);
        }
      } else {
        el.setAttribute(key, String(value));
      }
    }
  }
  if (text !== null && text !== undefined) {
    el.textContent = String(text);
  }
  return el;
}

function safeFocus(node) {
  if (node && typeof node.focus === 'function') {
    node.focus({ preventScroll: true });
  }
}

export function mountRadialContextPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A DOM document with createElement is required');
  }

  let destroyed = false;
  let unsubscribe = null;
  let currentSnapshot = null;
  let itemButtons = [];
  let activeFocusIdx = -1;

  const persistentListeners = [];
  const dynamicListeners = [];

  function bindPersistent(target, eventName, handler) {
    if (target && typeof target.addEventListener === 'function') {
      target.addEventListener(eventName, handler);
      persistentListeners.push([target, eventName, handler]);
    }
  }

  function bindDynamic(target, eventName, handler) {
    if (target && typeof target.addEventListener === 'function') {
      target.addEventListener(eventName, handler);
      dynamicListeners.push([target, eventName, handler]);
    }
  }

  function clearDynamicListeners() {
    while (dynamicListeners.length > 0) {
      const [target, eventName, handler] = dynamicListeners.pop();
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
  }

  const root = makeEl(doc, 'div', {
    className: 'parity-radial-context',
    dataset: { parityFeature: 'radial-context' },
    'aria-label': 'Radial Context Menu',
  });
  root.setAttribute('data-parity-feature', 'radial-context');

  const header = makeEl(doc, 'div', { className: 'prc-header' });
  const titleEl = makeEl(doc, 'h3', {
    className: 'prc-title',
    dataset: { role: 'title' },
  }, opts.title || 'Object Actions');
  const metaBadge = makeEl(doc, 'span', {
    className: 'prc-meta',
    dataset: { role: 'meta' },
  }, 'Closed');
  const dirtyBadge = makeEl(doc, 'span', {
    className: 'prc-dirty-badge',
    dataset: { role: 'dirty' },
    hidden: true,
  }, 'Stale');
  header.appendChild(titleEl);
  header.appendChild(metaBadge);
  header.appendChild(dirtyBadge);
  root.appendChild(header);

  const navBar = makeEl(doc, 'div', { className: 'prc-nav' });
  const backBtn = makeEl(doc, 'button', {
    type: 'button',
    className: 'prc-btn prc-back-btn',
    dataset: { action: 'back' },
    'aria-label': 'Back to parent menu',
    disabled: true,
  }, 'Back');
  const breadcrumb = makeEl(doc, 'span', {
    className: 'prc-breadcrumb',
    dataset: { role: 'breadcrumb' },
  }, 'Root');
  const closeBtn = makeEl(doc, 'button', {
    type: 'button',
    className: 'prc-btn prc-close-btn',
    dataset: { action: 'close' },
    'aria-label': 'Close radial menu',
  }, 'Close');
  navBar.appendChild(backBtn);
  navBar.appendChild(breadcrumb);
  navBar.appendChild(closeBtn);
  root.appendChild(navBar);

  const menuList = makeEl(doc, 'ul', {
    className: 'prc-menu-list',
    role: 'menu',
    'aria-label': 'Radial object actions',
    dataset: { role: 'menu-list' },
    tabIndex: 0,
  });
  root.appendChild(menuList);

  const statusLine = makeEl(doc, 'div', {
    className: 'prc-status',
    role: 'status',
    dataset: { role: 'status' },
  }, 'Ready');
  root.appendChild(statusLine);

  function setStatus(text) {
    statusLine.textContent = String(text ?? '');
  }

  function invokeBack() {
    if (destroyed || !runtime || typeof runtime.selectSubmenu !== 'function') return;
    const res = runtime.selectSubmenu('back');
    if (res && !res.ok && res.reason === 'atRoot' && typeof runtime.closeRadial === 'function') {
      runtime.closeRadial();
    }
  }

  function invokeClose() {
    if (destroyed || !runtime || typeof runtime.closeRadial !== 'function') return;
    runtime.closeRadial();
  }

  function invokeItem(item) {
    if (destroyed || !item || !runtime) return;
    if (item.disabled || !item.enabled) {
      setStatus(item.reason || 'Action unavailable');
      return;
    }
    if (item.hasChildren && typeof runtime.selectSubmenu === 'function') {
      runtime.selectSubmenu(item.menuId);
      return;
    }
    if (typeof runtime.triggerItem === 'function') {
      const res = runtime.triggerItem(item.menuId);
      if (res && !res.ok) {
        setStatus(res.reason || 'Action unavailable');
      } else if (res && res.label) {
        setStatus(`Triggered: ${res.label}`);
      }
    }
  }

  function moveFocus(nextIndex) {
    if (itemButtons.length === 0) return;
    const wrapped = ((nextIndex % itemButtons.length) + itemButtons.length) % itemButtons.length;
    activeFocusIdx = wrapped;
    for (let i = 0; i < itemButtons.length; i += 1) {
      itemButtons[i].tabIndex = i === wrapped ? 0 : -1;
    }
    safeFocus(itemButtons[wrapped]);
  }

  function handleKeyDown(event) {
    if (destroyed || !event) return;
    const key = event.key || event.code || '';
    const canGoBack = Boolean(currentSnapshot?.navigation?.canGoBack);

    if (key === 'Escape') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (canGoBack) invokeBack();
      else invokeClose();
      return;
    }
    if (key === 'Backspace') {
      if (canGoBack) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        invokeBack();
      }
      return;
    }

    if (itemButtons.length === 0) return;

    const currentIdx = activeFocusIdx >= 0 && activeFocusIdx < itemButtons.length
      ? activeFocusIdx
      : 0;

    if (key === 'ArrowRight' || key === 'ArrowDown') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      moveFocus(currentIdx + 1);
      return;
    }
    if (key === 'ArrowLeft' || key === 'ArrowUp') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      moveFocus(currentIdx - 1);
      return;
    }
    if (key === 'Home') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      moveFocus(0);
      return;
    }
    if (key === 'End') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      moveFocus(itemButtons.length - 1);
      return;
    }
    if (key === 'Enter' || key === ' ') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      const targetBtn = itemButtons[currentIdx];
      const menuId = Number(targetBtn?.dataset?.menuId);
      const visible = Array.isArray(currentSnapshot?.visibleItems) ? currentSnapshot.visibleItems : [];
      const item = visible.find((entry) => entry && typeof entry === 'object' && !Array.isArray(entry) && entry.menuId === menuId);
      if (item) invokeItem(item);
    }
  }

  bindPersistent(backBtn, 'click', () => invokeBack());
  bindPersistent(closeBtn, 'click', () => invokeClose());
  bindPersistent(root, 'keydown', handleKeyDown);

  function update(snapshot) {
    if (destroyed) return;
    currentSnapshot = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : null;
    clearDynamicListeners();
    clearNode(menuList);
    itemButtons = [];
    activeFocusIdx = -1;

    if (!currentSnapshot) {
      root.hidden = true;
      metaBadge.textContent = 'Closed';
      setStatus('No data');
      return;
    }

    const isOpen = Boolean(currentSnapshot.open);
    root.hidden = !isOpen;
    setData(root, 'open', isOpen ? 'true' : 'false');
    root.setAttribute('data-open', isOpen ? 'true' : 'false');

    const anchor = currentSnapshot.anchor;
    if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
      if (root.style) {
        root.style.left = `${anchor.x}px`;
        root.style.top = `${anchor.y}px`;
      }
      setData(root, 'anchorClamped', anchor.clamped ? 'true' : 'false');
      root.setAttribute('data-anchor-clamped', anchor.clamped ? 'true' : 'false');
    }

    const bySource = currentSnapshot.itemsBySource && typeof currentSnapshot.itemsBySource === 'object'
      ? currentSnapshot.itemsBySource
      : {};
    const serverCount = bySource.server ?? 0;
    const clientCount = bySource.client ?? 0;
    const targetLabel = currentSnapshot.objectId ? `#${currentSnapshot.objectId}` : 'None';
    metaBadge.textContent = isOpen
      ? `${targetLabel} (S:${serverCount} C:${clientCount})`
      : 'Closed';

    const isDirty = Boolean(currentSnapshot.dirty);
    dirtyBadge.hidden = !isDirty;
    setData(dirtyBadge, 'dirty', isDirty ? 'true' : 'false');

    const stack = Array.isArray(currentSnapshot.stack) ? currentSnapshot.stack : [];
    const canGoBack = Boolean(currentSnapshot.navigation?.canGoBack) || stack.length > 1;
    backBtn.disabled = !canGoBack;
    backBtn.hidden = !canGoBack;
    breadcrumb.textContent = stack.length > 0
      ? stack.map((entry) => String(entry?.label ?? 'Root')).join(' > ')
      : 'Root';

    const visibleItems = (Array.isArray(currentSnapshot.visibleItems) ? currentSnapshot.visibleItems : []).filter(
      (item) => item && typeof item === 'object' && !Array.isArray(item),
    );

    if (visibleItems.length === 0) {
      const emptyLi = makeEl(doc, 'li', {
        className: 'prc-empty',
        role: 'none',
      }, isOpen ? 'No actions available' : 'Menu closed');
      menuList.appendChild(emptyLi);
      if (currentSnapshot.lastTriggered?.label) {
        setStatus(`Last: ${currentSnapshot.lastTriggered.label}`);
      } else {
        setStatus(isOpen ? 'No actions' : 'Closed');
      }
      return;
    }

    const initialFocus = Number.isInteger(currentSnapshot.navigation?.focusedIndex)
      ? currentSnapshot.navigation.focusedIndex
      : 0;
    activeFocusIdx = Math.max(0, Math.min(visibleItems.length - 1, initialFocus));

    for (let i = 0; i < visibleItems.length; i += 1) {
      const item = visibleItems[i];
      const disabled = Boolean(item.disabled || !item.enabled);
      const li = makeEl(doc, 'li', {
        className: 'prc-menu-item',
        role: 'none',
        dataset: {
          menuId: item.menuId,
          angleDeg: item.angleDeg ?? 0,
        },
      });

      const btn = makeEl(doc, 'button', {
        type: 'button',
        className: disabled ? 'prc-item-btn is-disabled' : 'prc-item-btn',
        role: 'menuitem',
        disabled,
        tabIndex: i === activeFocusIdx ? 0 : -1,
        'aria-disabled': disabled ? 'true' : 'false',
        'aria-haspopup': item.hasChildren ? 'menu' : null,
        dataset: {
          menuId: item.menuId,
          menuType: item.type ?? 0,
          menuOrigin: item.origin ?? 'client',
          hasChildren: item.hasChildren ? 'true' : 'false',
        },
      });
      btn.setAttribute('data-menu-id', String(item.menuId));
      btn.setAttribute('data-menu-origin', String(item.origin ?? 'client'));

      const labelSpan = makeEl(doc, 'span', {
        className: 'prc-item-label',
        dataset: { role: 'label' },
      }, item.label ?? '');
      btn.appendChild(labelSpan);

      const originSpan = makeEl(doc, 'span', {
        className: 'prc-item-origin',
        dataset: { role: 'origin' },
      }, item.origin === 'server' ? 'S' : 'C');
      btn.appendChild(originSpan);

      if (item.hasChildren) {
        const branchSpan = makeEl(doc, 'span', {
          className: 'prc-item-branch',
          'aria-hidden': 'true',
        }, '▸');
        btn.appendChild(branchSpan);
      }

      if (disabled && item.reason) {
        const reasonSpan = makeEl(doc, 'span', {
          className: 'prc-item-reason',
          dataset: { role: 'reason' },
        }, item.reason);
        btn.appendChild(reasonSpan);
      }

      const idx = i;
      bindDynamic(btn, 'click', () => {
        activeFocusIdx = idx;
        invokeItem(item);
      });
      bindDynamic(btn, 'focus', () => {
        activeFocusIdx = idx;
        if (disabled && item.reason) setStatus(item.reason);
      });

      li.appendChild(btn);
      menuList.appendChild(li);
      itemButtons.push(btn);
    }

    setStatus(
      isDirty
        ? 'Menu outdated'
        : `${visibleItems.length} action${visibleItems.length === 1 ? '' : 's'} (seq ${currentSnapshot.sequence ?? 0})`,
    );
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;

    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }

    clearDynamicListeners();
    while (persistentListeners.length > 0) {
      const [target, eventName, handler] = persistentListeners.pop();
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }

    itemButtons = [];
    currentSnapshot = null;

    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    } else if (typeof root.remove === 'function') {
      root.remove();
    }
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }

  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe(update);
  }

  if (runtime && typeof runtime.getSnapshot === 'function') {
    update(runtime.getSnapshot());
  }

  return Object.freeze({
    el: root,
    update,
    destroy,
  });
}
