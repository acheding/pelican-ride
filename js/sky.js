'use strict';
/* 天空：Rayleigh/Mie/臭氧单次散射 + 体积云光线步进。
   整张天空贴图切成 64 块，每帧只算一小块，算完一轮再和上一轮交叉淡入，
   所以体积云的画质和开销脱钩；海面反射、雾色、IBL 都复用同一张图。 */
App.createSky = (renderer, scene) => {
  const { GLSL, U, M, Pass } = App;
  const W = App.Q.skyW, H = App.Q.skyH, ST = App.Q.steps, TX = 16, TY = 4, E0 = 20;

  /* ---- 1. 在 GPU 上逐层烘焙 3D 噪声（可平铺 Perlin-Worley） ---- */
  const N = App.Q.n3, n3 = new THREE.WebGL3DRenderTarget(N, N, N, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false });
  Object.assign(n3.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const bake = new Pass(GLSL.noise + /* glsl */`
    uniform float uZ;
    float wor(vec3 p, float n){ p *= n; vec3 c = floor(p), f = p - c; float m = 1.;
      for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){ vec3 o = vec3(x,y,z), q = mod(c+o, n);
        vec3 r = o + vec3(hh3(q+n*3.), hh3(q+n*5.+31.), hh3(q+n*7.+67.)) - f; m = min(m, dot(r,r)); }
      return 1. - clamp(sqrt(m), 0., 1.); }
    float vt(vec3 p, float n){ p *= n; vec3 i = floor(p), f = p - i; f = f*f*(3.-2.*f);
      #define Q(a,b,c) hh3(mod(i+vec3(a,b,c), n) + n*11.)
      return mix(mix(mix(Q(0,0,0),Q(1,0,0),f.x),mix(Q(0,1,0),Q(1,1,0),f.x),f.y), mix(mix(Q(0,0,1),Q(1,0,1),f.x),mix(Q(0,1,1),Q(1,1,1),f.x),f.y), f.z); }
    void main(){ vec3 p = vec3(vUv, uZ);
      float pf = vt(p,5.)*.5 + vt(p,10.)*.27 + vt(p,20.)*.15 + vt(p,40.)*.08;
      float w1 = wor(p,5.), w2 = wor(p,10.), w3 = wor(p,20.);
      float wf = w1*.625 + w2*.25 + w3*.125;
      o0 = vec4(clamp((pf - (wf-1.)) / (2.-wf), 0., 1.), w1*.625+w2*.25+w3*.125, w2*.625+w3*.375, w3); }`, { uZ: { value: 0 } });
  for (let z = 0; z < N; z++) { bake.u.uZ.value = (z + .5) / N; bake.render(renderer, n3, z); }
  U.uNoise3.value = n3.texture;

  /* ---- 2. 大气 + 体积云 ---- */
  const mk = () => { const t = App.rt(W, H); t.texture.wrapS = THREE.RepeatWrapping; return t; };
  let A = mk(), B = mk(), C = mk();
  const cloudLight = { value: new THREE.Vector3() }, skyAmb = { value: new THREE.Vector3() };
  const march = new Pass(/* glsl */`
    uniform vec3 uSunDir, uMoonDir, uLightDir, uCloudLight, uZen; uniform float uNight, uWind, uCover, uSeed; uniform sampler3D uNoise3;
    const float RE = 6.36e6, RA = 6.42e6, H0 = 1300., H1 = 3300.;
    const vec3 bR = vec3(5.8e-6, 13.56e-6, 33.1e-6), bO = vec3(.65e-6, 1.881e-6, .085e-6); const float bM = 5e-6;
    float far(vec3 o, vec3 d, float r){ float b = dot(o,d), c = dot(o,o) - r*r; return -b + sqrt(max(0., b*b - c)); }
    vec3 dens(float h){ return vec3(exp(-h/8000.), exp(-h/1200.), max(0., 1. - abs(h-25e3)/15e3)); }
    vec3 sunT(vec3 p, vec3 l){
      float b = dot(p,l), t = far(p,l,RA), s = 1.;
      if(b < 0.) s = smoothstep(RE-9e3, RE+4e3, sqrt(max(0., dot(p,p)-b*b)));
      vec3 od = vec3(0); float ds = t/6.;
      for(int i=0;i<6;i++) od += dens(max(0., length(p + l*(float(i)+.5)*ds) - RE)) * ds;
      return s * exp(-(bR*od.x*1.42 + bM*1.5*od.y + bO*od.z*1.5)); }
    float hg(float m, float g){ float k = 1.+g*g-2.*g*m; return (1.-g*g) / (12.566*k*sqrt(k)); }
    vec3 atmos(vec3 d, vec3 l){
      vec3 o = vec3(0., RE+80., 0.), od = vec3(0), L = vec3(0); float tm = far(o,d,RA), tp = 0., mu = dot(d,l);
      float pr = .0597*(1.+mu*mu), pm = hg(mu,.76)*.92 + hg(mu,-.2)*.08, up = smoothstep(-.22,.35,l.y);
      for(int i=0;i<20;i++){ float k = float(i+1)/20., t = tm*k*k, dt = t - tp; vec3 p = o + d*(tp+dt*.5); tp = t;
        vec3 q = dens(max(0., length(p)-RE)); vec3 e = bR*q.x + bM*1.1*q.y + bO*q.z;
        vec3 T = exp(-(bR*od.x + bM*1.1*od.y + bO*od.z) - e*dt*.5); od += q*dt;
        L += T*dt*(sunT(p,l)*(bR*q.x*pr + bM*q.y*pm) + (bR*q.x + bM*q.y)*vec3(.030,.036,.044)*up); }
      return L*${E0}.; }
    float density(vec3 p, bool hi){
      float h = (length(p)-RE-H0)/(H1-H0); if(h<=0.||h>=1.) return 0.;
      vec3 q = vec3(p.x+uWind, h*2000., p.z+uWind*.35);
      float cov = textureLod(uNoise3, vec3(q.xz/31000., .37), 0.).r; cov = smoothstep(.62-uCover*.42, 1.02-uCover*.38, cov);
      if(cov < .01) return 0.;
      vec4 n = textureLod(uNoise3, q/vec3(7600., 6800., 7600.), 0.);
      float top = mix(.45, 1., cov), prof = smoothstep(0.,.09,h)*smoothstep(top, top*.35, h);
      float b = clamp((n.r*prof - (1.-cov*.78)) / (cov*.78), 0., 1.) ;
      if(b <= 0. ) return 0.;
      if(hi){ vec4 e = textureLod(uNoise3, q/1500., 0.); float er = e.g*.6+e.b*.4; er = mix(1.-er, er, clamp(h*5.,0.,1.)); b = clamp((b - er*.34)/(1.-.34*er), 0., 1.); }
      return b; }
    void main(){
      float e = pow(vUv.y, 1./.75)*1.5707963, a = (vUv.x-.5)*6.2831853;
      vec3 d = vec3(cos(e)*cos(a), sin(e), cos(e)*sin(a)), o = vec3(0., RE+20., 0.);
      vec3 sky = atmos(d, uSunDir);
      float mm = max(0., dot(d,uMoonDir));
      sky += uNight*(mix(vec3(.030,.052,.100), vec3(.010,.019,.048), sqrt(d.y)) + vec3(.05,.07,.1)*(pow(mm,8.)*.35 + pow(mm,90.)*1.1)*smoothstep(-.05,.1,uMoonDir.y));
      float t0 = far(o,d,RE+H0), t1 = far(o,d,RE+H1);
      vec3 col = vec3(0); float T = 1.;
      if(t0 < 9e4){
        float mu = dot(d,uLightDir), ph = mix(hg(mu,.82)*1.1, hg(mu,-.18), .42) + hg(mu,.35)*.35;
        vec3 amb = mix(uZen*1.5, vec3(.022,.034,.066), uNight) + uCloudLight*.012;
        float sl = min(t1-t0, 2.6e4)/${ST}., j = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898,78.233)) + uSeed)*43758.5453), wd = 0., ws = 0.;
        for(int i=0;i<${ST};i++){ if(T < .015) break;
          float t = t0 + (float(i)+j)*sl; vec3 p = o + d*t; float D = density(p, true);
          if(D > .001){
            float s = 0., st = 55., q = 0.; for(int k=0;k<5;k++){ q += st; s += density(p + uLightDir*q, false)*st; st *= 1.75; }
            float h = (length(p)-RE-H0)/(H1-H0), sg = .030, od = s*sg;
            float beer = exp(-od) + .42*exp(-od*.26) + .16*exp(-od*.07);
            float powder = 1. - exp(-D*sl*sg*2.4);
            vec3 li = uCloudLight*ph*beer*mix(powder, 1., .45 + .4*max(mu,0.)) + amb*(.55+.75*h);
            float dT = exp(-D*sg*sl); col += T*(1.-dT)*li; T *= dT; wd += t*(1.-dT); ws += 1.-dT; } }
        float dist = ws > 0. ? wd/ws : t0, fade = exp(-dist/3.4e4);
        col *= fade; T = 1. - (1.-T)*fade; }
      o0 = vec4(min(sky*T + col, vec3(60.)), T); }`, {
    uSunDir: U.uSunDir, uMoonDir: U.uMoonDir, uLightDir: U.uLightDir, uCloudLight: cloudLight, uZen: skyAmb, uNight: U.uNight,
    uWind: { value: 0 }, uCover: { value: .5 }, uSeed: { value: 0 }, uNoise3: U.uNoise3
  });
  // 每轮 64 块共用同一份光照快照，拖动时间时才不会出现拼接缝
  const live = { uSunDir: U.uSunDir, uMoonDir: U.uMoonDir, uLightDir: U.uLightDir, uCloudLight: cloudLight, uZen: skyAmb, uNight: U.uNight }; for (const k in live) march.u[k] = { value: live[k].value?.clone?.() ?? 0 }; march.mat.uniforms = march.u;
  const latch = () => { for (const k in live) { const v = live[k].value; if (v.isVector3) march.u[k].value.copy(v); else march.u[k].value = v; } };
  const resolve = new Pass(/* glsl */`uniform sampler2D tN, tO; uniform float uK;
    void main(){ vec2 p = 1./vec2(${W}.,${H}.); vec4 s = texture(tN,vUv)*.36;
      s += (texture(tN,vUv+vec2(p.x,0.)) + texture(tN,vUv-vec2(p.x,0.)) + texture(tN,vUv+vec2(0.,p.y)) + texture(tN,vUv-vec2(0.,p.y)))*.16;
      o0 = mix(s, texture(tO,vUv), uK); }`, { tN: { value: null }, tO: { value: null }, uK: { value: 0 } });
  const low = App.rt(128, 48); low.texture.wrapS = THREE.RepeatWrapping;
  const lowPass = new Pass(/* glsl */`uniform sampler2D uSkyA, uSkyB; uniform float uSkyMix;
    void main(){ vec4 s = vec4(0); float w = 0.;
      for(int x=-3;x<=3;x++) for(int y=-2;y<=2;y++){ vec2 u = vec2(vUv.x+float(x)*.012, clamp(vUv.y+float(y)*.014, .012, 1.)); float k = exp(-float(x*x+y*y)*.18);
        s += k*min(mix(textureLod(uSkyA,u,0.), textureLod(uSkyB,u,0.), uSkyMix), vec4(9.)); w += k; }
      o0 = s/w; }`, { uSkyA: U.uSkyA, uSkyB: U.uSkyB, uSkyMix: U.uSkyMix });
  U.uSkyLow.value = low.texture;

  let tile = 0, hot = 0, wind = 0, first = true;
  const total = TX * TY;
  function drawTiles(k) {
    while (k-- > 0) {
      if (tile === 0) latch(); const x = tile % TX, y = (tile / TX) | 0;
      C.scissorTest = true; C.scissor.set(x * W / TX, y * H / TY, W / TX, H / TY);
      march.render(renderer, C);
      if (++tile >= total) {
        tile = 0; C.scissorTest = false;
        resolve.u.tN.value = C.texture; resolve.u.tO.value = B.texture; resolve.u.uK.value = first || hot > 0 ? 0 : .5; first = false;
        resolve.render(renderer, A);
        [A, B] = [B, A]; U.uSkyA.value = A.texture; U.uSkyB.value = B.texture;
        march.u.uWind.value = wind; march.u.uSeed.value = (march.u.uSeed.value + 1.37) % 97;
        return true;
      }
    }
    return false;
  }

  /* ---- 3. 天穹：贴图双三次采样 + 日轮 + 星空 + 银河 + 月亮 + 流星 ---- */
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, toneMapped: false,
    uniforms: { ...U, uSunT: { value: new THREE.Vector3() }, uMeteor: { value: new THREE.Vector4(0, 0, 0, -1) } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*vec4(mat3(viewMatrix)*position, 1.); gl_Position = p.xyww; }',
    fragmentShader: 'precision highp float; precision highp int;' + GLSL.noise + GLSL.sky + /* glsl */`
      varying vec3 vD; uniform vec3 uSunDir, uMoonDir, uSunT; uniform float uNight, uTime; uniform vec4 uMeteor;
      vec4 bic(sampler2D t, vec2 u){ vec2 sz = vec2(${W}.,${H}.), x = u*sz-.5, f = fract(x); x -= f;
        vec2 f2 = f*f, f3 = f2*f, w0 = (1.-f)*(1.-f)*(1.-f)/6., w1 = (4.-6.*f2+3.*f3)/6., w3 = f3/6., w2 = 1.-w0-w1-w3;
        vec2 g0 = w0+w1, g1 = w2+w3, h0 = (x-.5+w1/g0)/sz, h1 = (x+1.5+w3/g1)/sz;
        return (textureLod(t,vec2(h0.x,h0.y),0.)*g0.x + textureLod(t,vec2(h1.x,h0.y),0.)*g1.x)*g0.y + (textureLod(t,vec2(h0.x,h1.y),0.)*g0.x + textureLod(t,vec2(h1.x,h1.y),0.)*g1.x)*g1.y; }
      vec3 stars(vec3 d){ vec3 s = vec3(0);
        for(int k=0;k<2;k++){ float sc = k==0 ? 70. : 150.; vec3 p = d*sc, c = floor(p); float h = hh3(c+float(k)*91.);
          if(h > .955){ vec3 q = normalize(c + .25 + .5*vec3(hh3(c+7.),hh3(c+13.),hh3(c+29.))); float a = length(q-d)*sc;
            float tw = .72+.28*sin(uTime*(2.+5.*hh3(c+3.)) + h*900.); float m = pow((h-.955)/.045, 5.)*3.4 + .22;
            s += mix(vec3(1.,.82,.66), vec3(.7,.84,1.), hh3(c+41.))*m*tw*exp(-a*a*(k==0?110.:60.)); } }
        return s; }
      void main(){ vec3 d = normalize(vD); vec2 u = skyUV(d); u.y = clamp(u.y, 1.5/${H}., 1.);
        vec4 c = mix(bic(uSkyA,u), bic(uSkyB,u), uSkyMix); vec3 col = c.rgb;
        float up = smoothstep(-.004,.004,d.y);
        if(uNight > .01 && d.y > 0.){
          float r = uTime*.0025; vec3 q = vec3(d.x*cos(r)-d.y*sin(r), d.x*sin(r)+d.y*cos(r), d.z);
          vec3 ax = normalize(vec3(.35,.45,-.82)); float b = dot(q,ax);
          float mw = exp(-b*b*16.)*(.25+.9*fb3(q*5.))*(1.-.75*smoothstep(.42,.62,fb3(q*9.+4.))*exp(-b*b*70.));
          col += c.a*uNight*smoothstep(0.,.22,d.y)*(stars(q)*.8 + mix(vec3(.10,.12,.2), vec3(.22,.16,.17), exp(-b*b*50.))*mw*.36); }
        float mu = dot(d,uSunDir), ang = acos(clamp(mu,-1.,1.));
        float disc = smoothstep(.0135,.0118,ang); float ld = sqrt(max(0.,1.-pow(ang/.0135,2.)));
        col += up*c.a*c.a*uSunT*${E0}.*(disc*(.5+.5*ld)*46. + exp(-ang*85.)*1.2);
        float ma = acos(clamp(dot(d,uMoonDir),-1.,1.));
        if(ma < .06 && uNight > .01){ vec3 r = normalize(cross(vec3(0,1,0),uMoonDir)), t = cross(uMoonDir,r); vec2 p = vec2(dot(d,r),dot(d,t))/.026; float rr = dot(p,p);
          float m = smoothstep(1.,.94,rr); vec3 n = vec3(p, sqrt(max(0.,1.-rr))); float mar = .62+.38*smoothstep(.3,.62,fb2(p*2.4+3.)) ; float ph = smoothstep(-.12,.3,dot(n,normalize(vec3(.75,.25,.55))));
          col += c.a*uNight*up*(m*mar*(.03+ph)*vec3(1.,.95,.86)*3.6 + exp(-ma*70.)*vec3(.10,.13,.19)); }
        if(uMeteor.w >= 0. && d.y > 0.){ vec3 md = normalize(uMeteor.xyz), tv = normalize(vec3(.7,-.45,.35)); vec3 h = normalize(md + tv*uMeteor.w*.55);
          vec3 w = d - h; float al = -dot(w,tv), ac = length(w + tv*al); col += c.a*uNight*vec3(.8,.9,1.)*smoothstep(0.,.004,al)*exp(-al*14.)*exp(-ac*ac*4e5)*5.*smoothstep(1.,.6,uMeteor.w); }
        gl_FragColor = vec4(col, 1.); }`
  }));
  dome.frustumCulled = false; dome.renderOrder = -10; scene.add(dome);

  /* ---- 4. IBL：天空贴图 → 立方体 → PMREM ---- */
  const pm = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(), ground = { value: new THREE.Vector3(.1, .1, .08) };
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, uniforms: { ...U, uGround: ground },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'precision highp float;' + GLSL.sky + `varying vec3 vD; uniform vec3 uGround;
      void main(){ vec3 d = normalize(vD); vec3 s = min(skyMap(d).rgb, vec3(12.)); gl_FragColor = vec4(d.y > 0. ? s : mix(s, uGround, smoothstep(0.,-.12,d.y)), 1.); }`
  })));
  let envRT = null, envAge = 99;
  function updateEnv() {
    const n = pm.fromScene(envScene, .015, .1, 100); scene.environment = n.texture; if (envRT) envRT.dispose(); envRT = n; envAge = 0;
  }

  /* ---- 5. CPU 侧同一套大气公式：给方向光取色 ---- */
  const RE = 6.36e6, RA = 6.42e6;
  function sunTrans(alt, l) {
    const py = RE + alt, b = py * l.y, t = -b + Math.sqrt(Math.max(0, b * b - (py * py - RA * RA))); let a = 0, m = 0, z = 0; const n = 16, ds = t / n;
    for (let i = 0; i < n; i++) {
      const k = (i + .5) * ds, h = Math.max(0, Math.hypot(l.x * k, py + l.y * k, l.z * k) - RE);
      a += Math.exp(-h / 8000) * ds; m += Math.exp(-h / 1200) * ds; z += Math.max(0, 1 - Math.abs(h - 25e3) / 15e3) * ds;
    }
    const s = b < 0 ? M.smooth(RE - 9e3, RE + 4e3, Math.sqrt(Math.max(0, py * py - b * b))) : 1, f = (r, o) => s * Math.exp(-(r * a * 1.42 + 7.5e-6 * m + o * z * 1.5));
    return [f(5.8e-6, .65e-6), f(13.56e-6, 1.881e-6), f(33.1e-6, .085e-6)];
  }

  const zenith = l => { // 天顶方向的单次散射积分
    const o = [0, 0, 0], n = 12; let or = 0, om = 0, tp = 0; const pr = .0597 * (1 + l.y * l.y), up = M.smooth(-.22, .35, l.y);
    for (let i = 0; i < n; i++) { const t = 6e4 * ((i + 1) / n) ** 2, dt = t - tp, h = tp + dt / 2; tp = t; const r = Math.exp(-h / 8000), m = Math.exp(-h / 1200), S = sunTrans(h, l); [5.8e-6, 13.56e-6, 33.1e-6].forEach((b, c) => { const T = Math.exp(-b * (or + r * dt / 2) - 5.5e-6 * om); o[c] += T * dt * (S[c] * (b * r * pr + 5e-6 * m * .03) + (b * r + 5e-6 * m) * [.030, .036, .044][c] * up) * E0; }); or += r * dt; om += m * dt; } return o;
  };

  const api = {
    hour: 17.3, exposure: 1, dome, meteor: dome.material.uniforms.uMeteor.value, lightIsSun: true,
    setHour(h) {
      if (Math.abs(h - api.hour) > 1e-4) hot = 1.2;
      api.hour = h = M.mod(h, 24);
      const a = (h - 6) / 12 * Math.PI, tl = .92; // 日出 6 点、日落 18 点
      U.uSunDir.value.set(Math.cos(a), Math.sin(a) * tl, -Math.sin(a) * Math.sqrt(1 - tl * tl)).normalize();
      const b = (h - 18.2) / 11.6 * Math.PI; U.uMoonDir.value.set(Math.cos(b) * .9, Math.sin(b) * .82 + .06, .42).normalize();
      const sy = U.uSunDir.value.y, night = U.uNight.value = M.smooth(.015, -.17, sy);
      const T = sunTrans(5, U.uSunDir.value), Tc = sunTrans(2300, U.uSunDir.value);
      dome.material.uniforms.uSunT.value.set(...T); skyAmb.value.set(...zenith(U.uSunDir.value));
      const day = M.smooth(-.035, .05, sy), moon = night * M.smooth(-.02, .2, U.uMoonDir.value.y);
      api.lightIsSun = sy > -.03;
      if (api.lightIsSun) {
        U.uLightDir.value.copy(U.uSunDir.value); if (U.uLightDir.value.y < .035) { U.uLightDir.value.y = .035; U.uLightDir.value.normalize(); }
        const k = 11.5 * day; U.uLightCol.value.set(T[0] / .90 * k, T[1] / .82 * k, T[2] / .69 * k); // 以正午为白点
      } else { U.uLightDir.value.copy(U.uMoonDir.value); U.uLightCol.value.set(.30, .40, .60).multiplyScalar(moon * 1.15); }
      cloudLight.value.set(Tc[0] / .93 * E0, Tc[1] / .87 * E0, Tc[2] / .77 * E0).multiplyScalar(1 - night).add(new THREE.Vector3(.10, .14, .21).multiplyScalar(moon * 2.2));
      // 曝光：太阳越低、开得越大
      api.exposure = M.lerp(M.lerp(.95, .30, M.smooth(.0, .5, sy)), 2.0, M.smooth(.04, -.2, sy));
      const L = U.uLightCol.value; ground.value.set(L.x * .035 + .02 * (1 - night) + .004, L.y * .035 + .022 * (1 - night) + .006, L.z * .035 + .03 * (1 - night) + .012);
    },
    set cover(v) { march.u.uCover.value = v; hot = 1.2; }, get cover() { return march.u.uCover.value; },
    // 首轮算完后把结果复制到另一张，两张图立即可用
    prime() { resolve.u.tN.value = resolve.u.tO.value = B.texture; resolve.u.uK.value = 0; resolve.render(renderer, A); U.uSkyA.value = A.texture; U.uSkyMix.value = 1; lowPass.render(renderer, low); updateEnv(); },
    update(dt) {
      wind += dt * 26; hot = Math.max(0, hot - dt); envAge += dt;
      const fin = drawTiles(hot > 0 ? 5 : 1);
      U.uSkyMix.value = fin ? 0 : tile / total;
      lowPass.render(renderer, low);
      if (fin && (hot > 0 ? envAge > .25 : envAge > 9)) updateEnv();
    }
  };
  // prime 的分步版本，供加载进度条使用
  api.primeStep = () => drawTiles(8);
  api.restart = () => { tile = 0; };
  return api;
};
