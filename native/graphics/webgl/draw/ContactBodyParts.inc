// For webShadowSmoothBodies (ContactBodies.inc): the draws of character parts in this picture, noted as they are drawn, with
// their own matrix. The same vertices through the same matrix cover the same points at the same depth. Included in Buffers.inc.
namespace BodyParts {
struct Part {Buffer*b,*x;bool own;GLuint vao,indices;GLenum mode;GLsizei n;size_t at;GlCullMode cull;float rows[7][4];}; // c0..c6 of the draw: to the picture, to the world
static std::vector<Part> parts;static bool on=false;static unsigned picture=1;
static void clear(){for(auto&p:parts){p.b->release();p.x->release();}parts.clear();++picture;}
// part: the stream whose own vertex array is bound, or null.
static void keep(Buffer*part,Buffer&indices,GLenum mode,int n,size_t at){
 Buffer*b=part;
 if(!b)for(auto*s:g.streams)if(s&&s->d.offsetPosition>=0)b=s;
 if(!b||!b->character||b->d.offsetNormal<0||b->d.offsetOoz>=0||!b->name())return;
 for(size_t i=parts.size();i-->0&&parts.size()-i<=8;)if(parts[i].b==b&&parts[i].at==at&&parts[i].n==n)return; // a later pass of the same part
 GLuint vao=part?part->layout:b->sideLayout;
 if(!part){
  if(!vao){glGenVertexArrays(1,&b->sideLayout);vao=b->sideLayout;}
  glBindVertexArray(vao);glBindBuffer(GL_ARRAY_BUFFER,b->name());
  int const from[2]={b->d.offsetPosition,b->d.offsetNormal};
  for(int i=0;i<2;i++){glEnableVertexAttribArray(i);glVertexAttribPointer(i,3,GL_FLOAT,GL_FALSE,b->sz,reinterpret_cast<void const*>(size_t(b->offset()+from[i])));}
 }
 ++b->references;++indices.references; // both stay until the picture is done
 Part p={b,&indices,part!=nullptr,vao,indices.name(),mode,GLsizei(n),at,g.cull,{}};memcpy(p.rows,g.vs,sizeof p.rows);parts.push_back(p);
}
}
