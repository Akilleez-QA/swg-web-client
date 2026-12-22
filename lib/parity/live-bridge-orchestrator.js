// Zero-DOM orchestrator wiring ParityWorldSession and all 8 live parity tier
// runtimes (worldEnv, hud, interaction, combat, character, economy, galaxy, space)
// plus opt-in Wave 9C feature runtimes behind a single fault-isolated
// packet/message/tick/action/snapshot/subscriber API.
//
// Zero external dependencies, zero DOM/window globals, ESM-safe.

import { ParityWorldSession } from './world-bridge.js';
import { createWorldEnvRuntime } from './live-world-env.js';
import { createHudRuntime } from './live-hud.js';
import { createInteractionRuntime } from './live-interaction.js';
import { createCombatRuntime } from './live-combat.js';
import { createCharacterRuntime } from './live-character.js';
import { createEconomyRuntime } from './live-economy.js';
import { createGalaxyRuntime } from './live-galaxy.js';
import { createSpaceRuntime } from './live-space.js';
let createAudioFxRuntime = null;
try {
  ({ createAudioFxRuntime } = await import('./live-audio-fx.js'));
} catch {
  createAudioFxRuntime = null;
}
import { createAvatarCreateRuntime } from './live-avatar-create.js';
import { createBazaarVendorRuntime } from './live-bazaar-vendor.js';
import { createBuffCooldownHudRuntime } from './live-buff-cooldown-hud.js';
import { createChatTabsRuntime } from './live-chat-tabs.js';
import { createCollectionsBadgesRuntime } from './live-collections-badges.js';
import { createCraftingBenchRuntime } from './live-crafting-bench.js';
import { createDroidPetRuntime } from './live-droid-pet.js';
import { createEntertainerMedicRuntime } from './live-entertainer-medic.js';
import { createExamineTooltipRuntime } from './live-examine-tooltip.js';
import { createExpertiseBuilderRuntime } from './live-expertise-builder.js';
import { createGroupLootRuntime } from './live-group-loot.js';
import { createGuildCityGcwRuntime } from './live-guild-city-gcw.js';
import { createHarvesterFactoryRuntime } from './live-harvester-factory.js';
import { createHolocronTutorialRuntime } from './live-holocron-tutorial.js';
import { createHousingRuntime } from './live-housing-structures.js';
import { createIncubatorBeastRuntime } from './live-incubator-beast.js';
import { createInventoryPaperdollRuntime } from './live-inventory-paperdoll.js';
import { createShipyardRuntime } from './live-jtl-shipyard.js';
import { createMacrosHotbarsRuntime } from './live-macros-hotbars.js';
import { createMailBrowserRuntime } from './live-mail-browser.js';
import { createMinimapRuntime } from './live-minimap-canvas.js';
import { createNpcConversationRuntime } from './live-npc-conversation.js';
import { createOptionsKeybindsRuntime } from './live-options-keybinds.js';
import { createProjectilesEventsRuntime } from './live-projectiles-events.js';
import { createQuestTrackerRuntime } from './live-quest-tracker.js';
import { createRadialContextRuntime } from './live-radial-context.js';
import { createSessionLifecycleRuntime } from './live-session-lifecycle.js';
import { createSuiFormsEngineRuntime } from './live-sui-forms-engine.js';
import { createTerrainStreamRuntime } from './live-terrain-stream.js';
import { createTicketTravelMapRuntime } from './live-ticket-travel-map.js';
import { createWaypointsPathingRuntime } from './live-waypoints-pathing.js';
import { createCreatureVitalsStateRuntime } from './live-creature-vitals-state.js';
import { createInteriorCellsPortalRuntime } from './live-interior-cells-portal.js';
import { createMissionTerminalRuntime } from './live-mission-terminal.js';
import { createProtocolHarnessRuntime } from './live-protocol-harness.js';
import { createSupportKbBrowserRuntime } from './live-support-kb-browser.js';
import { createWorldClockRegionsRuntime } from './live-world-clock-regions.js';
import { createChroniclesNotifyRuntime } from './live-chronicles-notify.js';
import { createFactionGcwBasesRuntime } from './live-faction-gcw-bases.js';
import { createHarvesterTelemetryRuntime } from './live-harvester-telemetry.js';
import { createMahjongTcgRuntime } from './live-mahjong-tcg.js';
import { createStorytellerEventsRuntime } from './live-storyteller-events.js';
import { createVoiceChatSocialRuntime } from './live-voice-chat-social.js';
import { createCharacterSyncCustomizeRuntime } from './live-character-sync-customize.js';
import { createCombatDpsMeterRuntime } from './live-combat-dps-meter.js';
import { createCraftingStageModsRuntime } from './live-crafting-stage-mods.js';
import { createCyberneticsImplantsRuntime } from './live-cybernetics-implants.js';
import { createSpaceMiningSalvageRuntime } from './live-space-mining-salvage.js';
import { createZoneTransitionStartlocRuntime } from './live-zone-transition-startloc.js';
import { createBountyHunterTrackingRuntime } from './live-bounty-hunter-tracking.js';
import { createMountsVehiclesRuntime } from './live-mounts-vehicles.js';
import { createPlayerCityZoningRuntime } from './live-player-city-zoning.js';
import { createResourceSplitterCratesRuntime } from './live-resource-splitter-crates.js';
import { createSmugglerSlicingRuntime } from './live-smuggler-slicing.js';
import { createSpaceGroupLaunchRuntime } from './live-space-group-launch.js';
import { createAppearanceTabWardrobeRuntime } from './live-appearance-tab-wardrobe.js';
import { createDatapadPcdManagerRuntime } from './live-datapad-pcd-manager.js';
import { createVendorMarketplaceMgmtRuntime } from './live-vendor-marketplace-mgmt.js';

