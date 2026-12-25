// [NextGen/Materials] calmHighlights (R5-FILAMENT-06), fixed for the whole run: "" or the define.
static char const*calm="";
// The low two bits retain the original native bump -> BRDF -> lighting chain.
// Other bits are opt-ins, effective only after native prerequisites.
struct Policies {
 bool enabled=false,radiance=false,continuity=false,leaf=false,response=false,canopy=false,sheetLobe=false,mip=false;
};
static Policies policy(const Case&c,unsigned mode){
 Policies p;
 const unsigned core=mode&3u;
 if(!core||mode>=4096||(c.lighting&&core!=3))return p;
 const char*n=c.name;
 p.radiance=core==3&&(mode&4);
 if(!strncmp(n,"AK_FAR_",7)&&(!p.radiance||!(mode&8)||(!strcmp(n,"AK_FAR_COLOR2_ANISO")&&!(mode&16))))return p;
 // Companion state for approved window draws is independent of the ordinary pass.
 if(!strcmp(n,"AK_WINDOW_EMISSIVE"))return p;
 p.enabled=true;
 bool sheets=p.radiance&&(mode&32);
 bool nearLeaf=!strcmp(n,"AK_BLEND")||!strcmp(n,"AK_CUTOUT");
 p.continuity=sheets&&(mode&64)&&(nearLeaf||!strcmp(n,"AK_BASE")||!strcmp(n,"AK_FAR_ALPHA")||!strcmp(n,"AK_FAR_PUNCHOUT"));
 p.leaf=sheets&&(nearLeaf||p.continuity);
 p.response=p.radiance&&(mode&128)&&(p.leaf||!strcmp(n,"AK_DETAIL")||!strcmp(n,"AK_DIRT"));
 p.canopy=p.continuity&&p.response&&(mode&256)&&(!strcmp(n,"AK_BLEND")||!strcmp(n,"AK_FAR_ALPHA"));
 p.sheetLobe=p.continuity&&(mode&512);
 p.mip=p.radiance&&(mode&1024)&&(!c.lighting||(c.qualified&&(mode&2048)))&&(!strcmp(n,"AK_SPEC")||!strcmp(n,"AK_SPEC_DETAIL"));
 return p;
}
// [NextGen/Materials] seamlessSkin (R5-SHADERS-10), fixed for the whole run: "" or the define.
static char const*seamless="";
// [NextGen/Materials] smallRelief (on in HD unless set to 0, off in Classic): reliefs in two channels (BC5, NAME_n_bc5.dds) may come. Off: the very same text goes to the card as
// without it. On: the same number of programs, each with one line more where it reads the relief; a picture without the third channel
// (blue 0, alpha 1: the card reads two channels so) gets it computed there. Alpha is asked too, because some materials give a DXT5 picture with
// x in alpha and blue 0 to a program that reads red, green and blue: that one stays as it is.
// So is red: such a picture has points with alpha 1, but always red 0; no relief made smaller has a point with red 0 (litlist.py leaves those out).
static bool smallRelief=false;
static char const*reliefText(char const*text,bool companion){
 if(!smallRelief)return text;
 static std::string made[2];std::string&s=made[companion];
 if(s.empty()){
  s=text;
  static char const*const lines[2][2]={
   {"\tvec3 N = relief.rgb * 2.0 - 1.0;\n","\tif (relief.b <= 0.0 && relief.a >= 1.0 && relief.r > 0.0) N.z = sqrt(saturate(1.0 - dot(N.xy,N.xy)));\n"},
   {"\tfloorSoft = floorRelief.rgb * 2.0 - 1.0;\n","\tif (floorRelief.b <= 0.0 && floorRelief.a >= 1.0 && floorRelief.r > 0.0) floorSoft.z = sqrt(saturate(1.0 - dot(floorSoft.xy,floorSoft.xy)));\n"}};
  for(auto const&l:lines){
   size_t const at=s.find(l[0]);
   if(at==std::string::npos){smallRelief=false;s.clear();return text;} // another text than this was written for: then no small reliefs at all
   s.insert(at+strlen(l[0]),l[1]);
  }
 }
 return s.c_str();
}
// [NextGen/Materials] neverDarker (R5-SHADERS-11), fixed for the whole run: "" or the define.
static char const*never="";
