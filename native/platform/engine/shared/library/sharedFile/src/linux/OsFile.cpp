#define SWG_CRT_C99_SNPRINTF 1  // platform emulation written for C99 snprintf results (win32api/WasmCrtSnprintf.h)
// Single-binary client: replace src/linux/OsFile.cpp only. Native TreeFile,
// SearchTOC, SearchTree, FileStreamer, compression and member cursors remain.
// Native win32/OsFile.cpp includes FirstSharedFile.h: FATAL/WARNING (sharedFoundation Fatal.h) and the engine allocator.
#include "sharedFile/FirstSharedFile.h"
#include "sharedFile/OsFile.h"
#include "ArchiveVfs.h"
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sys/stat.h>
#include <unistd.h>
#if defined(__EMSCRIPTEN__)
#include <emscripten/em_js.h>
#include <emscripten/emscripten.h>
#else
#define EMSCRIPTEN_KEEPALIVE
#endif
namespace {
constexpr int kLimit=4096, kName=260, kToken=32, kBytes=128*1024;
struct File {char name[kName];char id[kToken+1];int size;};
File files[kLimit];
int count;
int sealed;
bool ready(){return __atomic_load_n(&sealed,__ATOMIC_ACQUIRE)!=0;}

const char* relative(const char* path) {
    if(!path)return nullptr;
    while(path[0]=='.'&&(path[1]=='/'||path[1]=='\\'))path+=2;
    return path;
}
// Native OsFile (win32) opens any relative path through CreateFile: archives (.tre/.toc)
// and the loose files TreeFile's SearchAbsolute finds (ui/, datatables/, object/, string/...).
// Names are relative, case-insensitive (lowercased) and use '/' ('\\' accepted); empty,
// '.' and '..' segments and absolute paths are refused.
bool canonical(const char* name,char *out) {
    if(!name||name[0]=='/'||name[0]=='\\')return false;
    int seg=0;
    for(int i=0;i<kName;++i){
        char c=name[i];
        if(c=='\\')c='/';
        if(!c||c=='/'){
            if(seg==0)return false;
            if(seg==1&&out[i-1]=='.')return false;
            if(seg==2&&out[i-1]=='.'&&out[i-2]=='.')return false;
            out[i]=c;
            if(!c)return true;
            seg=0;
            continue;
        }
        if(c>='A'&&c<='Z')c+='a'-'A';
        if(!(c=='.'||c=='_'||c=='-'||(c>='a'&&c<='z')||(c>='0'&&c<='9')))return false;
        out[i]=c;
        ++seg;
    }
    return false;
}
int locate(const char* path) {
    char local[kName];
    if(!ready()||!canonical(relative(path),local))return -1;
    for(int i=0;i<count;++i)if(!strcmp(files[i].name,local))return i;
    return -1;
}
}
// ----------------------------------------------------------------------
// Writable game folder (P12). Native OsFile opens every name through CreateFile relative to the current
// directory (the game folder), so a file the client wrote there itself (Os::writeFile/Iff::write, fopen:
// local_machine_options.iff, profiles/<login>/<galaxy>/..., keymaps, macros) is what TreeFile's
// SearchAbsolute finds next, ahead of an archive member of the same name. In the port the client writes
// through POSIX into the file system under the current directory (/swg, library_swg_userfs.js), so OsFile
// looks there first and only then in the sealed archive catalog above.
// The folder's names are indexed here and rescanned only when library_swg_userfs.js has bumped
// swg_userfs_generation (a name was created, removed or renamed), so a lookup costs no proxied syscall.
// Without that library (generation stays 0) the folder is scanned once, at the first lookup.
namespace userfs {
int generation;                       // Atomics.add from the page's main thread; read with acquire here
pthread_mutex_t mutex=PTHREAD_MUTEX_INITIALIZER;
int scanned=-1;                       // generation of the index; -1 = never scanned
struct Entry {char *key;char *path;};
Entry *entries;
int used,capacity;

// Windows path rules for a relative name: '\\' or '/', empty and "." segments ignored, ".." refused
// (it leaves the game folder), absolute and drive paths refused, characters Windows forbids refused.
// The key is ASCII-lowercased: NTFS compares names case-insensitively.
bool key(const char *name,char *out,int size){
    if(!name||!*name||name[0]=='/'||name[0]=='\\'||(name[0]&&name[1]==':'))return false;
    int o=0;
    for(const char *p=name;;){
        while(*p=='/'||*p=='\\')++p;
        if(!*p)break;
        const char *e=p;
        while(*e&&*e!='/'&&*e!='\\')++e;
        const int n=static_cast<int>(e-p);
        if(n==1&&p[0]=='.'){p=e;continue;}
        if(n==2&&p[0]=='.'&&p[1]=='.')return false;
        if(o&&o<size)out[o++]='/';
        for(;p<e;++p){
            unsigned char c=static_cast<unsigned char>(*p);
            if(c<0x20||strchr("<>:\"|?*",c))return false;
            if(o>=size-1)return false;
            out[o++]=static_cast<char>(c>='A'&&c<='Z'?c+('a'-'A'):c);
        }
    }
    if(!o)return false;
    out[o]=0;
    return true;
}
// The index is engine-allocated (operator new -> MemoryManager), so running out of memory takes the allocator's own
// FATAL path, as every native allocation does; there is no separate abort here (files lane, 2026-12-21).
char *copy(char const *text){
    const size_t n=strlen(text)+1;
    char *const out=new char[n];
    memcpy(out,text,n);
    return out;
}
void add(char const *path){
    char k[kName];
    if(!key(path,k,kName))return;
    if(used==capacity){
        const int grown=capacity?capacity*2:64;
        Entry *const bigger=new Entry[grown];
        if(used)memcpy(bigger,entries,sizeof(Entry)*used);
        delete [] entries;
        entries=bigger;capacity=grown;
    }
    entries[used].key=copy(k);
    entries[used].path=copy(path);
    ++used;
}
void scan(char const *dir,int depth){
    DIR *const d=opendir(*dir?dir:".");
    if(!d)return;
    while(dirent const *e=readdir(d)){
        if(!strcmp(e->d_name,".")||!strcmp(e->d_name,".."))continue;
        char path[1024];
        if(snprintf(path,sizeof path,"%s%s%s",dir,*dir?"/":"",e->d_name)>=static_cast<int>(sizeof path))continue;
        struct stat st;
        if(lstat(path,&st)!=0)continue;
        if(S_ISDIR(st.st_mode)){if(depth<32)scan(path,depth+1);}
        else if(S_ISREG(st.st_mode))add(path);
    }
    closedir(d);
}
int byKey(void const *a,void const *b){return strcmp(static_cast<Entry const*>(a)->key,static_cast<Entry const*>(b)->key);}
// Caller holds mutex.
void refresh(){
    const int g=__atomic_load_n(&generation,__ATOMIC_ACQUIRE);
    if(scanned!=-1&&(g==scanned||g==0))return;
    for(int i=0;i<used;++i){delete [] entries[i].key;delete [] entries[i].path;}
    used=0;
    scan("",0);
    qsort(entries,used,sizeof(Entry),byKey);
    scanned=g;
}
// The folder's real (case-preserved) path for a name, if the client's folder has that file.
bool find(char const *name,char *path,int size){
    char k[kName];
    if(!key(name,k,kName))return false;
    pthread_mutex_lock(&mutex);
    refresh();
    Entry probe={k,nullptr};
    Entry const *const e=static_cast<Entry const*>(bsearch(&probe,entries,used,sizeof(Entry),byKey));
    const bool found=e&&static_cast<int>(strlen(e->path))<size;
    if(found)strcpy(path,e->path);
    pthread_mutex_unlock(&mutex);
    return found;
}
// A regular file of the folder: its path and current size.
bool stat(char const *name,char *path,int size,struct stat *st){
    return find(name,path,size)&&::stat(path,st)==0&&S_ISREG(st->st_mode);
}
// Folder files are OsFile handles -2-fd (catalog rows are >= 0).
inline bool isUser(int handle){return handle<0;}
inline int fdOf(int handle){return -2-handle;}
int length(int handle){
    struct stat st;
    return fstat(fdOf(handle),&st)==0?static_cast<int>(st.st_size):0;
}
}
extern "C" EMSCRIPTEN_KEEPALIVE int *swg_userfs_generation(){return &userfs::generation;}

