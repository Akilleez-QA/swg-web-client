// Opt-in pure-DOM mounter for Wave 9C parity feature panels (SWG Source).
//
// Zero external dependencies, zero unsafe HTML sinks, zero dynamic eval,
// zero node:* / Buffer globals. Strict textContent rendering throughout.
// Works identically in headless Node mock-DOM tests and real browsers.

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const PARITY_FEATURE_PANEL_KEYS = Object.freeze([
  'audioFx',
  'avatarCreate',
  'bazaarVendor',
  'buffCooldownHud',
  'chatTabs',
  'collectionsBadges',
  'craftingBench',
  'droidPet',
  'entertainerMedic',
  'examineTooltip',
  'expertiseBuilder',
  'groupLoot',
  'guildCityGcw',
  'harvesterFactory',
  'holocronTutorial',
  'housingStructures',
  'incubatorBeast',
  'inventoryPaperdoll',
  'jtlShipyard',
  'macrosHotbars',
  'mailBrowser',
  'minimapCanvas',
  'npcConversation',
  'optionsKeybinds',
  'projectilesEvents',
  'questTracker',
  'radialContext',
  'sessionLifecycle',
  'suiFormsEngine',
  'terrainStream',
  'ticketTravelMap',
  'waypointsPathing',
  'creatureVitalsState',
  'interiorCellsPortal',
  'missionTerminal',
  'protocolHarness',
  'supportKbBrowser',
  'worldClockRegions',
  'chroniclesNotify',
  'factionGcwBases',
  'harvesterTelemetry',
  'mahjongTcg',
  'storytellerEvents',
  'voiceChatSocial',
  'characterSyncCustomize',
  'combatDpsMeter',
  'craftingStageMods',
  'cyberneticsImplants',
  'spaceMiningSalvage',
  'zoneTransitionStartloc',
  'bountyHunterTracking',
  'mountsVehicles',
  'playerCityZoning',
  'resourceSplitterCrates',
  'smugglerSlicing',
  'spaceGroupLaunch',
  'appearanceTabWardrobe',
  'datapadPcdManager',
  'vendorMarketplaceMgmt',
]);

export const PARITY_HEADLESS_FEATURES = Object.freeze([
  'terrainStream',
]);

