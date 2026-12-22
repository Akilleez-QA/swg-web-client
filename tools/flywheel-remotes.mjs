import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Inspect all effective push targets, including secondary pushurls. A normal
// clone of the fork is valid whether its remote is called origin or fork.
// Only return classifications. Remote URLs may contain local or private data.
const destination = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Akilleez-QA\/swg-web-client(?:\.git)?\/?$/i;
const GIT_REDIRECT_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
];
const MAX_GIT_BUFFER = 16 * 1024 * 1024;

function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of GIT_REDIRECT_VARS) delete env[key];
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_CONFIG_') || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key)) {
      delete env[key];
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1';
  return env;
}

const PROTECTED_ORIGIN_RE = /github\.com[/:]cekis(?:\/|$)/i;
const SPECIFIC_URL_PREFIX_RE = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/[^/]+|^[^@:/]+@[^:]+:[^/]+/i;

function isProtectedUrlRewrite(base, value, originUrls) {
  const b = String(base ?? '').trim();
  const v = String(value ?? '').trim();
  if (PROTECTED_ORIGIN_RE.test(b) || PROTECTED_ORIGIN_RE.test(v)) return true;
  const normBase = b.replace(/\/+$/, '').toLowerCase();
  const normVal = v.replace(/\/+$/, '').toLowerCase();
  for (const originUrl of originUrls) {
    const normOrigin = String(originUrl ?? '').trim().replace(/\/+$/, '').toLowerCase();
    if (!normOrigin || normOrigin === 'no_push') continue;
    if (normBase && (normOrigin.startsWith(normBase) || normBase.startsWith(normOrigin))) {
      if (SPECIFIC_URL_PREFIX_RE.test(normBase) || normBase === normOrigin) return true;
    }
    if (normVal && (normOrigin.startsWith(normVal) || normVal.startsWith(normOrigin))) {
      if (SPECIFIC_URL_PREFIX_RE.test(normVal) || normVal === normOrigin) return true;
    }
  }
  return false;
}

function checkOriginUrlRewrites(repoRoot, env = cleanGitEnv()) {
  const originUrls = [];
  for (const key of ['remote.origin.url', 'remote.origin.pushurl']) {
    const res = spawnSync('git', ['-C', repoRoot, 'config', '--get-all', '-z', '--', key], {
      encoding: 'utf8',
      env,
      maxBuffer: MAX_GIT_BUFFER,
    });
    if (res.status === 1 && !res.error && !res.signal) continue;
    if (res.status !== 0 || res.error || res.signal) {
      return { ok: false, state: 'invalid', reason: 'unable to verify origin URL config' };
    }
    for (const val of res.stdout.replace(/\0$/, '').split('\0')) {
      if (val && val !== 'no_push') originUrls.push(val);
    }
  }
  const rewrites = spawnSync('git', ['-C', repoRoot, 'config', '--get-regexp', '-z', '^url\\..*\\.(push)?insteadof$'], {
    encoding: 'utf8',
    env,
    maxBuffer: MAX_GIT_BUFFER,
  });
  if (rewrites.status === 1 && !rewrites.error && !rewrites.signal) {
    return { ok: true, state: 'ok', reason: null };
  }
  if (rewrites.status !== 0 || rewrites.error || rewrites.signal) {
    return { ok: false, state: 'invalid', reason: 'unable to verify git url rewrite rules' };
  }
  const raw = rewrites.stdout ? rewrites.stdout.replace(/\0$/, '').split('\0') : [];
  for (const entry of raw) {
    if (!entry) continue;
    const nl = entry.indexOf('\n');
    const key = nl >= 0 ? entry.slice(0, nl) : entry;
    const value = nl >= 0 ? entry.slice(nl + 1) : '';
    const match = /^url\.(.+)\.(?:push)?insteadof$/i.exec(key);
    if (!match) {
      return { ok: false, state: 'invalid', reason: 'unable to parse git url rewrite rule' };
    }
    if (isProtectedUrlRewrite(match[1], value, originUrls)) {
      return { ok: false, state: 'other', reason: 'git url rewrite targets protected origin URL' };
    }
  }
  return { ok: true, state: 'ok', reason: null };
}

export function runGateRemotes(repoRoot) {
  if (typeof repoRoot !== 'string' || !repoRoot || repoRoot.includes('\0')) {
    return { ok: false, targets: ['invalid'], head: null, branch: null };
  }
  const env = cleanGitEnv();
  const git = (...args) => {
    const res = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', env, maxBuffer: MAX_GIT_BUFFER });
    return res.status === 0 && !res.error && !res.signal ? res.stdout.replace(/\n$/, '') : null;
  };
  const head = git('rev-parse', '--short', 'HEAD');
  const branch = git('branch', '--show-current');
  const gitCommonDir = git('rev-parse', '--git-common-dir');
  const names = git('remote')?.split('\n').filter(Boolean) ?? [];
  const targetsByName = new Map();
  const targets = names.map(name => {
    const urls = git('remote', 'get-url', '--push', '--all', '--', name)?.split('\n');
    let cls;
    if (!urls || urls.length !== 1) cls = 'invalid';
    else if (urls[0] === 'no_push') cls = 'disabled';
    else cls = destination.test(urls[0]) ? 'fork' : 'other';
    targetsByName.set(name, cls);
    return cls;
  });

  if (gitCommonDir !== null) {
    // Reject remote.pushDefault and current branch remote/pushRemote if any
    // configured value does not resolve to an approved configured remote.
    const checkConfiguredRef = key => {
      const res = spawnSync('git', ['-C', repoRoot, 'config', '--get-all', '-z', '--', key], {
        encoding: 'utf8',
        env,
        maxBuffer: MAX_GIT_BUFFER,
      });
      if (res.status === 1 && !res.error && !res.signal) return;
      if (res.status !== 0 || res.error || res.signal) {
        targets.push('invalid');
        return;
      }
      for (const value of res.stdout.replace(/\0$/, '').split('\0')) {
        const cls = targetsByName.get(value) ?? 'invalid';
        if (cls !== 'fork' && cls !== 'disabled') targets.push(cls);
      }
    };
    checkConfiguredRef('remote.pushDefault');
    if (branch) {
      checkConfiguredRef(`branch.${branch}.pushRemote`);
      checkConfiguredRef(`branch.${branch}.remote`);
    }

    const rewriteCheck = checkOriginUrlRewrites(repoRoot, env);
    if (!rewriteCheck.ok && !targets.some(t => t === 'other' || t === 'invalid')) {
      targets.push(rewriteCheck.state === 'other' ? 'other' : 'invalid');
    }

    // Reject legacy .git/remotes/* and .git/branches/* files and any symlink/non-directory replacement.
    if (!gitCommonDir) {
      targets.push('invalid');
    } else {
      const commonDir = resolve(repoRoot, gitCommonDir);
      for (const legacyDir of ['remotes', 'branches']) {
        const legacyPath = join(commonDir, legacyDir);
        try {
          const st = lstatSync(legacyPath);
          if (st.isSymbolicLink() || !st.isDirectory()) {
            targets.push('invalid');
            continue;
          }
          if (readdirSync(legacyPath).length > 0) {
            targets.push('invalid');
          }
        } catch (err) {
          if (err?.code !== 'ENOENT') targets.push('invalid');
        }
      }
    }
  }

  return {
    ok: Boolean(head && branch && targets.includes('fork') && targets.every(t => t === 'fork' || t === 'disabled')),
    targets, head, branch,
  };
}
