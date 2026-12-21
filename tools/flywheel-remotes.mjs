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
];
const MAX_GIT_BUFFER = 16 * 1024 * 1024;

function cleanGitEnv() {
  const env = { ...process.env };
  for (const key of GIT_REDIRECT_VARS) delete env[key];
  return env;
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
