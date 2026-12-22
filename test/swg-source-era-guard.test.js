import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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
  ].join('|'),
  'i',
);

const UNSAFE_DOM_SINK_RE = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\b/;
const PUBLIC_LIB_IMPORT_RE = /from\s+['"]\.\.\/lib\//;

function listJs(relDir, filterFn = () => true) {
  return readdirSync(join(REPO_ROOT, relDir))
    .filter((f) => f.endsWith('.js') && filterFn(f))
    .sort()
    .map((f) => join(relDir, f));
}

test('SWG Source branding guard: zero forbidden legacy server names across parity modules, panels, tests, and docs', () => {
  const files = [
    ...listJs('lib/parity'),
    ...listJs('public', (f) => f.startsWith('parity-')),
    ...listJs('test', (f) => f.startsWith('parity-')),
    'docs/PARITY.md',
  ];
  const hits = [];
  for (const rel of files) {
    const text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    if (FORBIDDEN_BRAND_RE.test(text)) hits.push(rel);
  }
  assert.deepEqual(hits, [], `forbidden branding term found in: ${hits.join(', ')}`);
});

test('SWG Source NGE era guard: zero Pre-CU profession filenames in lib/parity, public, or test', () => {
  const files = [
    ...listJs('lib/parity'),
    ...listJs('public'),
    ...listJs('test'),
  ];
  const hits = files.filter((rel) => FORBIDDEN_PRECU_SLUG_RE.test(rel));
  assert.deepEqual(hits, [], `Pre-CU filename detected: ${hits.join(', ')}`);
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
