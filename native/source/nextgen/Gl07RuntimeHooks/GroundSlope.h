#ifndef AKHD_GROUND_SLOPE_H
#define AKHD_GROUND_SLOPE_H
// Browser build only, webShadowSmoothGround. The sun map's shade is scaled by how much a surface faces the sun. The card
// knows that only for each flat piece, while the ground is lit smoothly over its corners: with a low sun a bank in shadow
// showed as a row of light and dark triangles. So the engine keeps a small table of the ground around the camera, one
// point every two metres with its height and slope, and the card reads the slope from there. Only what lies on the
// ground by its height uses it. The table wraps around: a point keeps its place while the camera moves.
#include <math.h>
#include <string.h>
// Takes over some rows of the table: height above base, slope to the east, slope to the north, 1 = known. 1: done, 0: refused.
// Without rows it only answers: 1 the card has the table, 0 it has none (dropped with the picture size or the edition), -1 not wanted.
extern "C" int GroundSlopesV1(float const *rows,unsigned first,unsigned count,unsigned side,float base) __attribute__((weak));
namespace AkShadow {
class GroundSlope {
public:
    enum { Side=64, Step=2, Mask=Side-1 };
    GroundSlope():x0(0),z0(0),base(0.f),next(0),pause(0),filled(false) {}
    void forget() {filled=false; pause=0;}
    void gone() {filled=false;} // the card has none: all of it in this picture, unless it has just refused one
    // height(x,z,y): false where there is no ground yet. send(rows,first,count,base) gets what has changed.
    template<class Height,class Send> void update(float x,float y,float z,Height const &height,Send const &send) {
        if(pause>0) {--pause; return;}
        int const nx=int(floorf(x/Step))-Side/2, nz=int(floorf(z/Step))-Side/2;
        int const dx=nx-x0, dz=nz-z0;
        bool const fresh=!filled || dx>=Side/4 || dx<=-Side/4 || dz>=Side/4 || dz<=-Side/4;
        bool const rebase=fresh || fabsf(y-base)>24.f;
        x0=nx; z0=nz;
        memset(changed,rebase?1:0,sizeof changed);
        if(fresh) {
            for(int j=0;j<Side;++j) for(int i=0;i<Side;++i) look(i,j,height);
            filled=true;
        } else {
            // What came into reach with the step, then two rows in turn: the ground grows finer when one comes near.
            if(dx) for(int k=0,n=dx>0?dx:-dx;k<n;++k) {
                int const i=(dx>0 ? x0+Side-1-k : x0+k)&Mask;
                for(int j=0;j<Side;++j) look(i,j,height);
                memset(changed,1,sizeof changed); // also where the height is the same: it stands for another place
            }
            if(dz) for(int k=0,n=dz>0?dz:-dz;k<n;++k) {
                int const j=(dz>0 ? z0+Side-1-k : z0+k)&Mask;
                for(int i=0;i<Side;++i) look(i,j,height);
                mark(j);
            }
            for(int k=0;k<2;++k,next=(next+1)&Mask) for(int i=0;i<Side;++i) look(i,next,height);
        }
        if(rebase) base=32.f*floorf(y/32.f+.5f);
        int first=-1,last=-1;
        for(int j=0;j<Side;++j) if(changed[j]) {
            if(first<0) first=j;
            last=j;
        }
        if(first<0) return;
        for(int j=first;j<=last;++j) if(changed[j]) for(int i=0;i<Side;++i) point(i,j);
        if(!send(table[first][0],unsigned(first),unsigned(last-first+1),base)) {filled=false; pause=60;} // refused: all of it again, but not in every picture
    }
private:
    // The world's point at a place of the table.
    int worldX(int i) const {return x0+((i-x0)&Mask);}
    int worldZ(int j) const {return z0+((j-z0)&Mask);}
    void mark(int j) {changed[j]=changed[(j+1)&Mask]=changed[(j-1)&Mask]=1;}
    template<class Height> void look(int i,int j,Height const &height) {
        float y=0.f;
        bool const ok=height(float(worldX(i)*Step),float(worldZ(j)*Step),y);
        if(ok!=known[j][i] || (ok && fabsf(y-ground[j][i])>.002f)) mark(j);
        else return;
        known[j][i]=ok; ground[j][i]=ok?y:0.f;
    }
    void point(int i,int j) {
        float *const t=table[j][i];
        int const wx=worldX(i)-x0, wz=worldZ(j)-z0;
        int const l=(i-1)&Mask, r=(i+1)&Mask, d=(j-1)&Mask, u=(j+1)&Mask;
        if(wx<1 || wx>Side-2 || wz<1 || wz>Side-2 || !known[j][i] || !known[j][l] || !known[j][r] || !known[d][i] || !known[u][i]) {
            t[0]=t[1]=t[2]=t[3]=0.f;
            return;
        }
        t[0]=ground[j][i]-base;
        t[1]=(ground[j][r]-ground[j][l])/(2.f*Step);
        t[2]=(ground[u][i]-ground[d][i])/(2.f*Step);
        t[3]=1.f;
    }
    int x0,z0;
    float base;
    int next,pause;
    bool filled;
    unsigned char changed[Side];
    bool known[Side][Side];
    float ground[Side][Side];
    float table[Side][Side][4];
};
}
#endif
