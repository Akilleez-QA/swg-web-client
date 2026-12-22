#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D color0;
uniform highp vec4 c8,c9,c10,c11,c12;
in highp vec2 uv;
out highp vec4 resultColor;
// Copy and scene target are both GL bottom-origin. The D3D9 quad has V=0 at top.
vec4 fetch0(vec2 t){return textureLod(color0,vec2(t.x,1.-t.y),0.);}
float rcp0(float f){return f==0.?uintBitsToFloat(0x7f800000u|floatBitsToUint(f)):1./f;}
float rsq0(float f){return f==0.?uintBitsToFloat(0x7f800000u):inversesqrt(abs(f));}
void main(){
 vec4 v0=vec4(uv,0.,1.);
vec4 oC0=vec4(0.);
vec4 r0=vec4(0.);
vec4 r1=vec4(0.);
vec4 r2=vec4(0.);
vec4 r3=vec4(0.);
vec4 r4=vec4(0.);
vec4 r5=vec4(0.);
vec4 r6=vec4(0.);
const vec4 c0=vec4(0.2125999928,0.715200007,0.07220000029,-0.09000000358);
const vec4 c1=vec4(4.347826481,-2.0,3.0,-0.05999999866);
const vec4 c2=vec4(0.3000000119,0.001000000047,-0.03500000015,1.941747665);
const vec4 c3=vec4(-0.3600000143,0.3600000143,0.04044999927,0.07739938051);
const vec4 c4=vec4(0.0549999997,0.9478673339,2.400000095,12.92000008);
const vec4 c5=vec4(0.96875,0.015625,9.999999975e-07,0.4166666567);
const vec4 c6=vec4(1.054999948,-0.0549999997,0.003130800091,0.0078125);
const vec4 c7=vec4(0.0,-1.0,-3.0,8.0);
const vec4 c13=vec4(0.0,65000.0,-0.5,1.0);
const vec4 c14=vec4(0.003921568859,0.5,9.999999747e-05,-1000.0);
const vec4 c15=vec4(4.0,1.0,0.1599999964,0.1000000015);
const vec4 c16=vec4(0.009999999776,9.999999747e-06,5.555555344,0.1800000072);
const vec4 c17=vec4(0.5971900225,0.3545799851,0.04822999984,0.02457859926);
const vec4 c18=vec4(0.07599999756,0.9083399773,0.0156599991,-9.053700342e-05);
const vec4 c19=vec4(0.9837290049,0.4329510033,1.414213538,0.05000000075);
const vec4 c20=vec4(0.02840000018,0.133829996,0.8377699852,0.2380809933);
const vec4 c21=vec4(1.604750037,-0.5310800076,-0.07366999984,0.8500000238);
const vec4 c22=vec4(17.12999916,31.70999908,97.0,131.0);
const vec4 c23=vec4(-0.1020800024,1.108129978,-0.006049999967,0.1031000018);
const vec4 c24=vec4(-0.003269999987,-0.07276000082,1.076020002,33.33000183);
const vec4 c25=vec4(19.19000053,0.0,0.0,0.0);
r0.xyzw=(fetch0((v0.xyzw).xy)).xyzw; // 272 tex
r1.xyz=(max(r0.xyzw,c13.xxxx)).xyz; // 276 max
r0.xyz=(min(r1.xyzw,c13.yyyy)).xyz; // 280 min
r1.xzw=(c13.xyzw).xzw; // 284 mov
r2.xy=(c8.yyyy*(-r1.xwzw)+v0.xyzw).xy; // 290 mad
r2.zw=(c13.xxxx).zw; // 295 mov
r2.xyzw=(fetch0((r2.xyzw).xy)).xyzw; // 298 texldl
r3.xy=(c8.yyyy*r1.xwzw+v0.xyzw).xy; // 302 mad
r3.zw=(c13.xxxx).zw; // 307 mov
r3.xyzw=(fetch0((r3.xyzw).xy)).xyzw; // 310 texldl
r4.xyz=((-r2.xyzw)+r3.xyzw).xyz; // 314 add
r0.w=(vec4(dot((r4.xyzw).xyz,(c0.xyzw).xyz))).w; // 318 dp3
r4.xy=(c8.xyzw*(-r1.wxzw)+v0.xyzw).xy; // 322 mad
r4.zw=(c13.xxxx).zw; // 327 mov
r4.xyzw=(fetch0((r4.xyzw).xy)).xyzw; // 330 texldl
r5.zw=(c13.xxxx).zw; // 334 mov
r5.xy=(c8.xyzw*r1.wxzw+v0.xyzw).xy; // 337 mad
r5.xyzw=(fetch0((r5.xyzw).xy)).xyzw; // 342 texldl
r6.xyz=((-r4.xyzw)+r5.xyzw).xyz; // 346 add
r1.y=(vec4(dot((r6.xyzw).xyz,(c0.xyzw).xyz))).y; // 350 dp3
r2.w=(abs(r0.wwww)+(-abs(r1.yyyy))).w; // 354 add
r3.w=(max(abs(r1.yyyy),abs(r0.wwww))).w; // 358 max
r0.w=(r3.wwww+c0.wwww).w; // 362 add
r0.w=(clamp(r0.wwww*c1.xxxx,0.,1.)).w; // 366 mul
r1.y=(r0.wwww*r0.wwww).y; // 370 mul
r0.w=(r0.wwww*c1.yyyy+c1.zzzz).w; // 374 mad
r0.w=(r1.yyyy*r0.wwww).w; // 379 mul
r4.xyz=(r4.xyzw+r5.xyzw).xyz; // 383 add
r4.xyz=(r4.xyzw*(-c13.zzzz)).xyz; // 387 mul
r2.xyz=(r2.xyzw+r3.xyzw).xyz; // 391 add
r3.xyz=(r2.xyzw*(-c13.zzzz)).xyz; // 395 mul
r3.xyz=(mix(r3.xyzw,r4.xyzw,greaterThanEqual(r2.wwww,vec4(0.)))).xyz; // 399 cmp
r2.xyz=(r2.xyzw*(-c13.zzzz)+r4.xyzw).xyz; // 404 mad
r2.xyz=(r2.xyzw*c13.zzzz+r0.xyzw).xyz; // 409 mad
r4.xyz=(max(r2.xyzw,c1.wwww)).xyz; // 414 max
r2.xyz=(min(r4.xyzw,(-c1.wwww))).xyz; // 418 min
r2.xyz=(r2.xyzw*c11.xxxx+r0.xyzw).xyz; // 422 mad
r4.xyz=(mix(r0.xyzw,r3.xyzw,c2.xxxx)).xyz; // 427 lrp
r3.xyz=(clamp(mix(r2.xyzw,r4.xyzw,r0.wwww),0.,1.)).xyz; // 432 lrp
r0.w=(vec4(exp2((c9.xxxx).x))).w; // 437 exp
r1.y=(vec4(dot((r3.xyzw).xyz,(c0.xyzw).xyz))).y; // 440 dp3
r2.xyz=(mix(c13.wwww,r0.wwww,r3.xyzw)).xyz; // 444 lrp
r4.xyz=(max(c2.yyyy,r2.xyzw)).xyz; // 449 max
r2.x=(vec4(rcp0((r4.xxxx).x))).x; // 453 rcp
r2.y=(vec4(rcp0((r4.yyyy).x))).y; // 456 rcp
r2.z=(vec4(rcp0((r4.zzzz).x))).z; // 459 rcp
r1.y=(r1.yyyy+c2.zzzz).y; // 462 add
r1.y=(clamp(r1.yyyy*c2.wwww,0.,1.)).y; // 466 mul
r2.w=(r1.yyyy*r1.yyyy).w; // 470 mul
r1.y=(r1.yyyy*c1.yyyy+c1.zzzz).y; // 474 mad
r1.y=(r1.yyyy*(-r2.wwww)+c13.wwww).y; // 479 mad
r2.w=(clamp(c12.xxxx,0.,1.)).w; // 484 mov
r3.xyz=(r0.wwww*r3.xyzw).xyz; // 487 mul
r4.xyz=(r2.xyzw*r3.xyzw).xyz; // 491 mul
r0.w=(vec4(rsq0((r4.xxxx).x))).w; // 495 rsq
r5.x=(vec4(rcp0((r0.wwww).x))).x; // 498 rcp
r0.w=(vec4(rsq0((r4.yyyy).x))).w; // 501 rsq
r5.y=(vec4(rcp0((r0.wwww).x))).y; // 504 rcp
r0.w=(vec4(rsq0((r4.zzzz).x))).w; // 507 rsq
r5.z=(vec4(rcp0((r0.wwww).x))).z; // 510 rcp
r2.xyz=(r3.xyzw*(-r2.xyzw)+r5.xyzw).xyz; // 513 mad
r2.xyz=(r2.xyzw*r2.wwww).xyz; // 518 mul
r2.xyz=(r2.xyzw*r1.yyyy+r4.xyzw).xyz; // 522 mad
r2.xyz=(r2.xyzw+c3.xxxx).xyz; // 527 add
r1.y=(c9.yyyy).y; // 531 mov
r2.xyz=(clamp(r2.xyzw*r1.yyyy+c3.yyyy,0.,1.)).xyz; // 534 mad
r0.w=(vec4(dot((r2.xyzw).xyz,(c0.xyzw).xyz))).w; // 539 dp3
r3.xyz=(clamp(mix(r0.wwww,r2.xyzw,c9.zzzz),0.,1.)).xyz; // 543 lrp
r3.xyz=(clamp(r3.xyzw,0.,1.)).xyz; // 707 mov
oC0.xyz=(r3.xyzw).xyz; // 1408 mov
oC0.w=(c13.wwww).w; // 1411 mov
 resultColor=oC0;
}
