export const vertexShader = `varying vec2 vUv; void main(){ vUv=vec2(uv.x,1.-uv.y); gl_Position=vec4(position.xy,0.,1.); }`

// Edge-aware upscaling after AMD FidelityFX Super Resolution 1.0 (MIT licence):
// finds the local edge direction and stretches a Lanczos-like kernel along it,
// so rooflines, window frames and palms stay crisp when 1080p frames fill a 4K screen.
const upscale = `
float luma(vec3 c){ return c.g+.5*(c.r+c.b); }
void edge(inout vec2 dir,inout float len,float w,float a,float b,float c,float d,float e){
  float x=d-b, y=e-a;
  dir+=vec2(x,y)*w;
  float lx=clamp(abs(x)/max(max(abs(d-c),abs(c-b)),1e-5),0.,1.);
  float ly=clamp(abs(y)/max(max(abs(e-c),abs(c-a)),1e-5),0.,1.);
  len+=(lx*lx+ly*ly)*w;
}
void tap(inout vec3 sum,inout float tot,vec2 o,vec2 dir,vec2 len,float lob,float clp,vec3 c){
  vec2 v=vec2(dot(o,dir),dot(o,vec2(-dir.y,dir.x)))*len;
  float d=min(dot(v,v),clp);
  float wb=.4*d-1., wa=lob*d-1.;
  wb*=wb; wa*=wa;
  float w=(1.5625*wb-.5625)*wa;
  sum+=c*w; tot+=w;
}
vec3 enlarge(sampler2D t,vec2 uv){
  ivec2 sz=textureSize(t,0), hi=sz-1;
  vec2 pp=uv*vec2(sz)-.5, fp=floor(pp); pp-=fp;
  ivec2 o=ivec2(fp);
  #define F(x,y) texelFetch(t,clamp(o+ivec2(x,y),ivec2(0),hi),0).rgb
  vec3 b=F(0,-1),c=F(1,-1),e=F(-1,0),f=F(0,0),g=F(1,0),h=F(2,0),i=F(-1,1),j=F(0,1),k=F(1,1),l=F(2,1),n=F(0,2),q=F(1,2);
  float B=luma(b),C=luma(c),E=luma(e),L=luma(f),G=luma(g),H=luma(h),I=luma(i),J=luma(j),K=luma(k),M=luma(l),N=luma(n),Q=luma(q);
  vec2 dir=vec2(0.); float len=0.;
  edge(dir,len,(1.-pp.x)*(1.-pp.y),B,E,L,G,J);
  edge(dir,len,pp.x*(1.-pp.y),C,L,G,H,K);
  edge(dir,len,(1.-pp.x)*pp.y,L,I,J,K,N);
  edge(dir,len,pp.x*pp.y,G,J,K,M,Q);
  float r=dot(dir,dir);
  dir=r<3e-5?vec2(1.,0.):dir*inversesqrt(r);
  len*=.5; len*=len;
  float st=1./max(abs(dir.x),abs(dir.y));
  vec2 l2=vec2(1.+(st-1.)*len,1.-.5*len);
  float lob=.5-.29*len, clp=1./lob;
  vec3 s=vec3(0.); float w=0.;
  #define T(x,y,v) tap(s,w,vec2(x,y)-pp,dir,l2,lob,clp,v);
  T(0.,-1.,b) T(1.,-1.,c) T(-1.,0.,e) T(0.,0.,f) T(1.,0.,g) T(2.,0.,h)
  T(-1.,1.,i) T(0.,1.,j) T(1.,1.,k) T(2.,1.,l) T(0.,2.,n) T(1.,2.,q)
  #undef T
  #undef F
  return clamp(s/w,min(min(f,g),min(j,k)),max(max(f,g),max(j,k)));
}
vec3 sharp(sampler2D t,vec2 uv){
  uv=1.-abs(1.-abs(uv)); // mirror at the borders
  vec3 c=texture2D(t,uv).rgb; // enough when the picture is finer than the screen
  if(float(textureSize(t,0).y)<=outH*1.05) c=enlarge(t,uv);
  return c;
}`