extern "C" int swg_archive_add(const char* name,const char* id,int length){
    if(ready()||count>=kLimit||length<1||!id)return 0;
    File temp={};
    if(!canonical(name,temp.name))return 0;
    // Archives need at least a TRE/TOC header; loose files (e.g. a 24-byte IFF) only need bytes.
    const int n=static_cast<int>(strlen(temp.name));
    const bool archive=n>4&&(!strcmp(temp.name+n-4,".tre")||!strcmp(temp.name+n-4,".toc"));
    if(archive&&length<36)return 0;
    for(int i=0;i<kToken;++i){
        const char c=id[i];
        if(!((c>='a'&&c<='f')||(c>='0'&&c<='9')))return 0;
        temp.id[i]=c;
    }
    if(id[kToken])return 0;
    for(int i=0;i<count;++i)
        if(!strcmp(files[i].name,temp.name)||!strcmp(files[i].id,temp.id))return 0;
    temp.size=length;
    files[count++]=temp;
    return 1;
}
extern "C" int swg_archive_seal(){
    if(ready()||!count)return 0;
    __atomic_store_n(&sealed,1,__ATOMIC_RELEASE);
    return count;
}
extern "C" int swg_archive_count(){return ready()?count:0;}

#if defined(__EMSCRIPTEN__)
// Runs in a dedicated worker or pthread, never a synchronously proxied DOM
// call. During a long transfer, cache up to four consecutive streamer reads
// in that worker. The buffer is keyed by an immutable per-install row ID.
// wasm64 (Memory64): EM_JS pointer arguments arrive as BigInt, so token/dest are converted to Numbers, and the
// destination offset is used as is (dest>>>0 would wrap addresses at 4 GiB). wasm32 text unchanged.
EM_JS(int, swg_archive_pull,(char const* token,int offset,int length,int total,void *dest),{
#if defined(__wasm64__)
    token=Number(token);dest=Number(dest);
#endif
    const id=UTF8ToString(token);
    try {
        if(typeof document!=='undefined')return 0;
#ifdef SWG_ARCHIVE_OFFLINE
        const request=globalThis.__swgQaWorkerRead;
        if(typeof request!=='function')return 0;
#else
        if(typeof XMLHttpRequest==='undefined'||typeof WorkerGlobalScope==='undefined'||
           !(self instanceof WorkerGlobalScope))return 0;
        const origin=self.location.origin;
        if(!origin.startsWith('http://127.0.0.1:'))return 0;
#endif
        let slot=Module['nativeArchiveLastBlock'];
        if(!slot||slot.id!==id||offset<slot.start||offset+length>slot.start+slot.bytes.length){
            const span=Math.min(total-offset,length===131072?524288:length);
            const last=offset+span-1;
            let value;
#ifdef SWG_ARCHIVE_OFFLINE
            value=request(id,offset,last,total);
#else
            const url=origin+'/native/archive/'+id;
            const xhr=new XMLHttpRequest();
            xhr.open('GET',url,false);
            xhr.responseType='arraybuffer';
            xhr.setRequestHeader('X-SWG-Archive','range-v1');
            xhr.setRequestHeader('Range','bytes='+offset+'-'+last);
            xhr.send(null);
            if(xhr.status!==206||xhr.responseURL!==url||
              xhr.getResponseHeader('Content-Range')!=='bytes '+offset+'-'+last+'/'+total||
              xhr.getResponseHeader('Content-Encoding'))return 0;
            value=new Uint8Array(xhr.response);
#endif
            if(!(value instanceof Uint8Array)||value.byteLength!==span)return 0;
            slot={id:id,start:offset,bytes:value};
            Module['nativeArchiveLastBlock']=slot;
        }
        const at=offset-slot.start;
#if defined(__wasm64__)
        new Uint8Array(wasmMemory.buffer,dest,length).set(slot.bytes.subarray(at,at+length));
#else
        new Uint8Array(wasmMemory.buffer,dest>>>0,length).set(slot.bytes.subarray(at,at+length));
#endif
        return length;
    }catch(_){return 0;}
});
#else
extern "C" int swg_archive_pull(char const*,int,int,int,void*);
#endif

