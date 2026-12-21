import { spawnSync } from 'node:child_process';

// Inspect all effective push targets, including secondary pushurls. A normal
// clone of the fork is valid whether its remote is called origin or fork.
// Only return classifications. Remote URLs may contain local or private data.
const destination = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Akilleez-QA\/swg-web-client(?:\.git)?\/?$/i;

export function runGateRemotes(repoRoot) {
  const git = (...args) => {
    const res = spawnSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8' });
    return res.status === 0 ? res.stdout.replace(/\r?\n$/, '') : null;
  };
  const head = git('rev-parse', '--short', 'HEAD');
  const branch = git('branch', '--show-current');
  const names = git('remote')?.split(/\r?\n/).filter(Boolean) ?? [];
  const targets = names.map(name => {
    const urls = git('remote', 'get-url', '--push', '--all', '--', name)?.split(/\r?\n/);
    if (!urls || urls.length !== 1) return 'invalid';
    if (urls[0] === 'no_push') return 'disabled';
    return destination.test(urls[0]) ? 'fork' : 'other';
  });
  return {
    ok: Boolean(head && branch && targets.includes('fork') && targets.every(t => t === 'fork' || t === 'disabled')),
    targets, head, branch,
  };
}
