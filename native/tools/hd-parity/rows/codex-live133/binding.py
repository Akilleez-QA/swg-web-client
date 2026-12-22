"""Deny equivalence if the compile inventory has moved to an unknown graphics source or set."""
from pathlib import Path
import sys,os,re,hashlib
def must(ok,reason):
 if not ok:raise ValueError(reason)
def digest(p):
 with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def check(t,scope):
 m=t.resolve(strict=True).parents[1]; q=m.parent/'qualification';h=q/'desktop'; d=m/'logs/hd-parity/compile'
 if scope=='commander':
  kinds={'RenderWorldCommander'};lib='clientGraphics'
  bases=['desktop/memory64/production/live133/base1/graphics/shared/RenderWorldCommander.cpp']
 elif scope=='terrain':
  lib='clientTerrain'
  bases=['naboo/terrain64/frozen132927/clean/src/'+r.split()[1] for r in (q/'naboo/terrain64/frozen132927/clean/source.plan').read_text().splitlines()]
  kinds={Path(f).stem for f in bases}
  must(len(kinds)==5,'changed terrain inventory')
 else:raise ValueError('check scope')
 base={Path(s).stem:s for s in bases}
 manifest={'set1':(h/'memory64/production/live133/set1','70a7598d883a88e5f2522eb08aef4c1deb84dd4568347e6e693ab063cae9df5a'),
           'set3':(h/'freeze44/p11/set3','7e4498992678ff34b533d8cdc70760bb403b97cc71273ab2cbbf7ecd1c180167'),
           'set4':(h/'texture185/set4','5cf421b72f6187b11f934be053009dcf667fdc047aed5907a6f3eb846e552c51')}
 seen=set();sets=set()
 for line in (d/'tu-diff.tsv').read_text().splitlines():
  row=line.split('\t')
  if len(row)<5 or row[1]!=lib or Path(row[0]).stem not in kinds: continue
  key=Path(row[0]).stem
  must(key not in seen,'ambiguous source '+key)
  match=re.match(r'^gfx:(set1|set3|set4)/'+lib+r'\.a\('+re.escape(key)+r'\.o\) linked=Y; qualification override unit ([^;]+);',row[4])
  must(match and row[2]=='patched','unreviewed binding '+key)
  grp,unit=match.groups()
  must(unit==base[key],'unreviewed override '+key)
  seen.add(key);sets.add(grp)
 must(kinds==seen and len(sets)==1,'incomplete release inventory')
 tag=sets.pop()
 path,seal=manifest[tag]
 if os.getenv('GFX'):must(Path(os.environ['GFX']).resolve()==path.resolve(),'unexpected override set')
 must(digest(path/'MANIFEST.sha256')==seal,'release manifest drift')
 entries={p:s for s,p in (l.split('  ',1) for l in (path/'MANIFEST.sha256').read_text().splitlines())}
 must(digest(path/(lib+'.a'))==entries[lib+'.a'],'archive drift')
 if tag in ('set3','set4'):
  # Set3 changed Graphics, set4 changed Texture and TextureList. Compare every claimed member with the sealed original.
  original,refseal=manifest['set1']
  must(digest(original/'MANIFEST.sha256')==refseal,'reference manifest drift')
  refentries={p:s for s,p in (l.split('  ',1) for l in (original/'MANIFEST.sha256').read_text().splitlines())}
  must(digest(original/(lib+'.a'))==refentries[lib+'.a'],'reference drift')
  import subprocess as sp
  ar=Path.home()/'emsdk/upstream/bin/llvm-ar'
  for key in kinds:
   def obj(where):
    return sp.check_output([ar,'p',where/(lib+'.a'),key+'.o'],timeout=10)
   data=obj(path)
   must(data.startswith(b'\0asm') and obj(original)==data,'new object '+key)
 print('compile inventory',lib,tag,seal,'members',len(seen))
if __name__=='__main__':
 check(Path(sys.argv[1]),sys.argv[2])
