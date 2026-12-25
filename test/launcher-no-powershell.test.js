// The Windows shortcuts work on a fresh Windows: no .ps1 file is run (the default execution policy
// refuses them), no policy is changed, and stop only ends the gateway this launcher started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromElsewhere, listenerPid, nativeAppArgs, startUrl, taskImage, webPort } from '../tools/launcher.mjs';
import { PICKER_COMMAND } from '../lib/game-files.js';

test('listenerPid finds the owner of the loopback listener only', () => {
  const text = [
    '',
    'Active Connections',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1000',
    '  TCP    127.0.0.1:8787         127.0.0.1:50000        ESTABLISHED     2222',
    '  TCP    127.0.0.1:18787        0.0.0.0:0              LISTENING       3333',
    '  TCP    127.0.0.1:8787         0.0.0.0:0              ABHÖREN         4321',
  ].join('\r\n');
  assert.equal(listenerPid(text, 8787), 4321, 'state word may be localized');
  assert.equal(listenerPid(text, 787), 0);
  assert.equal(listenerPid('', 8787), 0);
});

test('taskImage reads the image name of exactly that pid', () => {
  const text = '"node.exe","4321","Console","1","45,000 K"\r\n"notepad.exe","43210","Console","1","9,000 K"\r\n';
  assert.equal(taskImage(text, 4321), 'node.exe');
  assert.equal(taskImage(text, 43210), 'notepad.exe');
  assert.equal(taskImage('INFO: No tasks are running which match the specified criteria.', 4321), '');
});

test('nativeAppArgs needs a real native-app folder with both client files', t => {
  const root = mkdtempSync(join(tmpdir(), 'swg-launcher-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(nativeAppArgs(root), []);
  mkdirSync(join(root, 'native-app'));
  writeFileSync(join(root, 'native-app', 'SwgClient.mjs'), '');
  assert.deepEqual(nativeAppArgs(root), [], 'wasm missing');
  writeFileSync(join(root, 'elsewhere.wasm'), '');
  symlinkSync(join(root, 'elsewhere.wasm'), join(root, 'native-app', 'SwgClient.wasm'));
  assert.deepEqual(nativeAppArgs(root), [], 'linked wasm refused');
  rmSync(join(root, 'native-app', 'SwgClient.wasm'));
  writeFileSync(join(root, 'native-app', 'SwgClient.wasm'), '');
  assert.deepEqual(nativeAppArgs(root), ['--native-app', join(root, 'native-app')]);
});

test('webPort follows SWG_WEB_PORT, then package.json, and refuses bad ports', () => {
  assert.equal(webPort({ SWG_WEB_PORT: '9001' }), 9001);
  assert.equal(webPort({}), JSON.parse(readFileSync('package.json', 'utf8')).config.webPort);
  assert.throws(() => webPort({ SWG_WEB_PORT: '70000' }), /Invalid SWG_WEB_PORT/);
});

test('shortcuts and folder window never run a .ps1 file or change the policy', () => {
  for (const [rel, cmd] of [['Start Web Client.cmd', 'start'], ['Stop Web Client.cmd', 'stop'], ['Set Game Folder.cmd', 'folder']]) {
    const src = readFileSync(rel, 'utf8');
    assert.match(src, new RegExp(`^"%NODE_EXE%" "%~dp0tools\\\\launcher\\.mjs" ${cmd}$`, 'm'));
    assert.doesNotMatch(src, /powershell|ExecutionPolicy|Bypass|Unrestricted/i);
  }
  const files = readFileSync('lib/game-files.js', 'utf8');
  assert.doesNotMatch(files, /'-File'/, 'the folder window is not started from a script file');
  assert.match(files, /'-Command', PICKER_COMMAND/);
  assert.doesNotMatch(files, /ExecutionPolicy|Bypass|Unrestricted/i);
  assert.equal(PICKER_COMMAND.includes('$env:SWG_FOLDER_PICKER'), true, 'path passed in the environment, not quoted');
  const pkg = readFileSync('host/PackageClient.ps1', 'utf8');
  assert.match(pkg, /'tools\/launcher\.mjs'/);
});

test('a native app without indices.json is refused at packaging and named at gateway start', () => {
  const pkg = readFileSync('host/PackageClient.ps1', 'utf8');
  const guard = pkg.indexOf("throw 'NativeAppDir has no indices.json.");
  assert.ok(guard > 0 && guard < pkg.indexOf("foreach ($opt in 'indices.json','loose.json')"), 'refused before the optional files');
  const server = readFileSync('server.js', 'utf8');
  assert.match(server, /if \(native && !existsSync\(join\(native\.appDir, 'indices\.json'\)\)\)/);
  assert.match(server, /has no indices\.json\. HD packs already on this computer are not used where they are; the HD download in the game works and takes files from them\./);
});

test('start opens the start page and says when the game is missing', () => {
  assert.equal(startUrl(8787), 'http://127.0.0.1:8787/');
  const src = readFileSync('tools/launcher.mjs', 'utf8');
  assert.match(src, /console\.log\('SWG Web Client  %s', url\)/);
  assert.match(src, /if \(!args\.length\) console\.log\('The game itself is missing/);
  assert.match(src, /openBrowser\(url\)/);
});

test('start does not show another copy, such as an earlier version, as this one', () => {
  const netstat = '  TCP    127.0.0.1:8787         0.0.0.0:0              LISTENING       4242\r\n';
  assert.equal(fromElsewhere({ pid: 4242, port: 8787 }, 8787, netstat), false, 'started from this folder');
  assert.equal(fromElsewhere({ pid: 7, port: 8787 }, 8787, netstat), true, 'the one started here has ended');
  assert.equal(fromElsewhere(null, 8787, netstat), true, 'never started from this folder');
  assert.equal(fromElsewhere(null, 8787, ''), false, 'unknown: as before');
  const src = readFileSync('tools/launcher.mjs', 'utf8');
  assert.match(src, /if \(await probe\(port\)\) \{\s+if \(await otherCopy\(port\)\) \{/);
});
