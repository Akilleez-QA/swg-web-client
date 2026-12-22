import manifest from './package.json' with { type: 'json' };
import { existsSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { clientTarget } from './lib/deployment.js';
import { connectionHost, destination, resolveDestination } from './lib/destination.js';
import { lookup as dnsLookup } from 'node:dns/promises';
import { validHost, validPort } from './public/endpoint.js';
import { fileURLToPath } from 'node:url';
import { LoginError } from './lib/login.js';
import { exchange } from './lib/exchange.js';
import { World } from './lib/world.js';
import { attachUdpRelay, parseRelayAllowList, relayPolicy } from './lib/udp-relay.js';
import { createServerNamed } from './lib/server-named.js';
import { DEFAULT_NATIVE_PRESENT, NATIVE_REQUIRED_ARCHIVES, createNativeApp, loadArchiveIdSecret, hasDuplicateHost, nativeHeaders, readConfinedFile } from './lib/native-app.js';
import { GameFiles, installationFolder, listFolders } from './lib/game-files.js';
import { recipes as recipeCatalog } from './lib/hd-release.js';
import { libraryRoot } from './lib/hd-library.js';
import { createHdPacks } from './lib/hd-recipe-packs.js';
import { previewScene } from './lib/scene.js';
import { loadEditionSurveys,studyFor } from './lib/rori-editions.js';
import { compileFixtures, fixturesFor, loadFixtures } from './lib/rori-fixtures.js';
import { roriScene } from './lib/rori.js';
import { roriExhibit } from './lib/rori-exhibit.js';

const ROOT_DIR = fileURLToPath(new URL('./', import.meta.url));
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));
const THREE_PREFIX = '../node_modules/three/build/';
const THREE_DIR = fileURLToPath(new URL('./node_modules/three/build/', import.meta.url));
const ROOT_NOTICES = new Map([
  ['/THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-NOTICES.txt'],
  ['/COPYING.LGPLv2.1', 'COPYING.LGPLv2.1'],
]);
const PREVIEW_ROUTES = new Set(['/api/game-files', '/api/preview', '/api/visual']);
const POST_ROUTES = new Set([
  '/api/game-files', '/api/check', '/api/login', '/api/enter', '/api/action',
  '/api/visual', '/api/preview', '/api/select-server', '/api/allow-server', '/api/native-sign-in',
]);
// One sign-in from the start page waits here, in memory only, until the native client takes it.
const SIGN_IN_WAIT_MS = 300000;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css']],
  ['/client.js', ['client.js', 'text/javascript']],
  ['/endpoint.js', ['endpoint.js', 'text/javascript']],
  ['/world.js', ['world.js', 'text/javascript']],
  ['/world.css', ['world.css', 'text/css']],
  ['/inventory.css', ['inventory.css', 'text/css']],
  ['/inventory.js', ['inventory.js', 'text/javascript']],
  ['/packing.js', ['packing.js', 'text/javascript']],
  ['/portrait.js', ['portrait.js', 'text/javascript']],
  ['/panels.js', ['panels.js', 'text/javascript']],
  ['/conversation.js', ['conversation.js', 'text/javascript']],
  ['/preview-dialogues.js', ['preview-dialogues.js', 'text/javascript']],
  ['/panels.css', ['panels.css', 'text/css']],
  ['/targeting.js', ['targeting.js', 'text/javascript']],
  ['/examine.js', ['examine.js', 'text/javascript']],
  ['/controls.js', ['controls.js', 'text/javascript']],
  ['/radial.js', ['radial.js', 'text/javascript']],
  ['/placement.js', ['placement.js', 'text/javascript']],
  ['/interactions.css', ['interactions.css', 'text/css']],
  ['/star-field.js', ['star-field.js', 'text/javascript']],
  ['/stock-water.js', ['stock-water.js', 'text/javascript']],
  ['/visual-profile.js', ['visual-profile.js', 'text/javascript']],
  ['/river.js', ['river.js', 'text/javascript']],
  ['/river-waves.js', ['river-waves.js', 'text/javascript']],
  ['/field.js', ['field.js', 'text/javascript']],
  ['/terrain-blend.js', ['terrain-blend.js', 'text/javascript']],
  ['/world-sky.js', ['world-sky.js', 'text/javascript']],
  ['/world-landscape.js', ['world-landscape.js', 'text/javascript']],
  ['/rori-radial.js', ['rori-radial.js', 'text/javascript']],
  ['/rori-census.js', ['rori-census.js', 'text/javascript']],
  ['/horizon.js', ['horizon.js', 'text/javascript']],
  ['/terrain-layers.js', ['terrain-layers.js', 'text/javascript']],
  ['/original-wall.js', ['original-wall.js', 'text/javascript']],
  ['/hd-actor.js', ['hd-actor.js','text/javascript']],
  ['/hd-shadow.js', ['hd-shadow.js','text/javascript']],
  ['/dragonfly.js', ['dragonfly.js', 'text/javascript']],
  ['/brush.js', ['brush.js', 'text/javascript']],
  ['/original-fixture.js', ['original-fixture.js','text/javascript']],
  ['/original-field.js', ['original-field.js', 'text/javascript']],
  ['/interior-floor-worker.js', ['interior-floor-worker.js','text/javascript']],
  ['/interior-floor.js', ['interior-floor.js','text/javascript']],
  ['/interior-occlusion.js', ['interior-occlusion.js','text/javascript']],
  ['/console-sockets.js', ['console-sockets.js','text/javascript']],
  ['/original-actor.js', ['original-actor.js', 'text/javascript']],
  ['/cell-lights.js', ['cell-lights.js', 'text/javascript']],
  ['/land.js', ['land.js', 'text/javascript']],
  ['/rori-sky.js', ['rori-sky.js', 'text/javascript']],
  ['/lod.js', ['lod.js', 'text/javascript']],
  ['/viewport.js', ['viewport.js', 'text/javascript']],
  ['/rig.js', ['rig.js', 'text/javascript']],
  ['/motion.js', ['motion.js', 'text/javascript']],
  ['/navigation.js', ['navigation.js', 'text/javascript']],
  ['/visual-loader.js', ['visual-loader.js', 'text/javascript']],
  ['/materials.js', ['materials.js', 'text/javascript']],
  ['/dds.js', ['dds.js', 'text/javascript']],
  ['/three.module.js', ['../node_modules/three/build/three.module.js', 'text/javascript']],
  ['/three.core.js', ['../node_modules/three/build/three.core.js', 'text/javascript']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
  ['/spaceport.png', ['spaceport.png', 'image/png']],
  ['/parity-audio-fx.js', ['parity-audio-fx.js', 'text/javascript']],
  ['/parity-avatar-create.js', ['parity-avatar-create.js', 'text/javascript']],
  ['/parity-bazaar-vendor.js', ['parity-bazaar-vendor.js', 'text/javascript']],
  ['/parity-buff-cooldown-hud.js', ['parity-buff-cooldown-hud.js', 'text/javascript']],
  ['/parity-character.js', ['parity-character.js', 'text/javascript']],
  ['/parity-chat-tabs.js', ['parity-chat-tabs.js', 'text/javascript']],
  ['/parity-collections-badges.js', ['parity-collections-badges.js', 'text/javascript']],
  ['/parity-combat.js', ['parity-combat.js', 'text/javascript']],
  ['/parity-crafting-bench.js', ['parity-crafting-bench.js', 'text/javascript']],
  ['/parity-droid-pet.js', ['parity-droid-pet.js', 'text/javascript']],
  ['/parity-economy.js', ['parity-economy.js', 'text/javascript']],
  ['/parity-entertainer-medic.js', ['parity-entertainer-medic.js', 'text/javascript']],
  ['/parity-examine-tooltip.js', ['parity-examine-tooltip.js', 'text/javascript']],
  ['/parity-expertise-builder.js', ['parity-expertise-builder.js', 'text/javascript']],
  ['/parity-galaxy.js', ['parity-galaxy.js', 'text/javascript']],
  ['/parity-group-loot.js', ['parity-group-loot.js', 'text/javascript']],
  ['/parity-guild-city-gcw.js', ['parity-guild-city-gcw.js', 'text/javascript']],
  ['/parity-harvester-factory.js', ['parity-harvester-factory.js', 'text/javascript']],
  ['/parity-holocron-tutorial.js', ['parity-holocron-tutorial.js', 'text/javascript']],
  ['/parity-housing-structures.js', ['parity-housing-structures.js', 'text/javascript']],
  ['/parity-hud.js', ['parity-hud.js', 'text/javascript']],
  ['/parity-incubator-beast.js', ['parity-incubator-beast.js', 'text/javascript']],
  ['/parity-interaction.js', ['parity-interaction.js', 'text/javascript']],
  ['/parity-inventory-paperdoll.js', ['parity-inventory-paperdoll.js', 'text/javascript']],
  ['/parity-jtl-shipyard.js', ['parity-jtl-shipyard.js', 'text/javascript']],
  ['/parity-macros-hotbars.js', ['parity-macros-hotbars.js', 'text/javascript']],
  ['/parity-mail-browser.js', ['parity-mail-browser.js', 'text/javascript']],
  ['/parity-minimap-canvas.js', ['parity-minimap-canvas.js', 'text/javascript']],
  ['/parity-mount.js', ['parity-mount.js', 'text/javascript']],
  ['/parity-feature-mount.js', ['parity-feature-mount.js', 'text/javascript']],
  ['/parity-npc-conversation.js', ['parity-npc-conversation.js', 'text/javascript']],
  ['/parity-options-keybinds.js', ['parity-options-keybinds.js', 'text/javascript']],
  ['/parity-projectiles-events.js', ['parity-projectiles-events.js', 'text/javascript']],
  ['/parity-quest-tracker.js', ['parity-quest-tracker.js', 'text/javascript']],
  ['/parity-radial-context.js', ['parity-radial-context.js', 'text/javascript']],
  ['/parity-session-lifecycle.js', ['parity-session-lifecycle.js', 'text/javascript']],
  ['/parity-shell.js', ['parity-shell.js', 'text/javascript']],
  ['/parity-shortcuts.js', ['parity-shortcuts.js', 'text/javascript']],
  ['/parity-space.js', ['parity-space.js', 'text/javascript']],
  ['/parity-sui-forms-engine.js', ['parity-sui-forms-engine.js', 'text/javascript']],
  ['/parity-ticket-travel-map.js', ['parity-ticket-travel-map.js', 'text/javascript']],
  ['/parity-waypoints-pathing.js', ['parity-waypoints-pathing.js', 'text/javascript']],
  ['/parity-world-env.js', ['parity-world-env.js', 'text/javascript']],
  ['/parity-chronicles-notify.js', ['parity-chronicles-notify.js', 'text/javascript']],
  ['/parity-creature-vitals-state.js', ['parity-creature-vitals-state.js', 'text/javascript']],
  ['/parity-faction-gcw-bases.js', ['parity-faction-gcw-bases.js', 'text/javascript']],
  ['/parity-harvester-telemetry.js', ['parity-harvester-telemetry.js', 'text/javascript']],
  ['/parity-interior-cells-portal.js', ['parity-interior-cells-portal.js', 'text/javascript']],
  ['/parity-mahjong-tcg.js', ['parity-mahjong-tcg.js', 'text/javascript']],
  ['/parity-mission-terminal.js', ['parity-mission-terminal.js', 'text/javascript']],
  ['/parity-protocol-harness.js', ['parity-protocol-harness.js', 'text/javascript']],
  ['/parity-storyteller-events.js', ['parity-storyteller-events.js', 'text/javascript']],
  ['/parity-support-kb-browser.js', ['parity-support-kb-browser.js', 'text/javascript']],
  ['/parity-voice-chat-social.js', ['parity-voice-chat-social.js', 'text/javascript']],
  ['/parity-world-clock-regions.js', ['parity-world-clock-regions.js', 'text/javascript']],
  ['/parity-bounty-hunter-tracking.js', ['parity-bounty-hunter-tracking.js', 'text/javascript']],
  ['/parity-character-sync-customize.js', ['parity-character-sync-customize.js', 'text/javascript']],
  ['/parity-combat-dps-meter.js', ['parity-combat-dps-meter.js', 'text/javascript']],
  ['/parity-crafting-stage-mods.js', ['parity-crafting-stage-mods.js', 'text/javascript']],
  ['/parity-cybernetics-implants.js', ['parity-cybernetics-implants.js', 'text/javascript']],
  ['/parity-mounts-vehicles.js', ['parity-mounts-vehicles.js', 'text/javascript']],
  ['/parity-player-city-zoning.js', ['parity-player-city-zoning.js', 'text/javascript']],
  ['/parity-resource-splitter-crates.js', ['parity-resource-splitter-crates.js', 'text/javascript']],
  ['/parity-smuggler-slicing.js', ['parity-smuggler-slicing.js', 'text/javascript']],
  ['/parity-space-group-launch.js', ['parity-space-group-launch.js', 'text/javascript']],
  ['/parity-space-mining-salvage.js', ['parity-space-mining-salvage.js', 'text/javascript']],
  ['/parity-zone-transition-startloc.js', ['parity-zone-transition-startloc.js', 'text/javascript']],
  ['/parity-appearance-tab-wardrobe.js', ['parity-appearance-tab-wardrobe.js', 'text/javascript']],
  ['/parity-datapad-pcd-manager.js', ['parity-datapad-pcd-manager.js', 'text/javascript']],
  ['/parity-entertainer-band.js', ['parity-entertainer-band.js', 'text/javascript']],
  ['/parity-lfg-community-search.js', ['parity-lfg-community-search.js', 'text/javascript']],
  ['/parity-vendor-marketplace-mgmt.js', ['parity-vendor-marketplace-mgmt.js', 'text/javascript']],
  ['/parity-armor-sockets-sealing.js', ['parity-armor-sockets-sealing.js', 'text/javascript']],
  ['/parity-fishing-minigame.js', ['parity-fishing-minigame.js', 'text/javascript']],
  ['/parity-guild-war-diplomacy.js', ['parity-guild-war-diplomacy.js', 'text/javascript']],
  ['/parity-heroic-instance-lockouts.js', ['parity-heroic-instance-lockouts.js', 'text/javascript']],
  ['/parity-jedi-lightsaber-crafting.js', ['parity-jedi-lightsaber-crafting.js', 'text/javascript']],
  ['/parity-space-chassis-blueprints.js', ['parity-space-chassis-blueprints.js', 'text/javascript']],
  ['/parity-space-duty-missions.js', ['parity-space-duty-missions.js', 'text/javascript']],
  ['/parity-space-pob-interior.js', ['parity-space-pob-interior.js', 'text/javascript']],
  ['/parity-treasure-map-digging.js', ['parity-treasure-map-digging.js', 'text/javascript']],
  ['/parity-droid-command-programming.js', ['parity-droid-command-programming.js', 'text/javascript']],
  ['/parity-droid-module-programming.js', ['parity-droid-module-programming.js', 'text/javascript']],
  ['/parity-gcw-perk-vendor.js', ['parity-gcw-perk-vendor.js', 'text/javascript']],
  ['/parity-guild-hall-maintenance.js', ['parity-guild-hall-maintenance.js', 'text/javascript']],
  ['/parity-house-deco-editor.js', ['parity-house-deco-editor.js', 'text/javascript']],
  ['/parity-pilot-squadron-accolades.js', ['parity-pilot-squadron-accolades.js', 'text/javascript']],
  ['/parity-roadmap-rewards-track.js', ['parity-roadmap-rewards-track.js', 'text/javascript']],
  ['/parity-secure-trade-handshake.js', ['parity-secure-trade-handshake.js', 'text/javascript']],
  ['/parity-space-station-dock.js', ['parity-space-station-dock.js', 'text/javascript']],
  ['/parity-static-loot-scripts.js', ['parity-static-loot-scripts.js', 'text/javascript']],
  ['/parity-galactic-event-calendar.js', ['parity-galactic-event-calendar.js', 'text/javascript']],
  ['/parity-gcw-invasion-siege.js', ['parity-gcw-invasion-siege.js', 'text/javascript']],
  ['/parity-guild-raffle-ledger.js', ['parity-guild-raffle-ledger.js', 'text/javascript']],
  ['/parity-guild-sponsor-mentor.js', ['parity-guild-sponsor-mentor.js', 'text/javascript']],
  ['/parity-harvester-power-grid.js', ['parity-harvester-power-grid.js', 'text/javascript']],
  ['/parity-resource-spawn-alerts.js', ['parity-resource-spawn-alerts.js', 'text/javascript']],
  ['/parity-ship-salvage-recycle.js', ['parity-ship-salvage-recycle.js', 'text/javascript']],
  ['/parity-architect-harvester-deeds.js', ['parity-architect-harvester-deeds.js', 'text/javascript']],
  ['/parity-bazaar-price-tracker.js', ['parity-bazaar-price-tracker.js', 'text/javascript']],
  ['/parity-city-shuttleport-schedule.js', ['parity-city-shuttleport-schedule.js', 'text/javascript']],
  ['/parity-droid-crafting-bench.js', ['parity-droid-crafting-bench.js', 'text/javascript']],
  ['/parity-entertainer-props-stage.js', ['parity-entertainer-props-stage.js', 'text/javascript']],
  ['/parity-space-chassis-paint.js', ['parity-space-chassis-paint.js', 'text/javascript']],
  ['/parity-space-nebula-hazards.js', ['parity-space-nebula-hazards.js', 'text/javascript']],
  ['/parity-weapon-experimentation-calc.js', ['parity-weapon-experimentation-calc.js', 'text/javascript']],
  ['/parity-planet-map-markers.js', ['parity-planet-map-markers.js', 'text/javascript']],
  ['/parity-player-event-tickets.js', ['parity-player-event-tickets.js', 'text/javascript']],
  ['/parity-smuggler-contraband-routes.js', ['parity-smuggler-contraband-routes.js', 'text/javascript']],
  ['/parity-space-pilot-training.js', ['parity-space-pilot-training.js', 'text/javascript']],
  ['/parity-survey-sample-heatmap.js', ['parity-survey-sample-heatmap.js', 'text/javascript']],
  ['/parity-vendor-tax-economics.js', ['parity-vendor-tax-economics.js', 'text/javascript']],
  ['/parity-faction-perk-requisitions.js', ['parity-faction-perk-requisitions.js', 'text/javascript']],
  ['/parity-guild-city-elections.js', ['parity-guild-city-elections.js', 'text/javascript']],
  ['/parity-merchant-tent-barker.js', ['parity-merchant-tent-barker.js', 'text/javascript']],
  ['/parity-museum-curator-displays.js', ['parity-museum-curator-displays.js', 'text/javascript']],
  ['/parity-space-gunner-turrets.js', ['parity-space-gunner-turrets.js', 'text/javascript']],
  ['/parity-tailor-wearables-dyes.js', ['parity-tailor-wearables-dyes.js', 'text/javascript']],
]);