void OsFile::install(){}
bool OsFile::exists(char const *path){
    char real[1024];struct stat st;
    return userfs::stat(path,real,sizeof real,&st)||locate(path)>=0;
}
int OsFile::getFileSize(char const* path){
    char real[1024];struct stat st;
    if(userfs::stat(path,real,sizeof real,&st))return static_cast<int>(st.st_size);
    int i=locate(path);return i>=0?files[i].size:-1;
}
OsFile* OsFile::open(char const* path,bool randomAccess){
    char real[1024];struct stat st;
    if(userfs::stat(path,real,sizeof real,&st)){
        const int fd=::open(real,O_RDONLY|O_CLOEXEC);
        if(fd>=0)return new OsFile(-2-fd,randomAccess);
    }
    const int i=locate(path);
    return i>=0?new OsFile(i,randomAccess):nullptr;
}
// The catalog is immutable after install. Each open cursor owns at most one
// lazy block. No offset or buffer is shared across streams or installations.
struct OsFile::Block {
    int start;
    int size;
    unsigned char *bytes;
    bool prefix;
    unsigned fields;
    Block():start(0),size(0),bytes(nullptr),prefix(true),fields(0){}
    ~Block(){delete [] bytes;}
};
OsFile::OsFile(int handle,bool randomAccess):
    m_handle(handle),m_length(userfs::isUser(handle)?userfs::length(handle):files[handle].size),m_offset(0),m_position(0),
    m_block(randomAccess||userfs::isUser(handle)?nullptr:new Block()){}
