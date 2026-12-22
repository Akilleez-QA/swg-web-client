import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const FORBIDDEN_BRAND_RE = /l[e3]g[e3]nds|ledgend/i;

const FORBIDDEN_PRECU_SLUG_RE = new RegExp(
  [
    'pistoleer',
    'swordsman',
    'carbineer',
    'rifleman',
    'pikeman',
    'fencer',
    '(?:^|[-_])tka(?:[-_.]|$)',
    'combat-med',
    'bio-engineer',
    'bio-dna',
    'creature-handler',
    'creature-taming',
    'ranger-tracking',
    'scout-camp',
    'scout-forage',
    'squad-leader',
    'doctor-heal',
    'jedi-village',
    'jedi-padawan',
    'jedi-holocron',
    'skill-template-planner',
    'image-designer-studio',
    '(?:^|[-_/])frs(?:[-_.]|$)',
    'force-frs',
    'force-ranking',
    '(?:^|[-_/])artisan(?:[-_.]|$)',
    '(?:^|[-_/])brawler(?:[-_.]|$)',
    '(?:^|[-_/])marksman(?:[-_.]|$)',
    '(?:^|[-_/])scout(?:[-_.]|$)',
    'battle-fatigue',
    'stat-migration',
    'hologrind',
    'aurilia',
  ].join('|'),
  'i',
);

const FORBIDDEN_PRECU_CONTENT_RE = new RegExp(
  [
    'crafting_artisan_novice',
    'combat_brawler_novice',
    'combat_marksman_novice',
    'outdoors_scout_novice',
    'social_entertainer_novice',
    'science_medic_novice',
    'FRS_RANK_THRESHOLDS',
    '\\bbattleFatigue\\b',
    'battle fatigue',
    'Target HAM',
    'Mind Buff Total',
    '\\bmindBuff\\b',
    'Wound Chance',
    '\\bham_cost\\b',
    '\\bencumbranceReductionPct\\b',
    '\\bwoundsHealed\\b',
    '\\bCREO_POOL_NAMES\\b',
    '\\bcert_shipwright_novice\\b',
    '\\bcert_shipwright_master\\b',
    '\\beffectiveMaxHam\\b',
    '\\banyHamIncap\\b',
  ].join('|'),
);

const FORBIDDEN_SHOCK_WOUNDS_RE = /\bshockWounds\b/;

// Wire-protocol CREO struct definitions that legitimately carry shockWounds per Attributes/CREO layout.
const WIRE_SHOCK_WOUNDS_ALLOWLIST = new Set([
  'lib/parity/object-baselines.js',
  'lib/parity/protocol-simulator.js',
]);

// Non-L6 files pending cleanup by Coordinator / sibling lanes (delete each entry once fixed).
const PENDING_NON_L6_SLUG_ALLOWLIST = new Set([
]);

const PENDING_NON_L6_CONTENT_ALLOWLIST = new Set([
  'lib/parity/live-smuggler-slicing.js',
  'lib/parity/live-space-chassis-blueprints.js',
  'lib/parity/protocol-simulator.js',
  'lib/status.js',
  'public/parity-combat.js',
]);

const PENDING_NON_L6_SHOCK_WOUNDS_ALLOWLIST = new Set([
  'lib/parity/live-hud.js',
  'public/parity-hud.js',
]);

const UNSAFE_DOM_SINK_RE = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/;
const PUBLIC_LIB_IMPORT_RE = /from\s+['"]\.\.\/lib\//;

function listFiles(relDir, exts, filterFn = () => true) {
  const absDir = join(REPO_ROOT, relDir);
  if (!existsSync(absDir)) return [];
  return readdirSync(absDir)
    .filter((f) => exts.some((ext) => f.endsWith(ext)) && filterFn(f))
    .sort()
    .map((f) => join(relDir, f));
}

function listJs(relDir, filterFn = () => true) {
  return listFiles(relDir, ['.js', '.mjs'], filterFn);
}

test('SWG Source branding guard: zero forbidden legacy server names across lib, public, test, and docs', () => {
  const files = [
    ...listJs('lib'),
    ...listJs('lib/parity'),
    ...listJs('public'),
    ...listJs('public/native'),
    ...listJs('test', (f) => join('test', f) !== 'test/swg-source-era-guard.test.js'),
    ...listFiles('docs', ['.md']),
  ];
  const hits = [];
  for (const rel of files) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    if (FORBIDDEN_BRAND_RE.test(text)) hits.push(rel);
  }
  assert.deepEqual(hits, [], `forbidden branding term found in: ${hits.join(', ')}`);
});

test('SWG Source NGE era guard: zero Pre-CU profession filenames across lib, public, and test', () => {
  const files = [
    ...listJs('lib'),
    ...listJs('lib/parity'),
    ...listJs('public'),
    ...listJs('public/native'),
    ...listJs('test'),
  ];
  const hits = files.filter((rel) => FORBIDDEN_PRECU_SLUG_RE.test(rel) && !PENDING_NON_L6_SLUG_ALLOWLIST.has(rel));
  assert.deepEqual(hits, [], `Pre-CU filename detected: ${hits.join(', ')}`);
});

test('SWG Source NGE content guard: zero Pre-CU mechanics/terms outside wire-enum allowlist', () => {
  const files = [
    ...listJs('lib'),
    ...listJs('lib/parity'),
    ...listJs('public'),
    ...listJs('public/native'),
  ];
  const contentHits = [];
  const shockHits = [];
  for (const rel of files) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    const contentMatch = text.match(FORBIDDEN_PRECU_CONTENT_RE);
    if (contentMatch && !PENDING_NON_L6_CONTENT_ALLOWLIST.has(rel)) {
      contentHits.push(`${rel} (${contentMatch[0]})`);
    }
    if (
      FORBIDDEN_SHOCK_WOUNDS_RE.test(text)
      && !WIRE_SHOCK_WOUNDS_ALLOWLIST.has(rel)
      && !PENDING_NON_L6_SHOCK_WOUNDS_ALLOWLIST.has(rel)
    ) {
      shockHits.push(rel);
    }
  }
  assert.deepEqual(contentHits, [], `Pre-CU content detected: ${contentHits.join(', ')}`);
  assert.deepEqual(shockHits, [], `non-wire shockWounds usage detected: ${shockHits.join(', ')}`);
});

test('public/parity-*.js browser boundary and DOM safety guard', () => {
  const files = listJs('public', (f) => f.startsWith('parity-'));
  const libImports = [];
  const sinks = [];
  for (const rel of files) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    if (PUBLIC_LIB_IMPORT_RE.test(text)) libImports.push(rel);
    if (UNSAFE_DOM_SINK_RE.test(text)) sinks.push(rel);
  }
  assert.deepEqual(libImports, [], `public/parity-*.js must not import from ../lib/: ${libImports.join(', ')}`);
  assert.deepEqual(sinks, [], `unsafe DOM/eval sink found in: ${sinks.join(', ')}`);
});