export const PARITY_FEATURE_PANEL_REGISTRY = Object.freeze({
  audioFx: Object.freeze({
    featureKey: 'audioFx',
    panelFile: 'parity-audio-fx.js',
    panelMount: 'mountAudioFxPanel',
  }),
  avatarCreate: Object.freeze({
    featureKey: 'avatarCreate',
    panelFile: 'parity-avatar-create.js',
    panelMount: 'mountAvatarCreatePanel',
  }),
  bazaarVendor: Object.freeze({
    featureKey: 'bazaarVendor',
    panelFile: 'parity-bazaar-vendor.js',
    panelMount: 'mountBazaarVendorPanel',
  }),
  buffCooldownHud: Object.freeze({
    featureKey: 'buffCooldownHud',
    panelFile: 'parity-buff-cooldown-hud.js',
    panelMount: 'mountBuffCooldownHudPanel',
  }),
  chatTabs: Object.freeze({
    featureKey: 'chatTabs',
    panelFile: 'parity-chat-tabs.js',
    panelMount: 'mountChatTabsPanel',
  }),
  collectionsBadges: Object.freeze({
    featureKey: 'collectionsBadges',
    panelFile: 'parity-collections-badges.js',
    panelMount: 'mountCollectionsBadgesPanel',
  }),
  craftingBench: Object.freeze({
    featureKey: 'craftingBench',
    panelFile: 'parity-crafting-bench.js',
    panelMount: 'mountCraftingBenchPanel',
  }),
  droidPet: Object.freeze({
    featureKey: 'droidPet',
    panelFile: 'parity-droid-pet.js',
    panelMount: 'mountDroidPetPanel',
  }),
  entertainerMedic: Object.freeze({
    featureKey: 'entertainerMedic',
    panelFile: 'parity-entertainer-medic.js',
    panelMount: 'mountEntertainerMedicPanel',
  }),
  examineTooltip: Object.freeze({
    featureKey: 'examineTooltip',
    panelFile: 'parity-examine-tooltip.js',
    panelMount: 'mountExamineTooltipPanel',
  }),
  expertiseBuilder: Object.freeze({
    featureKey: 'expertiseBuilder',
    panelFile: 'parity-expertise-builder.js',
    panelMount: 'mountExpertiseBuilderPanel',
  }),
  groupLoot: Object.freeze({
    featureKey: 'groupLoot',
    panelFile: 'parity-group-loot.js',
    panelMount: 'mountGroupLootPanel',
  }),
  guildCityGcw: Object.freeze({
    featureKey: 'guildCityGcw',
    panelFile: 'parity-guild-city-gcw.js',
    panelMount: 'mountGuildCityGcwPanel',
  }),
  harvesterFactory: Object.freeze({
    featureKey: 'harvesterFactory',
    panelFile: 'parity-harvester-factory.js',
    panelMount: 'mountHarvesterFactoryPanel',
  }),
  holocronTutorial: Object.freeze({
    featureKey: 'holocronTutorial',
    panelFile: 'parity-holocron-tutorial.js',
    panelMount: 'mountHolocronTutorialPanel',
  }),
  housingStructures: Object.freeze({
    featureKey: 'housingStructures',
    panelFile: 'parity-housing-structures.js',
    panelMount: 'mountHousingPanel',
  }),
  incubatorBeast: Object.freeze({
    featureKey: 'incubatorBeast',
    panelFile: 'parity-incubator-beast.js',
    panelMount: 'mountIncubatorBeastPanel',
  }),
  inventoryPaperdoll: Object.freeze({
    featureKey: 'inventoryPaperdoll',
    panelFile: 'parity-inventory-paperdoll.js',
    panelMount: 'mountInventoryPaperdollPanel',
  }),
  jtlShipyard: Object.freeze({
    featureKey: 'jtlShipyard',
    panelFile: 'parity-jtl-shipyard.js',
    panelMount: 'mountShipyardPanel',
  }),
  macrosHotbars: Object.freeze({
    featureKey: 'macrosHotbars',
    panelFile: 'parity-macros-hotbars.js',
    panelMount: 'mountMacrosHotbarsPanel',
  }),
  mailBrowser: Object.freeze({
    featureKey: 'mailBrowser',
    panelFile: 'parity-mail-browser.js',
    panelMount: 'mountMailBrowserPanel',
  }),
  minimapCanvas: Object.freeze({
    featureKey: 'minimapCanvas',
    panelFile: 'parity-minimap-canvas.js',
    panelMount: 'mountMinimapPanel',
  }),
  npcConversation: Object.freeze({
    featureKey: 'npcConversation',
    panelFile: 'parity-npc-conversation.js',
    panelMount: 'mountNpcConversationPanel',
  }),
  optionsKeybinds: Object.freeze({
    featureKey: 'optionsKeybinds',
    panelFile: 'parity-options-keybinds.js',
    panelMount: 'mountOptionsKeybindsPanel',
  }),
  projectilesEvents: Object.freeze({
    featureKey: 'projectilesEvents',
    panelFile: 'parity-projectiles-events.js',
    panelMount: 'mountProjectilesEventsPanel',
  }),
  questTracker: Object.freeze({
    featureKey: 'questTracker',
    panelFile: 'parity-quest-tracker.js',
    panelMount: 'mountQuestTrackerPanel',
  }),
  radialContext: Object.freeze({
    featureKey: 'radialContext',
    panelFile: 'parity-radial-context.js',
    panelMount: 'mountRadialContextPanel',
  }),
  sessionLifecycle: Object.freeze({
    featureKey: 'sessionLifecycle',
    panelFile: 'parity-session-lifecycle.js',
    panelMount: 'mountSessionLifecyclePanel',
  }),
  suiFormsEngine: Object.freeze({
    featureKey: 'suiFormsEngine',
    panelFile: 'parity-sui-forms-engine.js',
    panelMount: 'mountSuiFormsEnginePanel',
  }),
  terrainStream: Object.freeze({
    featureKey: 'terrainStream',
    panelFile: null,
    panelMount: null,
  }),
  ticketTravelMap: Object.freeze({
    featureKey: 'ticketTravelMap',
    panelFile: 'parity-ticket-travel-map.js',
    panelMount: 'mountTicketTravelMapPanel',
  }),
  waypointsPathing: Object.freeze({
    featureKey: 'waypointsPathing',
    panelFile: 'parity-waypoints-pathing.js',
    panelMount: 'mountWaypointsPathingPanel',
  }),
  creatureVitalsState: Object.freeze({
    featureKey: 'creatureVitalsState',
    panelFile: 'parity-creature-vitals-state.js',
    panelMount: 'mountCreatureVitalsStatePanel',
  }),
  interiorCellsPortal: Object.freeze({
    featureKey: 'interiorCellsPortal',
    panelFile: 'parity-interior-cells-portal.js',
    panelMount: 'mountInteriorCellsPortalPanel',
  }),
  missionTerminal: Object.freeze({
    featureKey: 'missionTerminal',
    panelFile: 'parity-mission-terminal.js',
    panelMount: 'mountMissionTerminalPanel',
  }),
  protocolHarness: Object.freeze({
    featureKey: 'protocolHarness',
    panelFile: 'parity-protocol-harness.js',
    panelMount: 'mountProtocolHarnessPanel',
  }),
  supportKbBrowser: Object.freeze({
    featureKey: 'supportKbBrowser',
    panelFile: 'parity-support-kb-browser.js',
    panelMount: 'mountSupportKbBrowserPanel',
  }),
  worldClockRegions: Object.freeze({
    featureKey: 'worldClockRegions',
    panelFile: 'parity-world-clock-regions.js',
    panelMount: 'mountWorldClockRegionsPanel',
  }),
  chroniclesNotify: Object.freeze({
    featureKey: 'chroniclesNotify',
    panelFile: 'parity-chronicles-notify.js',
    panelMount: 'mountChroniclesNotifyPanel',
  }),
  factionGcwBases: Object.freeze({
    featureKey: 'factionGcwBases',
    panelFile: 'parity-faction-gcw-bases.js',
    panelMount: 'mountFactionGcwBasesPanel',
  }),
  harvesterTelemetry: Object.freeze({
    featureKey: 'harvesterTelemetry',
    panelFile: 'parity-harvester-telemetry.js',
    panelMount: 'mountHarvesterTelemetryPanel',
  }),
  mahjongTcg: Object.freeze({
    featureKey: 'mahjongTcg',
    panelFile: 'parity-mahjong-tcg.js',
    panelMount: 'mountMahjongTcgPanel',
  }),
  storytellerEvents: Object.freeze({
    featureKey: 'storytellerEvents',
    panelFile: 'parity-storyteller-events.js',
    panelMount: 'mountStorytellerEventsPanel',
  }),
  voiceChatSocial: Object.freeze({
    featureKey: 'voiceChatSocial',
    panelFile: 'parity-voice-chat-social.js',
    panelMount: 'mountVoiceChatSocialPanel',
  }),
  characterSyncCustomize: Object.freeze({
    featureKey: 'characterSyncCustomize',
    panelFile: 'parity-character-sync-customize.js',
    panelMount: 'mountCharacterSyncCustomizePanel',
  }),
  combatDpsMeter: Object.freeze({
    featureKey: 'combatDpsMeter',
    panelFile: 'parity-combat-dps-meter.js',
    panelMount: 'mountCombatDpsMeterPanel',
  }),
  craftingStageMods: Object.freeze({
    featureKey: 'craftingStageMods',
    panelFile: 'parity-crafting-stage-mods.js',
    panelMount: 'mountCraftingStageModsPanel',
  }),
  cyberneticsImplants: Object.freeze({
    featureKey: 'cyberneticsImplants',
    panelFile: 'parity-cybernetics-implants.js',
    panelMount: 'mountCyberneticsImplantsPanel',
  }),
  spaceMiningSalvage: Object.freeze({
    featureKey: 'spaceMiningSalvage',
    panelFile: 'parity-space-mining-salvage.js',
    panelMount: 'mountSpaceMiningSalvagePanel',
  }),
  zoneTransitionStartloc: Object.freeze({
    featureKey: 'zoneTransitionStartloc',
    panelFile: 'parity-zone-transition-startloc.js',
    panelMount: 'mountZoneTransitionStartlocPanel',
  }),
  bountyHunterTracking: Object.freeze({
    featureKey: 'bountyHunterTracking',
    panelFile: 'parity-bounty-hunter-tracking.js',
    panelMount: 'mountBountyHunterTrackingPanel',
  }),
  mountsVehicles: Object.freeze({
    featureKey: 'mountsVehicles',
    panelFile: 'parity-mounts-vehicles.js',
    panelMount: 'mountMountsVehiclesPanel',
  }),
  playerCityZoning: Object.freeze({
    featureKey: 'playerCityZoning',
    panelFile: 'parity-player-city-zoning.js',
    panelMount: 'mountPlayerCityZoningPanel',
  }),
  resourceSplitterCrates: Object.freeze({
    featureKey: 'resourceSplitterCrates',
    panelFile: 'parity-resource-splitter-crates.js',
    panelMount: 'mountResourceSplitterCratesPanel',
  }),
  smugglerSlicing: Object.freeze({
    featureKey: 'smugglerSlicing',
    panelFile: 'parity-smuggler-slicing.js',
    panelMount: 'mountSmugglerSlicingPanel',
  }),
  spaceGroupLaunch: Object.freeze({
    featureKey: 'spaceGroupLaunch',
    panelFile: 'parity-space-group-launch.js',
    panelMount: 'mountSpaceGroupLaunchPanel',
  }),
  appearanceTabWardrobe: Object.freeze({
    featureKey: 'appearanceTabWardrobe',
    panelFile: 'parity-appearance-tab-wardrobe.js',
    panelMount: 'mountAppearanceTabWardrobePanel',
  }),
  datapadPcdManager: Object.freeze({
    featureKey: 'datapadPcdManager',
    panelFile: 'parity-datapad-pcd-manager.js',
    panelMount: 'mountDatapadPcdManagerPanel',
  }),
  vendorMarketplaceMgmt: Object.freeze({
    featureKey: 'vendorMarketplaceMgmt',
    panelFile: 'parity-vendor-marketplace-mgmt.js',
    panelMount: 'mountVendorMarketplaceMgmtPanel',
  }),
});