OsFile::~OsFile(){
    if(userfs::isUser(m_handle))close(userfs::fdOf(m_handle));
    delete m_block;
}
// Native GetFileSize(handle): a folder file's current size; catalog rows never change.
int OsFile::length()const{return userfs::isUser(m_handle)?userfs::length(m_handle):m_length;}
int OsFile::tell()const{return m_offset;}
// Native seek (win32/OsFile.cpp:134-153): only when m_offset differs, SetFilePointer(FILE_BEGIN), then m_offset takes the
// new value. The DEBUG_FATAL on a failed SetFilePointer is compiled out of the Release client, so a negative position
// leaves the file pointer (m_position here) where it was (ERROR_NEGATIVE_SEEK) while m_offset still takes the value;
// the next read continues at the old pointer. No abort (files lane, 2026-12-21).
void OsFile::seek(int position){
    if(m_offset==position)return;
    if(position>=0&&m_position!=position){
        if(m_block){
            // A jump ends the sequential prefix. A rewind can start a new one.
            m_block->prefix=position==0;
            m_block->fields=0;
        }
        m_position=position;
    }
    m_offset=position;
}
namespace {
// Native read (win32/OsFile.cpp:157-193) on a failed ReadFile: error 998 (ERROR_NOACCESS, a bad destination buffer)
// is a WARNING and returns 0 without moving the offset; any other error is FATAL with this message.
const int kErrorInvalidHandle=6, kErrorReadFault=30, kErrorNoAccess=998;
int readFailed(int requested,int error){
    if(error==kErrorNoAccess){
        WARNING(true,("FileStreamerThread::processRead ReadFile failed to read '%d' bytes with error '%d'", static_cast<uint>(requested), error));
        return 0;
    }
    FATAL(true, ("FileStreamerThread::processRead ReadFile failed to read '%d' bytes with error '%d'", static_cast<uint>(requested), error));
    return 0;
}
}
int OsFile::read(void* destination,int requested){
    // ReadFile(numberOfBytes) takes the count as a DWORD: 0 reads nothing and succeeds; a NULL buffer, or a negative
    // count (a ~4 GiB DWORD), fails the kernel's buffer probe with ERROR_NOACCESS before any EOF check.
    if(requested==0)return 0;
    if(!destination||requested<0)return readFailed(requested,kErrorNoAccess);
    if(userfs::isUser(m_handle)){
        // ReadFile on a folder file: up to requested bytes from the file pointer, short at EOF.
        int done=0;
        while(done<requested){
            const ssize_t n=pread(userfs::fdOf(m_handle),static_cast<unsigned char*>(destination)+done,requested-done,m_position);
            if(n<0&&errno==EINTR)continue;
            if(n<0)return readFailed(requested,errno==EBADF?kErrorInvalidHandle:kErrorReadFault);
            if(n==0)break;
            done+=static_cast<int>(n);
            m_position+=static_cast<int>(n);
        }
        m_offset+=done;
        return done;
    }
    if(m_position>=m_length)return 0;
    const int remaining=m_length-m_position;
    const int wanted=requested<remaining?requested:remaining;
    int done=0;
    auto *out=static_cast<unsigned char*>(destination);
    // Tiny successive fields have strong locality. Preserve exact ranges for
    // sparse seeks, header probes on large archives and bulk transfer tails.
    constexpr unsigned minFields=8;
    const bool fields=wanted<=4096 && m_block && m_block->prefix;
    const bool prefetch=fields && ((m_position==0 && m_length<=kBytes) ||
                                  m_block->fields>=minFields-1);
    while(done<wanted){
        int n=wanted-done;
        if(m_block && m_position>=m_block->start && m_position-m_block->start<m_block->size){
            const int at=m_position-m_block->start;
            if(n>m_block->size-at)n=m_block->size-at;
            memcpy(out+done,m_block->bytes+at,n);
        }else if(!prefetch){
            // Keep bulk reads direct. The worker coalesces sequential chunks.
            if(n>kBytes)n=kBytes;
            // A failed archive range read is a failed ReadFile: FATAL, as native (no partial result is published).
            if(swg_archive_pull(files[m_handle].id,m_position,n,m_length,out+done)!=n)return readFailed(requested,kErrorReadFault);
        }else{
            const int start=m_position-m_position%kBytes;
            const int size=m_length-start<kBytes?m_length-start:kBytes;
            if(!m_block->bytes)m_block->bytes=new unsigned char[m_length<kBytes?m_length:kBytes];
            // Only publish a complete block. Do not advance on failed reads.
            if(swg_archive_pull(files[m_handle].id,start,size,m_length,m_block->bytes)!=size)return readFailed(requested,kErrorReadFault);
            m_block->start=start;
            m_block->size=size;
            continue;
        }
        done+=n;
        m_position+=n;
    }
    if(m_block){
        if(!fields)m_block->fields=0;
        else if(m_block->fields<minFields)++m_block->fields;
    }
    m_offset+=done;
    return done;
}
