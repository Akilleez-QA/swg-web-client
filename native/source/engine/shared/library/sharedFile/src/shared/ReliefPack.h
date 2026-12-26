// ReliefPack.h : a listed relief is made smaller on the player's own computer while it loads: on the threads that unpack files, in the very
// memory it was unpacked into, never a second buffer. No file of the HD download is changed.
// [NextGen/Materials] smallRelief, on in HD unless the player sets 0, always off in Classic (the renderer's switch: its programs make the
// third direction themselves). Off: nothing here is changed.
// ReliefList.inc says for each picture which way was judged free of visible loss, lit by the game's own programs: 2 two whole channels
// (half the memory), 5 blocks (BC5, a quarter). It knows a picture by its name AND its contents; everything else stays as it is.
// No lists, no counters: the threads share only the table, which never changes.

#ifndef INCLUDED_ReliefPack_H
#define INCLUDED_ReliefPack_H

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <strings.h>

extern "C" int swg_two_channel_pictures() __attribute__((weak)); // the renderer's State.inc: 0 no, 1 two whole channels, 3 blocks too

namespace ReliefPack
{
// 8 steps between the largest and the smallest value of a 4 x 4 block, then up to two least-squares rounds of the two ends,
// kept only where the sum of squares gets smaller. 7 ms for 1024 x 1024 on one thread.
typedef int32_t I __attribute__((vector_size(16)));typedef float F __attribute__((vector_size(16)));
#define EACH for(int k=0;k<4;k++)
static inline int add(I a){return a[0]+a[1]+a[2]+a[3];}
static inline I f2i(F a){return __builtin_convertvector(a,I);}
static inline int fit(I const*v,int hi,int lo,I*ix){I e={0,0,0,0};int const d=hi-lo;if(!d){EACH{I x=v[k]-hi;ix[k]=(I){0,0,0,0};e+=x*x;}return add(e);}
 int const mul=(7*65536+d/2)/d;I const seven={7,7,7,7};EACH{I t=((hi-v[k])*mul+32768)>>16;t&=~(t>>31);I m=t>seven;t=(t&~m)|(seven&m);ix[k]=t;I x=((7*hi-t*d)*2+7)*4682>>16;x-=v[k];e+=x*x;}return add(e);} // *4682>>16 = /14 for every value that comes up (0..3577, tested)
static void chan(uint8_t const*p,uint8_t*o){I v[4],ix[4],jx[4];int hi=0,lo=255;for(int i=0;i<16;i++){int x=p[i];v[i>>2][i&3]=x;hi=x>hi?x:hi;lo=x<lo?x:lo;}
 int e=fit(v,hi,lo,ix);
 for(int r=0;r<2&&e>8&&hi-lo>7;r++){I A={0},B={0},D={0},P={0},Q={0};EACH{I b=ix[k],a=7-b;A+=a*a;B+=a*b;D+=b*b;P+=a*v[k];Q+=b*v[k];}
  int const aa=add(A),bb=add(B),dd=add(D),pp=add(P),qq=add(Q),det=aa*dd-bb*bb;if(det<=0)break;float const f=7.f/det;int h=(int)(((float)pp*dd-(float)qq*bb)*f+.5f),l=(int)(((float)qq*aa-(float)pp*bb)*f+.5f);h=h<0?0:h>255?255:h;l=l<0?0:l>255?255:l;if(h<=l)break;
  int const n=fit(v,h,l,jx);if(n>=e)break;e=n;hi=h;lo=l;memcpy(ix,jx,64);}
 uint64_t w=0;static uint8_t const code[8]={0,2,3,4,5,6,7,1};if(hi>lo)for(int i=0;i<16;i++)w|=(uint64_t)code[ix[i>>2][i&3]]<<(3*i);
 o[0]=hi;o[1]=lo;for(int i=0;i<6;i++)o[2+i]=w>>(8*i);}
static size_t bc5_level(const uint8_t*s,int w,int h,int r,int g,uint8_t*o){ // r, g: byte places of the two channels
  uint8_t a[16],b[16];uint8_t*q=o;for(int y=0;y<h;y+=4)for(int x=0;x<w;x+=4){if(x+4<=w&&y+4<=h)for(int j=0;j<4;j++){const uint8_t*p=s+4*((size_t)(y+j)*w+x);a[j*4]=p[r];a[j*4+1]=p[4+r];a[j*4+2]=p[8+r];a[j*4+3]=p[12+r];b[j*4]=p[g];b[j*4+1]=p[4+g];b[j*4+2]=p[8+g];b[j*4+3]=p[12+g];}else for(int j=0;j<4;j++)for(int i=0;i<4;i++){int X=x+i<w?x+i:w-1,Y=y+j<h?y+j:h-1;const uint8_t*p=s+4*((size_t)Y*w+X);a[j*4+i]=p[r];b[j*4+i]=p[g];}chan(a,q);chan(b,q+8);q+=16;}return q-o;}

struct Known { uint64_t name, contents; int way; };
static Known const known[] = {
#include "ReliefList.inc"
{~0ull, 0, 0}};

static uint64_t nameKey(char const *s)
{
	uint64_t k = 0xcbf29ce484222325ull;
	for (; *s; ++s)
	{
		unsigned char const c = *s == '\\' ? '/' : *s >= 'A' && *s <= 'Z' ? *s + 32 : *s;
		k = (k ^ c) * 0x100000001b3ull;
	}
	return k;
}

// every eighth 8 bytes of the file, and its length
static uint64_t contentsKey(unsigned char const *data, size_t const length)
{
	uint64_t k = 0xcbf29ce484222325ull ^ length;
	for (size_t i = 0; i + 8 <= length; i += 64)
	{
		uint64_t v;
		memcpy(&v, data + i, 8);
		k = (k ^ v) * 0x100000001b3ull;
		k ^= k >> 29;
	}
	return k;
}

static Known const *find(char const *fileName, bool const whateverTheSwitch = false)
{
	size_t const chars = fileName ? strlen(fileName) : 0;
	if (chars <= 6 || strcasecmp(fileName + chars - 4, ".dds") != 0 || (!whateverTheSwitch && (!&swg_two_channel_pictures || !swg_two_channel_pictures())))
		return NULL;
	uint64_t const name = nameKey(fileName);
	int low = 0, high = static_cast<int>(sizeof(known) / sizeof(known[0])) - 1; // the last one is the end mark
	while (low < high)
	{
		int const middle = (low + high) / 2;
		if (known[middle].name < name) low = middle + 1; else high = middle;
	}
	return known[low].way && known[low].name == name ? &known[low] : NULL;
}

// Makes the file in data smaller where it lies and returns its new length; the old length: it stays as it is. Writing never overtakes
// reading: each level's smaller form ends before the next level begins, and a block is written over points that have been read.
// wanted: 0, or the length it had when it was made smaller before; then it gets that form again whatever the switch says now, or none.
static int pack(char const *fileName, unsigned char *data, int const length, int const wanted = 0)
{
	Known const * const relief = find(fileName, wanted != 0);
	if (!relief || length <= 128)
		return length;

	uint32_t h, w, levels, flags, bits, masks[4];
	memcpy(&h, data + 12, 4); memcpy(&w, data + 16, 4); memcpy(&levels, data + 28, 4);
	memcpy(&flags, data + 80, 4); memcpy(&bits, data + 88, 4); memcpy(masks, data + 92, 16);
	if (!levels) levels = 1;
	if (flags & 4 || bits != 32 || masks[0] != 0xff0000 || masks[1] != 0xff00 || w < 4 || h < 4 || w > 16384 || h > 16384 || w & (w - 1) || h & (h - 1) || levels > 15)
		return length; // also: it has been made smaller before
	size_t all = 128, asBlocks = 128;
	for (uint32_t i = 0; i < levels; ++i)
	{
		size_t const x = w >> i ? w >> i : 1, y = h >> i ? h >> i : 1;
		all += 4 * x * y;
		asBlocks += (x + 3) / 4 * ((y + 3) / 4) * 16;
	}
	if (all != size_t(length) || relief->contents != contentsKey(data, length))
		return length;

	bool const blocks = wanted ? size_t(wanted) == asBlocks : relief->way == 5 && (swg_two_channel_pictures() & 2);
	if (wanted && !blocks && size_t(wanted) != 128 + (all - 128) / 2)
		return length;
	size_t from = 128, to = 128;
	for (uint32_t i = 0; i < levels; ++i)
	{
		int const x = w >> i ? w >> i : 1, y = h >> i ? h >> i : 1;
		unsigned char const * const in = data + from;
		size_t const points = size_t(x) * y;
		if (blocks)
			to += bc5_level(in, x, y, 2, 1, data + to);
		else
		{
			unsigned char * const out = data + to;
			for (size_t k = 0; k < points; ++k)
			{
				unsigned char const green = in[4 * k + 1], red = in[4 * k + 2]; // both are read before either is written
				out[2 * k] = red;
				out[2 * k + 1] = green;
			}
			to += 2 * points;
		}
		from += 4 * points;
	}
	// "BC5U"; or uncompressed, 16 bits, red in the lower byte
	uint32_t const inBlocks[8] = {32, 4, 0x55354342, 0, 0, 0, 0, 0}, whole[8] = {32, 0x40, 0, 16, 0xff, 0xff00, 0, 0};
	uint32_t const headFlags = blocks ? 0xA1007 : 0x2100F, size = blocks ? w * h : w * 2;
	memcpy(data + 8, &headFlags, 4); memcpy(data + 20, &size, 4); memcpy(data + 76, blocks ? inBlocks : whole, 32);
	return static_cast<int>(to);
}
}

#endif
