// Pure-DOM Live Examine Window & Tooltip inspector panel.
// Zero external dependencies, pure DOM node construction only.
// Zero unsafe HTML sinks; all game-provided strings rendered strictly via textContent.

function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function makeEl(doc, tag, attrs = null, text = null) {
  const el = doc.createElement(tag);
  if (attrs) {
    for (const key of Object.keys(attrs)) {
      const value = attrs[key];
      if (value === undefined || value === null) continue;
      if (key === 'className') {
        el.className = value;
      } else if (key === 'disabled') {
        el.disabled = Boolean(value);
      } else if (key === 'hidden') {
        el.hidden = Boolean(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        if (!el.dataset) el.dataset = {};
        for (const dk of Object.keys(value)) {
          if (value[dk] !== undefined && value[dk] !== null) {
            el.dataset[dk] = String(value[dk]);
          }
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

function makeButton(doc, label, action, objectId = null, disabled = false) {
  const dataset = { action };
  if (objectId !== null && objectId !== undefined) {
    dataset.objectId = String(objectId);
  }
  return makeEl(doc, 'button', {
    type: 'button',
    className: `parity-examine-btn parity-examine-btn-${action}`,
    dataset,
    disabled,
  }, label);
}

function formatDiffBadgeText(diffEntry) {
  if (!diffEntry) return '';
  if (diffEntry.formattedDelta) return diffEntry.formattedDelta;
  if (diffEntry.status === 'only-target') return 'NEW';
  if (diffEntry.status === 'only-base') return 'BASE';
  return '';
}

export function mountExamineTooltipPanel(container, runtime, opts = {}) {
  const doc = opts?.document ?? container?.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('A DOM document with createElement is required');
  }

  const onRequest = typeof opts?.onRequest === 'function' ? opts.onRequest : null;
  let destroyed = false;
  let unsubscribe = null;
  const staticListeners = [];
  const dynamicListeners = [];

  function bindStatic(target, eventName, handler) {
    target.addEventListener(eventName, handler);
    staticListeners.push([target, eventName, handler]);
  }

  function bindDynamic(target, eventName, handler) {
    target.addEventListener(eventName, handler);
    dynamicListeners.push([target, eventName, handler]);
  }

  function clearDynamicListeners() {
    while (dynamicListeners.length > 0) {
      const [target, eventName, handler] = dynamicListeners.pop();
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
  }

  const root = makeEl(doc, 'div', {
    className: 'parity-examine-tooltip-panel',
    role: 'region',
    'aria-label': 'Examine Windows and Tooltip',
    dataset: { parityFeature: 'examine-tooltip' },
  });

  const header = makeEl(doc, 'header', {
    className: 'parity-examine-header',
    dataset: { role: 'header' },
  });
  const titleEl = makeEl(doc, 'h3', { className: 'parity-examine-title' }, 'Examine Inspector');
  const statusEl = makeEl(doc, 'div', {
    className: 'parity-examine-status',
    role: 'status',
    dataset: { role: 'status' },
  }, 'No examine windows open');
  const clearCompareBtn = makeButton(doc, 'Clear Compare', 'clear-compare');
  clearCompareBtn.hidden = true;
  header.appendChild(titleEl);
  header.appendChild(statusEl);
  header.appendChild(clearCompareBtn);

  const cardsHost = makeEl(doc, 'div', {
    className: 'parity-examine-cards',
    dataset: { role: 'cards' },
  });

  const tooltipEl = makeEl(doc, 'div', {
    className: 'parity-examine-floating-tooltip',
    role: 'tooltip',
    hidden: true,
    dataset: { role: 'tooltip' },
  });
  tooltipEl.setAttribute('aria-hidden', 'true');

  root.appendChild(header);
  root.appendChild(cardsHost);
  root.appendChild(tooltipEl);

  function setStatus(text) {
    statusEl.textContent = String(text ?? '');
  }

  function runAction(label, fn) {
    if (destroyed || !runtime) return;
    try {
      fn();
    } catch (err) {
      const detail = err && typeof err.message === 'string' ? err.message : String(err);
      setStatus(`${label} failed: ${detail}`);
    }
  }

  bindStatic(clearCompareBtn, 'click', () => {
    runAction('Clear compare', () => runtime.setCompareTarget(null));
  });

  function renderCard(win, compareTargetId) {
    if (!win || typeof win !== 'object') return null;
    const card = makeEl(doc, 'article', {
      className: 'parity-examine-card',
      dataset: {
        role: 'window-card',
        windowId: win.id,
        pinned: win.pinned ? 'true' : 'false',
        active: win.active ? 'true' : 'false',
        compareTarget: win.isCompareTarget ? 'true' : 'false',
        dirty: win.dirty ? 'true' : 'false',
      },
    });

    const cardHead = makeEl(doc, 'div', { className: 'parity-examine-card-header' });
    const headingWrap = makeEl(doc, 'div', { className: 'parity-examine-card-titles' });
    headingWrap.appendChild(makeEl(doc, 'h4', {
      className: 'parity-examine-card-title',
      dataset: { role: 'card-title' },
    }, win.title || `Object ${win.id}`));

    const metaRow = makeEl(doc, 'div', { className: 'parity-examine-card-meta' });
    metaRow.appendChild(makeEl(doc, 'span', {
      className: 'parity-examine-object-id',
      dataset: { role: 'object-id' },
    }, `#${win.id}`));
    if (win.category) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-category',
        dataset: { role: 'category' },
      }, win.category));
    }
    if (win.pinned) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-pinned',
        dataset: { role: 'badge-pinned' },
      }, 'Pinned'));
    }
    if (win.active) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-active',
        dataset: { role: 'badge-active' },
      }, 'Active'));
    }
    if (win.isCompareTarget) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-compare',
        dataset: { role: 'badge-compare' },
      }, 'Compare Base'));
    }
    if (win.dirty) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-dirty',
        dataset: { role: 'badge-dirty' },
      }, 'Stale'));
    }
    if (win.pendingRequest) {
      metaRow.appendChild(makeEl(doc, 'span', {
        className: 'parity-examine-badge parity-examine-badge-pending',
        dataset: { role: 'badge-pending' },
      }, 'Pending'));
    }
    headingWrap.appendChild(metaRow);
    cardHead.appendChild(headingWrap);

    const actions = makeEl(doc, 'div', { className: 'parity-examine-card-actions' });
    const pinBtn = makeButton(doc, win.pinned ? 'Unpin' : 'Pin', win.pinned ? 'unpin' : 'pin', win.id);
    const compareBtn = makeButton(
      doc,
      win.isCompareTarget ? 'Comparing' : 'Compare',
      win.isCompareTarget ? 'uncompare' : 'compare',
      win.id,
    );
    const requestBtn = makeButton(doc, 'Request', 'request', win.id);
    const closeBtn = makeButton(doc, 'Close', 'close', win.id);

    bindDynamic(pinBtn, 'click', () => {
      runAction(win.pinned ? 'Unpin' : 'Pin', () => {
        if (win.pinned) runtime.unpinWindow(win.id);
        else runtime.pinWindow(win.id);
      });
    });
    bindDynamic(compareBtn, 'click', () => {
      runAction('Compare', () => {
        runtime.setCompareTarget(win.isCompareTarget ? null : win.id);
      });
    });
    bindDynamic(requestBtn, 'click', () => {
      runAction('Request', () => {
        const req = runtime.buildAttributeRequest(win.id);
        if (onRequest) onRequest(req);
      });
    });
    bindDynamic(closeBtn, 'click', () => {
      runAction('Close', () => runtime.closeWindow(win.id));
    });

    actions.appendChild(pinBtn);
    actions.appendChild(compareBtn);
    actions.appendChild(requestBtn);
    actions.appendChild(closeBtn);
    cardHead.appendChild(actions);
    card.appendChild(cardHead);

    if (win.description) {
      card.appendChild(makeEl(doc, 'p', {
        className: 'parity-examine-description',
        dataset: { role: 'description' },
      }, win.description));
    }

    const rows = (Array.isArray(win.rows) ? win.rows : []).filter((r) => r && typeof r === 'object');
    const diffByKey = win.compare && typeof win.compare === 'object' && win.compare.byKey && typeof win.compare.byKey === 'object'
      ? win.compare.byKey
      : null;
    const showDiffCol = Boolean(compareTargetId && !win.isCompareTarget && diffByKey);

    if (rows.length === 0) {
      card.appendChild(makeEl(doc, 'div', {
        className: 'parity-examine-empty',
        dataset: { role: 'empty-attrs' },
      }, 'No attributes loaded.'));
      return card;
    }

    const table = makeEl(doc, 'table', {
      className: 'parity-examine-attrs',
      dataset: { role: 'attr-table' },
    });
    const thead = makeEl(doc, 'thead');
    const headRow = makeEl(doc, 'tr');
    headRow.appendChild(makeEl(doc, 'th', { scope: 'col' }, 'Attribute'));
    headRow.appendChild(makeEl(doc, 'th', { scope: 'col' }, 'Value'));
    if (showDiffCol) {
      headRow.appendChild(makeEl(doc, 'th', { scope: 'col' }, 'Diff'));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = makeEl(doc, 'tbody');
    for (const row of rows) {
      const rawDiffEntry = diffByKey && typeof row.key === 'string' && Object.hasOwn(diffByKey, row.key)
        ? diffByKey[row.key]
        : null;
      const diffEntry = rawDiffEntry && typeof rawDiffEntry === 'object' ? rawDiffEntry : null;
      const tr = makeEl(doc, 'tr', {
        className: 'parity-examine-attr-row',
        dataset: { role: 'attr-row', attrKey: row.key },
      });
      tr.appendChild(makeEl(doc, 'td', {
        className: 'parity-examine-attr-label',
        dataset: { role: 'attr-label' },
      }, row.label || row.key));
      tr.appendChild(makeEl(doc, 'td', {
        className: 'parity-examine-attr-value',
        dataset: { role: 'attr-value' },
      }, row.value));

      if (showDiffCol) {
        const td = makeEl(doc, 'td', { className: 'parity-examine-attr-diff' });
        const badgeText = formatDiffBadgeText(diffEntry);
        if (badgeText) {
          td.appendChild(makeEl(doc, 'span', {
            className: `parity-examine-diff-badge parity-examine-diff-${diffEntry.polarity || 'neutral'}`,
            dataset: {
              role: 'diff-badge',
              deltaDirection: diffEntry.direction || 'none',
              deltaPolarity: diffEntry.polarity || 'neutral',
            },
          }, badgeText));
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    card.appendChild(table);
    return card;
  }

  function renderTooltip(tooltip) {
    clearNode(tooltipEl);
    if (!tooltip || typeof tooltip !== 'object' || !tooltip.visible) {
      tooltipEl.hidden = true;
      tooltipEl.setAttribute('aria-hidden', 'true');
      return;
    }

    tooltipEl.hidden = false;
    tooltipEl.setAttribute('aria-hidden', 'false');
    if (tooltip.anchor && typeof tooltip.anchor === 'object' && tooltipEl.style && typeof tooltipEl.style === 'object') {
      tooltipEl.style.left = `${tooltip.anchor.x}px`;
      tooltipEl.style.top = `${tooltip.anchor.y}px`;
      tooltipEl.style.maxWidth = `${tooltip.anchor.width}px`;
    }
    tooltipEl.dataset.objectId = String(tooltip.objectId ?? '');
    tooltipEl.dataset.clamped = tooltip.anchor?.clamped ? 'true' : 'false';

    tooltipEl.appendChild(makeEl(doc, 'div', {
      className: 'parity-examine-tooltip-title',
      dataset: { role: 'tooltip-title' },
    }, tooltip.title || `Object ${tooltip.objectId}`));

    if (tooltip.category) {
      tooltipEl.appendChild(makeEl(doc, 'div', {
        className: 'parity-examine-tooltip-category',
        dataset: { role: 'tooltip-category' },
      }, tooltip.category));
    }

    const lines = (Array.isArray(tooltip.lines) ? tooltip.lines : []).filter((l) => l && typeof l === 'object');
    if (lines.length > 0) {
      const list = makeEl(doc, 'ul', {
        className: 'parity-examine-tooltip-lines',
        dataset: { role: 'tooltip-lines' },
      });
      for (const line of lines) {
        const li = makeEl(doc, 'li', {
          className: 'parity-examine-tooltip-line',
          dataset: { role: 'tooltip-line', attrKey: line.key },
        });
        const text = line.formattedDelta
          ? `${line.label}: ${line.value} (${line.formattedDelta})`
          : `${line.label}: ${line.value}`;
        li.textContent = text;
        list.appendChild(li);
      }
      tooltipEl.appendChild(list);
    }

    if (tooltip.compareCounts && typeof tooltip.compareCounts === 'object') {
      const c = tooltip.compareCounts;
      tooltipEl.appendChild(makeEl(doc, 'div', {
        className: 'parity-examine-tooltip-compare',
        dataset: { role: 'tooltip-compare' },
      }, `vs #${tooltip.compareTargetId}: +${c.better} / -${c.worse}`));
    }
  }

  function update(snapshot) {
    if (destroyed || !snapshot || typeof snapshot !== 'object') return;
    clearDynamicListeners();
    clearNode(cardsHost);

    const windows = (Array.isArray(snapshot.windows) ? snapshot.windows : []).filter((w) => w && typeof w === 'object');
    const pinnedCount = Number.isFinite(snapshot.stats?.pinnedCount) ? snapshot.stats.pinnedCount : 0;
    const maxPinned = Number.isFinite(snapshot.maxPinned) ? snapshot.maxPinned : 6;
    const compareTargetId = snapshot.compareTargetId ?? null;

    clearCompareBtn.hidden = !compareTargetId;
    if (windows.length === 0) {
      setStatus(`No examine windows open (0/${maxPinned} pinned)`);
      cardsHost.appendChild(makeEl(doc, 'div', {
        className: 'parity-examine-placeholder',
        dataset: { role: 'empty-windows' },
      }, 'Select an item to examine its attributes.'));
    } else {
      const compareText = compareTargetId ? ` · comparing vs #${compareTargetId}` : '';
      setStatus(`${windows.length} window${windows.length === 1 ? '' : 's'} · ${pinnedCount}/${maxPinned} pinned${compareText}`);
      for (const win of windows) {
        cardsHost.appendChild(renderCard(win, compareTargetId));
      }
    }

    renderTooltip(snapshot.tooltip);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (typeof unsubscribe === 'function') {
      unsubscribe();
      unsubscribe = null;
    }
    clearDynamicListeners();
    while (staticListeners.length > 0) {
      const [target, eventName, handler] = staticListeners.pop();
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener(eventName, handler);
      }
    }
    if (container && root.parentNode === container && typeof container.removeChild === 'function') {
      container.removeChild(root);
    }
  }

  if (container && typeof container.appendChild === 'function') {
    container.appendChild(root);
  }
  if (runtime && typeof runtime.subscribe === 'function') {
    unsubscribe = runtime.subscribe((snap) => update(snap));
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
