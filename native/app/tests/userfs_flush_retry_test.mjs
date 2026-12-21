// userfs_flush_retry_test (SYS sweep, 21 Dec 2026; E5-497 claim 5): SWGUSERFS.queue()/flushState() of the tree's
// library_swg_userfs.js (argv[2]) with a fake IndexedDB. queue() starts no timer while a flush runs (the flush's
// completion picks the new ops up); when that flush FAILED, the ops queued meanwhile were stranded until some later
// unrelated write. Now the failure schedules their own flush. Also: success chains as before, a failed batch is not
// retried in a loop, and a timer-started failure leaves no unhandled rejection. Exit 0 = pass.
import { readFileSync } from 'node:fs';
const src = readFileSync(process.argv[2], 'utf8');
const method = name => {
  const m = src.match(new RegExp('\\n    ' + name + '\\(([^)]*)\\) \\{\\n([\\s\\S]*?)\\n    \\},'));
  return m ? { args: m[1], body: m[2] } : null;
};
let checks = 0, fails = 0;
const check = (ok, what) => { ++checks; if (!ok) { ++fails; console.log('FAIL ' + what); } else console.log('ok   ' + what); };
const unhandled = [];
process.on('unhandledRejection', e => unhandled.push(String(e)));

const logged = [];
function makeLib() {
  const lib = { STORE: 'files' };
  for (const name of ['queue', 'schedule', 'flushState']) {
    const m = method(name);
    if (!m) continue;
    lib[name] = new Function('SWGUSERFS', 'FS', 'MEMFS', 'err', `return function(${m.args}) {\n${m.body}\n};`)(lib, {}, {}, s => logged.push(s));
  }
  return lib;
}
// Fake IDB: each transaction completes or fails (per the plan) on a later macrotask; deletes land only on success.
function makeDb(plan) {
  const db = { txCount: 0, persistedDeletes: [] };
  db.transaction = () => {
    const outcome = plan[db.txCount] ?? 'ok';
    ++db.txCount;
    const pending = [];
    const tx = { error: null, objectStore: () => ({ delete: k => pending.push(k), put: () => {} }) };
    setTimeout(() => {
      if (outcome === 'ok') { db.persistedDeletes.push(...pending); tx.oncomplete(); }
      else { tx.error = new Error('quota'); tx.onerror(); }
    }, 5);
    return tx;
  };
  return db;
}
const newState = (db) => ({ db, ops: [], timer: 0, flushing: null, keys: new Set(['a.cfg', 'b.cfg', 'c.cfg']), inputs: new Map(),
  tracking: true, namespace: 'test', mountpoint: '/swg', stats: { flushes: 0, puts: 0, deletes: 0 } });
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms));

// 1. success path: a write during an in-flight flush is chained after it
{
  const lib = makeLib(), db = makeDb(['ok', 'ok']), st = newState(db);
  lib.queue(st, 'del', 'a.cfg');
  await settle(1);
  check(!!st.flushing, 'first flush in flight');
  lib.queue(st, 'del', 'b.cfg');
  await settle();
  check(db.txCount === 2 && st.ops.length === 0 && db.persistedDeletes.includes('b.cfg'), `success chains the queued op (tx=${db.txCount}, ops=${st.ops.length})`);
}
// 2. E5-497 claim 5: the in-flight flush fails; the op queued meanwhile still gets flushed
{
  const lib = makeLib(), db = makeDb(['fail', 'ok']), st = newState(db);
  lib.queue(st, 'del', 'a.cfg');
  await settle(1);
  lib.queue(st, 'del', 'b.cfg');
  await settle();
  check(db.txCount === 2, `failed flush schedules the queued op (tx=${db.txCount})`);
  check(st.ops.length === 0 && !st.timer && !st.flushing, `nothing stranded (ops=${st.ops.length} timer=${!!st.timer})`);
  check(db.persistedDeletes.includes('b.cfg') && !db.persistedDeletes.includes('a.cfg'), 'b.cfg persisted; the failed batch is not replayed');
  check(logged.some(s => s.includes('quota')), 'the failure is still logged');
}
// 3. a lone failing flush does not retry in a loop
{
  const lib = makeLib(), db = makeDb(['fail', 'fail', 'fail', 'fail']), st = newState(db);
  lib.queue(st, 'del', 'c.cfg');
  await settle(120);
  check(db.txCount === 1 && st.ops.length === 0 && !st.timer, `no retry loop (tx=${db.txCount})`);
}
await settle(20);
check(unhandled.length === 0, `no unhandled rejection from timer-started flushes (${unhandled.length})`);
console.log(`userfs_flush_retry_test: ${checks} checks, ${fails} failures`);
process.exit(fails ? 1 : 0);