export const filmShader = `
varying vec2 vUv;
uniform sampler2D a,b,photo,warp,sky,heaven,title;
uniform float mode,blend,move,dissolve,warm,push,clouds,aspect,tall,outH,dive,time,ink;
uniform vec4 grade[3]; // interior clip's colours to the photo's
uniform vec2 titleAt;
uniform vec2 drift;
${upscale}
// Screen to image coordinates, cropping like CSS object-fit: cover.
vec2 cover(vec2 uv,float image,vec2 focus){
  vec2 s=aspect>image?vec2(1.,image/aspect):vec2(aspect/image,1.);
  return uv*s+(1.-s)*focus;
}
vec2 crop(vec2 f){ return tall>.5?vec2((f.x*1280.-400.)/480.,f.y):f; }
vec2 still(vec2 f){ return vec2(f.x,(f.y*720.+66.67)/853.33); } // 3:2 photo in the 16:9 film
vec2 shift(vec2 p){ return texture2D(warp,(clamp(p,0.,1.)*vec2(32.,18.)+.5)/vec2(33.,19.)).rg; }
vec3 light(vec3 c){
  vec4 v=vec4(c,1.);
  return mix(c,clamp(vec3(dot(grade[0],v),dot(grade[1],v),dot(grade[2],v)),0.,1.),warm);
}
// The opening sky photo. Lower clouds are nearer, so they move and grow faster
// than the horizon; that turns a flat picture into something to fly over.
const vec2 SUN=vec2(.955,.47);
vec3 opening(){
  float near=smoothstep(.12,1.,vUv.y);
  vec2 eye=vec2(.5,.36);
  float grow=1.03+dive*mix(.16,.95,near)+.012*sin(time*.23)*near;
  vec2 v=eye+(vUv-eye)/grow+drift*mix(.006,.04,near)+vec2(time*.0011*near,-dive*.05);
  vec2 q=clamp(cover(v,23./13.,vec2(.63,.5)),.002,.998);
  // Slow billowing.
  q+=vec2(sin(q.y*21.+time*.31),cos(q.x*17.+time*.27))*.0011*near;
  vec3 c=sharp(heaven,q);
  // Light shafts: bright cloud edges smeared away from the sun.
  vec3 rays=vec3(0.); vec2 d=(SUN-q)/14.; vec2 g=q+d*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
  float k=1.;
  for(int i=0;i<12;i++){ vec3 t=texture2D(heaven,clamp(g,.002,.998)).rgb; rays+=t*smoothstep(.55,1.,t.r*.6+t.g*.6)*k; k*=.91; g+=d; }
  float r=distance(q*vec2(1.77,1.),SUN*vec2(1.77,1.));
  float beat=.88+.12*sin(time*.5);
  c+=rays*.020*beat*vec3(1.,.74,.52)*(1.-smoothstep(.2,1.7,r));
  c+=vec3(1.,.58,.28)*exp(-r*3.)*.13*beat;
  // Keep the hue when it gets bright, instead of clipping to yellow.
  float top=max(c.r,max(c.g,c.b));
  float to=top<.8?top:.8+.2*(1.-exp(-(top-.8)*3.2));
  c*=to/max(top,1e-4);
  return mix(c,vec3(1.,.93,.80)*to,smoothstep(.95,1.7,top)*.6);
}
void main(){
  vec2 uv=(vUv-.5)*.975*push+.5+drift*.012;
  vec3 c;
  if(mode<.5){
    c=opening();
    if(ink>0.){
      // The title stands in the sky; the 3D clouds pass in front of it.
      float z=1.+dive*dive*5.;
      vec2 t=titleAt+(vUv-titleAt)/z-drift*.012;
      vec2 word=texture2D(title,t).rg*ink; // r: soft shade, g: letters
      float k=word.g;
      float lit=smoothstep(-.1,1.1,vUv.x);
      c*=1.-word.r*.42; // shade lifts the letters off the bright clouds
      c=mix(c,mix(vec3(1.,.93,.95),vec3(1.,.95,.84),lit),k);
    }
  }else{
    vec2 f=cover(uv,16./9.,vec2(.5));
    if(mode<1.5){
      vec2 t=crop(f);
      c=sharp(a,t);
      if(blend>.001) c=mix(c,sharp(b,t),blend);
      if(warm>0.) c=light(c);
    }else if(mode<2.5){
      // The skyline clip ends on exactly the main photo's view: only the light changes.
      c=mix(sharp(a,crop(f)),sharp(photo,still(f)),smoothstep(0.,1.,blend));
    }else if(move<.0001){
      c=sharp(photo,still(f));
    }else{
      // Photo to interior clip as one camera move: the photo is carried along with
      // the clip's own motion, so house, palms and drive overlap while it dissolves.
      vec2 p=f;
      for(int i=0;i<4;i++) p=f-(1.-move)*shift(p);
      vec2 t=crop(p), e=min(t,1.-t);
      // The clip shows a little less than the photo: keep the photo where it has no picture yet.
      float d=dissolve*mix(smoothstep(0.,.07,min(e.x,e.y)),1.,smoothstep(.75,1.,move));
      c=vec3(0.);
      if(d<.999) c=sharp(photo,still(p+shift(p)))*(1.-d);
      if(d>.001){
        vec3 w=sharp(a,t);
        if(blend>.001) w=mix(w,sharp(b,t),blend);
        c+=light(w)*d;
      }
    }
  }
  if(clouds>0.){
    // Small blur hides the ray-march dither; clouds have no hard edges to lose.
    vec2 q=vec2(vUv.x,1.-vUv.y), o=1./vec2(textureSize(sky,0));
    vec4 k=vec4(0.);
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
      vec2 g=vec2(x,y);
      k+=texture2D(sky,q+o*g*1.15)*exp(-dot(g,g)*.36);
    }
    k/=8.2324;
    c=c*(1.-k.a)+k.rgb;
  }
  gl_FragColor=vec4(c,1.);
}`

