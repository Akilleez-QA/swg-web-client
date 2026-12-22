// Pure-DOM SWG Source Droid Engineer Crafting Bench & Component Slot Budgeter panel.
// Zero external dependencies, strictly textContent, zero unsafe HTML sinks.

const DROID_CHASSIS_IDS = Object.freeze(["r2","r3","r4","r5","mse6","wed","probot","droideka","medical","le_repair","binary_load_lifter"]);
const DROID_CHASSIS_CATALOG = Object.freeze({"r2":{"name":"R2 Astromech Droid"},"r3":{"name":"R3 Astromech Droid"},"r4":{"name":"R4 Astromech Droid"},"r5":{"name":"R5 Astromech Droid"},"mse6":{"name":"MSE-6 Mouse Droid"},"wed":{"name":"WED-15 Treadwell Droid"},"probot":{"name":"Viper Probe Droid"},"droideka":{"name":"Droideka Combat Droid"},"medical":{"name":"2-1B Medical Droid"},"le_repair":{"name":"LE-Series Repair Droid"},"binary_load_lifter":{"name":"CLL-8 Binary Load Lifter"}});
const DROID_COMPONENT_IDS = Object.freeze(["storage_standard","storage_expanded","merchant_barker","crafting_station_general","medical_module_triage","medical_module_surgical","combat_armor_light","combat_armor_heavy","battery_pack_standard","battery_pack_industrial","harvest_module_auto","stim_dispenser_bacta","effect_projector_holo","data_module_nav","data_module_encryption"]);
const DROID_COMPONENT_CATALOG = Object.freeze({"storage_standard":{"name":"Standard Storage Bay","slot":"storage","mass":16,"powerDraw":4,"complexity":8},"storage_expanded":{"name":"Expanded Cargo Compartment","slot":"storage","mass":28,"powerDraw":7,"complexity":13},"merchant_barker":{"name":"Merchant Barker Module","slot":"utility","mass":12,"powerDraw":11,"complexity":12},"crafting_station_general":{"name":"Crafting Station Module","slot":"utility","mass":26,"powerDraw":22,"complexity":19},"medical_module_triage":{"name":"Medical Triage Module","slot":"medical","mass":18,"powerDraw":16,"complexity":16},"medical_module_surgical":{"name":"Surgical Suite Module","slot":"medical","mass":30,"powerDraw":28,"complexity":24},"combat_armor_light":{"name":"Composite Armor Plating","slot":"combat","mass":22,"powerDraw":6,"complexity":14},"combat_armor_heavy":{"name":"Reinforced Battle Armor","slot":"combat","mass":42,"powerDraw":14,"complexity":22},"battery_pack_standard":{"name":"Standard Battery Pack","slot":"power","mass":14,"powerDraw":0,"complexity":9},"battery_pack_industrial":{"name":"Industrial Capacitor Bank","slot":"power","mass":26,"powerDraw":0,"complexity":15},"harvest_module_auto":{"name":"Auto-Harvest Module","slot":"utility","mass":20,"powerDraw":15,"complexity":15},"stim_dispenser_bacta":{"name":"Bacta Stim Dispenser","slot":"medical","mass":11,"powerDraw":9,"complexity":11},"effect_projector_holo":{"name":"Holo Effect Projector","slot":"utility","mass":8,"powerDraw":13,"complexity":10},"data_module_nav":{"name":"Nav-Computer Data Module","slot":"data","mass":9,"powerDraw":10,"complexity":12},"data_module_encryption":{"name":"Encryption Core Module","slot":"data","mass":14,"powerDraw":17,"complexity":18}});
const DROID_WORKLOAD_MULTIPLIERS = Object.freeze({"idle":0.25,"standby":0.5,"standard":1,"heavy":1.5,"combat":2});

const TABS = Object.freeze([
  Object.freeze({ id: 'chassis', label: 'Chassis & Slots' }),
  Object.freeze({ id: 'stats', label: 'Derived Stats' }),
  Object.freeze({ id: 'builds', label: 'Saved Builds' }),
]);

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

function ensureDataset(node) {
  if (!node.dataset) node.dataset = {};
  return node.dataset;
}

