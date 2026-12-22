'use strict';
/* 海洋：Tessendorf FFT。每帧在 GPU 上对两个尺度各做一次 256² 逆 FFT，
   得到位移、斜率和雅可比行列式（浪尖翻卷处生成泡沫，泡沫会随时间消散）。 */
App.createOcean = (renderer, scene, island) => {
  const { GLSL, U, M, Pass } = App;
  const N = App.Q.fft, LOG = Math.log2(N), G = 9.81, LAMBDA = 1.05;
  const CAS = [{ L: 163, k0: 0, k1: 1.5 }, { L: 21.7, k0: 1.5, k1: 1e9 }];
  const wind = { dir: 2.5, U10: 7.2, Hs: 1.0 };
  const F32 = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };

  /* ---- 初始频谱 h0(k)：JONSWAP + 方向展宽，最后归一化到目标有效波高 ---- */
  const rnd = M.rng(77), gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.2831853 * rnd());
  const spec = (kx, kz) => {
    const k = Math.hypot(kx, kz); if (k < 1e-5) return 0;
    const w = Math.sqrt(G * k), wp = .855 * G / wind.U10, sg = w <= wp ? .07 : .09;
    const r = Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp));
    const S = .0081 * G * G / w ** 5 * Math.exp(-1.25 * (wp / w) ** 4) * 3.3 ** r;
    const c = Math.cos(Math.atan2(kz, kx) - wind.dir), D = c > 0 ? .85 * c * c * c * c + .06 : .06;
    return S * D * .5 * Math.sqrt(G / k) / k;
  };
  let vari = 0;
  for (const c of CAS) {
    const dk = 2 * Math.PI / c.L, h = new Float32Array(N * N * 2);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const kx = (x < N / 2 ? x : x - N) * dk, kz = (y < N / 2 ? y : y - N) * dk, k = Math.hypot(kx, kz), i = (y * N + x) * 2;
      if (k < c.k0 || k >= c.k1 || x === N / 2 || y === N / 2) continue;
      const a = Math.sqrt(spec(kx, kz) * .5) * dk; h[i] = gauss() * a; h[i + 1] = gauss() * a; vari += 2 * (h[i] ** 2 + h[i + 1] ** 2);
    }
    c.h = h;
  }
  const norm = wind.Hs / (4 * Math.sqrt(vari));
  for (const c of CAS) {
    const d = new Float32Array(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, j = ((N - y) % N) * N + (N - x) % N;
      d[i * 4] = c.h[i * 2] * norm; d[i * 4 + 1] = c.h[i * 2 + 1] * norm; d[i * 4 + 2] = c.h[j * 2] * norm; d[i * 4 + 3] = -c.h[j * 2 + 1] * norm;
    }
    c.h0 = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.FloatType); c.h0.needsUpdate = true;
    c.pp = [App.rt(N, N, { ...F32, count: 2 }), App.rt(N, N, { ...F32, count: 2 })];
    c.out = [0, 1].map(() => {
      const t = App.rt(N, N, { count: 2, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      for (const x of t.textures) { x.wrapS = x.wrapT = THREE.RepeatWrapping; x.generateMipmaps = true; x.minFilter = THREE.LinearMipmapLinearFilter; x.anisotropy = 8; }
      return t;
    });
  }

  /* ---- 频谱随时间演化：8 个实信号两两打包成 4 个复信号 ---- */
  const evolve = new Pass(/* glsl */`uniform sampler2D tH; uniform float uT, uL;
    vec2 cm(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
    void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 h = texelFetch(tH,p,0);
      vec2 n = vec2(p.x < ${N / 2} ? p.x : p.x-${N}, p.y < ${N / 2} ? p.y : p.y-${N}), k = n*6.2831853/uL; float K = max(length(k),1e-5), w = sqrt(${G}*K)*uT;
      vec2 e = vec2(cos(w),sin(w)), H = cm(h.xy,e) + cm(h.zw,vec2(e.x,-e.y)), iH = vec2(-H.y,H.x);
      vec2 Dx = iH*k.x/K, Dz = iH*k.y/K, Sx = iH*k.x, Sz = iH*k.y, Xx = -H*k.x*k.x/K, Zz = -H*k.y*k.y/K, Xz = -H*k.x*k.y/K;
      #define PK(a,b) ((a) + vec2(-(b).y,(b).x))
      o0 = vec4(PK(Dx,Dz), PK(H,Xz)); o1 = vec4(PK(Sx,Sz), PK(Xx,Zz)); }`, { tH: { value: null }, uT: { value: 0 }, uL: { value: 1 } }, { mrt: true });
  /* ---- Stockham 自动排序 radix-2 IFFT，一次 draw 同时处理 4 个复信号 ---- */
  const fft = new Pass(/* glsl */`uniform sampler2D tA, tB; uniform int uP; uniform bool uV;
    vec2 cm(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
    void main(){ ivec2 q = ivec2(gl_FragCoord.xy); int i = uV ? q.y : q.x, hp = uP/2, e = (i/uP)*hp + (i%hp), o = e + ${N / 2};
      float a = 6.2831853*float(i%uP)/float(uP); vec2 w = vec2(cos(a),sin(a));
      ivec2 E = uV ? ivec2(q.x,e) : ivec2(e,q.y), O = uV ? ivec2(q.x,o) : ivec2(o,q.y);
      vec4 a0 = texelFetch(tA,E,0), a1 = texelFetch(tA,O,0), b0 = texelFetch(tB,E,0), b1 = texelFetch(tB,O,0);
      o0 = a0 + vec4(cm(w,a1.xy), cm(w,a1.zw)); o1 = b0 + vec4(cm(w,b1.xy), cm(w,b1.zw)); }`,
    { tA: { value: null }, tB: { value: null }, uP: { value: 2 }, uV: { value: false } }, { mrt: true });
  const asm = new Pass(/* glsl */`uniform sampler2D tA, tB, tP; uniform float uDt, uBias;
    void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 a = texelFetch(tA,p,0), b = texelFetch(tB,p,0); const float l = ${LAMBDA};
      float J = (1.+l*b.z)*(1.+l*b.w) - l*l*a.w*a.w, f = texelFetch(tP,p,0).a;
      f = max(f*exp(-uDt*.55) - uDt*.03, clamp((uBias-J)*1.5, 0., 1.));
      o0 = vec4(a.x*l, a.z, a.y*l, J); o1 = vec4(b.x/max(.3,1.+l*b.z), b.y/max(.3,1.+l*b.w), J, f); }`,
    { tA: { value: null }, tB: { value: null }, tP: { value: null }, uDt: { value: 0 }, uBias: { value: .6 } }, { mrt: true });

  const uD0 = { value: null }, uD1 = { value: null }, uS0 = { value: null }, uS1 = { value: null };
  function simulate(t, dt) {
    for (const [ci, c] of CAS.entries()) {
      evolve.u.tH.value = c.h0; evolve.u.uT.value = t; evolve.u.uL.value = c.L; evolve.render(renderer, c.pp[0]);
      let s = 0;
      for (let d = 0; d < 2; d++) for (let i = 1; i <= LOG; i++) {
        fft.u.tA.value = c.pp[s].textures[0]; fft.u.tB.value = c.pp[s].textures[1]; fft.u.uP.value = 1 << i; fft.u.uV.value = d === 1;
        fft.render(renderer, c.pp[1 - s]); s = 1 - s;
      }
      asm.u.tA.value = c.pp[s].textures[0]; asm.u.tB.value = c.pp[s].textures[1]; asm.u.tP.value = c.out[0].textures[1];
      asm.u.uDt.value = dt; asm.u.uBias.value = ci ? .42 : .74; asm.render(renderer, c.out[1]); c.out.reverse();
    }
    uD0.value = CAS[0].out[0].textures[0]; uS0.value = CAS[0].out[0].textures[1]; uD1.value = CAS[1].out[0].textures[0]; uS1.value = CAS[1].out[0].textures[1];
  }

  /* ---- 以相机为中心的对数极坐标网格 ---- */
  const AN = App.Q.oa, RN = App.Q.or, pos = new Float32Array((AN + 1) * (RN + 1) * 3), idx = [];
  for (let j = 0; j <= RN; j++) { const r = .4 * Math.pow(5200 / .4, j / RN); for (let i = 0; i <= AN; i++) { const a = i / AN * Math.PI * 2, o = (j * (AN + 1) + i) * 3; pos[o] = Math.cos(a) * r; pos[o + 1] = r; pos[o + 2] = Math.sin(a) * r; } }
  for (let j = 0; j < RN; j++) for (let i = 0; i < AN; i++) { const a = j * (AN + 1) + i, b = a + AN + 1; idx.push(a, a + 1, b + 1, a, b + 1, b); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: true, fog: false, toneMapped: false,
    uniforms: { ...U, uD0, uD1, uS0, uS1, uHeight: { value: island.heightTex }, uHSize: { value: island.heightSize }, uWake: { value: new THREE.Vector4(0, 0, 0, 0) } },
    vertexShader: /* glsl */`precision highp float; uniform sampler2D uD0, uD1, uHeight; uniform float uHSize; uniform vec3 uCam;
      varying vec3 vW; varying vec2 vX; varying float vDep, vDist;
      void main(){ vec2 x = position.xz + uCam.xz; float r = position.y, sp = r*.05; vX = x; vDist = r;
        float h = textureLod(uHeight, x/uHSize+.5, 0.).r; vDep = -h; float at = .10 + .90*smoothstep(.2, 9., -h);
        vec3 d = textureLod(uD0, x/${CAS[0].L.toFixed(3)}, max(0., log2(sp/${(CAS[0].L / N).toFixed(4)}))).xyz * smoothstep(2600., 500., r);
        d += textureLod(uD1, x/${CAS[1].L.toFixed(3)}, max(0., log2(sp/${(CAS[1].L / N).toFixed(4)}))).xyz * smoothstep(160., 30., r);
        vec3 w = vec3(x.x, 0., x.y) + d*at; vW = w; gl_Position = projectionMatrix*viewMatrix*vec4(w,1.); }`,
    fragmentShader: 'precision highp float; precision highp int;' + GLSL.noise + GLSL.sky + /* glsl */`
      uniform sampler2D uS0, uS1, uD0, uHeight; uniform vec3 uCam, uLightDir, uLightCol; uniform float uTime, uNight, uHSize;
      varying vec3 vW; varying vec2 vX; varying float vDep, vDist;
      float caus(vec2 p){ vec2 q = p; float c = 0.; for(int i=0;i<3;i++){ q = p + vec2(cos(uTime*.9+float(i)*2.1+q.y*1.7), sin(uTime*.8+q.x*1.9))*.55; c += 1./(.12+abs(sin(q.x*1.9)*cos(q.y*2.1))); p = p*1.35+3.1; } return c*.045; }
      void main(){
        float dep = -texture(uHeight, vX/uHSize+.5).r + (vW.y)*.75; if(dep < -.35) discard;
        float at = .12 + .88*smoothstep(.1, 7., vDep);
        vec4 a = texture(uS0, vX/${CAS[0].L.toFixed(3)}), b = texture(uS1, vX/${CAS[1].L.toFixed(3)}), c = texture(uS1, (vX.yx*vec2(1.,-1.))/${(CAS[1].L * .31).toFixed(3)} + uTime*.013);
        float fr = smoothstep(1400., 90., vDist), fd = smoothstep(90., 8., vDist);
        vec2 sl = (a.xy*at + b.xy*(.25+.75*at)*mix(.35,1.,fr) + c.xy*.32*fd)*mix(.55,1.,fr);
        vec3 n = normalize(vec3(-sl.x, 1., -sl.y)), V = normalize(uCam - vW); float nv = max(dot(n,V), .02);
        vec3 R = reflect(-V,n); R.y = abs(R.y)+.015; R = normalize(R);
        float F = .02 + .98*pow(1.-nv, 5.)/(1.+sqrt(vDist)*.018);
        vec3 refl = mix(skyMap(R).rgb, skyLow(R), smoothstep(150.,1500.,vDist)*.7); refl = min(refl, vec3(10.));
        vec3 amb = skyLow(normalize(vec3(.2,.9,.1)))*2.4 + skyLow(normalize(vec3(-uLightDir.x,.35,-uLightDir.z)))*.7;
        vec3 L = uLightDir, E = uLightCol*max(L.y,.06);
        // 水体：吸收 + 浪尖透光
        vec3 deep = vec3(.006,.050,.066)*(amb + E*.42);
        float crest = max(0., vW.y*.9+.25)*at, thru = pow(max(0., dot(V,-normalize(vec3(L.x, L.y*.4, L.z)))), 3.);
        deep += vec3(.02,.21,.17)*uLightCol*(thru*crest*.42 + .018*crest) ;
        float wd = max(dep, 0.)*(1.+.7/max(V.y,.22)); vec3 ab = exp(-wd*vec3(.62,.13,.10));
        vec3 bed = vec3(.60,.50,.35)*(amb*.38 + E*.32*(.55 + caus(vX*.85)*smoothstep(0.,.8,dep)*1.5));
        vec3 turq = vec3(.045,.30,.29)*(amb*.5 + E*.42);
        vec3 body = mix(mix(turq, deep, smoothstep(1.,11.,dep)), bed, ab*smoothstep(16.,0.,dep));
        body *= mix(vec3(1.), vec3(.42,.40,.52), uNight); // 月光下浅水不该还是翡翠色
        vec3 col = mix(body, refl, F);
        // 阳光碎金：GGX，粗糙度随距离增大
        vec3 H = normalize(L+V); float nh = max(dot(n,H),0.), al = mix(.0045,.045, smoothstep(5.,900.,vDist)), dn = nh*nh*(al-1.)+1.;
        float D = al/(3.1416*dn*dn), FH = .02+.98*pow(1.-max(dot(H,V),0.),5.);
        col += uLightCol*min(D*FH*.25/max(nv,.12), 90.)*max(dot(n,L),0.)*smoothstep(-.02,.1,L.y);
        // 泡沫：浪尖 + 岸边一道道推上来的白边
        float ft = fb2(vX*1.1+a.xy*1.5)*.6 + fb2(vX*4.7-uTime*.12)*.4;
        float foam = smoothstep(.30,.95,(a.w*1.05+b.w*.32)*fr*at + ft*.42 - .12);
        float sh = dep + (vn2(vX*.16)-.5)*1.1, ph = sh*1.55 + uTime*.62;
        float band = pow(.5+.5*sin(ph*2.2), 5.)*smoothstep(2.9,.25,sh), edge = smoothstep(.34,.0,dep);
        foam = max(foam, smoothstep(.42,.78, band*.75 + edge*.62 + (ft-.5)*.95)*smoothstep(3.2,.6,sh));
        foam *= smoothstep(900.,200.,vDist)*.7+.3;
        vec3 fc = vec3(.90,.93,.94)*(amb*.36 + E*.34 + uLightCol*.03);
        col = mix(col, fc, clamp(foam,0.,1.)*.92);
        // 夜里的“蓝眼泪”：泡沫扰动处的生物荧光
        col += vec3(.02,.36,.62)*uNight*(foam*1.1 + max(0.,a.w-.1)*.5)*(.35+.65*vn2(vX*2.3+uTime))*smoothstep(260.,20.,vDist);
        gl_FragColor = vec4(col, smoothstep(-.02,.16,dep)); }`
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 5; scene.add(mesh);
  return { mesh, update: simulate, uD0, L0: CAS[0].L };
};
