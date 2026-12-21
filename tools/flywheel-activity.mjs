// Read-only, offline report for the web client. No commit subjects, paths,
// user identities or remote details leave this process.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { activityGraphic } from './activity-graphic.mjs';

export const workBase = '34e5aba08ee16d4a171b108e784f0c3c31c510eb';
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const threshold = 100_000;
const empty = () => ({ commits: 0, added: 0, removed: 0, binaryFiles: 0, bulkCommits: 0,
  bulkLines: 0, testLines: 0, docLines: 0, otherLines: 0 });
function add(sum, item) {
  for (const key of Object.keys(sum)) sum[key] += item[key];
  return sum;
}

// --numstat -z leaves tabs and newlines inside names intact. Each commit
// starts with an extra NUL, followed by the hash and author timestamp.
export function parseChanges(data) {
  if (!data) return [];
  if (!data.startsWith('\0') || !data.endsWith('\0')) throw Error('Incomplete Git statistics.');
  const tokens = data.slice(0, -1).split('\0');
  const rows = [];
  for (let i = 0; i < tokens.length;) {
    const start = tokens[i++], hash = tokens[i++], stamp = tokens[i++];
    if (start !== '' || !/^[0-9a-f]{40}$/.test(hash) || !/^[0-9]{1,11}$/.test(stamp))
      throw Error('Invalid commit header.');
    const row = { ...empty(), commits: 1, time: Number(stamp) };
    while (i < tokens.length && tokens[i] !== '') {
      const match = /^\n?(\d+|-)\t(\d+|-)\t(.+)$/s.exec(tokens[i++]);
      if (!match) throw Error('Invalid file statistics.');
      const [, added, removed, path] = match;
      if (added === '-' && removed === '-') { row.binaryFiles++; continue; }
      const changes = Number(added) + Number(removed);
      if (!Number.isSafeInteger(changes)) throw Error('Invalid line count.');
      row.added += Number(added);
      row.removed += Number(removed);
      if (path.startsWith('test/')) row.testLines += changes;
      else if (path.startsWith('docs/') || /\.(md|mdx|rst)$/i.test(path)) row.docLines += changes;
      else row.otherLines += changes;
    }
    if (row.added + row.removed >= threshold) {
      row.bulkCommits = 1;
      row.bulkLines = row.added + row.removed;
      row.testLines = row.docLines = row.otherLines = 0;
    }
    rows.push(row);
  }
  return rows;
}

export function summarize(rows) {
  if (!rows.length) throw Error('The selected range contains no non-merge commits.');
  const times = rows.map(r => r.time).sort((a, b) => a - b);
  const first = times[0], last = times.at(-1);
  const duration = last - first;
  // Aligned, fixed-duration bins. Preserve empty periods and count the two
  // end bins as observed, even if only a fraction of the interval elapsed.
  const hour = 3600;
  const steps = [0.25, 1, 2, 3, 4, 6, 12, 24, 48, 96, 168, 336, 672].map(v => v * hour);
  const binSeconds = steps.find(n => Math.floor(last / n) - Math.floor(first / n) < 28)
    ?? Math.ceil(duration / (24 * 86400)) * 86400;
  const start = Math.floor(first / binSeconds) * binSeconds;
  const bins = Array.from({ length: 1 + Math.floor((last - start) / binSeconds) }, () => empty());
  for (const row of rows) add(bins[Math.floor((row.time - start) / binSeconds)], row);
  const totals = bins.reduce(add, empty());
  if (!Number.isSafeInteger(totals.added + totals.removed) ||
      totals.added + totals.removed !== totals.testLines + totals.docLines + totals.otherLines + totals.bulkLines)
    throw Error('Line counts did not reconcile.');
  const authorRate = duration ? Number((totals.commits * hour / duration).toFixed(2)) : null;
  return { clock: 'author', first, last, binSeconds, start, authorRate, bulkThreshold: threshold, totals, bins };
}

export function measure({ from = workBase, to = 'HEAD', cwd = defaultRoot } = {}) {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY'])
    delete env[k];
  const git = (...args) => {
    const r = spawnSync('git', ['--no-replace-objects', ...args], { cwd, encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024, timeout: 60_000, env });
    if (r.error || r.status !== 0) throw Error('Cannot read this local Git range. Use reachable commits in a full checkout.');
    return r.stdout;
  };
  function commit(ref) {
    if (ref !== 'HEAD' && !/^[0-9a-fA-F]{7,40}$/.test(ref)) throw Error('Choose HEAD or a hexadecimal commit ID.');
    const hash = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
    if (!/^[0-9a-f]{40}$/.test(hash)) throw Error('Invalid Git revision.');
    return hash;
  }
  const base = commit(from), tip = commit(to);
  git('merge-base', '--is-ancestor', base, tip);
  const data = git('log', '--no-merges', '--no-ext-diff', '--no-textconv', '--no-renames',
    '--no-notes', '--no-show-signature', '--no-color', '--format=%x00%H%x00%at',
    '--numstat', '-z', base + '..' + tip, '--');
  return { base, tip, ...summarize(parseChanges(data)) };
}

const help = `Usage: node tools/flywheel-activity.mjs [--from COMMIT] [--to COMMIT] [--svg]
Read local Git history and print aggregate development activity as JSON.
Use --svg to print a self-contained infographic instead.
The starting commit is excluded. The ending commit is included.
Defaults to the web client HD baseline through HEAD. Accepts 7–40 hex digits or HEAD.
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      from: { type: 'string' }, to: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      svg: { type: 'boolean' },
    } });
    if (values.help) process.stdout.write(help);
    else {
      const result = measure(values);
      process.stdout.write(values.svg ? activityGraphic(result) : JSON.stringify(result, null, 2) + '\n');
    }
  } catch (error) {
    process.stderr.write('Activity report failed. ' + error.message + '\n');
    process.exitCode = 1;
  }
}
