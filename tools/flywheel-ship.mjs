#!/usr/bin/env node
// Rapid CPU-only fork commit/eval/ship helper for Akilleez-QA/swg-web-client.
// If present, origin must remain locked to no_push.
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CPU_ENV = {
  ...process.env,
  CUDA_VISIBLE_DEVICES: '',
  HIP_VISIBLE_DEVICES: '',
  LIBGL_ALWAYS_SOFTWARE: '1',
  __GLX_VENDOR_LIBRARY_NAME: 'mesa',
};
for (const key of [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_REPLACE_REF_BASE',
  'GIT_SHALLOW_FILE', 'GIT_CONFIG', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_EXEC_PATH', 'GIT_EXTERNAL_DIFF', 'GIT_ATTR_SOURCE', 'GIT_TEMPLATE_DIR',
  'GIT_PAGER', 'GIT_CEILING_DIRECTORIES', 'GIT_DISCOVERY_ACROSS_FILESYSTEM',
  'GIT_SSH', 'GIT_SSH_COMMAND', 'GIT_ASKPASS', 'SSH_ASKPASS', 'GIT_PROXY_COMMAND',
  'LD_PRELOAD', 'LD_LIBRARY_PATH',
]) {
  delete CPU_ENV[key];
}
for (const key of Object.keys(CPU_ENV)) {
  if (key.startsWith('GIT_CONFIG_') || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key)) {
    delete CPU_ENV[key];
  }
}
CPU_ENV.GIT_CONFIG_NOSYSTEM = '1';

function formatStatus(res) {
  if (res.error) return res.error.code || res.error.message;
  if (res.signal) return `signal ${res.signal}`;
  return String(res.status);
}

function safeText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try { return String(value); } catch { return '[unserializable]'; }
}

