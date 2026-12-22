#version 300 es
precision highp float;
uniform highp vec4 c52;
out highp vec2 uv;
void main(){
 vec2 q=vec2(gl_VertexID&1,(gl_VertexID>>1)&1);
 vec4 v0=vec4(q.x*2.-1.,1.-q.y*2.,0.,1.);
 vec4 v1=vec4(q,0.,1.);
vec4 oV0=vec4(0.);
vec4 oV1=vec4(0.);
vec4 r0=vec4(0.);
const vec4 c0=vec4(0.0,0.0,0.0,0.0);
const vec4 c1=vec4(1.0,0.0,0.0,0.0);
const vec4 c2=vec4(0.5,0.5,0.0,0.0);
const vec4 c13=vec4(0.);
const vec4 c14=vec4(0.);
const vec4 c15=vec4(0.);
const vec4 c16=vec4(0.);
r0.xy=(v0.xyxx).xy; // 61 mov
r0.z=(c0.xxxx).z; // 64 mov
r0.w=(c1.xxxx).w; // 67 mov
oV0.xyzw=(r0.xyzw).xyzw; // 70 mov
r0.xy=(c52.zzzz*c2.xyxx).xy; // 73 mul
r0.xy=(c52.xyxx*r0.xyxx).xy; // 77 mul
oV1.xy=(v1.xyxx+r0.xyxx).xy; // 81 add
 oV0.xy+=vec2(c52.x,-c52.y)*oV0.w;
 oV0.z=2.*oV0.z-oV0.w;
 gl_Position=oV0;
 uv=oV1.xy;
}
