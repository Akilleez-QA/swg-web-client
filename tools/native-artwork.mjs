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

function redactSecrets(text) {
  return String(text ?? '')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"`<>]*@/gi, '$1[REDACTED]@')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s'"`<>?#]+)[?#][^\s'"`<>]*/gi, '$1[REDACTED]')
    .replace(/([^\s@:/'"`<>]+:[^\s@:/'"`<>]+@)/g, '[REDACTED]@')
    .replace(/((?:Authorization|Proxy-Authorization)\s*:\s*(?:Basic|Bearer|Digest|token)\s+)\S+/gi, '$1[REDACTED]')
    .replace(/((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:token|access_token|auth|key|secret|password|sig|signature)=)[^&\s'"`<>#]+/gi, '$1[REDACTED]')
    .replace(/(file:\/\/)[^\s'"`<>)]+/gi, '$1[REDACTED]')
    .replace(/(,\s*[a-z]{2,16}\s+)'(?:\/|[A-Za-z]:\\)[^']*'/gi, "$1'[PATH]'");
}

function check(ok, message) {
  if (!ok) throw Error(message);
}

function main(rawArgs) {
  const usage = 'Use stage --app DIR --from DIRECTORY, clear --app DIR or status --app DIR';
  check(Array.isArray(rawArgs) && rawArgs.length > 0, usage);
  const [action, ...args] = rawArgs;
  check(action === 'stage' || action === 'status' || action === 'clear', usage);
  const opts = Object.create(null);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    check((key === '--app' || (key === '--from' && action === 'stage')) &&
      !Object.hasOwn(opts, key.slice(2)) && typeof value === 'string' &&
      value.length > 0 && !value.includes('\0') && !value.startsWith('--'), usage);
    opts[key.slice(2)] = value;
  }
  check(opts.app && (action === 'stage' ? opts.from : true), usage);
  const run = action === 'clear' ? clearArtwork : action === 'stage' ? stageArtwork : statusArtwork;
  console.log(JSON.stringify(run(opts)));
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(redactSecrets(error?.message ?? 'Artwork command failed.')); process.exitCode = 1; }
}