const PANEL_KEY_SET = new Set(PARITY_FEATURE_PANEL_KEYS);

function isAllowedKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function formatError(err) {
  if (err && typeof err.message === 'string' && err.message.length > 0) {
    return err.message;
  }
  return String(err);
}

function resolveRequestedKeys(rawFeatures) {
  if (rawFeatures === undefined || rawFeatures === null || rawFeatures === false) {
    return [];
  }
  if (Array.isArray(rawFeatures)) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < rawFeatures.length; i += 1) {
      const key = rawFeatures[i];
      if (!isAllowedKey(key)) {
        throw new RangeError(`Forbidden or invalid feature key: ${String(key)}`);
      }
      if (!PANEL_KEY_SET.has(key)) {
        throw new RangeError(`Unknown parity feature key: ${key}`);
      }
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    return out;
  }
  if (isPlainObject(rawFeatures)) {
    const out = [];
    const ownKeys = Object.getOwnPropertyNames(rawFeatures);
    for (let i = 0; i < ownKeys.length; i += 1) {
      const key = ownKeys[i];
      if (!isAllowedKey(key)) {
        throw new RangeError(`Forbidden or invalid feature key: ${String(key)}`);
      }
      if (!PANEL_KEY_SET.has(key)) {
        throw new RangeError(`Unknown parity feature key: ${key}`);
      }
      const enabled = rawFeatures[key];
      if (enabled === false || enabled === null || enabled === undefined) continue;
      out.push(key);
    }
    return out;
  }
  throw new TypeError('options.features must be an array or plain object map of feature keys');
}