function redactSecrets(text) {
  return safeText(text)
    .replace(/(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s'"`<>]*)/gi, url => {
      const schemeEnd = url.indexOf('://') + 3;
      let rest = url.slice(schemeEnd);
      const slash = rest.search(/[/\\?#]/);
      const authority = slash >= 0 ? rest.slice(0, slash) : rest;
      const at = authority.lastIndexOf('@');
      if (at >= 0) rest = '[REDACTED]@' + rest.slice(at + 1);
      const qf = rest.search(/[?#]/);
      if (qf >= 0) rest = rest.slice(0, qf) + '[REDACTED]';
      return url.slice(0, schemeEnd) + rest;
    })
    .replace(/(?<![^\s@:/'"`<>])[^\s@:/'"`<>]+:[^\s@:/'"`<>]+@/g, '[REDACTED]@')
    .replace(/((?:Authorization|Proxy-Authorization)\s*:\s*)(?:(?:Basic|Bearer|Digest|Token|ApiKey)\s+)?[^\r\n]+/gi, (m, prefix) => {
      const scheme = /^(?:Basic|Bearer|Digest|Token|ApiKey)\s+/i.exec(m.slice(prefix.length));
      return scheme ? `${prefix}${scheme[0]}[REDACTED]` : `${prefix}[REDACTED]`;
    })
    .replace(/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/((?:X-Api-Key|Api-Key)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|api_key|apikey|secret|client_secret|password|passwd|pwd|sig|signature|jwt|session|security_token)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(^|[\s'"`(\[,;]|--)((?:token|access_token|api_key|apikey|client_secret|password|passwd|pwd|secret|sig|signature|jwt|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^\s&'"`<>#,;\])]+/gi, '$1$2[REDACTED]')
    .replace(/(file:\/\/)[^\s'"`<>)]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+)'(?:\/|[A-Za-z]:\\)[^']*'/gi, "$1'[PATH]'");
}

function run(cmd, args, { allowFail = false } = {}) {
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: CPU_ENV,
    maxBuffer: 16 * 1024 * 1024,
  });
  if ((res.status !== 0 || res.error || res.signal) && !allowFail) {
    throw Error(redactSecrets(`${cmd} ${args.join(' ')} failed (${formatStatus(res)}):\n${res.stdout || ''}\n${res.stderr || ''}`));
  }
  return res;
}

function ensureNoRebaseInProgress() {
  const states = [
    ['rebase-merge', 'rebase'],
    ['rebase-apply', 'rebase'],
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
    ['BISECT_LOG', 'bisect'],
  ];
  for (const [entry, label] of states) {
    const p = resolve(repoRoot, run('git', ['rev-parse', '--git-path', entry]).stdout.trim());
    if (lstatSync(p, { throwIfNoEntry: false })) {
      throw Error(`ABORT: existing ${label} state found (${entry}); finish or abort it before running flywheel-ship.`);
    }
  }
}

function abortRebase() {
  const res = run('git', ['rebase', '--abort'], { allowFail: true });
  if (res.status !== 0 || res.error || res.signal) {
    return `\nWARNING: git rebase --abort failed (${formatStatus(res)}): ${redactSecrets((res.stderr || res.stdout || '').trim())}`;
  }
  return '';
}

function updateLocalFlywheelBranch(head) {
  const sym = run('git', ['symbolic-ref', '-q', 'HEAD'], { allowFail: true });
  if (sym.status === 0 && sym.stdout.trim() === 'refs/heads/local/akilleez-flywheel') return;
  run('git', ['branch', '-f', 'local/akilleez-flywheel', head]);
}

function parseMsg(argv) {
  let shortMsg = null;
  let longMsg = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--message') {
      const val = argv[i + 1];
      if (val && val.trim()) longMsg = val;
      i++;
    } else if (a.startsWith('--message=')) {
      const val = a.slice('--message='.length);
      if (val && val.trim()) longMsg = val;
    } else if (a === '-m') {
      const val = argv[i + 1];
      if (val && val.trim()) shortMsg = val;
      i++;
    }
  }
  return longMsg ?? shortMsg;
}

const FORK_PUSH_RE = /^https:\/\/github\.com\/Akilleez-QA\/swg-web-client(?:\.git)?$/;

function checkDestinations() {
  const remoteOut = run('git', ['remote']).stdout.replace(/\n$/, '');
  const names = remoteOut ? remoteOut.split('\n') : [];
  const urls = name => {
    const out = run('git', ['remote', 'get-url', '--push', '--all', '--', name]).stdout;
    return out.replace(/\n$/, '').split('\n');
  };
  // A fresh git clone -o fork has no upstream remote. When present it
  // must stay disabled, even if somebody has configured several pushurls.
  const origin = names.includes('origin') ? urls('origin') : null;
  if (origin && (origin.length !== 1 || origin[0] !== 'no_push'))
    throw Error('ABORT: origin push URL is unexpected, expected no_push');
  const fork = names.includes('fork') ? urls('fork') : [];
  if (fork.length !== 1 || !FORK_PUSH_RE.test(fork[0]))
    throw Error('ABORT: fork push URL is missing or unexpected, expected Akilleez-QA/swg-web-client');
  const allowedRemotes = new Set(['fork']);
  if (origin) allowedRemotes.add('origin');
  for (const name of names) {
    if (allowedRemotes.has(name)) continue;
    const other = urls(name);
    if (other.length !== 1 || (other[0] !== 'no_push' && !FORK_PUSH_RE.test(other[0])))
      throw Error(`ABORT: unexpected push destination configured for remote "${name}"`);
    allowedRemotes.add(name);
  }
  const checkConfiguredRef = key => {
    const res = run('git', ['config', '--get-all', '-z', '--', key], { allowFail: true });
    if (res.status === 1 && !res.error && !res.signal) return;
    if (res.status !== 0 || res.error || res.signal)
      throw Error(`ABORT: unable to verify git config key ${key}`);
    for (const value of res.stdout.replace(/\0$/, '').split('\0')) {
      if (!allowedRemotes.has(value))
        throw Error(`ABORT: ${key} points to an unapproved remote`);
    }
  };
  checkConfiguredRef('remote.pushDefault');
  const branchRes = run('git', ['branch', '--show-current'], { allowFail: true });
  const branch = branchRes.status === 0 && !branchRes.error && !branchRes.signal ? branchRes.stdout.trim() : '';
  if (branch) {
    checkConfiguredRef(`branch.${branch}.pushRemote`);
    checkConfiguredRef(`branch.${branch}.remote`);
  }
  // Inline self-contained check (flywheel-ship.mjs may be copied standalone in tests).
  const decodeSafe = s => {
    let out = String(s ?? '');
    for (let i = 0; i < 16; i++) {
      const next = out.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      if (next === out) break;
      out = next;
    }
    return out;
  };
  const protectedOriginRe = /github\.com\.?(?::\d{1,5})?[/:]+cekis(?:\/|$|[?#])/i;
  const matchesProtectedOrigin = raw => {
    const text = String(raw ?? '').trim();
    return Boolean(text) && (protectedOriginRe.test(text) || protectedOriginRe.test(decodeSafe(text)));
  };
  const specificPrefixRe = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/[^/]+|^[^@:/]+@[^:]+:[^/]+/i;
  const originUrls = [];
  for (const key of ['remote.origin.url', 'remote.origin.pushurl']) {
    const oRes = run('git', ['config', '--get-all', '-z', '--', key], { allowFail: true });
    if (oRes.status === 1 && !oRes.error && !oRes.signal) continue;
    if (oRes.status !== 0 || oRes.error || oRes.signal)
      throw Error('ABORT: unable to verify origin URL config');
    for (const val of oRes.stdout.replace(/\0$/, '').split('\0')) {
      if (val && val !== 'no_push') originUrls.push(val);
    }
  }
  const rewriteRes = run('git', ['config', '--get-regexp', '-z', '^url\\..*\\.(push)?insteadof$'], { allowFail: true });
  if (rewriteRes.status !== 1 && (rewriteRes.status !== 0 || rewriteRes.error || rewriteRes.signal)) {
    throw Error('ABORT: unable to verify git url rewrite rules');
  }
  if (rewriteRes.status === 0) {
    for (const entry of rewriteRes.stdout.replace(/\0$/, '').split('\0')) {
      if (!entry) continue;
      const nl = entry.indexOf('\n');
      const key = nl >= 0 ? entry.slice(0, nl) : entry;
      const value = nl >= 0 ? entry.slice(nl + 1) : '';
      const match = /^url\.(.+)\.(?:push)?insteadof$/i.exec(key);
      if (!match) throw Error('ABORT: unable to parse git url rewrite rule');
      const b = match[1].trim();
      const v = value.trim();
      let blocked = matchesProtectedOrigin(b) || matchesProtectedOrigin(v);
      if (!blocked) {
        const normBase = b.replace(/\/+$/, '').toLowerCase();
        const normVal = v.replace(/\/+$/, '').toLowerCase();
        for (const originUrl of originUrls) {
          const normOrigin = String(originUrl ?? '').trim().replace(/\/+$/, '').toLowerCase();
          if (!normOrigin || normOrigin === 'no_push') continue;
          if (normBase && (normOrigin.startsWith(normBase) || normBase.startsWith(normOrigin)) &&
              (specificPrefixRe.test(normBase) || normBase === normOrigin)) {
            blocked = true;
            break;
          }
          if (normVal && (normOrigin.startsWith(normVal) || normVal.startsWith(normOrigin)) &&
              (specificPrefixRe.test(normVal) || normVal === normOrigin)) {
            blocked = true;
            break;
          }
        }
      }
      if (blocked) throw Error('ABORT: git url rewrite targets protected origin URL');
    }
  }
  const commonOut = run('git', ['rev-parse', '--git-common-dir']).stdout.trim();
  if (!commonOut) throw Error('ABORT: unable to resolve git common dir');
  const commonDir = resolve(repoRoot, commonOut);
  for (const legacyDir of ['remotes', 'branches']) {
    const legacyPath = join(commonDir, legacyDir);
    try {
      const st = lstatSync(legacyPath);
      if (st.isSymbolicLink() || !st.isDirectory())
        throw Error(`ABORT: legacy .git/${legacyDir} must not be a symlink or non-directory`);
      if (readdirSync(legacyPath).length > 0)
        throw Error(`ABORT: legacy .git/${legacyDir} entries are not permitted`);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
  }
  return origin ? 'no_push' : 'absent';
}

function checkedHead() {
  if (run('git', ['status', '--porcelain']).stdout)
    throw Error('Local edits appeared during publication. Keep the checkout clean and rerun.');
  return run('git', ['rev-parse', 'HEAD']).stdout.trim();
}

function evaluate(retry) {
  const head = checkedHead();
  const result = run(process.execPath, ['tools/flywheel-eval.mjs'], { allowFail: true });
  process.stdout.write(result.stdout || '');
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0 || result.error || result.signal)
    throw Error(`flywheel-eval failed${retry ? ' on retry' : ''} (${formatStatus(result)}); nothing pushed.`);
  if (checkedHead() !== head)
    throw Error('HEAD changed during evaluation. Rerun with the new commit.');
  return head;
}

function main() {
  const msg = parseMsg(process.argv.slice(2));
  const originState = checkDestinations();
  ensureNoRebaseInProgress();

  // Evaluate precisely the selected revision. Never collect unrelated files.
  const dirty = run('git', ['status', '--porcelain']).stdout.trim();
  if (dirty) {
    if (!msg) throw Error('Working tree is dirty; pass -m "<message>" to commit or clean first.');
    const unselected = run('git', ['diff', '--name-only', '-z']).stdout ||
      run('git', ['ls-files', '--others', '--exclude-standard', '-z']).stdout;
    if (unselected) throw Error('Unstaged or untracked files remain. Stage the intended changes in a clean checkout.');
    run('git', ['diff', '--cached', '--check']);
    run('git', ['commit', '-m', msg]);
  }

  // Fetch and rebase cleanly onto fork/main if fork moved
  run('git', ['fetch', 'fork', '--no-tags']);
  const before = run('git', ['rev-parse', 'HEAD']).stdout.trim();
  const forkMain = run('git', ['rev-parse', 'refs/remotes/fork/main']).stdout.trim();
  const mb = run('git', ['merge-base', '--is-ancestor', forkMain, before], { allowFail: true });
  if (mb.error || mb.signal || (mb.status !== 0 && mb.status !== 1)) {
    throw Error(redactSecrets(`git merge-base --is-ancestor failed (${formatStatus(mb)}):\n${mb.stdout || ''}\n${mb.stderr || ''}`));
  }
  const isAncestor = mb.status === 0;
  let rebased = false;
  if (!isAncestor) {
    const rb = run('git', ['rebase', 'refs/remotes/fork/main'], { allowFail: true });
    if (rb.status !== 0 || rb.error || rb.signal) {
      const warn = abortRebase();
      throw Error(redactSecrets(`Rebase onto fork/main failed:\n${rb.stdout || ''}\n${rb.stderr || ''}${warn}`));
    }
    rebased = true;
  }

  // Fast-forward push to fork/main and fork/hd-remaster-64bit (retry up to 3x on concurrent push)
  let attempts = 0;
  while (true) {
    attempts++;
    // Always push the evaluated object ID, including after a retry rebase.
    const head = evaluate(attempts > 1);
    const short = head.slice(0, 7);
    checkDestinations();
    const pushMain = run('git', ['push', 'fork', `${head}:refs/heads/main`], { allowFail: true });
    if (pushMain.status === 0 && !pushMain.error && !pushMain.signal) {
      checkDestinations();
      const pushHd = run('git', ['push', 'fork', `${head}:refs/heads/hd-remaster-64bit`], { allowFail: true });
      if (pushHd.status !== 0 || pushHd.error || pushHd.signal) {
        throw Error(redactSecrets(`Partial push: fork/main was already pushed to ${short}, but git push fork ${head}:refs/heads/hd-remaster-64bit failed (${formatStatus(pushHd)}):\n${pushHd.stdout || ''}\n${pushHd.stderr || ''}`));
      }
      try {
        updateLocalFlywheelBranch(head);
      } catch (err) {
        throw Error(redactSecrets(`Remote push complete (${short} -> fork/main & fork/hd-remaster-64bit), but updating local/akilleez-flywheel failed: ${err.message}`));
      }
      console.log(`flywheel:ship: PUSHED ${short} -> fork/main & fork/hd-remaster-64bit (rebased=${rebased}, attempts=${attempts}, origin=${originState})`);
      break;
    }
    const err = (pushMain.stderr || '') + (pushMain.stdout || '');
    const isRace = !pushMain.error && !pushMain.signal && /(?:non-fast-forward|fetch first)/i.test(err);
    if (!isRace || attempts >= 3) {
      throw Error(redactSecrets(`git push fork ${head}:refs/heads/main failed (${formatStatus(pushMain)}):\n${err}`));
    }
    run('git', ['fetch', 'fork', '--no-tags']);
    const rb = run('git', ['rebase', 'refs/remotes/fork/main'], { allowFail: true });
    if (rb.status !== 0 || rb.error || rb.signal) {
      const warn = abortRebase();
      throw Error(redactSecrets(`Retry rebase onto fork/main failed:\n${rb.stdout || ''}\n${rb.stderr || ''}${warn}`));
    }
    rebased = true;
  }
}

try {
  main();
} catch (err) {
  console.error('flywheel:ship error:', redactSecrets(err?.message || String(err)));
  process.exit(1);
}
