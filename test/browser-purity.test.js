import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';


function stripCommentsPreserveLines(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');
}

function findUnguardedBufferLines(src) {
  const lines = stripCommentsPreserveLines(src).split('\n');
  const unguarded = [];
  const guardStack = []; // brace depths where `if (typeof Buffer !== 'undefined') {` opened
  let braceDepth = 0;
  let pendingTernaryGuard = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hasGuardCheck = /typeof\s+Buffer\s*!==\s*'undefined'/.test(line);
    const strippedLine = line.replace(/typeof\s+Buffer\s*!==\s*'undefined'/g, '');
    const opensGuardBlock = /\bif\s*\(\s*typeof\s+Buffer\s*!==\s*'undefined'\s*\)\s*\{/.test(line);

    const insideGuardBlock = guardStack.length > 0;
    const isTernaryGuarded = pendingTernaryGuard && !hasGuardCheck;
    const hasBufferRef = /\bBuffer\b/.test(strippedLine);

    if (hasBufferRef && !insideGuardBlock && !isTernaryGuarded) {
      // Allow single-line ternary guard: `typeof Buffer !== 'undefined' ? Buffer.from(...) : ...`
      if (!(hasGuardCheck && /\?/.test(line))) {
        unguarded.push({ line: i + 1, text: line.trim() });
      }
    }

    if (opensGuardBlock) {
      guardStack.push(braceDepth + 1);
    }

    if (hasGuardCheck && !opensGuardBlock) {
      pendingTernaryGuard = !line.includes(';');
    } else if (pendingTernaryGuard && line.includes(';')) {
      pendingTernaryGuard = false;
    }

    for (let c = 0; c < line.length; c++) {
      if (line[c] === '{') {
        braceDepth++;
      } else if (line[c] === '}') {
        if (guardStack.length > 0 && braceDepth === guardStack[guardStack.length - 1]) {
          guardStack.pop();
        }
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }
  }
  return unguarded;
}

test('static Buffer guard rejects unguarded Buffer outside guard block or after closing brace', () => {
  const badAfterBlock = [
    'function f(x) {',
    "  if (typeof Buffer !== 'undefined') {",
    '    return Buffer.isBuffer(x)',
    '      ? x',
    '      : Buffer.from(x);',
    '  }',
    '  return Buffer.from(x);',
    '}',
  ].join('\n');
  assert.deepEqual(
    findUnguardedBufferLines(badAfterBlock).map((x) => x.line),
    [7],
  );
});