const PARITY_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PARITY_FORBIDDEN_ACTIONS = new Set([
  'applyMessage',
  'applyPacket',
  'reset',
  'subscribe',
  'getSnapshot',
  'ingestMessage',
  'ingestPacket',
  'tick',
  'dispose',
  'destroy',
]);
const PARITY_TIERS = new Set(['worldEnv', 'hud', 'interaction', 'combat', 'character', 'economy', 'galaxy', 'space']);
const PARITY_RATE_WINDOW_MS = 1000;
const PARITY_RATE_MAX = 30;
const parityRates = new Map();

function hasForbiddenParityKey(value, seen = new Set()) {
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenParityKey(value[i], seen)) return true;
    }
    return false;
  }
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i += 1) {
    if (PARITY_FORBIDDEN_KEYS.has(names[i])) return true;
    if (hasForbiddenParityKey(value[names[i]], seen)) return true;
  }
  return false;
}

function hasDuplicateHeader(req, targetName) {
  const lower = targetName.toLowerCase();
  const raw = req.rawHeaders;
  if (!Array.isArray(raw)) return false;
  let count = 0;
  for (let i = 0; i < raw.length; i += 2) {
    if (typeof raw[i] === 'string' && raw[i].toLowerCase() === lower) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

const SELECT_TOKEN_TTL_MS = 10 * 60 * 1000;
const SELECT_TOKEN_MAX = 64;
const SELECT_TOKEN_RE = /^[0-9a-f]{48}$/;

function isRootDocumentNavigation(req, origin) {
  if (hasDuplicateHeader(req, 'sec-fetch-dest') ||
      hasDuplicateHeader(req, 'sec-fetch-mode') ||
      hasDuplicateHeader(req, 'sec-fetch-site') ||
      hasDuplicateHeader(req, 'origin') ||
      hasDuplicateHeader(req, 'referer')) return false;
  const dest = req.headers['sec-fetch-dest'];
  const mode = req.headers['sec-fetch-mode'];
  const site = req.headers['sec-fetch-site'];
  const ref = req.headers.referer;
  if (typeof ref === 'string' && (
      ref === origin + '/native' ||
      ref.startsWith(origin + '/native/') ||
      ref.startsWith(origin + '/native?') ||
      ref.startsWith(origin + '/native#'))) return false;
  if (req.headers.origin !== undefined && req.headers.origin !== origin) return false;
  return dest === 'document' && mode === 'navigate' && (site === 'none' || site === 'same-origin');
}

function parseStrictIpv4IntLocal(ip) {
  if (typeof ip !== 'string' || ip.length < 7 || ip.length > 15) return -1;
  let addr = 0;
  let i = 0;
  for (let octet = 0; octet < 4; octet++) {
    if (i >= ip.length) return -1;
    const c0 = ip.charCodeAt(i);
    if (c0 < 48 || c0 > 57) return -1;
    let val = c0 - 48;
    i++;
    if (c0 !== 48) {
      let digits = 1;
      while (i < ip.length) {
        const c = ip.charCodeAt(i);
        if (c < 48 || c > 57) break;
        if (++digits > 3) return -1;
        val = val * 10 + (c - 48);
        i++;
      }
      if (val > 255) return -1;
    }
    if (octet < 3) {
      if (i >= ip.length || ip.charCodeAt(i) !== 46) return -1;
      i++;
    } else if (i !== ip.length) {
      return -1;
    }
    addr = ((addr << 8) | val) >>> 0;
  }
  return addr;
}

function classifyIpv4Local(ip) {
  const addr = parseStrictIpv4IntLocal(ip);
  if (addr < 0) return 'invalid';
  const a = addr >>> 24;
  const b = (addr >>> 16) & 0xff;
  const d = addr & 0xff;
  if (a === 0) return 'reserved';
  if (addr === 0xffffffff || d === 255) return 'broadcast';
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'private';
  if (a === 169 && b === 254) return 'link-local';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240) return 'reserved';
  return 'public';
}

function compileExplicitAllow(normalizedList) {
  const rules = normalizedList.map(entry => {
    const slash = entry.indexOf('/');
    const net = parseStrictIpv4IntLocal(entry.slice(0, slash));
    const bits = Number(entry.slice(slash + 1));
    const mask = bits === 32 ? 0xffffffff : (~(0xffffffff >>> bits)) >>> 0;
    return [net, mask];
  });
  if (!rules.length) return () => false;
  return ip => {
    const addr = parseStrictIpv4IntLocal(ip);
    if (addr < 0) return false;
    for (let i = 0; i < rules.length; i++) {
      if (((addr & rules[i][1]) >>> 0) === rules[i][0]) return true;
    }
    return false;
  };
}

function makeServerChoiceChecker(normalizedList, defaultHost) {
  const inAllowList = compileExplicitAllow(normalizedList);
  return (ip, { allowDefault = false } = {}) => {
    const kind = classifyIpv4Local(ip);
    if (kind === 'invalid') return { ok: false, reason: 'invalid', message: 'Invalid IPv4 address.' };
    if (kind === 'reserved' || kind === 'link-local' || kind === 'multicast' || kind === 'broadcast') {
      return { ok: false, reason: kind, message: `Refused ${kind} address (${ip}).` };
    }
    if (normalizedList.length > 0) {
      if (!inAllowList(ip)) {
        return { ok: false, reason: 'not-in-allow-list', message: `Refused address (${ip}): not permitted by SWG_UDP_ALLOW.` };
      }
      return { ok: true, reason: 'allow-list' };
    }
    if (kind === 'public') return { ok: true, reason: 'public' };
    if (allowDefault && defaultHost && ip === defaultHost) return { ok: true, reason: 'default' };
    return { ok: false, reason: kind, message: `Refused ${kind} address (${ip}). Set SWG_UDP_ALLOW to allow ${kind} servers.` };
  };
}

function injectSelectToken(htmlBuf, token) {
  const html = htmlBuf.toString('utf8');
  const idx = html.indexOf('</head>');
  if (idx === -1) return htmlBuf;
  const meta = `<meta name="swg-select-token" content="${token}">\n`;
  return Buffer.from(html.slice(0, idx) + meta + html.slice(idx), 'utf8');
}

const PARITY_RATE_MAX_KEYS = 64;

function allowParityRequest(sessionKey) {
  const now = performance.now();
  let bucket = parityRates.get(sessionKey);
  if (!bucket || now - bucket.start >= PARITY_RATE_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    parityRates.delete(sessionKey);
    if (parityRates.size >= PARITY_RATE_MAX_KEYS) {
      for (const [k, v] of parityRates) {
        if (now - v.start >= PARITY_RATE_WINDOW_MS) parityRates.delete(k);
      }
      while (parityRates.size >= PARITY_RATE_MAX_KEYS) {
        parityRates.delete(parityRates.keys().next().value);
      }
    }
    parityRates.set(sessionKey, bucket);
  }
  bucket.count += 1;
  return bucket.count <= PARITY_RATE_MAX;
}

const parityJsonReplacer = (_, v) => (typeof v === 'bigint' ? v.toString() : v);

function jsonParity(res, status, value, req) {
  if (res.destroyed || res.headersSent || res.writableEnded) return;
  if (status >= 400 && req && !req.complete &&
      (req.headers['transfer-encoding'] !== undefined ||
       (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0'))) {
    res.setHeader('Connection', 'close');
  }
  const body = Buffer.from(JSON.stringify(value, parityJsonReplacer));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
  });
  res.end(body);
}

async function readBody(req, limit, signal) {
  const declared = req.headers['content-length'];
  if (declared !== undefined) {
    if (typeof declared !== 'string' || !/^\d+$/.test(declared)) {
      const err = new LoginError('invalid');
      err.closeConnection = true;
      throw err;
    }
    const declaredLen = Number(declared);
    if (!Number.isSafeInteger(declaredLen) || declaredLen > limit) {
      const err = new LoginError('invalid');
      err.closeConnection = true;
      throw err;
    }
  }
  const abortError = () => {
    const err = new Error('Client aborted request body');
    err.name = 'AbortError';
    return err;
  };
  if (req.aborted || signal?.aborted) throw abortError();
  let first;
  let chunks;
  let length = 0;
  try {
    for await (const chunk of req) {
      if (req.aborted || signal?.aborted) throw abortError();
      if (chunk.length === 0) continue;
      length += chunk.length;
      if (length > limit) {
        const err = new LoginError('invalid');
        err.closeConnection = true;
        throw err;
      }
      if (first === undefined) first = chunk;
      else {
        chunks ??= [first];
        chunks.push(chunk);
      }
    }
  } catch (err) {
    if (err instanceof LoginError) throw err;
    if (req.aborted || signal?.aborted || err?.name === 'AbortError' ||
        err?.code === 'ECONNRESET' || err?.code === 'ERR_STREAM_PREMATURE_CLOSE') {
      throw abortError();
    }
    throw err;
  }
  if (req.aborted || signal?.aborted) throw abortError();
  try {
    const body = chunks ? Buffer.concat(chunks, length) : (first ?? Buffer.alloc(0));
    const data = JSON.parse(utf8Fatal.decode(body));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new LoginError('invalid');
  }
}

// One world event per line. A building's view carries the floor triangles of the visible cells:
// the largest stock case (cave cell r6 with its three links) is 0.77 MB for the floors alone,
// before props, nearby objects and inventory, so 1 MiB could end a valid session. 8 MiB is far above
// any real view and still bounds memory; the 1 MiB check on the queued buffer is unchanged.
const STREAM_MAX_LINE_BYTES = 8 * 1024 * 1024;
const STREAM_MAX_BUFFER_BYTES = 1024 * 1024;

function streamWorld(res, ticket, target, release, assets) {
  if (res.destroyed || res.headersSent || res.writableEnded) {
    ticket.token.fill(0);
    release();
    return;
  }
  const key = randomUUID();
  let heartbeat;
  let closed = false;
  let headersWritten = false;
  let onClose;
  function emit(event) {
    if (!headersWritten || res.destroyed || res.writableEnded) return;
    if (res.writableLength > STREAM_MAX_BUFFER_BYTES) return res.destroy();
    let line;
    try { line = JSON.stringify(event, parityJsonReplacer) + '\n'; }
    catch { return res.destroy(); }
    if (Buffer.byteLength(line, 'utf8') > STREAM_MAX_LINE_BYTES) return res.destroy();
    try { res.write(line); }
    catch { res.destroy(); }
  }
  const world = new World(ticket, emit, reason => {
    closed = true;
    clearInterval(heartbeat);
    parityRates.delete(key);
    if (onClose) res.off?.('close', onClose);
    release(key);
    if (headersWritten) {
      emit({ type: 'end', reason });
      if (!res.destroyed && !res.writableEnded) res.end();
    }
  }, assets);
  onClose = () => world.close();
  res.once('close', onClose);
  try {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'X-World-Session': key,
      'X-Accel-Buffering': 'no',
    });
    headersWritten = true;
  } catch {
    res.off?.('close', onClose);
    world.close();
    return;
  }
  if (res.destroyed || res.writableEnded) {
    res.off?.('close', onClose);
    world.close();
    return;
  }
  heartbeat = setInterval(() => emit({ type: 'heartbeat' }), 10000);
  heartbeat.unref?.();
  try { world.start(target); }
  catch { world.close('gameOffline'); return; }
  return closed ? undefined : { key, world };
}

