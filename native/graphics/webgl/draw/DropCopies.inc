// The program's copy of a mesh or a ground page, given back once the card has it. Each unchanging vertex buffer kept a second copy
// in the program's memory for good, about 200 MB in HD. Nearly everybody who reads it does so while the mesh is loaded; the rest is
// - Demand.inc: box and stretch, measured here before the copy goes;
// - DrawCloud.inc: at every draw, so its buffer keeps the copy;
// - a shadow volume, when its mesh first casts one. While the player has shadows of objects on (swg_gl_mesh_shadows), meshes keep theirs.
// Whoever comes late all the same (shadows switched on later, reliefs of a new object): Buffer::lock reads the card once. That copy goes
// again when nobody touched it for 600 pictures, the next time 1,200 and so on, so that nothing is fetched over and over.
// Goes: only what the card has confirmed (young, empty: Room.inc). A ground page (written in parts, Buffer::update) then goes at once:
// nobody reads it, the ground keeps its own data. A mesh waits until nobody touched it for dropBufferCopiesAfter pictures.
// So that the answer comes after a few pictures instead of a hundred, the card is asked here as soon as it has caught up (fence). Index buffers keep theirs: they are
// read when a draw has to be checked, and are small. After a lost card the game loads anew (contextRestored), as before.
// Everything here runs in the thread that owns the card, like youngBuffers. On in HD without a line in any settings
// file; dropBufferCopies=0 there: nobody gets into the list.
// It follows the edition: in Classic nothing goes; the list waits, and what is gone comes back only for a reader. Back in HD it goes on.
// A card whose answers cannot be trusted: the first four meshes and the first four pages are read back while the copy is still there, so
// nothing can be lost by it. Wrong there, or wrong later twice in a row: every copy stays from then on, and one line says so (keepAll).
namespace Web { namespace DropCopies {
static unsigned after(){SWG_KEPT(unsigned,v,unsigned(ConfigFile::getKeyInt("NextGen/Renderer","dropBufferCopiesAfter",2)));return v;}
static bool untouched(Buffer const&b){return b.fetched?now-b.touched>=600u<<(b.fetched<6?b.fetched-1:5):b.page||now-b.touched>=after();}
static int trials[2]={}; // passed: meshes, pages
static bool tried(Buffer const&b){
 std::vector<unsigned char> p(size_t(b.count)*b.sz);b.read(&p[0]);
 if(!memcmp(&p[0],b.bytes,p.size())){++trials[b.page];return true;}
 if(!emscripten_is_webgl_context_lost(g.handle)){++wrong;keepAll("the card gave back something else than it got");}
 return false;
}
static GLsync fence=nullptr;static unsigned asked=0; // a fence does not outlive the card
static void ask(){
 if(g.sinceCheck<1||youngBuffers.empty())return;
 if(!fence){if(now-asked>=10){fence=glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE,0);asked=now;}return;}
 if(now==asked)return;
 GLenum const is=glClientWaitSync(fence,0,0);if(is==GL_TIMEOUT_EXPIRED&&now-asked<60)return;
 glDeleteSync(fence);fence=nullptr;if(is!=GL_TIMEOUT_EXPIRED)glCheckFrame("vertex storage");
}
static bool meshesKeep=false;
static void step(){ // the picture has been handed over
 ++now;
 if(g.lost){fence=nullptr;return;}
 if(!on()||list.empty()||!g.handle)return;
 ask();
 double const start=emscripten_get_now();
 for(int i=0;i<256&&!list.empty();i++){
  if(next>=list.size()){next=0;if(i)return;}
  Buffer&b=*list[next];
  if(b.locked||b.empty||b.young>=0||b.waiting||(!b.page&&meshesKeep)||!untouched(b)){++next;continue;}
  if(!b.bytes||!b.ready||!b.id||(b.count==CEdge::Vertices&&b.sz==52)){leave(b);continue;}
  if(Demand::on&&!b.own&&!b.bend)Demand::shapeOf(b);
  bool const trial=trials[b.page]<4;if(trial&&!tried(b))return;
  b.drop();if(trial)return; // one a picture
  if(emscripten_get_now()-start>1)return;
 }
}
} }
extern "C" void swg_gl_mesh_shadows(bool on){Web::DropCopies::meshesKeep=on;}
// For the page's test line: 0 bytes given back, 1 bytes read back from the card, 2 how often, 3 of these wrong, 4 the longest in ms; how often for
// 5 a reader (new object's reliefs, shadow volume), 6 somebody who writes a part, 7 the count of levels; 8 pictures since the last one, 9 waiting to go, 10 on.
extern "C" EMSCRIPTEN_KEEPALIVE double swg_gl_dropped(int what){
 using namespace Web::DropCopies;
 switch(what){case 0:return gone;case 1:return back;case 2:return reads;case 3:return wrong;case 4:return longest;case 5:case 6:case 7:return moments[what-5];
  case 8:return reads?double(now-last):-1;case 9:return double(list.size());case 10:return on();}
 return 0;
}