function resolveMountFn(entry, injectedModules) {
  if (!entry || !entry.panelFile || !entry.panelMount) return null;
  if (!injectedModules || typeof injectedModules !== 'object') return null;

  if (Object.hasOwn(injectedModules, entry.featureKey)) {
    const candidate = injectedModules[entry.featureKey];
    if (typeof candidate === 'function') return candidate;
    if (candidate && typeof candidate === 'object') {
      if (Object.hasOwn(candidate, entry.panelMount) && typeof candidate[entry.panelMount] === 'function') {
        return candidate[entry.panelMount];
      }
      if (Object.hasOwn(candidate, 'mount') && typeof candidate.mount === 'function') {
        return candidate.mount;
      }
    }
    return null;
  }

  if (Object.hasOwn(injectedModules, entry.panelMount)) {
    const candidate = injectedModules[entry.panelMount];
    return typeof candidate === 'function' ? candidate : null;
  }

  return null;
}

function removeFromParent(el) {
  if (el && el.parentNode && typeof el.parentNode.removeChild === 'function') {
    el.parentNode.removeChild(el);
  }
}

function createTextNotice(doc, className, text) {
  const note = doc.createElement('div');
  note.className = className;
  note.textContent = text;
  return note;
}

/**
 * Synchronously mount opted-in Wave 9C parity feature panels into `container`.
 * Headless features (such as `terrainStream`) are recorded without creating a
 * panel element. All dynamic text uses `textContent` exclusively.
 *
 * @param {object} container
 * @param {object} [opts]
 * @returns {{
 *   el: object,
 *   mounted: Readonly<Record<string, object>>,
 *   headless: readonly string[],
 *   skipped: readonly string[],
 *   errors: readonly { featureKey: string, error: string }[],
 *   update: (snapshot?: object) => void,
 *   getState: () => object,
 *   destroy: () => void,
 * }}
 */