const ERROR_STATUS = new Map([
  ['gameFiles', 409], ['noScene', 400], ['invalid', 400], ['invalidServer', 400],
  ['invalidMessage', 400], ['recipient', 400], ['letter', 400], ['notReady', 409],
  ['target', 409], ['invalidResponse', 400], ['range', 409], ['expired', 409],
  ['cooldown', 409], ['direction', 400], ['clock', 409], ['noFloor', 409],
  ['busy', 409], ['character', 403], ['rejected', 401],
  ['offline', 504], ['incomplete', 504], ['internal', 500],
]);

export function gateway(defaults = { host: '', port: '' }, game = new GameFiles(), { previewOnly = false, survey, fixtures, native, udpAllow, relayLog, resolveHost = dnsLookup, namedGraceMs } = {}) {
  // Operator allow-list of extra relay destinations (default deny outside loopback/RFC 1918).
  const udpAllowList = parseRelayAllowList(udpAllow);
  const baseRelayPolicy = relayPolicy(udpAllowList);
  const surveyEditions=previewOnly?['historical','hd'].filter(e=>studyFor(survey,e)):[];
  const fixtureEditions=surveyEditions.filter(e=>fixturesFor(fixtures,e,studyFor(survey,e)));
  const manual = defaults.host === '' && defaults.port === '' && defaults.gamePort == null;
  if (!manual && (!validHost(defaults.host) || !validPort(defaults.port) ||
      (defaults.gamePort != null && !validPort(defaults.gamePort)))) throw new Error('Invalid SWG login target.');
  const checkServerIp = makeServerChoiceChecker(udpAllowList, manual ? '' : defaults.host);
  const selectTokens = new Map();
  let selectedServer = null;
  let lastBlocked = null;
  let lastRefused = null;   // a game server address the player cannot approve (a private one, or outside SWG_UDP_ALLOW)
  let selectionEpoch = 0;
  // addresses the picked server itself names (its ConnectionServers), read from its own
  // replies by the relay; allowed without a click only for the relay session that saw them.
  let relay;
  const serverNamed = createServerNamed({
    allowList: udpAllowList,
    resolveHost,
    ...(namedGraceMs !== undefined && { graceMs: namedGraceMs }),
    onChange: () => { relay?.policyChanged?.(); },
  });
  const mintSelectToken = () => {
    const now = Date.now();
    for (const [k, exp] of selectTokens) {
      if (exp < now) selectTokens.delete(k);
    }
    while (selectTokens.size >= SELECT_TOKEN_MAX) {
      selectTokens.delete(selectTokens.keys().next().value);
    }
    const token = randomBytes(24).toString('hex');
    selectTokens.set(token, now + SELECT_TOKEN_TTL_MS);
    return token;
  };
  const consumeSelectToken = candidate => {
    if (typeof candidate !== 'string' || !SELECT_TOKEN_RE.test(candidate)) return false;
    const candBuf = Buffer.from(candidate, 'ascii');
    let matchedKey = null;
    let matchedExp = 0;
    for (const [k, exp] of selectTokens) {
      const keyBuf = Buffer.from(k, 'ascii');
      if (keyBuf.length === candBuf.length && timingSafeEqual(keyBuf, candBuf)) {
        matchedKey = k;
        matchedExp = exp;
      }
    }
    if (matchedKey === null) return false;
    selectTokens.delete(matchedKey);
    return matchedExp >= Date.now();
  };
  const recordBlocked = (ip, port) => {
    if (!selectedServer || typeof ip !== 'string') return;
    if (ip === selectedServer.ip || ip === selectedServer.connectionIp || serverNamed.has(ip)) return;
    if (!validHost(ip)) return;
    const validP = Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
    const verdict = checkServerIp(ip);
    if (!verdict.ok) { lastRefused = { ip, port: validP, reason: verdict.reason }; return; }
    const nextPort = validP || (lastBlocked?.ip === ip ? lastBlocked.port : 0);
    lastBlocked = { ip, port: nextPort, at: Date.now() };
  };
  const effectiveRelayAllow = ip => {
    if (!selectedServer) return baseRelayPolicy(ip);
    if (ip === selectedServer.ip) {
      return checkServerIp(ip, { allowDefault: Boolean(defaults.host && selectedServer.host === defaults.host) }).ok;
    }
    if (ip === selectedServer.connectionIp) {
      return checkServerIp(ip).ok;
    }
    return serverNamed.has(ip);
  };
  // The native WebAssembly client is opt-in (SWG_NATIVE_APP); offline previews never offer it.
  const activeRelaySessions = () => {
    const n = relay?.stats?.()?.activeSessions;
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  };
  const inGame = () => Boolean(active || activeRelaySessions() > 0);
  let nativeSignIn;
  const nativeRoute = native && !previewOnly
    ? createNativeApp({
        ...native,
        game,
        udpAllow: udpAllowList,
        udpStats: () => relay?.stats?.() ?? null,
        resolveHost: native.resolveHost ?? resolveHost,
        selectedServer: () => selectedServer,
        relayAllow: effectiveRelayAllow,
        onBlockedResolve: ip => recordBlocked(ip, 0),
      })
    : null;
  let pending;
  let choosing = false;
  let active;
  let cachedPort = -1, cachedLocal = '', cachedOrigin = '', cachedNativeEntries = null;
  let closing = false;
  const requestTimeout = 15000;
  const server = createServer({
    requestTimeout,
    connectionsCheckingInterval: Math.min(requestTimeout, 5000),
  }, async (req, res) => {
    const localPort = req.socket?.localPort ?? server.address()?.port;
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) { res.destroy(); return; }
    if (localPort !== cachedPort) {
      cachedPort = localPort;
      cachedLocal = '127.0.0.1:' + localPort;
      cachedOrigin = 'http://' + cachedLocal;
      cachedNativeEntries = null;
    }
    const local = cachedLocal;
    const origin = cachedOrigin;
    if (closing) res.setHeader('Connection', 'close');
    const rawUrl = req.url ?? '';
    const qIdx = rawUrl.indexOf('?');
    const reqPath = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
    const isNativePath = Boolean(nativeRoute && (reqPath === '/native' || reqPath.startsWith('/native/')));
    let baselineApplied = false;
    const applyBaselineHeaders = () => {
      if (baselineApplied) return;
      baselineApplied = true;
      res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader('Cache-Control', 'no-store');
    };
    if (!isNativePath) applyBaselineHeaders();
    const json = (status, data) => {
      if (res.destroyed || res.headersSent || res.writableEnded) return;
      if (status >= 400 && !req.complete &&
          (req.headers['transfer-encoding'] !== undefined ||
           (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0'))) {
        res.setHeader('Connection', 'close');
      }
      const body = Buffer.from(JSON.stringify(data));
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': body.length });
      res.end(body);
    };
    const applyNativeHeaders = () => {
      if (isNativePath) {
        cachedNativeEntries ??= Object.entries(nativeHeaders(localPort));
        for (const [k, v] of cachedNativeEntries) res.setHeader(k, v);
      }
    };
    if (req.socket?.remoteAddress !== '127.0.0.1' ||
        (req.socket?.localAddress !== undefined && req.socket.localAddress !== '127.0.0.1')) {
      applyNativeHeaders();
      return json(403, { error: 'origin' });
    }
    if (hasDuplicateHost(req)) {
      applyNativeHeaders();
      return json(400, { error: 'invalid' });
    }
    if (req.headers.host !== local) {
      applyNativeHeaders();
      return json(403, { error: 'origin' });
    }
    const controller = new AbortController();
    res.once('close', () => {
      if (!res.writableEnded) controller.abort();
      else if (closing) server.closeIdleConnections?.();
    });
    try {
      if (nativeRoute && await nativeRoute(req, res, controller.signal)) return;
      applyBaselineHeaders();
      const staticEntry = req.method === 'GET' ? files.get(req.url) : undefined;
      if (staticEntry) {
        const [file, type] = staticEntry;
        let data = file.startsWith(THREE_PREFIX)
          ? await readConfinedFile(THREE_DIR, file.slice(THREE_PREFIX.length))
          : await readConfinedFile(PUBLIC_DIR, file);
        if (res.destroyed || res.headersSent || res.writableEnded) return;
        if (req.url === '/' && !previewOnly && isRootDocumentNavigation(req, origin)) {
          data = injectSelectToken(data, mintSelectToken());
        }
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
        return res.end(data);
      }
      const noticeFile = req.method === 'GET' ? ROOT_NOTICES.get(req.url) : undefined;
      if (noticeFile) {
        let data;
        try { data = await readConfinedFile(ROOT_DIR, noticeFile); }
        catch { return json(404, { error: 'missing' }); }
        if (res.destroyed || res.headersSent || res.writableEnded) return;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': data.length });
        return res.end(data);
      }
      if (req.method === 'GET' && req.url === '/api/target') return json(200,
        previewOnly ? { host: '', port: '', previewOnly: true, survey: !!surveyEditions.length, ...(surveyEditions.length && {surveyEditions}),
          ...(fixtureEditions.length && {fixtureEditions}) } : nativeRoute ? { ...defaults, native: '/native/' } : defaults);
      // Offline mode has no world, login, check or action endpoint. An empty
      // hostname alone would still permit selecting a target in a POST.
      if (previewOnly && !PREVIEW_ROUTES.has(req.url))
        return json(404, { error: 'missing' });
      if (req.method === 'GET' && req.url === '/api/select-server') {
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin') return json(403, { error: 'origin' });
        const blocked = lastBlocked ? { ip: lastBlocked.ip, port: lastBlocked.port } : null;
        return json(200, {
          selected: selectedServer ? {
            host: selectedServer.host,
            ip: selectedServer.ip,
            port: selectedServer.port,
            ...(selectedServer.connectionIp && { connectionIp: selectedServer.connectionIp }),
            ...(serverNamed.list().length && { named: serverNamed.list() }),
          } : null,
          blocked,
          ...(selectedServer && (lastRefused || serverNamed.refused()) && { refused: { ...(lastRefused ?? serverNamed.refused()) } }),
        });
      }
      if (req.url === '/api/parity') {
        if (req.method !== 'GET' && req.method !== 'POST') return json(404, { error: 'missing' });
        if (hasDuplicateHeader(req, 'x-world-session') || hasDuplicateHeader(req, 'content-type')) return json(400, { error: 'invalid' });
        const site = req.headers['sec-fetch-site'];
        if (site !== undefined && site !== 'same-origin') return json(403, { error: 'origin' });
        if (req.method === 'POST') {
          if (req.headers.origin !== origin ||
              typeof req.headers['content-type'] !== 'string' ||
              req.headers['content-type'].split(';')[0].trim().toLowerCase() !== 'application/json') {
            return json(403, { error: 'origin' });
          }
        }
        if (!active || req.headers['x-world-session'] !== active.key) return json(403, { error: 'session' });
        const sessionKey = active.key;
        if (!allowParityRequest(sessionKey)) return json(429, { error: 'busy' });
        if (req.method === 'GET') {
          return jsonParity(res, 200, active.world.parityBridgeSnapshot(), req);
        }
        const data = await readBody(req, 2048, controller.signal);
        if (!active || active.key !== sessionKey) return json(403, { error: 'session' });
        if (!data || typeof data !== 'object' || Array.isArray(data) || hasForbiddenParityKey(data)) {
          throw new LoginError('invalid');
        }
        if (data.kind === 'snapshot') {
          for (const k of Object.keys(data)) {
            if (k !== 'kind' && k !== 'tier') throw new LoginError('invalid');
          }
          if (data.tier !== undefined && data.tier !== 'session' && !PARITY_TIERS.has(data.tier)) {
            throw new LoginError('invalid');
          }
          const snap = active.world.parityBridgeSnapshot();
          if (data.tier === 'session') return jsonParity(res, 200, { session: snap.session }, req);
          if (data.tier) return jsonParity(res, 200, { tier: data.tier, state: snap.tiers?.[data.tier] ?? null }, req);
          return jsonParity(res, 200, snap, req);
        }
        if (data.kind === 'reset') {
          if (Object.keys(data).length !== 1) throw new LoginError('invalid');
          active.world.resetParity();
          return jsonParity(res, 200, active.world.parityBridgeSnapshot(), req);
        }
        if (data.kind === 'dispatch') {
          for (const k of Object.keys(data)) {
            if (k !== 'kind' && k !== 'tier' && k !== 'action' && k !== 'args') throw new LoginError('invalid');
          }
          if (!PARITY_TIERS.has(data.tier) || typeof data.action !== 'string' || !/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(data.action) || PARITY_FORBIDDEN_KEYS.has(data.action) || PARITY_FORBIDDEN_ACTIONS.has(data.action)) {
            throw new LoginError('invalid');
          }
          const args = data.args === undefined ? [] : data.args;
          if (!Array.isArray(args) || args.length > 8) throw new LoginError('invalid');
          const result = active.world.parityAction(data.tier, data.action, args);
          const safeResult = result && typeof result === 'object' && 'error' in result && result.error != null
            ? { ...result, error: 'actionFailed' }
            : result;
          return jsonParity(res, 200, { ok: Boolean(result?.ok), result: safeResult }, req);
        }
        throw new LoginError('invalid');
      }
      if (req.method !== 'POST' || !POST_ROUTES.has(req.url)) {
        return json(404, { error: 'missing' });
      }
      const site = req.headers['sec-fetch-site'];
      if (hasDuplicateHeader(req, 'content-type')) return json(400, { error: 'invalid' });
      if (req.headers.origin !== origin ||
          (site !== undefined && site !== 'same-origin') ||
          typeof req.headers['content-type'] !== 'string' ||
          req.headers['content-type'].split(';')[0] !== 'application/json') {
        return json(403, { error: 'origin' });
      }
      const data = await readBody(req, req.url === '/api/action' ? 12288 : 2048, controller.signal);
      if (req.url === '/api/select-server' || req.url === '/api/allow-server') {
        if (hasDuplicateHeader(req, 'origin') || hasDuplicateHeader(req, 'sec-fetch-site')) {
          return json(403, { error: 'origin' });
        }
        if (hasForbiddenParityKey(data) || !consumeSelectToken(data.token)) {
          return json(403, { error: 'token', message: 'Invalid or expired page token. Reload the page.' });
        }
        const nextToken = () => mintSelectToken();
        const keys = Object.keys(data);
        if (req.url === '/api/allow-server') {
          if (keys.length !== 2 || !Object.hasOwn(data, 'host') || typeof data.host !== 'string' || !validHost(data.host)) {
            return json(400, { error: 'invalid', message: 'Invalid server approval request.', nextToken: nextToken() });
          }
          if (pending === '/api/select-server') return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
          if (!selectedServer || !lastBlocked || data.host !== lastBlocked.ip) {
            return json(409, { error: 'noBlockedServer', message: 'No matching blocked game server to allow.', nextToken: nextToken() });
          }
          const verdict = checkServerIp(data.host);
          if (!verdict.ok) {
            return json(403, { error: 'blockedAddress', reason: verdict.reason, message: verdict.message, nextToken: nextToken() });
          }
          selectedServer = Object.freeze({ ...selectedServer, connectionIp: data.host });
          lastBlocked = null;
          lastRefused = null;
          relay?.clearLastBlocked?.();
          nativeRoute?.invalidateSelection?.();
          relay?.policyChanged?.();
          return json(200, {
            selected: {
              host: selectedServer.host,
              ip: selectedServer.ip,
              port: selectedServer.port,
              connectionIp: selectedServer.connectionIp,
            },
            allowedHosts: [selectedServer.ip, selectedServer.connectionIp],
            blocked: null,
            nextToken: nextToken(),
          });
        }
        // POST /api/select-server
        if (keys.length === 2 && Object.hasOwn(data, 'clear') && data.clear === true) {
          if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
          if (pending || choosing) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
          selectionEpoch += 1;
          selectedServer = null;
          serverNamed.reset(null);
          lastBlocked = null;
          lastRefused = null;
          relay?.clearLastBlocked?.();
          nativeRoute?.invalidateSelection?.();
          relay?.policyChanged?.();
          return json(200, { selected: null, blocked: null, nextToken: nextToken() });
        }
        if (keys.length !== 2 || !Object.hasOwn(data, 'target')) {
          return json(400, { error: 'invalid', message: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.', nextToken: nextToken() });
        }
        if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
        if (pending || choosing) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
        const rawTarget = data.target;
        if (rawTarget && typeof rawTarget === 'object' && !Array.isArray(rawTarget) &&
            Object.keys(rawTarget).length === 2 && Object.hasOwn(rawTarget, 'host') && Object.hasOwn(rawTarget, 'port') &&
            typeof rawTarget.host === 'string' && validPort(rawTarget.port) &&
            parseStrictIpv4IntLocal(rawTarget.host) >= 0) {
          const directVerdict = checkServerIp(rawTarget.host, { allowDefault: Boolean(defaults.host && rawTarget.host === defaults.host) });
          if (!directVerdict.ok) {
            return json(403, { error: 'blockedAddress', reason: directVerdict.reason, message: directVerdict.message, nextToken: nextToken() });
          }
        }
        let named;
        try { named = destination(null, rawTarget); }
        catch {
          return json(400, { error: 'invalidServer', message: 'Enter an IPv4 address or host name and a UDP port from 1 to 65535.', nextToken: nextToken() });
        }
        const myEpoch = ++selectionEpoch;
        pending = req.url;
        let blockedVerdict = null;
        let resolved;
        try {
          resolved = await resolveDestination(named, resolveHost, 3000, ip => {
            const verdict = checkServerIp(ip, { allowDefault: Boolean(defaults.host && named.host === defaults.host && validHost(named.host)) });
            if (!verdict.ok && verdict.reason !== 'invalid' && !blockedVerdict) blockedVerdict = verdict;
            return verdict.ok;
          });
        } catch {
          if (controller.signal.aborted || res.destroyed) return;
          if (blockedVerdict) {
            return json(403, { error: 'blockedAddress', reason: blockedVerdict.reason, message: blockedVerdict.message, nextToken: nextToken() });
          }
          return json(400, { error: 'invalidServer', message: 'Could not resolve that server address to an IPv4 address.', nextToken: nextToken() });
        } finally {
          pending = undefined;
        }
        if (controller.signal.aborted || res.destroyed) return;
        if (inGame()) return json(409, { error: 'inWorld', message: 'Leave the game first', nextToken: nextToken() });
        if (myEpoch !== selectionEpoch) return json(409, { error: 'busy', message: 'Another request is in progress.', nextToken: nextToken() });
        selectedServer = Object.freeze({ host: named.host, ip: resolved.host, port: resolved.port, connectionIp: null });
        serverNamed.reset(selectedServer);
        lastBlocked = null;
        lastRefused = null;
        relay?.clearLastBlocked?.();
        nativeRoute?.invalidateSelection?.();
        relay?.policyChanged?.();
        return json(200, {
          selected: { host: selectedServer.host, ip: selectedServer.ip, port: selectedServer.port },
          allowedHosts: [selectedServer.ip],
          blocked: null,
          nextToken: nextToken(),
        });
      }
      if (req.url === '/api/native-sign-in') {
        if (!nativeRoute) return json(404, { error: 'missing' });
        const keys = Object.keys(data).sort().join();
        if (keys === 'take' && data.take === true) {
          const signIn = Date.now() < nativeSignIn?.until ? nativeSignIn : null;
          nativeSignIn = undefined;
          return json(200, signIn ? { username: signIn.username, password: signIn.password } : {});
        }
        if (keys !== 'password,username' || typeof data.username !== 'string' || typeof data.password !== 'string' ||
            !data.username || data.username.length > 64 || data.password.length > 128 ||
            /[\x00-\x1f\x7f]/.test(data.username + data.password)) throw new LoginError('invalid');
        nativeSignIn = { username: data.username, password: data.password, until: Date.now() + SIGN_IN_WAIT_MS };
        return json(200, { ok: true });
      }
      if (req.url === '/api/game-files') {
        let folder;
        if (data.action === 'edition') {
          if (!['historical','hd'].includes(data.edition) || Object.keys(data).length !== 2)
            throw new LoginError('invalid');
        } else if (data.action === 'use' || data.action === 'browse') {
          const drives = data.action === 'browse' && data.folder === '';
          folder = drives ? '' : installationFolder(data.folder, process.platform);
          // Only Windows has a drive list to start from.
          if (folder === undefined || Object.keys(data).length !== 2 || (drives && process.platform !== 'win32')) {
            throw new LoginError('invalid');
          }
        } else if (Object.keys(data).length !== 1 || !['status', 'choose', 'recheck'].includes(data.action)) {
          throw new LoginError('invalid');
        }
        if (data.action === 'status') return json(200, await game.status(!active && !pending));
        if (active) return json(409, { error: 'inWorld' });
        if (choosing || (pending && pending !== '/api/check')) return json(409, { error: 'busy' });
        if (data.action === 'browse') {
          const listing = await listFolders(folder, controller.signal);
          if (!res.destroyed) json(200, listing);
          return;
        }
        choosing = true;
        try {
          let result;
          if (data.action === 'edition') result = await game.selectEdition(data.edition, controller.signal);
          else if (data.action === 'recheck') result = await game.recheck(controller.signal);
          else result = await game.choose(controller.signal, folder);
          if (!res.destroyed) json(200, result);
          return;
        } finally { choosing = false; }
      }
      const sceneAssets = async () => {
        const assets = await game.requireAssets();
        const mode = req.headers['x-visual-edition'];
        if (mode != null && mode !== (assets.edition ?? 'historical')) throw new LoginError('gameFiles');
        return assets;
      };
      if (req.url === '/api/preview') {
        if (active) return json(409, { error: 'inWorld' });
        if (choosing || (pending && pending !== '/api/check')) return json(409, { error: 'busy' });
        const assets=await sceneAssets();
        if (Object.keys(data).length === 1) {
          if (data.scene === 'riverbank') return json(200, roriExhibit(assets,assets.riverbank));
          if (data.scene === 'rori' && assets.edition === 'hd') return json(200, roriScene(assets));
          if ((data.scene === 'survey'||data.scene === 'fixtures') && previewOnly) {
            const capture=studyFor(survey,assets.edition);
            const lab=data.scene === 'fixtures';
            const proof=lab && fixturesFor(fixtures,assets.edition,capture);
            if (!capture || (lab&&!proof)) return json(400,{error:'noScene'});
            const view=roriScene(assets,capture);
            if(lab){
              view.area='Rori material lab';
              view.field.fixtures=compileFixtures(assets,proof);
            }
            return json(200,view);
          }
        }
        if (data.scene !== undefined) return json(400, { error:'noScene' });
        return json(200, previewScene(assets, data.room));
      }
      if (req.url === '/api/visual') {
        const resource = await game.assets?.resource(data.key);
        if (res.destroyed || res.headersSent || res.writableEnded) return;
        if (!resource) return json(404, { error: 'missing' });
        if (resource.encoding) res.setHeader('Content-Encoding', resource.encoding);
        res.writeHead(200, { 'Content-Type': resource.type, 'Content-Length': resource.bytes.byteLength });
        return res.end(resource.bytes);
      }
      if (req.url === '/api/action') {
        if (!active || req.headers['x-world-session'] !== active.key) return json(403, { error: 'session' });
        return json(200, await active.world.action(data));
      }
      if (active && req.url !== '/api/check') return json(409, { error: 'inWorld' });
      if (pending || (choosing && req.url !== '/api/check')) return json(409, { error: 'busy' });
      // Support the packaged client's "server" field and the original "target" API.
      const { server: selected, target: original, ...payload } = data;
      if (selected !== undefined && original !== undefined) throw new LoginError('invalidServer');
      const named = destination(defaults, selected === undefined ? original : selected);
      if (req.url === '/api/check' && Object.keys(payload).length) throw new LoginError('invalid');
      pending = req.url;
      try {
        const target = await resolveDestination(named, resolveHost);
        let assets = req.url === '/api/check' ? undefined : await sceneAssets();
        if (req.url === '/api/enter') {
          const { id, galaxyId, ...credentials } = payload;
          if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) || !Number.isInteger(galaxyId)) {
            throw new LoginError('character');
          }
          const ticket = await exchange(target, credentials, { signal: controller.signal, selection: { id, galaxyId } });
          if (controller.signal.aborted || res.destroyed) return ticket.token.fill(0);
          if (closing) {
            ticket.token.fill(0);
            if (!res.headersSent && !res.writableEnded) res.setHeader('Connection', 'close');
            return json(503, { error: 'offline' });
          }
          try { assets = await sceneAssets(); }
          catch (error) { ticket.token.fill(0); throw error; }
          if (controller.signal.aborted || res.destroyed) return ticket.token.fill(0);
          if (closing) {
            ticket.token.fill(0);
            if (!res.headersSent && !res.writableEnded) res.setHeader('Connection', 'close');
            return json(503, { error: 'offline' });
          }
          active = streamWorld(res, ticket, { ...target, host: connectionHost(target.host, ticket.gameAddress, udpAllowList), gamePort: ticket.gamePort }, key => {
            if (active?.key === key) active = undefined;
          }, assets);
          return;
        }
        const result = await exchange(target, req.url === '/api/login' ? payload : null,
          { signal: controller.signal });
        json(200, result);
      } finally {
        pending = undefined;
      }
    } catch (error) {
      if (!(error instanceof LoginError) && (req.aborted || res.destroyed || controller.signal.aborted || error?.name === 'AbortError')) return;
      const code = error instanceof LoginError ? error.code : 'internal';
      const status = ERROR_STATUS.get(code) ?? 502;
      if (!res.destroyed && !res.headersSent && !res.writableEnded) {
        if (error?.closeConnection) res.setHeader('Connection', 'close');
        applyNativeHeaders();
        json(status, { error: code });
      }
    }
  });
  relay = previewOnly ? null : attachUdpRelay(server, {
    allow: effectiveRelayAllow,
    log: relayLog,
    observe: () => serverNamed.observer(),
    onBlocked: (ip, port) => recordBlocked(ip, port),
  });
  const nativeClose = server.close.bind(server);
  server.close = callback => {
    if (!closing) {
      closing = true;
      try { relay?.close?.(); } catch {}
      try { active?.world?.close?.(); } catch {}
      try { nativeRoute?.close?.()?.catch?.(() => {}); } catch {}
      server.closeIdleConnections?.();
    }
    return nativeClose(callback);
  };
  server.on('close', () => game.close?.());
  return server;
}

const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isMain) {
  let game;
  try {
  // package.json holds the oldest supported Node.js major version.
  const needed = Number(/\d+/.exec(manifest.engines.node)[0]);
  if (parseInt(process.versions.node) < needed)
    throw new Error(`This client needs Node.js ${needed} or newer. This is Node.js ${process.versions.node}. Install a newer version from https://nodejs.org/ and start again.`);
  const previewOnly = process.argv.includes('--preview-only');
  const target = previewOnly ? { host: '', port: '' } : await clientTarget();
  const survey = previewOnly ? await loadEditionSurveys({
    historical:process.env.SWG_RORI_STUDY, hd:process.env.SWG_RORI_HD_STUDY
  }) : undefined;
  const fixtures=survey ? await loadFixtures({
    historical:process.env.SWG_RORI_FIXTURES, hd:process.env.SWG_RORI_HD_FIXTURES
  }) : undefined;
  const webPort = Number(process.env.SWG_WEB_PORT || manifest.config.webPort);
  if (!validPort(webPort)) throw new Error('Invalid SWG_WEB_PORT.');
  // Without Three.js the start page loads, but its script cannot run and no button works.
  if (!['three.module.js', 'three.core.js'].every(name => existsSync(join(THREE_DIR, name))))
    throw new Error('Three.js is missing. Run this command in the client folder, then start again: npm ci --ignore-scripts\n' +
      'If you use the Windows package, extract the whole archive again.');
  game = previewOnly ? new GameFiles({file:process.env.SWG_PREVIEW_SETTINGS}) : new GameFiles();
  // Native WebAssembly client: --native-app <dir> or SWG_NATIVE_APP. Unset leaves /native off.
  const flag = process.argv.indexOf('--native-app');
  if (flag > 0 && flag !== process.argv.lastIndexOf('--native-app')) {
    throw Error('Duplicate --native-app flag. Give it only once.');
  }
  const nativeApp = flag > 0 ? process.argv[flag + 1] : process.env.SWG_NATIVE_APP;
  if (nativeApp && !previewOnly) {
    let resolvedApp;
    try {
      resolvedApp = realpathSync.native(nativeApp);
      if (!statSync(resolvedApp).isDirectory()) {
        throw Object.assign(new Error('ENOTDIR: --native-app path is not a directory.'), { code: 'ENOTDIR' });
      }
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'ERROR';
      throw Object.assign(new Error(`Invalid --native-app directory (${code}). Check --native-app or SWG_NATIVE_APP: it must be the folder that contains SwgClient.mjs and SwgClient.wasm.`), { code });
    }
  }
  const native = nativeApp ? {
    requiredArchives: NATIVE_REQUIRED_ARCHIVES, appDir: nativeApp, present: process.env.SWG_NATIVE_PRESENT || DEFAULT_NATIVE_PRESENT,
    artworkUrl: process.env.SWG_NATIVE_ARTWORK_URL,
    // Archive ids stay valid across gateway restarts while their files are unchanged.
    archiveIdSecret: loadArchiveIdSecret(process.env.SWG_NATIVE_ID_KEY ||
      fileURLToPath(new URL('./runtime/native-archive-id.key', import.meta.url))),
    // ?perf=1 frame records stay on this machine, in a folder git never tracks.
    perfDir: process.env.SWG_NATIVE_PERF_DIR || fileURLToPath(new URL('./runtime/perf/', import.meta.url)),
    // HD packs built from recipes: only with SWG_HD_RECIPES=1 and a published catalog. Otherwise nothing changes.
    hdPacks: process.env.SWG_HD_RECIPES === '1' && recipeCatalog?.published && recipeCatalog.packs?.length
      // Our own folders only: the player's game installation is read, never written.
      ? createHdPacks({ catalog: recipeCatalog, workDir: process.env.SWG_HD_RECIPE_DIR ||
          fileURLToPath(new URL('./runtime/hd-recipes/', import.meta.url)),
        packDir: process.env.SWG_HD_PACK_DIR || fileURLToPath(new URL('./runtime/hd-packs/', import.meta.url)) })
      : null,
    // The HD packs a player downloaded (npm run hd -- <tier> --use) stay in their HD library folder.
    hdLibrary: () => libraryRoot(),
  } : undefined;
  // A native app without indices.json starts with no game archives and then crashes: say so at once.
  if (native && !previewOnly && !existsSync(join(native.appDir, 'indices.json')))
    console.error('Native client: the native app folder has no indices.json, so /native/ cannot load game archives. ' +
      'Create it with: npm run pins -- --stock-dir <game folder> --out-indices <native app folder>/indices.json');
  const watch = process.argv.indexOf('--native-coverage');
  if (watch > 0) {
    if (!native || previewOnly || watch !== process.argv.lastIndexOf('--native-coverage'))
      throw Error('--native-coverage requires a native app and one watch list.');
    const { coverageCLI } = await import('./lib/native-coverage.js');
    native.coverage = coverageCLI(process.argv[watch + 1]);
  }
  const server = gateway(target,game,{previewOnly,survey,fixtures,native,udpAllow:process.env.SWG_UDP_ALLOW,relayLog:m=>console.log(m)});
  const hasCoverage = Boolean(native?.coverage);
  let shuttingDown = false;
  const shutdown = sig => {
    if (shuttingDown) return;
    shuttingDown = true;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(force);
      process.off('SIGINT', shutdown);
      process.off('SIGTERM', shutdown);
      if (hasCoverage) process.exit(0);
      process.kill(process.pid, sig);
    };
    const force = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, 1000);
    force.unref?.();
    if (!server.listening) {
      game.close?.();
      finish();
      return;
    }
    server.close(finish);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.on('error', error => {
    console.error('Cannot open the local web client on port %d (%s).', webPort, error.code);
    if (error.code === 'EADDRINUSE')
      console.error('Another program, or another copy of this client, is using that port. Close it, or set SWG_WEB_PORT to another number.');
    game.close?.();
    process.exitCode = 1;
  });
  server.listen(webPort, '127.0.0.1', () => {
    console.log('SWG Web Client   http://127.0.0.1:%d/', webPort);
    if (previewOnly) console.log('Offline preview only. Login and server connections are disabled.');
    else if (native) console.log('Native client   http://127.0.0.1:%d/native/', webPort);
    if (target.host) console.log('LoginServer      %s:%d   (UDP)', target.host, target.port);
    if (target.gamePort) console.log('ConnectionServer %s:%d   (UDP)', target.host, target.gamePort);
    console.log('Press Ctrl+C to stop.');
  });
  } catch (error) {
    try { game?.close?.(); } catch {}
    console.error(error?.code === 'invalidServer' ? 'The server in server-address.json is not valid. ' +
      'Correct it, or delete the file and enter the server in the browser.' : error?.message || String(error));
    process.exitCode = 1;
  }
}
