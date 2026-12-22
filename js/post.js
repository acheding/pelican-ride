'use strict';
/* 后期管线（全部手写）：
   HDR+MSAA 场景 → AO + 大气透视 → 光轴 → 景深 → 相机运动模糊 → 六级 Bloom → 色差/锐化/色调映射/调色/暗角/颗粒 */
App.createPost = renderer => {
  const { Pass, GLSL, U } = App, V2 = THREE.Vector2;
  const T = {}, tx = () => ({ value: null }), px = { value: new V2() }, depthU = tx(), inv = { value: new THREE.Matrix4() }, prev = { value: new THREE.Matrix4() }, nf = { value: new V2(.08, 9000) }, tan = { value: new V2() };
  const lin = /* glsl */`uniform sampler2D tD; uniform vec2 uNF; float lz(vec2 u){ return uNF.x*uNF.y/(uNF.y - textureLod(tD,u,0.).r*(uNF.y-uNF.x)); }`;

  const ao = new Pass(lin + /* glsl */`uniform vec2 uTan; uniform vec2 uPx;
    vec3 vp(vec2 u){ u = (floor(u/uPx)+.5)*uPx; float z = lz(u); // 对齐到深度图像素中心
      return vec3((u*2.-1.)*uTan*z, -z); }
    void main(){ vec2 c = (floor(gl_FragCoord.xy)*2.+.5)*uPx; vec3 P = vp(c); if(-P.z > 160.){ o0 = vec4(1.,-P.z,0.,1.); return; }
      vec3 r = vp(c+vec2(uPx.x,0.))-P, l = P-vp(c-vec2(uPx.x,0.)), t = vp(c+vec2(0.,uPx.y))-P, b = P-vp(c-vec2(0.,uPx.y));
      vec3 n = normalize(cross(abs(r.z)<abs(l.z)?r:l, abs(t.z)<abs(b.z)?t:b));
      ivec2 q = ivec2(gl_FragCoord.xy)&3; float ph = float((q.x*4+q.y*7+(q.x^q.y)*5)&15)/16., s = 0.; float R = mix(.28,2.4,smoothstep(3.,60.,-P.z)), sr = R/(-P.z);
      for(int i=0;i<12;i++){ float k = (float(i)+ph)/12., a = (k*3.+ph)*6.2832*1.31+float(i)*2.4; vec2 o = vec2(cos(a),sin(a))*sr*k/uTan*.5; vec3 v = vp(c+o)-P; float d2 = dot(v,v); s += max(0.,dot(v,n)-.012*-P.z*.12-.004)/(d2+.012*R)*smoothstep(R*R*1.6,0.,d2); }
      o0 = vec4(clamp(1.-s*R*.30, 0., 1.), -P.z, 0., 1.); }`, { tD: depthU, uNF: nf, uTan: tan, uPx: px });
  const aoBlur = new Pass(/* glsl */`uniform sampler2D tA; uniform vec2 uP; void main(){ vec2 c = textureLod(tA,vUv,0.).rg; float s = 0., w = 0.; for(int x=-2;x<2;x++)for(int y=-2;y<2;y++){ vec2 q = textureLod(tA,vUv+(vec2(x,y)+.5)*uP,0.).rg; float k = exp(-abs(q.y-c.y)/(c.y*.03+.02)); s += q.r*k; w += k; } o0 = vec4(s/max(w,1e-3),c.y,0.,1.); }`, { tA: tx(), uP: { value: new V2() } });

  const comp = new Pass(lin + GLSL.sky + /* glsl */`uniform sampler2D tC, tA; uniform mat4 uInv; uniform vec3 uCam, uSunDir, uLightCol; uniform float uExp, uHaze;
    void main(){ vec4 c = textureLod(tC,vUv,0.); float d = textureLod(tD,vUv,0.).r; vec3 col = max(c.rgb, 0.);
      if(d < 1.){ vec4 w = uInv*vec4(vUv*2.-1., d*2.-1., 1.); w.xyz /= w.w; vec3 r = w.xyz-uCam; float L = length(r); r /= L;
        col *= mix(1., textureLod(tA,vUv,0.).r, .82);
        float h0 = max(uCam.y,0.), h1 = max(w.y,0.), dh = h1-h0, a = abs(dh) > .5 ? (exp(-h0/55.)-exp(-h1/55.))*55./dh : exp(-h0/55.); float f = 1.-exp(-(max(0.,L-6.)*uHaze*(.28+.72*a)));
        vec3 fc = skyLow(normalize(vec3(r.x, max(r.y,.015), r.z))); col = mix(col, fc, f); }
      o0 = vec4(min(col*uExp, vec3(80.)), d < 1. ? 0. : 1.); }`, { tC: tx(), tA: tx(), tD: depthU, uNF: nf, uInv: inv, uCam: U.uCam, uSunDir: U.uSunDir, uLightCol: U.uLightCol, uSkyA: U.uSkyA, uSkyB: U.uSkyB, uSkyMix: U.uSkyMix, uSkyLow: U.uSkyLow, uExp: { value: 1 }, uHaze: { value: .0006 } });

  const sunS = { value: new V2() }, ray0 = new Pass(/* glsl */`uniform sampler2D tC; uniform vec2 uSun; uniform float uAsp; void main(){ vec4 c = textureLod(tC,vUv,0.); vec2 d = (vUv-uSun)*vec2(uAsp,1.); float g = exp(-dot(d,d)*7.); o0 = vec4(min(c.rgb,vec3(5.))*c.a*g, 1.); }`, { tC: tx(), uSun: sunS, uAsp: { value: 1 } });
  const ray1 = new Pass(/* glsl */`uniform sampler2D tC; uniform vec2 uSun; uniform float uLen; void main(){ vec2 d = (uSun-vUv)*uLen; vec3 s = vec3(0); float w = 0., n = fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.55); for(int i=0;i<14;i++){ float k = (float(i)+n)/14., a = 1.-k*.75; s += textureLod(tC,vUv+d*k,0.).rgb*a; w += a; } o0 = vec4(s/w,1.); }`, { tC: tx(), uSun: sunS, uLen: { value: .5 } });

  const dof = new Pass(lin + /* glsl */`uniform sampler2D tC; uniform vec2 uPx; uniform float uFocus, uAper; 
    float coc(float z){ float s = smoothstep(.0,1.,abs(z-uFocus)/(.45+uFocus*.06)); return min(uAper*abs(1.-uFocus/z)*s, uAper*.85); }
    void main(){ float z0 = lz(vUv), c0 = coc(z0); vec4 b = textureLod(tC,vUv,0.); vec3 s = b.rgb; float w = 1., n = fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.55)*6.28; 
      for(int i=1;i<44;i++){ float r = sqrt(float(i)/44.)*uAper*.85, a = float(i)*2.39996+n*.25; vec2 u = vUv+vec2(cos(a),sin(a))*r*uPx; float z = lz(u), c = coc(z); if(z > z0) c = min(c, max(c0,.0)*1.6+.01); float k = smoothstep(r-1.2,r+.4,c); vec3 q = textureLod(tC,u,0.).rgb; k *= 1.+min(dot(q,vec3(.3)),6.)*.35; s += q*k; w += k; }
      o0 = vec4(s/w,b.a); }`, { tC: tx(), tD: depthU, uNF: nf, uPx: px, uFocus: { value: 4 }, uAper: { value: 12 } });
  const mblur = new Pass(/* glsl */`uniform sampler2D tC, tD; uniform mat4 uInv, uPrev; uniform vec3 uRider; uniform vec2 uPx; uniform float uAmt;
    vec4 wp(vec2 u, out float d){ d = textureLod(tD,u,0.).r; vec4 w = uInv*vec4(u*2.-1.,d*2.-1.,1.); return w/w.w; }
    bool own(vec3 w){ vec3 q = w-uRider; return dot(q.xz,q.xz) < 2.1 && q.y > .035 && q.y < 3.2; } // 骑手自身跟着相机走，不参与模糊
    void main(){ float d; vec4 w = wp(vUv,d), c = textureLod(tC,vUv,0.); if(own(w.xyz)){ o0 = c; return; } vec4 p = uPrev*w; vec2 v = (vUv-(p.xy/p.w*.5+.5))*uAmt; float L = length(v/uPx); if(L < .8){ o0 = c; return; } v *= min(1., 34./L);
      vec3 s = c.rgb; float n = fract(sin(dot(gl_FragCoord.xy,vec2(12.99,78.23)))*43758.55)-.5, k = 1.; for(int i=0;i<9;i++){ vec2 u = vUv+v*((float(i)+.5+n)/9.-.5); float e; vec4 q = wp(u,e); if(own(q.xyz)) continue; s += min(textureLod(tC,u,0.).rgb,vec3(12.)); k += 1.; } o0 = vec4(s/k,c.a); }`, { tC: tx(), tD: depthU, uInv: inv, uPrev: prev, uRider: U.uRider, uPx: px, uAmt: { value: .5 } });

  const down = new Pass(/* glsl */`uniform sampler2D tC; uniform vec2 uP; uniform bool uFirst; vec3 t(float x, float y){ vec3 c = textureLod(tC,vUv+vec2(x,y)*uP,0.).rgb; return uFirst ? c/(1.+max(c.r,max(c.g,c.b))*.12) : c; }
    void main(){ vec3 c = t(0.,0.)*.125 + (t(-2.,-2.)+t(2.,-2.)+t(-2.,2.)+t(2.,2.))*.03125 + (t(0.,-2.)+t(0.,2.)+t(-2.,0.)+t(2.,0.))*.0625 + (t(-1.,-1.)+t(1.,-1.)+t(-1.,1.)+t(1.,1.))*.125; o0 = vec4(max(c,0.),1.); }`, { tC: tx(), uP: { value: new V2() }, uFirst: { value: false } });
  const up = new Pass(/* glsl */`uniform sampler2D tC, tH; uniform vec2 uP; uniform float uK; vec3 t(float x, float y){ return textureLod(tC,vUv+vec2(x,y)*uP,0.).rgb; }
    void main(){ vec3 c = t(0.,0.)*4. + (t(-1.,0.)+t(1.,0.)+t(0.,-1.)+t(0.,1.))*2. + t(-1.,-1.)+t(1.,-1.)+t(-1.,1.)+t(1.,1.); o0 = vec4(mix(textureLod(tH,vUv,0.).rgb, c/16., uK),1.); }`, { tC: tx(), tH: tx(), uP: { value: new V2() }, uK: { value: .6 } });

  const fin = new Pass(/* glsl */`uniform sampler2D tC, tB, tR; uniform vec2 uPx; uniform float uTime, uNight, uRay, uFlash, uAsp, uFade; uniform vec3 uTint;
    vec3 film(vec3 x){ // 自定胶片曲线：趾部压暗、肩部柔和
      const mat3 A = mat3(.84,.07,.07, .12,.86,.12, .04,.07,.81), B = mat3(1.20,-.095,-.095, -.165,1.185,-.165, -.035,-.09,1.26);
      x = A*x; x = max(vec3(0.), x*(x*2.42+.045)/(x*(x*2.36+.62)+.135)); return clamp(B*x,0.,1.); }
    void main(){ vec2 q = vUv-.5; float r2 = dot(q,q); vec2 ca = q*r2*.0052; vec3 c = vec3(textureLod(tC,vUv+ca,0.).r, textureLod(tC,vUv,0.).g, textureLod(tC,vUv-ca,0.).b);
      vec3 bl = (textureLod(tC,vUv+vec2(uPx.x,0.),0.).rgb+textureLod(tC,vUv-vec2(uPx.x,0.),0.).rgb+textureLod(tC,vUv+vec2(0.,uPx.y),0.).rgb+textureLod(tC,vUv-vec2(0.,uPx.y),0.).rgb)*.25, dt = c-bl; c = max(c + clamp(dt,-c*.25-.03,c*.25+.03)*.42, 0.);
      c = mix(c, textureLod(tB,vUv,0.).rgb, .072+.05*uNight) + textureLod(tR,vUv,0.).rgb*uRay; c *= uTint; c *= 1.-smoothstep(.12,.95,r2*1.75)*.55;
      c = film(c); float l = dot(c,vec3(.25,.62,.13)); c = mix(vec3(l),c,1.20); c = mix(c, c*vec3(.955,1.0,1.05), (1.-smoothstep(0.,.42,l))*.7); c = mix(c, c*vec3(1.03,1.005,.955), smoothstep(.45,1.,l)*.7);
      c = mix(c*12.92, 1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055, step(.0031308,c));
      float n = fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.7,vec2(12.9898,78.233)))*43758.5453)-.5; c += n*(.011+.010*(1.-l)); c = mix(c, vec3(1.), uFlash)*uFade; o0 = vec4(c,1.); }`, { tC: tx(), tB: tx(), tR: tx(), uPx: px, uTime: U.uTime, uNight: U.uNight, uRay: { value: 0 }, uFlash: { value: 0 }, uAsp: { value: 1 }, uFade: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) } });

  let W = 0, H = 0, mips = []; const sv = new THREE.Vector3(), pv = new THREE.Matrix4(); let has = false;
  const api = {
    dof: 0, focus: 4, blur: .5, haze: 1, flash: 0, fade: 1, ao: true, uTint: fin.u.uTint,
    setSize(w, h) {
      if (w === W && h === H) return; W = w; H = h; for (const k in T) T[k].dispose(); mips.forEach(m => { m[0].dispose(); m[1].dispose(); });
      const dt = new THREE.DepthTexture(w, h, THREE.FloatType); T.main = App.rt(w, h, { samples: App.Q.msaa, depthBuffer: true, depthTexture: dt }); T.a = App.rt(w, h); T.b = App.rt(w, h); const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1); T.ao = App.rt(hw, hh); T.ao2 = App.rt(hw, hh); T.r0 = App.rt(w >> 2, h >> 2); T.r1 = App.rt(w >> 2, h >> 2);
      mips = []; for (let i = 0, a = hw, b = hh; i < 7 && Math.min(a, b) > 4; i++, a >>= 1, b >>= 1) mips.push([App.rt(a, b), App.rt(a, b)]); px.value.set(1 / w, 1 / h); has = false;
    },
    render(scene, cam, exposure) {
      renderer.setRenderTarget(T.main); renderer.clear(); renderer.render(scene, cam);
      depthU.value = T.main.depthTexture; nf.value.set(cam.near, cam.far); const tv = Math.tan(cam.fov * Math.PI / 360); tan.value.set(tv * cam.aspect, tv); pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); inv.value.copy(pv).invert(); if (!has) { prev.value.copy(pv); has = true; }
      if (App.Q.ao) { ao.render(renderer, T.ao); aoBlur.u.tA.value = T.ao.texture; aoBlur.u.uP.value.set(1 / T.ao.width, 1 / T.ao.height); aoBlur.render(renderer, T.ao2); } else if (!T.ao.w1) { renderer.setRenderTarget(T.ao2); const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(); renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.setClearColor(cc, ca); T.ao.w1 = true; }
      comp.u.tC.value = T.main.texture; comp.u.tA.value = T.ao2.texture; comp.u.uExp.value = exposure; comp.u.uHaze.value = .00062 * api.haze; comp.render(renderer, T.a); let A = T.a, B = T.b; const swap = () => { [A, B] = [B, A]; };
      // 光轴只在太阳朝向画面时计算
      sv.copy(cam.position).addScaledVector(U.uSunDir.value, 1000).project(cam); const vis = sv.z < 1 ? Math.max(0, 1 - Math.max(0, Math.max(Math.abs(sv.x), Math.abs(sv.y)) - .8) / .9) : 0, day = 1 - U.uNight.value, low = App.M.smooth(.75, .05, U.uSunDir.value.y); fin.u.uRay.value = vis * day * (.07 + .17 * low);
      if (fin.u.uRay.value > .004) { sunS.value.set(sv.x * .5 + .5, sv.y * .5 + .5); ray0.u.tC.value = A.texture; ray0.u.uAsp.value = W / H; ray0.render(renderer, T.r0); ray1.u.tC.value = T.r0.texture; ray1.u.uLen.value = .28; ray1.render(renderer, T.r1); ray1.u.tC.value = T.r1.texture; ray1.u.uLen.value = .85; ray1.render(renderer, T.r0); }
      if (App.Q.fancy && api.dof > .3) { dof.u.tC.value = A.texture; dof.u.uFocus.value = api.focus; dof.u.uAper.value = api.dof * H / 1080; dof.render(renderer, B); swap(); }
      if (App.Q.fancy && api.blur > .02) { mblur.u.tC.value = A.texture; mblur.u.uAmt.value = api.blur; mblur.render(renderer, B); swap(); }
      let src = A.texture, sw = W, sh = H; mips.forEach((m, i) => { down.u.tC.value = src; down.u.uP.value.set(1 / sw, 1 / sh); down.u.uFirst.value = i === 0; down.render(renderer, m[0]); src = m[0].texture; sw = m[0].width; sh = m[0].height; });
      let low2 = mips[mips.length - 1][0]; for (let i = mips.length - 2; i >= 0; i--) { up.u.tC.value = low2.texture; up.u.tH.value = mips[i][0].texture; up.u.uP.value.set(1 / low2.width, 1 / low2.height); up.u.uK.value = .62; up.render(renderer, mips[i][1]); low2 = mips[i][1]; }
      fin.u.tC.value = A.texture; fin.u.tB.value = low2.texture; fin.u.tR.value = T.r0.texture; fin.u.uFlash.value = api.flash; fin.u.uFade.value = api.fade; fin.render(renderer, null); prev.value.copy(pv);
    },
    cut() { has = false; }
  };
  return api;
};
