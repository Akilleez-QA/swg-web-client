#!/usr/bin/env node
// Checks HD packs that are already on this computer and notes their folder (hd-library.json) for the artwork tools and the
// gateway. Downloads nothing: players get HD from the game's graphics options.
import { constants as fs, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { lstat, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { earlierRelease, release } from '../lib/hd-release.js';
import { libraryFile, openLibrary, sameRealPath, selection, stamp, verifyArchive } from '../lib/hd-library.js';
import { parseUniqueJson } from '../lib/native-artwork.js';

const formatArchives = (count, label='archive') => count+' '+label+(count===1?'':'s');
const formatSize = n => n >= 2**30 ? (n / 2**30).toFixed(2)+' GiB'
  : n >= 2**20 ? (n / 2**20).toFixed(2)+' MiB'
  : n >= 2**10 ? (n / 2**10).toFixed(2)+' KiB'
  : n+' B';
const stat = async path => lstat(path,{bigint:true}).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
const regular = (s, max) => s?.isFile() && s.nlink === 1n && s.size <= BigInt(max);

function redactSecrets(text) {
  return String(text ?? '')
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
    .replace(/(,\s*[a-z]{2,16}\s+|->\s+)'(?:\/|[A-Za-z]:[\\/])(?:[^'\r\n]|'(?![\r\n]|$| -> '|[,;.)\]]))*(?:'|(?=\r|\n|$))/gi, "$1'[PATH]'");
}

function assertRealParent(file, errorMessage, optional = false) {
  const abs = resolve(file);
  let dir = dirname(abs);
  for (;;) {
    let realDir;
    try { realDir = realpathSync.native(dir); }
    catch (error) {
      if (optional && error.code === 'ENOENT') {
        let entry;
        try { entry = lstatSync(dir, { throwIfNoEntry: false }); }
        catch { throw Error(errorMessage); }
        if (entry) throw Error(errorMessage);
        const up = dirname(dir);
        if (up === dir) throw Error(errorMessage);
        dir = up;
        continue;
      }
      throw Error(errorMessage);
    }
    if (!sameRealPath(dir, realDir)) throw Error(errorMessage);
    let entry;
    try { entry = lstatSync(dir, { throwIfNoEntry: false }); }
    catch { throw Error(errorMessage); }
    if (!entry?.isDirectory()) throw Error(errorMessage);
    return dir === dirname(abs);
  }
}

async function readRegularFile(file, max, errorMessage, optional = false) {
  if (!assertRealParent(file, errorMessage, optional)) return;
  const prior = await stat(file);
  if (!prior) {
    if (optional) return;
    throw Error(errorMessage);
  }
  if (!regular(prior, max)) throw Error(errorMessage);
  let handle;
  try {
    handle = await open(file, fs.O_RDONLY | fs.O_NOFOLLOW | (fs.O_NONBLOCK ?? 0));
    const current = await handle.stat({bigint:true});
    if (!regular(current, max) || stamp(current) !== stamp(prior)) throw Error(errorMessage);
    const buf = Buffer.allocUnsafe(max + 1);
    let total = 0;
    while (total <= max) {
      const { bytesRead } = await handle.read(buf, total, buf.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > max) throw Error(errorMessage);
    const after = await handle.stat({bigint:true});
    const pathAfter = await stat(file);
    if (!pathAfter || !regular(after, max) || stamp(after) !== stamp(current) || stamp(pathAfter) !== stamp(current))
      throw Error(errorMessage);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf.subarray(0, total));
    } catch {
      throw Error(errorMessage);
    }
    return {text, identity:stamp(current)};
  } catch (error) {
    if (optional && error.code === 'ENOENT') return;
    if (['ELOOP','EISDIR','EINVAL'].includes(error.code)) throw Error(errorMessage);
    throw error;
  } finally {
    await handle?.close();
  }
}

async function readSettings(file) {
  const loaded = await readRegularFile(file, 65536, 'Unexpected file at HD settings path.', true);
  if (!loaded) return;
  let data;
  try { data = parseUniqueJson(loaded.text); }
  catch (error) {
    if (error instanceof SyntaxError) throw error;
    throw Error('Not an HD settings file. Refusing to replace or detach it.');
  }
  if (data?.version !== 1 || !['starter','core','full'].includes(data.tier) ||
      typeof data.id !== 'string' || !/^[0-9a-f]{64}$/.test(data.id) ||
      typeof data.root !== 'string' || data.root.includes('\0') || !isAbsolute(data.root) ||
      !Array.isArray(data.stamps) || !data.stamps.length || data.stamps.length>128 ||
      !data.stamps.every(v=>typeof v==='string' && /^-?\d+(?::-?\d+){4}$/.test(v)) ||
      Object.keys(data).some(key=>!['version','tier','id','root','stamps'].includes(key)))
    throw Error('Not an HD settings file. Refusing to replace or detach it.');
  return {data, identity:loaded.identity};
}

async function activate(file,receipt,catalog,previous,tempFiles) {
  const temp = file+'.'+randomUUID()+'.tmp';
  tempFiles?.add(temp);
  let handle;
  let hasError = false;
  try {
    assertRealParent(file, 'Unexpected file at HD settings path.');
    handle = await open(temp,'wx',0o600);
    await handle.writeFile(JSON.stringify(receipt,null,2)+'\n');
    await handle.sync();
    await handle.close();
    handle = undefined;
    const library = openLibrary(temp,catalog);
    if (library.check()) throw Error('Library changed during verification.');
    if ((await readSettings(file))?.identity !== previous)
      throw Error('HD settings changed during this check. Retry when the other check has finished.');
    await rename(temp,file);
    tempFiles?.delete(temp);
    return library.status;
  } catch (error) {
    hasError = true;
    throw error;
  } finally {
    let closeError;
    if (handle) {
      try { await handle.close(); }
      catch (error) { closeError = error; }
    }
    try { await unlink(temp).catch(error=>{if(error.code!=='ENOENT'&&!hasError)throw error;}); }
    finally { tempFiles?.delete(temp); }
    if (closeError && !hasError) throw closeError;
  }
}

