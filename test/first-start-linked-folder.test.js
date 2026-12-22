// A linked game folder stays refused, and the page says that the link is the reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { GameFiles, listFolders } from '../lib/game-files.js';

const source = readFileSync('public/client.js', 'utf8');
const start = source.indexOf('function fileIssue(');
const fileIssue = runInNewContext('const errors = {};' + source.slice(start, source.indexOf('\n}\n', start) + 3) + 'fileIssue');

test('a symlinked game folder is refused and the message says to choose the real one', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'swg-linked-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'game'));
  symlinkSync(join(root, 'game'), join(root, 'link'), 'junction');
  const files = new GameFiles({ file: join(root, 'game-folders.json'), client: '' });
  t.after(() => files.close());
  for (const result of [await files.choose(undefined, join(root, 'link')), await listFolders(join(root, 'link'))]) {
    assert.equal(result.issue, 'folder');
    assert.ok(!result.ready && !result.folders, 'still refused');
    assert.match(fileIssue(result), /is a link to another folder.*Choose the real folder/);
  }
  const absent = await files.choose(undefined, join(root, 'absent'));
  assert.equal(absent.issue, 'folder');
  assert.match(fileIssue(absent), /^That folder is unavailable\. Reconnect the drive/);
});