export function mountParityFeatures(container, opts = {}) {
  if (!container || typeof container.appendChild !== 'function') {
    throw new TypeError('mountParityFeatures requires a DOM container with appendChild');
  }

  const options = asObject(opts);
  const doc =
    options.document ??
    (container.ownerDocument ? container.ownerDocument : null) ??
    (typeof document !== 'undefined' ? document : null);

  if (!doc || typeof doc.createElement !== 'function') {
    throw new TypeError('mountParityFeatures requires a DOM document with createElement');
  }

  const requestedKeys = resolveRequestedKeys(options.features);
  const runtimes = asObject(options.runtimes);
  const injectedModules = asObject(options.modules);
  const panelOptionsBase = asObject(options.panelOptions);
  const onError = typeof options.onError === 'function' ? options.onError : null;

  const root = doc.createElement('div');
  root.className = 'parity-feature-mount';
  root.setAttribute('data-parity-feature-mount', 'true');

  if (typeof options.title === 'string' && options.title.length > 0) {
    const heading = doc.createElement('h2');
    heading.className = 'parity-feature-mount-title';
    heading.textContent = options.title;
    root.appendChild(heading);
  }

  const statusEl = doc.createElement('div');
  statusEl.className = 'parity-feature-mount-status';
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  root.appendChild(statusEl);

  const mountedMap = Object.create(null);
  const mountedKeys = [];
  const slots = [];
  const headless = [];
  const skipped = [];
  const errors = [];
  let destroyed = false;

  function reportError(featureKey, err, stage) {
    const message = formatError(err);
    if (onError) {
      try {
        onError({ featureKey, error: err, message, stage });
      } catch {
        // Isolate error callback failures.
      }
    }
    return message;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    const keysToDestroy = [...mountedKeys];
    mountedKeys.length = 0;
    for (let i = 0; i < keysToDestroy.length; i += 1) {
      const key = keysToDestroy[i];
      const handle = mountedMap[key];
      delete mountedMap[key];
      if (!handle || typeof handle !== 'object') continue;
      const teardown =
        typeof handle.destroy === 'function'
          ? handle.destroy
          : typeof handle.dispose === 'function'
            ? handle.dispose
            : typeof handle.unmount === 'function'
              ? handle.unmount
              : null;
      if (teardown) {
        try {
          teardown.call(handle);
        } catch (err) {
          reportError(key, err, 'destroy');
        }
      }
    }
    for (let i = 0; i < slots.length; i += 1) {
      removeFromParent(slots[i]);
    }
    removeFromParent(root);
  }

  try {
    for (let i = 0; i < requestedKeys.length; i += 1) {
      const key = requestedKeys[i];
      const entry = PARITY_FEATURE_PANEL_REGISTRY[key];

      if (!entry.panelFile || !entry.panelMount) {
        headless.push(key);
        continue;
      }

      const mountFn = resolveMountFn(entry, injectedModules);
      if (typeof mountFn !== 'function') {
        skipped.push(key);
        continue;
      }

      const slot = doc.createElement('section');
      slot.className = 'parity-feature-slot';
      slot.setAttribute('data-parity-feature-key', key);

      const runtime = Object.hasOwn(runtimes, key) ? runtimes[key] : null;
      const panelOpts = {
        ...panelOptionsBase,
        document: doc,
        featureKey: key,
      };
      if (typeof options.onPacket === 'function') panelOpts.onPacket = options.onPacket;
      if (typeof options.onSendPacket === 'function') panelOpts.onSendPacket = options.onSendPacket;
      if (typeof options.onAction === 'function') panelOpts.onAction = options.onAction;

      try {
        const handle = mountFn(slot, runtime, panelOpts);
        mountedMap[key] = handle && typeof handle === 'object' ? handle : {};
        mountedKeys.push(key);
        root.appendChild(slot);
        slots.push(slot);
      } catch (err) {
        const message = reportError(key, err, 'mount');
        errors.push({ featureKey: key, error: message });
        slot.appendChild(createTextNotice(doc, 'parity-feature-error', `${key}: ${message}`));
        root.appendChild(slot);
        slots.push(slot);
      }
    }

    statusEl.textContent = `Features: ${mountedKeys.length} mounted, ${headless.length} headless, ${skipped.length} skipped, ${errors.length} errors`;

    container.appendChild(root);
  } catch (err) {
    destroy();
    throw err;
  }

  const mounted = Object.freeze(Object.assign(Object.create(null), mountedMap));
  const headlessList = Object.freeze([...headless]);
  const skippedList = Object.freeze([...skipped]);
  const errorList = Object.freeze(errors.map((e) => Object.freeze({ ...e })));

  function update(snapshot) {
    if (destroyed) return;
    for (let i = 0; i < mountedKeys.length; i += 1) {
      if (destroyed) break;
      const key = mountedKeys[i];
      const handle = mountedMap[key];
      if (!handle || typeof handle.update !== 'function') continue;
      try {
        const featureSnap =
          snapshot &&
          typeof snapshot === 'object' &&
          snapshot.features &&
          typeof snapshot.features === 'object' &&
          Object.hasOwn(snapshot.features, key)
            ? snapshot.features[key]
            : snapshot;
        handle.update(featureSnap);
      } catch (err) {
        reportError(key, err, 'update');
      }
    }
  }

  function getState() {
    return Object.freeze({
      mounted: Object.freeze([...mountedKeys]),
      headless: headlessList,
      skipped: skippedList,
      errors: errorList,
      destroyed,
    });
  }

  return Object.freeze({
    el: root,
    mounted,
    headless: headlessList,
    skipped: skippedList,
    errors: errorList,
    update,
    getState,
    destroy,
  });
}