export async function install(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('Use absolute local paths.');
  const {tier, root: rawRoot, file = libraryFile, log = console.log, catalog = release} = options;
  let root = rawRoot, wanted = selection(tier,catalog);
  if (typeof file !== 'string' || file.includes('\0') || !isAbsolute(file) ||
      typeof root !== 'string' || root.includes('\0') || !isAbsolute(root)) throw Error('Use absolute local paths.');
  const tempFiles = new Set();
  const onSignal = signal => {
    for (const p of tempFiles) {
      try { unlinkSync(p); } catch {}
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
  // Check the settings directory before reading every archive.
  const previous = (await readSettings(file))?.identity;
  const probe = file+'.'+randomUUID()+'.tmp';
  tempFiles.add(probe);
  let probeError = false;
  try {
    await writeFile(probe,'',{flag:'wx',mode:0o600});
  } catch (error) {
    probeError = true;
    throw error;
  } finally {
    await unlink(probe).catch(error => { if (error.code !== 'ENOENT' && !probeError) throw error; });
    tempFiles.delete(probe);
  }
  root = await realpath(root);
  if (!(await stat(root))?.isDirectory()) throw Error('Library folder not found.');
  // Core as it was before two packs were replaced is as good.
  if (catalog === release && !await stat(join(root,'akilleez_hd_core_tex_30.tre')) && await stat(join(root,'akilleez_hd_core_tex_10.tre')))
    wanted = selection(tier,earlierRelease);
  const {rows, bytes, files, id} = wanted;
  log('Akilleez HD '+tier+' · '+formatArchives(rows.length)+' · '+files+' items · '+formatSize(bytes));
  const stamps = [], seen = new Set();
  let complete=0;
  for (const row of rows) {
    log('['+(stamps.length+1)+'/'+rows.length+'] '+row.name);
    const path = join(root,row.name), present = await stat(path);
    if (!present) throw Error('Missing local archive '+row.name);
    if (!regular(present,row.bytes) || present.size !== BigInt(row.bytes)) throw Error('Incorrect local file '+row.name);
    try { stamps.push(verifyArchive(path,row,seen)); }
    catch { throw Error('Could not verify '+row.name); }
    complete+=row.bytes;
    if (rows.length>1) log('Verified  '+formatSize(complete)+' / '+formatSize(bytes)+'  '+Math.floor(100*complete/bytes)+'%');
  }
  return await activate(file,{version:1,tier,id,root,stamps},catalog,previous,tempFiles);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

const help = [
  'Checks Akilleez HD packs that are already on this computer. Players turn on HD in the graphics options of the game instead.',
  '  node tools/hd-library.mjs starter|core|full --use FOLDER',
  '  node tools/hd-library.mjs verify|status|detach',
].join('\n');

async function main(args) {
  const {values,positionals} = parseArgs({args, allowPositionals:true, options:{
    use:{type:'string',multiple:true}, help:{type:'boolean',short:'h'}
  }});
  if (values.help || (!positionals.length && !Object.keys(values).length)) {
    console.log(help);
    for (const tier of ['starter','core','full']) {
      const {rows,bytes} = selection(tier);
      console.log('  '+tier.padEnd(10)+formatSize(bytes)+'  '+formatArchives(rows.length,'TRE'));
    }
    return;
  }
  if (values.use && (values.use.length !== 1 || values.use[0].includes('\0'))) throw Error(help);
  const use = values.use?.[0];
  const [action] = positionals;
  if (positionals.length !== 1) throw Error(help);
  const file = process.env.SWG_HD_LIBRARY ?? libraryFile;
  if (typeof file !== 'string' || file.includes('\0') || !isAbsolute(file)) throw Error('Set SWG_HD_LIBRARY to an absolute settings filename or unset it.');
  let result;
  if (['verify','status','detach'].includes(action)) {
    if (Object.keys(values).length) throw Error(help);
    const loaded = await readSettings(file);
    if (!loaded) {
      if (action === 'verify') throw Error('No HD library selected.');
      console.log('No managed HD library selected.');
      return;
    }
    const {data} = loaded;
    if (action === 'detach') {
      await unlink(file);
      console.log('HD library detached. The archives remain in '+data.root);
      return;
    }
    if (action === 'status') {
      const current = openLibrary(file);
      if (!current) throw Error('No HD library selected.');
      const {library,project,visuals,bytes} = current.status;
      console.log(library+' · '+formatArchives(project)+' · '+visuals+' items · '+formatSize(bytes)+'\n'+data.root);
      return;
    }
    result = await install({tier:data.tier,root:data.root,file});
  } else {
    selection(action);
    if (!use?.trim()) throw Error(help);
    result = await install({tier:action,root:resolve(use),file});
  }
  console.log('Verified '+formatArchives(result.project)+'. Restart the gateway.');
}

const isMain = import.meta.main ?? (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  main(process.argv.slice(2)).catch(error => {
    // JSON syntax errors can include a fragment of an expiring URL.
    console.error(error instanceof SyntaxError ? 'Invalid JSON input.' :
      ['ERR_PARSE_ARGS_UNKNOWN_OPTION', 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE'].includes(error?.code) ? help : redactSecrets(error?.message ?? 'HD library command failed.'));
    process.exitCode = 1;
  });
}