// A bank of real 3D cloud, ray-marched. The camera flies through it while the
// sun moves from overhead daylight to low sunset. Output is premultiplied.
export const cloudShader = `
varying vec2 vUv;
uniform sampler3D shape;
uniform float fly,veil,fade,thick,low,aspect,time;
uniform vec2 drift;
const float NEAR=0., FAR=10.;
float density(vec3 p,bool fine,float near){
  float bank=smoothstep(NEAR,NEAR+3.,p.z)*(1.-smoothstep(FAR-3.,FAR,p.z));
  if(bank<=0.) return 0.;
  vec3 q=p*vec3(.15,.205,.15)+vec3(time*.0022,0.,0.);
  float n=texture(shape,q).r;
  float d=n-(1.-bank*clamp(thick+low*clamp((1.15-p.y)*.32,-.5,.34),0.,1.));
  if(d<=0.) return 0.;
  if(fine){ // small billows eat into the edges
    float e=texture(shape,q*3.1+vec3(0.,time*.004,.3)).r*.55+texture(shape,q*7.3+.7).r*.45;
    // Extra wisps close to the camera, where the larger shapes would look smooth.
    e=mix(e,e*.55+texture(shape,q*17.+vec3(time*.012,.2,0.)).r*.45,near);
    d-=(1.-e)*mix(.32,.44,near)*(1.-smoothstep(.12,.7,d));
  }
  return clamp(d*4.2,0.,1.);
}
float lobe(float c,float g){ float k=1.+g*g-2.*g*c; return (1.-g*g)/(k*sqrt(k)); }
void main(){
  vec2 s=(vUv-.5)*vec2(aspect,1.)+drift*.05;
  vec3 rd=normalize(vec3(s.x,-s.y+.06,.95));
  vec3 ro=vec3(.8,1.4,mix(-3.5,8.6,fly));
  // Same light as the sky photo: a low gold sun on the right, rose and violet shade.
  float late=smoothstep(.45,.9,fly);
  vec3 sun=normalize(mix(vec3(.85,.30,-.12),vec3(.62,.34,.45),late));
  vec3 sunCol=mix(vec3(1.34,.93,.72),vec3(1.26,.97,.78),late);
  vec3 high=mix(vec3(.80,.57,.76),vec3(.84,.72,.80),late);
  vec3 shade=mix(vec3(.33,.29,.54),vec3(.48,.43,.60),late);
  float mu=dot(rd,sun);
  // Gold towards the sun, rose away from it.
  sunCol*=mix(vec3(.98,.86,1.02),vec3(1.10,1.02,.78),smoothstep(-.1,.95,mu));
  float phase=.72+.10*lobe(mu,.62)+.10*lobe(mu,-.2);
  float dither=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec3 col=vec3(0.); float T=1.;
  const int N=48;
  float t0=max(0.,(NEAR-ro.z)/rd.z), t1=min((FAR-ro.z)/rd.z,t0+11.);
  if(t1>t0){
    for(int i=0;i<N;i++){
      // Short steps close to the camera, longer ones far away.
      float x0=float(i)/float(N), x=(float(i)+.2+dither*.6)/float(N);
      float t=t0+(t1-t0)*x*mix(.35,1.,x);
      float dt=(t1-t0)/float(N)*mix(.4,1.65,x0);
      vec3 p=ro+rd*t;
      float d=density(p,true,1.-smoothstep(1.5,5.5,t));
      if(d>.004){
        float tau=0.;
        for(int j=1;j<=4;j++){ float l=.16*float(j*j)*.5; tau+=density(p+sun*l,j<3,0.)*.16*float(j); }
        tau*=2.3;
        // Direct light plus a softer term for light bouncing around inside.
        float lit=exp(-tau)+.42*exp(-tau*.28);
        float powder=mix(1.,1.-exp(-d*5.),.45);
        vec3 amb=mix(shade,high,clamp(.5+.5*(p.y-1.4)*.35+.25*(1.-d),0.,1.));
        vec3 L=sunCol*lit*powder*phase*.80+amb*.70;
        float ab=exp(-d*3.*dt);
        col+=T*(1.-ab)*L; T*=ab;
        if(T<.01) break;
      }
    }
  }
  float al=1.-T;
  vec3 haze=mix(high,sunCol*.8,.45);
  col+=(1.-al)*veil*haze; al+=(1.-al)*veil;
  col=col/(1.+max(0.,max(col.r,max(col.g,col.b))-.82)*.75); // roll off highlights
  gl_FragColor=vec4(col,al)*fade;
}`

// Contrast-adaptive sharpening on the finished picture, plus fine grain that
// hides banding in the skies.
export const finishShader = `
uniform sampler2D pic; uniform float radius;
float grain(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy), hi=textureSize(pic,0)-1;
  int r=int(radius);
  #define P(x,y) texelFetch(pic,clamp(p+ivec2(x,y),ivec2(0),hi),0).rgb
  vec3 e=P(0,0),b=P(0,-r),d=P(-r,0),f=P(r,0),h=P(0,r);
  vec3 lo=min(min(b,d),min(f,h)), up=max(max(b,d),max(f,h));
  vec3 m=max(-min(lo,e)/(4.*up+1e-4),(1.-max(up,e))/(4.*lo-4.-1e-4));
  float k=max(-.1875,min(max(m.r,max(m.g,m.b)),0.))*.4;
  vec3 c=(k*(b+d+f+h)+e)/(4.*k+1.);
  gl_FragColor=vec4(c+(grain(gl_FragCoord.xy)-.5)*.012,1.);
}`
