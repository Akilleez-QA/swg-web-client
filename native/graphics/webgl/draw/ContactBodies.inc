// webShadowSmoothBodies. The sun map's shade is scaled by how much a surface faces the sun. That came from the depth picture, so
// from each flat triangle, while skin and cloth are lit smoothly: shaded people showed angular dark patches. The bodies in the
// sun map's list carry their smooth directions in the same vertices. They are drawn once more, with the matrix of their
// ordinary draw and only where the depth picture has that very surface, into a small picture: red, how much the point faces the
// sun; green, how much of that counts (fades out from 30 to 40 m, where a triangle is a few points wide). Only the strength on
// bodies changes; where a shadow lies does not. Without a map from the card, or without bodies in it, nothing is drawn.
namespace People {
static bool any=false,failed=false;static GLuint map=0,frame=0,program=0;static GLint atRow=-1,atLens=-1,atSun=-1,atFront=-1,atBoth=-1;
static float look[3][3]={}; // the camera's directions in the world
static void release(){
 BodyParts::clear();
 if(!g.lost&&g.handle){if(map)glDeleteTextures(1,&map);if(frame)glDeleteFramebuffers(1,&frame);if(program)glDeleteProgram(program);}
 map=frame=program=0;any=false; // failed stays: the card has not changed
}
static void camera(float const (&v)[4][4]){for(int i=0;i<3;i++)for(int k=0;k<3;k++)look[i][k]=v[i][k];}
static char const vertex[]=R"(#version 300 es
layout(location=0) in highp vec3 p;
layout(location=1) in highp vec3 n;
uniform highp vec4 row[7];
uniform highp vec4 lens; // near, far; half a point in x and y, as every program of the scene
out highp vec3 way;
void main(){
 highp vec4 q=vec4(p,1.),clip=vec4(dot(row[0],q),dot(row[1],q),dot(row[2],q),dot(row[3],q));
 way=vec3(dot(row[4].xyz,n),dot(row[5].xyz,n),dot(row[6].xyz,n));
 clip.xy+=lens.zw*clip.w;
 clip.z=2.*clip.z-clip.w;
 gl_Position=clip;
}
)";
static char const fragment[]=R"(#version 300 es
precision highp float;
uniform vec3 sun;
uniform highp vec4 lens;
uniform vec2 both; // x 1: a part drawn from both sides, y 1: the scene is antialiased
uniform highp sampler2D front; // the scene's depth. Read here only, not attached: a card that works in tiles would load all of it
in highp vec3 way;
layout(location=0) out vec4 color;
void main(){
 // Only the very surface of the scene: the same vertices through the same matrix, so equal but for rounding. Antialiasing keeps
 // the depth of another place in the point: then also what it falls away within one point. Nearer is no better: at an outline
 // that is the wall behind. Farther is a foot sunk into the ground.
 highp float at=1./gl_FragCoord.w,falls=fwidth(at),z=lens.x*lens.y/(lens.y-texelFetch(front,ivec2(gl_FragCoord.xy),0).r*(lens.y-lens.x));
 if(abs(at-z)>.0001*z+both.y*min(falls,.02*z))discard;
 float faces=dot(way,sun)*inversesqrt(max(dot(way,way),1e-12));
 if(both.x>0.&&gl_FrontFacing)faces=-faces; // the inside of a cloak
 color=vec4(clamp(faces,0.,1.),1.-smoothstep(30.,40.,at),0.,1.);
}
)";
static bool ready(){
 if(!program){
  program=glCreateProgram();GLint ok=0;
  if(program&&stage(program,GL_VERTEX_SHADER,vertex)&&stage(program,GL_FRAGMENT_SHADER,fragment)){glLinkProgram(program);glGetProgramiv(program,GL_LINK_STATUS,&ok);}
  if(!ok)return false;
  atRow=glGetUniformLocation(program,"row[0]");atLens=glGetUniformLocation(program,"lens");atSun=glGetUniformLocation(program,"sun");
  atFront=glGetUniformLocation(program,"front");atBoth=glGetUniformLocation(program,"both");
 }
 if(!map){
  GLint const old=state(GL_TEXTURE_BINDING_2D),fb=state(GL_DRAW_FRAMEBUFFER_BINDING),reader=state(GL_READ_FRAMEBUFFER_BINDING);
  glDrain("bodies' picture (earlier)");
  glGenTextures(1,&map);glGenFramebuffers(1,&frame);bindPoint(map);
  glTexStorage2D(GL_TEXTURE_2D,1,GL_RG8,obj.w,obj.h);glBindTexture(GL_TEXTURE_2D,GLuint(old));
  glBindFramebuffer(GL_FRAMEBUFFER,frame);
  glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,map,0);
  bool const ok=glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE;
  glBindFramebuffer(GL_DRAW_FRAMEBUFFER,GLuint(fb));glBindFramebuffer(GL_READ_FRAMEBUFFER,GLuint(reader));
  if(!glCheckAlways("bodies' picture")||!ok)return false;
 }
 return true;
}
static bool wanted(BodyParts::Part const&p){
 Buffer const&b=*p.b;
 if(b.inMap!=BodyParts::picture||!b.ready||b.locked)return false;
 float const away=p.rows[3][3]; // the body's own place; it reaches a few metres around it
 return away<45.f&&away>-8.f;
}
// c: the constants of the contact program. The caller has kept, and puts back, the modes, masks, viewport, program, array and unit 0.
static void draw(float const(&c)[36]){
 any=false;
 float const*const z=c+28;float const length=z[0]*z[0]+z[1]*z[1]+z[2]*z[2];
 if(failed||c[32]<=0.f||!(length>0.f))return;
 bool some=false;for(auto const&p:BodyParts::parts)if((some=wanted(p)))break;
 if(!some)return;
 float sun[3];for(int k=0;k<3;k++)sun[k]=-(look[0][k]*z[0]+look[1][k]*z[1]+look[2][k]*z[2])/__builtin_sqrtf(length);
 if(!(sun[0]*sun[0]+sun[1]*sun[1]+sun[2]*sun[2]>.9f))return; // no camera given yet: keep the shade as it was, never lose it
 if(!ready()){release();if(!emscripten_is_webgl_context_lost(g.handle)){failed=true;std::fprintf(stderr,"SWG WebGL: this card refuses the picture of the bodies, shadows are drawn without it\n");}return;}
 GLint const target=state(GL_DRAW_FRAMEBUFFER_BINDING);
 glBindFramebuffer(GL_DRAW_FRAMEBUFFER,frame);
 glDisable(GL_BLEND);glDisable(GL_SCISSOR_TEST);glDisable(GL_STENCIL_TEST);glDisable(GL_DEPTH_TEST);glDepthMask(GL_FALSE);
 glColorMask(GL_TRUE,GL_TRUE,GL_TRUE,GL_TRUE);glViewport(0,0,obj.w,obj.h);
 GLfloat const none[4]={0,0,0,0};glClearBufferfv(GL_COLOR,0,none);
 glUseProgram(program);glUniform4f(atLens,c[2],c[3],1.f/obj.w,-1.f/obj.h);glUniform1i(atFront,0);
 glUniform3fv(atSun,1,sun);
 glActiveTexture(GL_TEXTURE0);glBindSampler(0,0);glBindTexture(GL_TEXTURE_2D,obj.plane);
 GlCullMode const before=g.cull;float const*sent=nullptr;int both=-1;
 for(auto const&p:BodyParts::parts){
  if(!wanted(p))continue;
  if(!sent||std::memcmp(sent,p.rows,sizeof p.rows)){sent=p.rows[0];glUniform4fv(atRow,7,sent);} // the parts of one body share them
  if(p.cull!=g.cull||both<0)setCull(p.cull);
  if(both!=int(p.cull==GCM_none)){both=p.cull==GCM_none;glUniform2f(atBoth,float(both),Primary::id()?1.f:0.f);}
  glBindVertexArray(p.vao);
  if(!p.own||p.b->layoutIndices!=p.indices){glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,p.indices);if(p.own)p.b->layoutIndices=p.indices;}
  glDrawElements(p.mode,p.n,GL_UNSIGNED_SHORT,reinterpret_cast<void const*>(p.at));
 }
 if(g.cull!=before)setCull(before);
 glBindFramebuffer(GL_DRAW_FRAMEBUFFER,GLuint(target));
 any=glCheck("bodies' picture draw");
}
// Unchanged text when anything is not as expected. Works with and without the ground's slope.
static std::string text(std::string const&shipped){
 std::string s(shipped);
 char const*const at="float casterOcclusion(vec3 pos, vec3 normal)\n",*const line="    float direct = saturate(";
 return followSwap(s,at,(std::string("uniform highp sampler2D gBodies;\n")+at).c_str())&&
  followSwap(s,line,(std::string("    vec2 body = texelFetch(gBodies,ivec2(gl_FragCoord.xy),0).rg;\n    facing = mix(facing,body.r,body.g);\n")+line).c_str())?s:shipped;
}
}
