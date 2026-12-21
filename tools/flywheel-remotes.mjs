import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Inspect all effective push targets, including secondary pushurls. A normal
// clone of the fork is valid whether its remote is called origin or fork.
// Only return classifications. Remote URLs may contain local or private data.
const destination = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Akilleez-QA\/swg-web-client(?:\.git)?\/?$/i;

export function runGateRemotes(repoRoot) {
  const git = (...args) => {
    const res = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' });
    return res.status === 0 ? res.stdout.replace(/\n$/, '') : null;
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
      const res = spawnSync('git', ['-C', repoRoot, 'config', '--get-all', '-z', '--', key], { encoding: 'utf8' });
      if (res.status === 1) return;
      if (res.status !== 0) {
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

    // Reject legacy .git/remotes/* files, which git resolves without listing in `git remote`.
    try {
      if (readdirSync(join(resolve(repoRoot, gitCommonDir), 'remotes')).length > 0) {
        targets.push('invalid');
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') targets.push('invalid');
    }
  }

  return {
    ok: Boolean(head && branch && targets.includes('fork') && targets.every(t => t === 'fork' || t === 'disabled')),
    targets, head, branch,
  };
}