export const PARITY_RUNTIME_KEYS = Object.freeze([
  'worldEnv',
  'hud',
  'interaction',
  'combat',
  'character',
  'economy',
  'galaxy',
  'space',
]);

export const PARITY_FEATURE_KEYS_COMMITTED = Object.freeze([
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
]);

export const PARITY_FEATURE_KEYS_STAGED = Object.freeze([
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

export const PARITY_FEATURE_KEYS = Object.freeze([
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

export const PARITY_FEATURE_REGISTRY = Object.freeze({
  audioFx: Object.freeze({
    featureKey: 'audioFx',
    file: 'live-audio-fx.js',
    factory: 'createAudioFxRuntime',
    panelFile: 'parity-audio-fx.js',
    panelMount: 'mountAudioFxPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  avatarCreate: Object.freeze({
    featureKey: 'avatarCreate',
    file: 'live-avatar-create.js',
    factory: 'createAvatarCreateRuntime',
    panelFile: 'parity-avatar-create.js',
    panelMount: 'mountAvatarCreatePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  bazaarVendor: Object.freeze({
    featureKey: 'bazaarVendor',
    file: 'live-bazaar-vendor.js',
    factory: 'createBazaarVendorRuntime',
    panelFile: 'parity-bazaar-vendor.js',
    panelMount: 'mountBazaarVendorPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  buffCooldownHud: Object.freeze({
    featureKey: 'buffCooldownHud',
    file: 'live-buff-cooldown-hud.js',
    factory: 'createBuffCooldownHudRuntime',
    panelFile: 'parity-buff-cooldown-hud.js',
    panelMount: 'mountBuffCooldownHudPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  chatTabs: Object.freeze({
    featureKey: 'chatTabs',
    file: 'live-chat-tabs.js',
    factory: 'createChatTabsRuntime',
    panelFile: 'parity-chat-tabs.js',
    panelMount: 'mountChatTabsPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  collectionsBadges: Object.freeze({
    featureKey: 'collectionsBadges',
    file: 'live-collections-badges.js',
    factory: 'createCollectionsBadgesRuntime',
    panelFile: 'parity-collections-badges.js',
    panelMount: 'mountCollectionsBadgesPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  craftingBench: Object.freeze({
    featureKey: 'craftingBench',
    file: 'live-crafting-bench.js',
    factory: 'createCraftingBenchRuntime',
    panelFile: 'parity-crafting-bench.js',
    panelMount: 'mountCraftingBenchPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  droidPet: Object.freeze({
    featureKey: 'droidPet',
    file: 'live-droid-pet.js',
    factory: 'createDroidPetRuntime',
    panelFile: 'parity-droid-pet.js',
    panelMount: 'mountDroidPetPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  entertainerMedic: Object.freeze({
    featureKey: 'entertainerMedic',
    file: 'live-entertainer-medic.js',
    factory: 'createEntertainerMedicRuntime',
    panelFile: 'parity-entertainer-medic.js',
    panelMount: 'mountEntertainerMedicPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  examineTooltip: Object.freeze({
    featureKey: 'examineTooltip',
    file: 'live-examine-tooltip.js',
    factory: 'createExamineTooltipRuntime',
    panelFile: 'parity-examine-tooltip.js',
    panelMount: 'mountExamineTooltipPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  expertiseBuilder: Object.freeze({
    featureKey: 'expertiseBuilder',
    file: 'live-expertise-builder.js',
    factory: 'createExpertiseBuilderRuntime',
    panelFile: 'parity-expertise-builder.js',
    panelMount: 'mountExpertiseBuilderPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  groupLoot: Object.freeze({
    featureKey: 'groupLoot',
    file: 'live-group-loot.js',
    factory: 'createGroupLootRuntime',
    panelFile: 'parity-group-loot.js',
    panelMount: 'mountGroupLootPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  guildCityGcw: Object.freeze({
    featureKey: 'guildCityGcw',
    file: 'live-guild-city-gcw.js',
    factory: 'createGuildCityGcwRuntime',
    panelFile: 'parity-guild-city-gcw.js',
    panelMount: 'mountGuildCityGcwPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  harvesterFactory: Object.freeze({
    featureKey: 'harvesterFactory',
    file: 'live-harvester-factory.js',
    factory: 'createHarvesterFactoryRuntime',
    panelFile: 'parity-harvester-factory.js',
    panelMount: 'mountHarvesterFactoryPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  holocronTutorial: Object.freeze({
    featureKey: 'holocronTutorial',
    file: 'live-holocron-tutorial.js',
    factory: 'createHolocronTutorialRuntime',
    panelFile: 'parity-holocron-tutorial.js',
    panelMount: 'mountHolocronTutorialPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  housingStructures: Object.freeze({
    featureKey: 'housingStructures',
    file: 'live-housing-structures.js',
    factory: 'createHousingRuntime',
    panelFile: 'parity-housing-structures.js',
    panelMount: 'mountHousingPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  incubatorBeast: Object.freeze({
    featureKey: 'incubatorBeast',
    file: 'live-incubator-beast.js',
    factory: 'createIncubatorBeastRuntime',
    panelFile: 'parity-incubator-beast.js',
    panelMount: 'mountIncubatorBeastPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  inventoryPaperdoll: Object.freeze({
    featureKey: 'inventoryPaperdoll',
    file: 'live-inventory-paperdoll.js',
    factory: 'createInventoryPaperdollRuntime',
    panelFile: 'parity-inventory-paperdoll.js',
    panelMount: 'mountInventoryPaperdollPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  jtlShipyard: Object.freeze({
    featureKey: 'jtlShipyard',
    file: 'live-jtl-shipyard.js',
    factory: 'createShipyardRuntime',
    panelFile: 'parity-jtl-shipyard.js',
    panelMount: 'mountShipyardPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  macrosHotbars: Object.freeze({
    featureKey: 'macrosHotbars',
    file: 'live-macros-hotbars.js',
    factory: 'createMacrosHotbarsRuntime',
    panelFile: 'parity-macros-hotbars.js',
    panelMount: 'mountMacrosHotbarsPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  mailBrowser: Object.freeze({
    featureKey: 'mailBrowser',
    file: 'live-mail-browser.js',
    factory: 'createMailBrowserRuntime',
    panelFile: 'parity-mail-browser.js',
    panelMount: 'mountMailBrowserPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  minimapCanvas: Object.freeze({
    featureKey: 'minimapCanvas',
    file: 'live-minimap-canvas.js',
    factory: 'createMinimapRuntime',
    panelFile: 'parity-minimap-canvas.js',
    panelMount: 'mountMinimapPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  npcConversation: Object.freeze({
    featureKey: 'npcConversation',
    file: 'live-npc-conversation.js',
    factory: 'createNpcConversationRuntime',
    panelFile: 'parity-npc-conversation.js',
    panelMount: 'mountNpcConversationPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  optionsKeybinds: Object.freeze({
    featureKey: 'optionsKeybinds',
    file: 'live-options-keybinds.js',
    factory: 'createOptionsKeybindsRuntime',
    panelFile: 'parity-options-keybinds.js',
    panelMount: 'mountOptionsKeybindsPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  projectilesEvents: Object.freeze({
    featureKey: 'projectilesEvents',
    file: 'live-projectiles-events.js',
    factory: 'createProjectilesEventsRuntime',
    panelFile: 'parity-projectiles-events.js',
    panelMount: 'mountProjectilesEventsPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  questTracker: Object.freeze({
    featureKey: 'questTracker',
    file: 'live-quest-tracker.js',
    factory: 'createQuestTrackerRuntime',
    panelFile: 'parity-quest-tracker.js',
    panelMount: 'mountQuestTrackerPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  radialContext: Object.freeze({
    featureKey: 'radialContext',
    file: 'live-radial-context.js',
    factory: 'createRadialContextRuntime',
    panelFile: 'parity-radial-context.js',
    panelMount: 'mountRadialContextPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  sessionLifecycle: Object.freeze({
    featureKey: 'sessionLifecycle',
    file: 'live-session-lifecycle.js',
    factory: 'createSessionLifecycleRuntime',
    panelFile: 'parity-session-lifecycle.js',
    panelMount: 'mountSessionLifecyclePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  suiFormsEngine: Object.freeze({
    featureKey: 'suiFormsEngine',
    file: 'live-sui-forms-engine.js',
    factory: 'createSuiFormsEngineRuntime',
    panelFile: 'parity-sui-forms-engine.js',
    panelMount: 'mountSuiFormsEnginePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  terrainStream: Object.freeze({
    featureKey: 'terrainStream',
    file: 'live-terrain-stream.js',
    factory: 'createTerrainStreamRuntime',
    panelFile: null,
    panelMount: null,
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  ticketTravelMap: Object.freeze({
    featureKey: 'ticketTravelMap',
    file: 'live-ticket-travel-map.js',
    factory: 'createTicketTravelMapRuntime',
    panelFile: 'parity-ticket-travel-map.js',
    panelMount: 'mountTicketTravelMapPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  waypointsPathing: Object.freeze({
    featureKey: 'waypointsPathing',
    file: 'live-waypoints-pathing.js',
    factory: 'createWaypointsPathingRuntime',
    panelFile: 'parity-waypoints-pathing.js',
    panelMount: 'mountWaypointsPathingPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  creatureVitalsState: Object.freeze({
    featureKey: 'creatureVitalsState',
    file: 'live-creature-vitals-state.js',
    factory: 'createCreatureVitalsStateRuntime',
    panelFile: 'parity-creature-vitals-state.js',
    panelMount: 'mountCreatureVitalsStatePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  interiorCellsPortal: Object.freeze({
    featureKey: 'interiorCellsPortal',
    file: 'live-interior-cells-portal.js',
    factory: 'createInteriorCellsPortalRuntime',
    panelFile: 'parity-interior-cells-portal.js',
    panelMount: 'mountInteriorCellsPortalPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  missionTerminal: Object.freeze({
    featureKey: 'missionTerminal',
    file: 'live-mission-terminal.js',
    factory: 'createMissionTerminalRuntime',
    panelFile: 'parity-mission-terminal.js',
    panelMount: 'mountMissionTerminalPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  protocolHarness: Object.freeze({
    featureKey: 'protocolHarness',
    file: 'live-protocol-harness.js',
    factory: 'createProtocolHarnessRuntime',
    panelFile: 'parity-protocol-harness.js',
    panelMount: 'mountProtocolHarnessPanel',
    supportsPacket: true,
    supportsMessage: false,
    supportsTick: false,
  }),
  supportKbBrowser: Object.freeze({
    featureKey: 'supportKbBrowser',
    file: 'live-support-kb-browser.js',
    factory: 'createSupportKbBrowserRuntime',
    panelFile: 'parity-support-kb-browser.js',
    panelMount: 'mountSupportKbBrowserPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  worldClockRegions: Object.freeze({
    featureKey: 'worldClockRegions',
    file: 'live-world-clock-regions.js',
    factory: 'createWorldClockRegionsRuntime',
    panelFile: 'parity-world-clock-regions.js',
    panelMount: 'mountWorldClockRegionsPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  chroniclesNotify: Object.freeze({
    featureKey: 'chroniclesNotify',
    file: 'live-chronicles-notify.js',
    factory: 'createChroniclesNotifyRuntime',
    panelFile: 'parity-chronicles-notify.js',
    panelMount: 'mountChroniclesNotifyPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  factionGcwBases: Object.freeze({
    featureKey: 'factionGcwBases',
    file: 'live-faction-gcw-bases.js',
    factory: 'createFactionGcwBasesRuntime',
    panelFile: 'parity-faction-gcw-bases.js',
    panelMount: 'mountFactionGcwBasesPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  harvesterTelemetry: Object.freeze({
    featureKey: 'harvesterTelemetry',
    file: 'live-harvester-telemetry.js',
    factory: 'createHarvesterTelemetryRuntime',
    panelFile: 'parity-harvester-telemetry.js',
    panelMount: 'mountHarvesterTelemetryPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  mahjongTcg: Object.freeze({
    featureKey: 'mahjongTcg',
    file: 'live-mahjong-tcg.js',
    factory: 'createMahjongTcgRuntime',
    panelFile: 'parity-mahjong-tcg.js',
    panelMount: 'mountMahjongTcgPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  storytellerEvents: Object.freeze({
    featureKey: 'storytellerEvents',
    file: 'live-storyteller-events.js',
    factory: 'createStorytellerEventsRuntime',
    panelFile: 'parity-storyteller-events.js',
    panelMount: 'mountStorytellerEventsPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: true,
  }),
  voiceChatSocial: Object.freeze({
    featureKey: 'voiceChatSocial',
    file: 'live-voice-chat-social.js',
    factory: 'createVoiceChatSocialRuntime',
    panelFile: 'parity-voice-chat-social.js',
    panelMount: 'mountVoiceChatSocialPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  characterSyncCustomize: Object.freeze({
    featureKey: 'characterSyncCustomize',
    file: 'live-character-sync-customize.js',
    factory: 'createCharacterSyncCustomizeRuntime',
    panelFile: 'parity-character-sync-customize.js',
    panelMount: 'mountCharacterSyncCustomizePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  combatDpsMeter: Object.freeze({
    featureKey: 'combatDpsMeter',
    file: 'live-combat-dps-meter.js',
    factory: 'createCombatDpsMeterRuntime',
    panelFile: 'parity-combat-dps-meter.js',
    panelMount: 'mountCombatDpsMeterPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  craftingStageMods: Object.freeze({
    featureKey: 'craftingStageMods',
    file: 'live-crafting-stage-mods.js',
    factory: 'createCraftingStageModsRuntime',
    panelFile: 'parity-crafting-stage-mods.js',
    panelMount: 'mountCraftingStageModsPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  cyberneticsImplants: Object.freeze({
    featureKey: 'cyberneticsImplants',
    file: 'live-cybernetics-implants.js',
    factory: 'createCyberneticsImplantsRuntime',
    panelFile: 'parity-cybernetics-implants.js',
    panelMount: 'mountCyberneticsImplantsPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: false,
  }),
  spaceMiningSalvage: Object.freeze({
    featureKey: 'spaceMiningSalvage',
    file: 'live-space-mining-salvage.js',
    factory: 'createSpaceMiningSalvageRuntime',
    panelFile: 'parity-space-mining-salvage.js',
    panelMount: 'mountSpaceMiningSalvagePanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  zoneTransitionStartloc: Object.freeze({
    featureKey: 'zoneTransitionStartloc',
    file: 'live-zone-transition-startloc.js',
    factory: 'createZoneTransitionStartlocRuntime',
    panelFile: 'parity-zone-transition-startloc.js',
    panelMount: 'mountZoneTransitionStartlocPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  bountyHunterTracking: Object.freeze({
    featureKey: 'bountyHunterTracking',
    file: 'live-bounty-hunter-tracking.js',
    factory: 'createBountyHunterTrackingRuntime',
    panelFile: 'parity-bounty-hunter-tracking.js',
    panelMount: 'mountBountyHunterTrackingPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  mountsVehicles: Object.freeze({
    featureKey: 'mountsVehicles',
    file: 'live-mounts-vehicles.js',
    factory: 'createMountsVehiclesRuntime',
    panelFile: 'parity-mounts-vehicles.js',
    panelMount: 'mountMountsVehiclesPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  playerCityZoning: Object.freeze({
    featureKey: 'playerCityZoning',
    file: 'live-player-city-zoning.js',
    factory: 'createPlayerCityZoningRuntime',
    panelFile: 'parity-player-city-zoning.js',
    panelMount: 'mountPlayerCityZoningPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: true,
  }),
  resourceSplitterCrates: Object.freeze({
    featureKey: 'resourceSplitterCrates',
    file: 'live-resource-splitter-crates.js',
    factory: 'createResourceSplitterCratesRuntime',
    panelFile: 'parity-resource-splitter-crates.js',
    panelMount: 'mountResourceSplitterCratesPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  smugglerSlicing: Object.freeze({
    featureKey: 'smugglerSlicing',
    file: 'live-smuggler-slicing.js',
    factory: 'createSmugglerSlicingRuntime',
    panelFile: 'parity-smuggler-slicing.js',
    panelMount: 'mountSmugglerSlicingPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: true,
  }),
  spaceGroupLaunch: Object.freeze({
    featureKey: 'spaceGroupLaunch',
    file: 'live-space-group-launch.js',
    factory: 'createSpaceGroupLaunchRuntime',
    panelFile: 'parity-space-group-launch.js',
    panelMount: 'mountSpaceGroupLaunchPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
  appearanceTabWardrobe: Object.freeze({
    featureKey: 'appearanceTabWardrobe',
    file: 'live-appearance-tab-wardrobe.js',
    factory: 'createAppearanceTabWardrobeRuntime',
    panelFile: 'parity-appearance-tab-wardrobe.js',
    panelMount: 'mountAppearanceTabWardrobePanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: false,
  }),
  datapadPcdManager: Object.freeze({
    featureKey: 'datapadPcdManager',
    file: 'live-datapad-pcd-manager.js',
    factory: 'createDatapadPcdManagerRuntime',
    panelFile: 'parity-datapad-pcd-manager.js',
    panelMount: 'mountDatapadPcdManagerPanel',
    supportsPacket: false,
    supportsMessage: false,
    supportsTick: true,
  }),
  vendorMarketplaceMgmt: Object.freeze({
    featureKey: 'vendorMarketplaceMgmt',
    file: 'live-vendor-marketplace-mgmt.js',
    factory: 'createVendorMarketplaceMgmtRuntime',
    panelFile: 'parity-vendor-marketplace-mgmt.js',
    panelMount: 'mountVendorMarketplaceMgmtPanel',
    supportsPacket: true,
    supportsMessage: true,
    supportsTick: true,
  }),
});

const RUNTIME_KEY_SET = new Set(PARITY_RUNTIME_KEYS);
const FEATURE_KEY_SET = new Set(PARITY_FEATURE_KEYS);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const RUNTIME_FACTORIES = Object.freeze({
  worldEnv: createWorldEnvRuntime,
  hud: createHudRuntime,
  interaction: createInteractionRuntime,
  combat: createCombatRuntime,
  character: createCharacterRuntime,
  economy: createEconomyRuntime,
  galaxy: createGalaxyRuntime,
  space: createSpaceRuntime,
});

const FEATURE_FACTORIES = Object.freeze({
  audioFx: createAudioFxRuntime ?? (() => {
    throw new Error('audioFx runtime unavailable without public/native/audio-zones.mjs');
  }),
  avatarCreate: createAvatarCreateRuntime,
  bazaarVendor: createBazaarVendorRuntime,
  buffCooldownHud: createBuffCooldownHudRuntime,
  chatTabs: createChatTabsRuntime,
  collectionsBadges: createCollectionsBadgesRuntime,
  craftingBench: createCraftingBenchRuntime,
  droidPet: createDroidPetRuntime,
  entertainerMedic: createEntertainerMedicRuntime,
  examineTooltip: createExamineTooltipRuntime,
  expertiseBuilder: createExpertiseBuilderRuntime,
  groupLoot: createGroupLootRuntime,
  guildCityGcw: createGuildCityGcwRuntime,
  harvesterFactory: createHarvesterFactoryRuntime,
  holocronTutorial: createHolocronTutorialRuntime,
  housingStructures: createHousingRuntime,
  incubatorBeast: createIncubatorBeastRuntime,
  inventoryPaperdoll: createInventoryPaperdollRuntime,
  jtlShipyard: createShipyardRuntime,
  macrosHotbars: createMacrosHotbarsRuntime,
  mailBrowser: createMailBrowserRuntime,
  minimapCanvas: createMinimapRuntime,
  npcConversation: createNpcConversationRuntime,
  optionsKeybinds: createOptionsKeybindsRuntime,
  projectilesEvents: createProjectilesEventsRuntime,
  questTracker: createQuestTrackerRuntime,
  radialContext: createRadialContextRuntime,
  sessionLifecycle: createSessionLifecycleRuntime,
  suiFormsEngine: createSuiFormsEngineRuntime,
  terrainStream: createTerrainStreamRuntime,
  ticketTravelMap: createTicketTravelMapRuntime,
  waypointsPathing: createWaypointsPathingRuntime,
  creatureVitalsState: createCreatureVitalsStateRuntime,
  interiorCellsPortal: createInteriorCellsPortalRuntime,
  missionTerminal: createMissionTerminalRuntime,
  protocolHarness: createProtocolHarnessRuntime,
  supportKbBrowser: createSupportKbBrowserRuntime,
  worldClockRegions: createWorldClockRegionsRuntime,
  chroniclesNotify: createChroniclesNotifyRuntime,
  factionGcwBases: createFactionGcwBasesRuntime,
  harvesterTelemetry: createHarvesterTelemetryRuntime,
  mahjongTcg: createMahjongTcgRuntime,
  storytellerEvents: createStorytellerEventsRuntime,
  voiceChatSocial: createVoiceChatSocialRuntime,
  characterSyncCustomize: createCharacterSyncCustomizeRuntime,
  combatDpsMeter: createCombatDpsMeterRuntime,
  craftingStageMods: createCraftingStageModsRuntime,
  cyberneticsImplants: createCyberneticsImplantsRuntime,
  spaceMiningSalvage: createSpaceMiningSalvageRuntime,
  zoneTransitionStartloc: createZoneTransitionStartlocRuntime,
  bountyHunterTracking: createBountyHunterTrackingRuntime,
  mountsVehicles: createMountsVehiclesRuntime,
  playerCityZoning: createPlayerCityZoningRuntime,
  resourceSplitterCrates: createResourceSplitterCratesRuntime,
  smugglerSlicing: createSmugglerSlicingRuntime,
  spaceGroupLaunch: createSpaceGroupLaunchRuntime,
  appearanceTabWardrobe: createAppearanceTabWardrobeRuntime,
  datapadPcdManager: createDatapadPcdManagerRuntime,
  vendorMarketplaceMgmt: createVendorMarketplaceMgmtRuntime,
});

function asPlainOptions(value) {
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

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      deepFreeze(value[i], seen);
    }
    return Object.freeze(value);
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    deepFreeze(value[keys[i]], seen);
  }
  return Object.freeze(value);
}

function isAllowedKey(key) {
  return typeof key === 'string' && key.length > 0 && !FORBIDDEN_KEYS.has(key);
}

function resolveFeatureSelection(rawFeatures, options) {
  if (rawFeatures === undefined || rawFeatures === null || rawFeatures === false) {
    return { keys: [], featureOptions: Object.create(null) };
  }

  const featureOptions = Object.create(null);
  const selected = [];
  const seen = new Set();

  if (Array.isArray(rawFeatures)) {
    for (let i = 0; i < rawFeatures.length; i += 1) {
      const key = rawFeatures[i];
      if (!isAllowedKey(key)) {
        throw new RangeError(`Forbidden or invalid feature key: ${String(key)}`);
      }
      if (!FEATURE_KEY_SET.has(key)) {
        throw new RangeError(`Unknown parity feature key: ${key}`);
      }
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(key);
      featureOptions[key] = Object.hasOwn(options, key) ? asPlainOptions(options[key]) : {};
    }
    return { keys: selected, featureOptions };
  }

  if (isPlainObject(rawFeatures)) {
    const ownKeys = Object.getOwnPropertyNames(rawFeatures);
    for (let i = 0; i < ownKeys.length; i += 1) {
      const key = ownKeys[i];
      if (!isAllowedKey(key)) {
        throw new RangeError(`Forbidden or invalid feature key: ${String(key)}`);
      }
      if (!FEATURE_KEY_SET.has(key)) {
        throw new RangeError(`Unknown parity feature key: ${key}`);
      }
      const cfg = rawFeatures[key];
      if (cfg === false || cfg === null || cfg === undefined) continue;
      selected.push(key);
      if (cfg === true) {
        featureOptions[key] = Object.hasOwn(options, key) ? asPlainOptions(options[key]) : {};
      } else if (isPlainObject(cfg)) {
        featureOptions[key] = cfg;
      } else {
        throw new TypeError(`Feature option for "${key}" must be boolean or plain object`);
      }
    }
    return { keys: selected, featureOptions };
  }

  throw new TypeError('options.features must be an array or plain object map of feature keys');
}

const FORBIDDEN_DISPATCH_ACTIONS = Object.freeze(new Set([
  'applyMessage',
  'applyPacket',
  'reset',
  'subscribe',
  'getSnapshot',
  'ingestPacket',
  'ingestMessage',
  'tick',
  'dispose',
  'destroy',
]));

function didApply(result) {
  if (typeof result === 'boolean') return result;
  if (!result || typeof result !== 'object') return false;
  if (Object.hasOwn(result, 'applied')) return Boolean(result.applied);
  if (Object.hasOwn(result, 'handled')) return Boolean(result.handled);
  if (Object.hasOwn(result, 'ok')) return Boolean(result.ok);
  return true;
}

/**
 * Create a live bridge orchestrator that fans out raw packets and decoded
 * messages to ParityWorldSession and all 8 parity tier runtimes with strict
 * per-tier fault isolation and prototype-safe action dispatch. Optional Wave 9C
 * feature runtimes are activated strictly opt-in via `opts.features`.
 *
 * @param {object} [opts]
 * @returns {{
 *   session: ParityWorldSession,
 *   runtimes: Readonly<Record<string, object>>,
 *   features: Readonly<Record<string, object>>,
 *   enabledFeatures: readonly string[],
 *   ingestPacket: (bytes: Uint8Array) => { ok: boolean, routed: string[], errors: Array<{ tier: string, error: string }>, snapshot: object },
 *   ingestMessage: (msg: object) => { ok: boolean, routed: string[], errors: Array<{ tier: string, error: string }>, snapshot: object },
 *   tick: (dtMs: number) => { ok: boolean, ticked: string[], errors: Array<{ tier: string, error: string }>, snapshot: object },
 *   dispatchAction: (tier: string, action: string, ...args: any[]) => { ok: boolean, tier: string, action: string, result?: any, error?: string },
 *   getSnapshot: () => object,
 *   getTierSnapshot: (tier: string) => object | null,
 *   getFeatureSnapshot: (featureKey: string) => object | null,
 *   subscribe: (fn: (snapshot: object, meta?: object) => void) => () => void,
 *   reset: () => object,
 * }}
 */
export function createLiveBridgeOrchestrator(opts = {}) {
  const options = asPlainOptions(opts);
  const overrides = asPlainOptions(options.overrides);
  const featureSelection = resolveFeatureSelection(options.features, options);
  const enabledFeatures = Object.freeze([...featureSelection.keys]);
  const enabledFeatureSet = new Set(enabledFeatures);
  const hasFeatures = enabledFeatures.length > 0;

  const session = Object.hasOwn(overrides, 'session') && overrides.session && typeof overrides.session === 'object'
    ? overrides.session
    : new ParityWorldSession(asPlainOptions(options.session));

  const runtimeMap = {};
  for (const key of PARITY_RUNTIME_KEYS) {
    if (Object.hasOwn(overrides, key) && overrides[key] && typeof overrides[key] === 'object') {
      runtimeMap[key] = overrides[key];
    } else {
      const factory = RUNTIME_FACTORIES[key];
      const tierOpts = Object.hasOwn(options, key) ? asPlainOptions(options[key]) : {};
      runtimeMap[key] = factory(tierOpts);
    }
  }
  const runtimes = Object.freeze(runtimeMap);

  const featureMap = {};
  for (const key of enabledFeatures) {
    if (Object.hasOwn(overrides, key) && overrides[key] && typeof overrides[key] === 'object') {
      featureMap[key] = overrides[key];
    } else {
      const factory = FEATURE_FACTORIES[key];
      featureMap[key] = factory(featureSelection.featureOptions[key]);
    }
  }
  const features = Object.freeze(featureMap);

  const listeners = new Set();
  const MAX_NOTIFY_DEPTH = 4;
  let notifyDepth = 0;
  let stats = {
    packetsIngested: 0,
    messagesIngested: 0,
    actionsDispatched: 0,
    totalErrors: 0,
    lastErrorCount: 0,
  };
  let ticksRun = 0;

  function getTierSnapshot(tier) {
    if (!isAllowedKey(tier)) return null;
    if (tier === 'session') {
      return typeof session.getSnapshot === 'function' ? deepFreeze(session.getSnapshot()) : null;
    }
    if (!RUNTIME_KEY_SET.has(tier)) return null;
    const runtime = runtimes[tier];
    return runtime && typeof runtime.getSnapshot === 'function' ? deepFreeze(runtime.getSnapshot()) : null;
  }

  function getFeatureSnapshot(featureKey) {
    if (!isAllowedKey(featureKey) || !enabledFeatureSet.has(featureKey)) return null;
    const runtime = features[featureKey];
    if (!runtime || typeof runtime.getSnapshot !== 'function') return null;
    return deepFreeze(runtime.getSnapshot());
  }

  function getSnapshot() {
    const snapshotErrors = [];
    let sessionSnap = null;
    try {
      sessionSnap = typeof session.getSnapshot === 'function' ? session.getSnapshot() : null;
    } catch (err) {
      snapshotErrors.push({ tier: 'session', error: formatError(err) });
    }

    const tiers = {};
    for (const key of PARITY_RUNTIME_KEYS) {
      try {
        const runtime = runtimes[key];
        tiers[key] = runtime && typeof runtime.getSnapshot === 'function'
          ? runtime.getSnapshot()
          : null;
      } catch (err) {
        tiers[key] = null;
        snapshotErrors.push({ tier: key, error: formatError(err) });
      }
    }

    const baseStats = hasFeatures
      ? { ...stats, ticksRun }
      : { ...stats };

    const result = {
      session: sessionSnap,
      tiers,
      stats: baseStats,
    };

    if (hasFeatures) {
      const featureSnaps = {};
      for (const key of enabledFeatures) {
        try {
          const runtime = features[key];
          featureSnaps[key] = runtime && typeof runtime.getSnapshot === 'function'
            ? runtime.getSnapshot()
            : null;
        } catch (err) {
          featureSnaps[key] = null;
          snapshotErrors.push({ tier: key, error: formatError(err) });
        }
      }
      result.features = featureSnaps;
    }

    if (snapshotErrors.length > 0) {
      result.snapshotErrors = snapshotErrors;
    }

    return deepFreeze(result);
  }

  function notify(snapshot, meta) {
    if (listeners.size === 0 || notifyDepth >= MAX_NOTIFY_DEPTH) return;
    notifyDepth += 1;
    try {
      for (const fn of [...listeners]) {
        if (!listeners.has(fn)) continue;
        try {
          fn(snapshot, meta);
        } catch {
          // Isolate failing subscribers from the orchestrator pipeline.
          stats.totalErrors += 1;
        }
      }
    } finally {
      notifyDepth -= 1;
    }
  }

  function ingestPacket(bytes) {
    const routed = [];
    const errors = [];

    try {
      const res = session.ingestRaw(bytes);
      if (res && res.ok === false) {
        errors.push({ tier: 'session', error: res.error || 'Session packet ingestion failed' });
      } else if (res && res.ok === true && Array.isArray(res.routed) && res.routed.length > 0) {
        routed.push('session');
      }
    } catch (err) {
      errors.push({ tier: 'session', error: formatError(err) });
    }

    for (const key of PARITY_RUNTIME_KEYS) {
      const runtime = runtimes[key];
      if (!runtime || typeof runtime.applyPacket !== 'function') {
        errors.push({ tier: key, error: 'Runtime missing applyPacket method' });
        continue;
      }
      try {
        const res = runtime.applyPacket(bytes);
        if (didApply(res)) {
          routed.push(key);
        }
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }

    for (const key of enabledFeatures) {
      const meta = PARITY_FEATURE_REGISTRY[key];
      const runtime = features[key];
      if (!meta || !meta.supportsPacket || !runtime || typeof runtime.applyPacket !== 'function') {
        continue;
      }
      try {
        const res = runtime.applyPacket(bytes);
        if (didApply(res)) {
          routed.push(key);
        }
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }

    stats.packetsIngested += 1;
    stats.totalErrors += errors.length;
    stats.lastErrorCount = errors.length;

    const snapshot = getSnapshot();
    const ok = errors.length === 0;
    notify(snapshot, { reason: 'packet', ok, routed: [...routed], errors: [...errors] });
    return { ok, routed, errors, snapshot };
  }

  function ingestMessage(msg) {
    const routed = [];
    const errors = [];

    try {
      const res = session.ingestDecoded(msg);
      if (res && res.ok === false) {
        errors.push({ tier: 'session', error: res.error || 'Session message ingestion failed' });
      } else if (res && res.ok === true && Array.isArray(res.routed) && res.routed.length > 0) {
        routed.push('session');
      }
    } catch (err) {
      errors.push({ tier: 'session', error: formatError(err) });
    }

    for (const key of PARITY_RUNTIME_KEYS) {
      const runtime = runtimes[key];
      if (!runtime || typeof runtime.applyMessage !== 'function') {
        errors.push({ tier: key, error: 'Runtime missing applyMessage method' });
        continue;
      }
      try {
        const res = runtime.applyMessage(msg);
        if (didApply(res)) {
          routed.push(key);
        }
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }

    for (const key of enabledFeatures) {
      const meta = PARITY_FEATURE_REGISTRY[key];
      const runtime = features[key];
      if (!meta || !meta.supportsMessage || !runtime || typeof runtime.applyMessage !== 'function') {
        continue;
      }
      try {
        const res = runtime.applyMessage(msg);
        if (didApply(res)) {
          routed.push(key);
        }
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }

    stats.messagesIngested += 1;
    stats.totalErrors += errors.length;
    stats.lastErrorCount = errors.length;

    const snapshot = getSnapshot();
    const ok = errors.length === 0;
    notify(snapshot, { reason: 'message', ok, routed: [...routed], errors: [...errors] });
    return { ok, routed, errors, snapshot };
  }

  function tick(dtMs) {
    const ticked = [];
    const errors = [];

    for (const key of enabledFeatures) {
      const meta = PARITY_FEATURE_REGISTRY[key];
      const runtime = features[key];
      if (!meta || !meta.supportsTick || !runtime || typeof runtime.tick !== 'function') {
        continue;
      }
      try {
        runtime.tick(dtMs);
        ticked.push(key);
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }

    if (hasFeatures) {
      ticksRun += 1;
    }
    stats.totalErrors += errors.length;
    stats.lastErrorCount = errors.length;

    const snapshot = getSnapshot();
    const ok = errors.length === 0;
    notify(snapshot, { reason: 'tick', ok, ticked: [...ticked], errors: [...errors] });
    return { ok, ticked, errors, snapshot };
  }

  function dispatchAction(tier, action, ...args) {
    const isCore = isAllowedKey(tier) && RUNTIME_KEY_SET.has(tier);
    const isFeature = isAllowedKey(tier) && enabledFeatureSet.has(tier);
    if (!isCore && !isFeature) {
      return {
        ok: false,
        tier: typeof tier === 'string' ? tier : '',
        action: typeof action === 'string' ? action : '',
        error: 'Unknown or forbidden runtime tier',
      };
    }
    if (!isAllowedKey(action) || FORBIDDEN_DISPATCH_ACTIONS.has(action)) {
      return {
        ok: false,
        tier,
        action: typeof action === 'string' ? action : '',
        error: 'Invalid or forbidden action name',
      };
    }
    if (args.length > 8) {
      return {
        ok: false,
        tier,
        action,
        error: 'Too many arguments for action dispatch (max 8)',
      };
    }
    const runtime = isCore ? runtimes[tier] : features[tier];
    if (!runtime) {
      return {
        ok: false,
        tier,
        action,
        error: `Action "${action}" is not an own method on runtime "${tier}"`,
      };
    }

    let desc;
    try {
      desc = Object.getOwnPropertyDescriptor(runtime, action);
    } catch (err) {
      stats.totalErrors += 1;
      stats.lastErrorCount = 1;
      return { ok: false, tier, action, error: formatError(err) };
    }
    if (!desc || typeof desc.value !== 'function') {
      return {
        ok: false,
        tier,
        action,
        error: `Action "${action}" is not an own method on runtime "${tier}"`,
      };
    }

    try {
      const result = desc.value.call(runtime, ...args);
      if (result !== null && (typeof result === 'object' || typeof result === 'function')) {
        let thenFn;
        try {
          thenFn = result.then;
        } catch {
          thenFn = undefined;
        }
        if (typeof thenFn === 'function') {
          try {
            if (typeof result.catch === 'function') {
              result.catch(() => {});
            } else {
              thenFn.call(result, () => {}, () => {});
            }
          } catch {
            // Suppress errors while attaching rejection handler.
          }
          stats.totalErrors += 1;
          stats.lastErrorCount = 1;
          return { ok: false, tier, action, error: 'Async actions are not supported' };
        }
      }
      stats.actionsDispatched += 1;
      const snapshot = getSnapshot();
      notify(snapshot, { reason: 'action', tier, action });
      return { ok: true, tier, action, result };
    } catch (err) {
      stats.totalErrors += 1;
      stats.lastErrorCount = 1;
      return { ok: false, tier, action, error: formatError(err) };
    }
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(fn);
    };
  }

  function reset() {
    const errors = [];
    try {
      if (typeof session.reset === 'function') session.reset();
    } catch (err) {
      errors.push({ tier: 'session', error: formatError(err) });
    }
    for (const key of PARITY_RUNTIME_KEYS) {
      try {
        const runtime = runtimes[key];
        if (runtime && typeof runtime.reset === 'function') runtime.reset();
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }
    for (const key of enabledFeatures) {
      try {
        const runtime = features[key];
        if (runtime && typeof runtime.reset === 'function') runtime.reset();
      } catch (err) {
        errors.push({ tier: key, error: formatError(err) });
      }
    }
    stats = {
      packetsIngested: 0,
      messagesIngested: 0,
      actionsDispatched: 0,
      totalErrors: 0,
      lastErrorCount: 0,
    };
    ticksRun = 0;
    const snapshot = getSnapshot();
    const resultSnapshot = errors.length > 0
      ? deepFreeze({ ...snapshot, resetErrors: [...errors] })
      : snapshot;
    notify(resultSnapshot, { reason: 'reset', ok: errors.length === 0, errors });
    return resultSnapshot;
  }

  function dispose() {
    listeners.clear();
  }

  return Object.freeze({
    session,
    runtimes,
    features,
    enabledFeatures,
    ingestPacket,
    ingestMessage,
    tick,
    dispatchAction,
    getSnapshot,
    getTierSnapshot,
    getFeatureSnapshot,
    subscribe,
    reset,
    dispose,
  });
}