function setData(node, key, value) {
  const ds = ensureDataset(node);
  ds[key] = String(value);
  if (typeof node.setAttribute === 'function') {
    const attr = `data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
    node.setAttribute(attr, String(value));
  }
}

function setAttr(node, name, value) {
  if (typeof node.setAttribute === 'function') {
    node.setAttribute(name, String(value));
  }
}

function safeObj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function safeObjList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : [];
}

export function mountDroidCraftingBenchPanel(container, runtime, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const doc = options.document ?? container?.ownerDocument ?? globalThis.document;
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountDroidCraftingBenchPanel requires a valid container element');
  }
  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountDroidCraftingBenchPanel requires a valid DOM document');
  }
  if (!runtime || typeof runtime.getSnapshot !== 'function') {
    throw new TypeError('mountDroidCraftingBenchPanel requires a droid crafting bench runtime');
  }

  let destroyed = false;
  let activeTab = TABS.some((t) => t.id === options.initialTab) ? options.initialTab : 'chassis';
  let feedbackText = '';
  let feedbackKind = 'info';
  const staticListeners = [];
  const dynamicListeners = [];

  function trackStatic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      staticListeners.push({ node, event, handler });
    }
  }

  function clearDynamicListeners() {
    for (const entry of dynamicListeners) {
      entry.node.removeEventListener?.(entry.event, entry.handler);
    }
    dynamicListeners.length = 0;
  }

  function trackDynamic(node, event, handler) {
    if (node && typeof node.addEventListener === 'function') {
      node.addEventListener(event, handler);
      dynamicListeners.push({ node, event, handler });
    }
  }

  const root = makeEl(doc, 'section', 'parity-droid-crafting-bench-panel');
  setData(root, 'parityFeature', 'droid-crafting-bench');

  const header = makeEl(doc, 'header', 'pdcb-header');
  header.appendChild(makeEl(doc, 'h2', 'pdcb-title', options.title ?? 'Droid Crafting Bench'));
  const badge = makeEl(doc, 'span', 'pdcb-parity-badge', 'CREO / TANO');
  setData(badge, 'role', 'parity-tags');
  header.appendChild(badge);
  root.appendChild(header);

  const feedbackEl = makeEl(doc, 'div', 'pdcb-feedback', '');
  setData(feedbackEl, 'role', 'feedback');
  root.appendChild(feedbackEl);

  function setFeedback(text, kind = 'info') {
    feedbackText = String(text ?? '');
    feedbackKind = kind;
    feedbackEl.textContent = feedbackText;
    setData(feedbackEl, 'kind', feedbackKind);
  }

  const tablist = makeEl(doc, 'div', 'pdcb-tablist');
  setAttr(tablist, 'role', 'tablist');
  const tabButtons = new Map();

  for (const tab of TABS) {
    const btn = makeEl(doc, 'button', 'pdcb-tab', tab.label);
    setAttr(btn, 'type', 'button');
    setAttr(btn, 'role', 'tab');
    setData(btn, 'tabId', tab.id);
    trackStatic(btn, 'click', () => {
      if (destroyed) return;
      activeTab = tab.id;
      render(runtime.getSnapshot());
    });
    tabButtons.set(tab.id, btn);
    tablist.appendChild(btn);
  }
  root.appendChild(tablist);

  const panelBody = makeEl(doc, 'div', 'pdcb-tabpanel');
  setAttr(panelBody, 'role', 'tabpanel');
  root.appendChild(panelBody);

  function renderChassisTab(rawSnap) {
    const snap = safeObj(rawSnap);
    const chassis = safeObj(snap.chassis);
    const derived = safeObj(snap.derived);
    const slotUsage = safeObj(derived.slotUsage);
    const warnings = safeObjList(derived.warnings);
    const wrap = makeEl(doc, 'div', 'pdcb-section');
    setData(wrap, 'tabPanel', 'chassis');

    // Chassis selector
    const chassisBar = makeEl(doc, 'div', 'pdcb-chassis-bar');
    chassisBar.appendChild(makeEl(doc, 'h3', 'pdcb-subtitle', 'Chassis'));
    const chassisList = makeEl(doc, 'div', 'pdcb-chassis-list');
    for (const cid of DROID_CHASSIS_IDS) {
      const ch = DROID_CHASSIS_CATALOG[cid];
      const btn = makeEl(
        doc,
        'button',
        cid === chassis.id ? 'pdcb-chassis-btn is-selected' : 'pdcb-chassis-btn',
        ch.name,
      );
      setAttr(btn, 'type', 'button');
      setData(btn, 'chassisId', cid);
      setAttr(btn, 'aria-pressed', cid === chassis.id ? 'true' : 'false');
      trackDynamic(btn, 'click', () => {
        if (destroyed || typeof runtime.selectChassis !== 'function') return;
        const res = runtime.selectChassis(cid);
        if (!res.ok) {
          setFeedback(res.error, 'error');
        } else {
          setFeedback(`Selected chassis: ${ch.name}`, 'ok');
        }
        render(runtime.getSnapshot());
      });
      chassisList.appendChild(btn);
    }
    chassisBar.appendChild(chassisList);
    wrap.appendChild(chassisBar);

    // Budget summary line
    const budgetSummary = makeEl(
      doc,
      'p',
      'pdcb-summary',
      `Slots ${slotUsage.used ?? 0}/${slotUsage.max ?? 0} | Mass ${derived.totalMass ?? 0}/${derived.maxMass ?? 0} | Power ${derived.powerDraw ?? 0}/${derived.effectivePowerBudget ?? 0} | Workload ${derived.workload ?? 'idle'}`,
    );
    setData(budgetSummary, 'role', 'budget-summary');
    wrap.appendChild(budgetSummary);

    // Workload buttons
    const wlBar = makeEl(doc, 'div', 'pdcb-workload-bar');
    wlBar.appendChild(makeEl(doc, 'span', 'pdcb-label', 'Workload: '));
    for (const wl of Object.keys(DROID_WORKLOAD_MULTIPLIERS)) {
      const btn = makeEl(
        doc,
        'button',
        wl === derived.workload ? 'pdcb-wl-btn is-selected' : 'pdcb-wl-btn',
        wl,
      );
      setAttr(btn, 'type', 'button');
      setData(btn, 'workload', wl);
      trackDynamic(btn, 'click', () => {
        if (destroyed || typeof runtime.setWorkload !== 'function') return;
        const res = runtime.setWorkload(wl);
        if (!res.ok) setFeedback(res.error, 'error');
        else setFeedback(`Workload set to ${wl}`, 'ok');
        render(runtime.getSnapshot());
      });
      wlBar.appendChild(btn);
    }
    wrap.appendChild(wlBar);

    // Warnings preview
    if (warnings.length > 0) {
      const warnBox = makeEl(doc, 'ul', 'pdcb-warnings');
      setData(warnBox, 'role', 'warnings');
      for (const w of warnings) {
        const li = makeEl(doc, 'li', `pdcb-warning is-${w.severity ?? 'info'}`, w.message ?? '');
        setData(li, 'warningCode', w.code ?? '');
        warnBox.appendChild(li);
      }
      wrap.appendChild(warnBox);
    }

    // Component catalog
    wrap.appendChild(makeEl(doc, 'h3', 'pdcb-subtitle', 'Components'));
    const compList = makeEl(doc, 'ul', 'pdcb-component-list');
    const installedSet = new Set(Array.isArray(snap.installedComponentIds) ? snap.installedComponentIds : []);
    for (const compId of DROID_COMPONENT_IDS) {
      const comp = DROID_COMPONENT_CATALOG[compId];
      const installed = installedSet.has(compId);
      const li = makeEl(doc, 'li', installed ? 'pdcb-component is-installed' : 'pdcb-component');
      setData(li, 'componentId', compId);
      const info = makeEl(
        doc,
        'span',
        'pdcb-component-info',
        `${comp.name} [${comp.slot}] M:${comp.mass} P:${comp.powerDraw} C:${comp.complexity}`,
      );
      li.appendChild(info);

      const actionBtn = makeEl(
        doc,
        'button',
        installed ? 'pdcb-remove-btn' : 'pdcb-install-btn',
        installed ? 'Remove' : 'Install',
      );
      setAttr(actionBtn, 'type', 'button');
      setData(actionBtn, 'action', installed ? 'remove' : 'install');
      setData(actionBtn, 'componentId', compId);
      trackDynamic(actionBtn, 'click', () => {
        if (destroyed) return;
        const res = installed
          ? runtime.removeComponent?.(compId)
          : runtime.installComponent?.(compId);
        if (res && !res.ok) {
          setFeedback(res.error, 'error');
        } else {
          setFeedback(
            installed ? `Removed ${comp.name}` : `Installed ${comp.name}`,
            'ok',
          );
        }
        render(runtime.getSnapshot());
      });
      li.appendChild(actionBtn);
      compList.appendChild(li);
    }
    wrap.appendChild(compList);
    return wrap;
  }

  function renderStatsTab(rawSnap) {
    const snap = safeObj(rawSnap);
    const chassis = safeObj(snap.chassis);
    const parity = safeObj(snap.parity);
    const d = safeObj(snap.derived);
    const slotUsage = safeObj(d.slotUsage);
    const warnings = safeObjList(d.warnings);
    const wrap = makeEl(doc, 'div', 'pdcb-section');
    setData(wrap, 'tabPanel', 'stats');

    const rows = [
      ['Chassis', chassis.name ?? ''],
      ['Parity Tags', `${parity.creoTag ?? ''} / ${parity.tanoTag ?? ''}`],
      ['Total Mass', `${d.totalMass ?? 0} / ${d.maxMass ?? 0}`],
      ['Power Draw', `${d.powerDraw ?? 0} / ${d.effectivePowerBudget ?? 0}`],
      ['Battery Charge', `${d.batteryCharge ?? 0} / ${d.batteryCapacity ?? 0} (${d.batteryChargePct ?? 0}%)`],
      ['Battery Drain Rate', `${d.batteryDrainRate ?? 0} / hr`],
      ['Estimated Runtime', `${d.runtimeHours ?? 0} hr`],
      ['Armor Rating', `${d.armorRating ?? 0}`],
      ['Storage Capacity', `${d.storageCapacity ?? 0}`],
      ['Complexity', `${d.complexity ?? 0} (${d.complexityTier ?? ''})`],
      ['Installed Slots', `${slotUsage.used ?? 0} / ${slotUsage.max ?? 0}`],
    ];

    const list = makeEl(doc, 'dl', 'pdcb-stats-grid');
    setData(list, 'role', 'derived-stats');
    for (const [label, value] of rows) {
      const dt = makeEl(doc, 'dt', 'pdcb-stat-label', label);
      const dd = makeEl(doc, 'dd', 'pdcb-stat-value', value);
      setData(dd, 'statLabel', label);
      list.appendChild(dt);
      list.appendChild(dd);
    }
    wrap.appendChild(list);

    const warnHeader = makeEl(doc, 'h3', 'pdcb-subtitle', `Warnings (${warnings.length})`);
    wrap.appendChild(warnHeader);
    if (warnings.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'pdcb-empty', 'No budget overruns or warnings.'));
    } else {
      const ul = makeEl(doc, 'ul', 'pdcb-warnings');
      for (const w of warnings) {
        const li = makeEl(doc, 'li', `pdcb-warning is-${w.severity ?? 'info'}`, w.message ?? '');
        setData(li, 'warningCode', w.code ?? '');
        ul.appendChild(li);
      }
      wrap.appendChild(ul);
    }

    return wrap;
  }

  function renderBuildsTab(rawSnap) {
    const snap = safeObj(rawSnap);
    const savedBuilds = safeObjList(snap.savedBuilds);
    const limits = safeObj(snap.limits);
    const wrap = makeEl(doc, 'div', 'pdcb-section');
    setData(wrap, 'tabPanel', 'builds');

    const form = makeEl(doc, 'div', 'pdcb-save-form');
    const nameInput = makeEl(doc, 'input', 'pdcb-build-input');
    setAttr(nameInput, 'type', 'text');
    setAttr(nameInput, 'placeholder', 'Build preset name');
    setData(nameInput, 'role', 'build-name-input');
    form.appendChild(nameInput);

    const saveBtn = makeEl(doc, 'button', 'pdcb-save-btn', 'Save Build');
    setAttr(saveBtn, 'type', 'button');
    setData(saveBtn, 'role', 'save-build-btn');
    trackDynamic(saveBtn, 'click', () => {
      if (destroyed || typeof runtime.saveBuild !== 'function') return;
      const res = runtime.saveBuild(nameInput.value);
      if (!res.ok) {
        setFeedback(res.error, 'error');
      } else {
        setFeedback(`Saved build: ${res.build.name}`, 'ok');
        nameInput.value = '';
      }
      render(runtime.getSnapshot());
    });
    form.appendChild(saveBtn);
    wrap.appendChild(form);

    wrap.appendChild(
      makeEl(doc, 'h3', 'pdcb-subtitle', `Saved Builds (${savedBuilds.length}/${limits.maxSavedBuilds ?? 0})`),
    );

    if (savedBuilds.length === 0) {
      wrap.appendChild(makeEl(doc, 'p', 'pdcb-empty', 'No saved droid builds yet.'));
    } else {
      const list = makeEl(doc, 'ul', 'pdcb-build-list');
      setData(list, 'role', 'saved-builds-list');
      for (const build of savedBuilds) {
        const compIds = Array.isArray(build.componentIds) ? build.componentIds : [];
        const summary = safeObj(build.summary);
        const li = makeEl(doc, 'li', 'pdcb-build-item');
        setData(li, 'buildId', build.id ?? '');
        const label = makeEl(
          doc,
          'span',
          'pdcb-build-label',
          `${build.name ?? ''} — ${build.chassisName ?? ''} (${compIds.length} modules, ${summary.runtimeHours ?? 0}h)`,
        );
        li.appendChild(label);

        const delBtn = makeEl(doc, 'button', 'pdcb-delete-build-btn', 'Delete');
        setAttr(delBtn, 'type', 'button');
        setData(delBtn, 'action', 'delete-build');
        setData(delBtn, 'buildId', build.id ?? '');
        trackDynamic(delBtn, 'click', () => {
          if (destroyed || typeof runtime.deleteBuild !== 'function') return;
          const res = runtime.deleteBuild(build.id);
          if (!res.ok) setFeedback(res.error, 'error');
          else setFeedback(`Deleted build: ${build.name ?? ''}`, 'ok');
          render(runtime.getSnapshot());
        });
        li.appendChild(delBtn);
        list.appendChild(li);
      }
      wrap.appendChild(list);
    }

    return wrap;
  }

  function render(rawSnap) {
    if (destroyed) return;
    const snap = safeObj(rawSnap);
    clearDynamicListeners();
    clearNode(panelBody);

    feedbackEl.textContent = feedbackText;
    setData(feedbackEl, 'kind', feedbackKind);

    for (const tab of TABS) {
      const btn = tabButtons.get(tab.id);
      const selected = tab.id === activeTab;
      setAttr(btn, 'aria-selected', selected ? 'true' : 'false');
      btn.className = selected ? 'pdcb-tab is-active' : 'pdcb-tab';
    }

    let content;
    if (activeTab === 'stats') {
      content = renderStatsTab(snap);
    } else if (activeTab === 'builds') {
      content = renderBuildsTab(snap);
    } else {
      content = renderChassisTab(snap);
    }
    panelBody.appendChild(content);
  }

  const unsubscribe = typeof runtime.subscribe === 'function'
    ? runtime.subscribe((snap) => render(snap))
    : null;

  container.appendChild(root);
  render(runtime.getSnapshot());

  function update(snapshot) {
    if (destroyed) return;
    const next = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
      ? snapshot
      : runtime.getSnapshot();
    render(next);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearDynamicListeners();
    for (const entry of staticListeners) {
      entry.node.removeEventListener?.(entry.event, entry.handler);
    }
    staticListeners.length = 0;
    if (typeof unsubscribe === 'function') unsubscribe();
    if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
      root.parentNode.removeChild(root);
    }
  }

  return Object.freeze({ el: root, update, destroy });
}