/**
 * Dynamically import allowlisted panel modules for opted-in features not
 * already provided in `opts.modules`, then mount them via
 * `mountParityFeatures`. Never constructs dynamic paths outside
 * `PARITY_FEATURE_PANEL_REGISTRY`.
 *
 * @param {object} container
 * @param {object} [opts]
 * @returns {Promise<ReturnType<typeof mountParityFeatures>>}
 */
export async function loadAndMountParityFeatures(container, opts = {}) {
  const options = asObject(opts);
  const signal = options.signal && typeof options.signal === 'object' ? options.signal : null;
  const requestedKeys = resolveRequestedKeys(options.features);
  const mergedModules = { ...asObject(options.modules) };
  const loader =
    typeof options.loader === 'function'
      ? options.loader
      : (entry) => import(`./${entry.panelFile}`);

  const throwIfAborted = () => {
    if (!signal || !signal.aborted) return;
    if (signal.reason !== undefined) throw signal.reason;
    const abortErr = new Error('Operation aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  };

  throwIfAborted();

  const loadErrors = [];
  const rawLoadErrors = [];
  for (let i = 0; i < requestedKeys.length; i += 1) {
    throwIfAborted();
    const key = requestedKeys[i];
    const entry = PARITY_FEATURE_PANEL_REGISTRY[key];
    if (!entry.panelFile || !entry.panelMount) continue;
    if (typeof resolveMountFn(entry, mergedModules) === 'function') continue;
    try {
      const mod = await loader(entry);
      throwIfAborted();
      if (mod && typeof mod === 'object') {
        mergedModules[key] = mod;
      }
    } catch (err) {
      if (signal && signal.aborted) throw err;
      const message = formatError(err);
      loadErrors.push(Object.freeze({ featureKey: key, error: message }));
      rawLoadErrors.push({ featureKey: key, error: err, message, stage: 'load' });
    }
  }

  throwIfAborted();

  const result = mountParityFeatures(container, {
    ...options,
    features: requestedKeys,
    modules: mergedModules,
  });

  if (rawLoadErrors.length > 0 && typeof options.onError === 'function') {
    for (let i = 0; i < rawLoadErrors.length; i += 1) {
      try {
        options.onError(rawLoadErrors[i]);
      } catch {
        // Isolate error callback failures.
      }
    }
  }

  if (loadErrors.length === 0) {
    return result;
  }

  const mergedErrors = Object.freeze([...loadErrors, ...result.errors]);
  const getState = () => Object.freeze({
    ...result.getState(),
    errors: mergedErrors,
  });

  return Object.freeze({
    ...result,
    errors: mergedErrors,
    getState,
  });
}
