#!/usr/bin/env node
// Local publisher. Use a dedicated input tree, and keep it still during publication.
//   node tools/native-artwork.mjs stage --app DIR --from DIRECTORY
//   node tools/native-artwork.mjs status --app DIR
//   node tools/native-artwork.mjs clear --app DIR
// Clearing switches to an empty selection. Old blobs stay valid for readers.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearArtwork, stageArtwork, statusArtwork } from '../lib/native-artwork-store.js';

export { clearArtwork, stageArtwork, statusArtwork };

function check(ok, message) {
  if (!ok) throw Error(message);
}

function main([action, ...args]) {
  const usage = 'Use stage --app DIR --from DIRECTORY, clear --app DIR or status --app DIR';
  const opts = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    check((key === '--app' || (key === '--from' && action === 'stage')) &&
      !Object.hasOwn(opts, key.slice(2)) && value && !value.startsWith('--'), usage);
    opts[key.slice(2)] = value;
  }
  check(opts.app && (action === 'stage' ? opts.from : action === 'status' || action === 'clear'), usage);
  const run = action === 'clear' ? clearArtwork : action === 'stage' ? stageArtwork : statusArtwork;
  console.log(JSON.stringify(run(opts)));
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
