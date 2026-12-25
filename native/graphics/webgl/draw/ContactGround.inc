// webShadowSmoothGround. The sun map's shade is scaled by how much a surface faces the sun, since what turns away has no sun
// to lose. That comes from the depth picture, so it is the direction of each flat triangle, while the ground is lit smoothly
// over its corners: with a low sun a bank in shadow showed as a row of light and dark triangles. The engine therefore
// sends a small table of the ground around the camera (GroundSlope.h): height and slope every two metres. What lies on the
// ground takes the slope from there, one read. Where the shadow lies does not change.
static char const groundSlope[]=R"SSAO(uniform vec4 swgWorld[3]; // from the camera's directions to the world's; w: the camera's place in the table
uniform highp sampler2D gGround;
float smoothFacing(vec3 pos, vec3 normal, float flat_)
{
    vec3 off = vec3(dot(swgWorld[0].xyz,pos),dot(swgWorld[1].xyz,pos),dot(swgWorld[2].xyz,pos));
    float level = smoothstep(0.2,0.4,dot(normal,swgWorld[1].xyz))*(1.0-smoothstep(52.0,60.0,length(off.xz)));
    if (level <= 0.0) return flat_;
    vec4 ground = textureLod(gGround,(vec2(swgWorld[0].w,swgWorld[2].w)+off.xz)*0.0078125,0.0);
    level *= smoothstep(0.9,1.0,ground.w)*(1.0-smoothstep(0.15,0.35,abs(swgWorld[1].w+off.y-ground.x)));
    vec3 sun = -gTileZ.xyz/gTileParams.z;
    sun = vec3(dot(swgWorld[0].xyz,sun),dot(swgWorld[1].xyz,sun),dot(swgWorld[2].xyz,sun));
    return mix(flat_,saturate(dot(normalize(vec3(-ground.y,1.0,-ground.z)),sun)),level);
}
)SSAO";
// Unchanged text when anything is not as expected.
static std::string groundText(std::string const&shipped){
 std::string s(shipped);
 char const*const at="float casterOcclusion(vec3 pos, vec3 normal)\n";
 return followSwap(s,at,(std::string(groundSlope)+at).c_str())&&
  followSwap(s,"    float direct = saturate(facing*(1.8-0.175*spanScale));\n",
   "    float direct = saturate((coverage > 0.0 ? smoothFacing(pos,normal,facing) : facing)*(1.8-0.175*spanScale));\n")?s:shipped;
}
struct Ground {
 static constexpr int Side=64;
 GLuint map=0;
 float base=0,world[12]={};
};
static Ground table;
// The rows are where the camera stands and looks while the world is drawn.
static void groundCamera(float const (&v)[4][4]){
 for(int i=0;i<3;++i){
  for(int k=0;k<3;++k)table.world[4*i+k]=v[k][i];
  double const eye=-(double(v[0][i])*v[0][3]+double(v[1][i])*v[1][3]+double(v[2][i])*v[2][3]);
  table.world[4*i+3]=float(i==1?eye:eye-128.*std::floor(eye/128.)+1.); // the table repeats every 128 metres, a point is the middle of its cell
 }
}
static bool groundRows(float const*rows,unsigned first,unsigned count,unsigned side,float base){
 if(!rows||side!=unsigned(Ground::Side)||!count||first+count>side||!g.handle||g.lost)return false;
 if(state(GL_PIXEL_UNPACK_BUFFER_BINDING)||state(GL_UNPACK_ROW_LENGTH)||
    state(GL_UNPACK_SKIP_ROWS)||state(GL_UNPACK_SKIP_PIXELS))return false;
 GLint const prev=state(GL_TEXTURE_BINDING_2D);
 bool const fresh=!table.map;
 if(fresh){
  if(count!=side)return false; // the engine sends all of it again
  glDrain("ground table (earlier)");
  glGenTextures(1,&table.map);if(!table.map)return false;
  glBindTexture(GL_TEXTURE_2D,table.map);glTexStorage2D(GL_TEXTURE_2D,1,GL_RGBA16F,Ground::Side,Ground::Side);
  glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_REPEAT);glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_REPEAT);
 }else glBindTexture(GL_TEXTURE_2D,table.map);
 glTexSubImage2D(GL_TEXTURE_2D,0,0,GLint(first),Ground::Side,GLsizei(count),GL_RGBA,GL_FLOAT,rows);
 glBindTexture(GL_TEXTURE_2D,GLuint(prev));
 table.base=base;
 bool const ok=fresh?glCheckAlways("ground table"):glCheck("ground table");
 if(!ok&&fresh){glDeleteTextures(1,&table.map);table.map=0;}
 return ok;
}
