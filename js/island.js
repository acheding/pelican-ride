'use strict';
/* 环岛：一条闭合的滨海公路 + 沿公路坐标 (s 里程, d 横向距离) 展开的地形。
   草、花、护栏、路灯都活在“公路坐标系”里，所以能严丝合缝地贴着路。 */
App.createIsland = (renderer, scene) => {
  const { M, U, GLSL, Builder, patch, lin } = App, { sin, cos, PI, hypot, max, min, abs, exp, floor } = Math;
  const TAU = PI * 2, V3 = THREE.Vector3;

  /* ---- 公路中线 ---- */
  const R = t => 210 + 26 * sin(2 * t + .6) + 18 * sin(3 * t + 2.1) + 8 * sin(5 * t + 4) + 4 * sin(7 * t + 1);
  const Y = t => 8 + 3.1 * sin(2 * t + 1) + 1.9 * sin(3 * t + 4) + .9 * sin(5 * t);
  const TL = 5.05, TV = 1.15, TP = 2.45; // 灯塔、渔村、栈桥所在的方位角
  const ang = (a, b) => { const d = M.mod(a - b + PI, TAU) - PI; return d; };
  const bump = (t, c, w) => exp(-((ang(t, c) / w) ** 2));
  const rocky = t => M.clamp(M.smooth(-.12, .3, M.noise(cos(t) * 2.3 + 9, sin(t) * 2.3 + 4)) + 1.2 * bump(t, TL, .16) - 1.5 * bump(t, TP, .22));
  const shore = t => max(13, 27 + 9 * sin(3 * t + 1.2) + 6 * sin(5 * t + 2.7) + 30 * bump(t, TL, .13) + 4 * bump(t, TP, .2));
  const SN = 2048, tab = { x: [], z: [], y: [], tx: [], tz: [], k: [], th: [] }; let LEN = 0;
  {
    const FN = 16384, cum = new Float64Array(FN + 1); let px = R(0), pz = 0;
    for (let i = 1; i <= FN; i++) { const t = i / FN * TAU, x = R(t) * cos(t), z = R(t) * sin(t); cum[i] = cum[i - 1] + hypot(x - px, z - pz); px = x; pz = z; }
    LEN = cum[FN];
    for (let i = 0, j = 0; i < SN; i++) {
      const s = i / SN * LEN; while (cum[j + 1] < s) j++;
      const t = (j + (s - cum[j]) / (cum[j + 1] - cum[j])) / FN * TAU; tab.th.push(t); tab.x.push(R(t) * cos(t)); tab.z.push(R(t) * sin(t)); tab.y.push(Y(t));
    }
    for (let i = 0; i < SN; i++) { const a = (i + 1) % SN, b = (i + SN - 1) % SN, dx = tab.x[a] - tab.x[b], dz = tab.z[a] - tab.z[b], l = hypot(dx, dz); tab.tx.push(dx / l); tab.tz.push(dz / l); }
    for (let i = 0; i < SN; i++) { const a = (i + 3) % SN, b = (i + SN - 3) % SN; tab.k.push((tab.tx[a] * tab.tz[b] - tab.tz[a] * tab.tx[b]) / (6 * LEN / SN)); }
  }
  // 里程 → 位置、切向 (tx,tz)、外法向 (nx,nz)、坡度、曲率（左转为正）
  const at = (s, o = {}) => {
    const f = M.mod(s, LEN) / LEN * SN, i = floor(f) % SN, j = (i + 1) % SN, w = f - floor(f), L = k => tab[k][i] + (tab[k][j] - tab[k][i]) * w;
    o.x = L('x'); o.z = L('z'); o.y = L('y'); let tx = L('tx'), tz = L('tz'); const l = hypot(tx, tz); o.tx = tx / l; o.tz = tz / l; o.nx = o.tz; o.nz = -o.tx;
    o.slope = (tab.y[j] - tab.y[i]) / (LEN / SN); o.k = L('k'); o.th = tab.th[i]; return o;
  };
  const sOf = th => { // 方位角 → 里程（表是单调的）
    th = M.mod(th, TAU); let a = 0, b = SN - 1; while (b - a > 1) { const m = (a + b) >> 1; tab.th[m] > th ? b = m : a = m; } return a / SN * LEN;
  };
  const roadCoord = (x, z) => {
    let t = Math.atan2(z, x);
    for (let i = 0; i < 6; i++) { const e = 1e-3, r = R(t), dr = (R(t + e) - R(t - e)) / (2 * e), c = cos(t), s = sin(t), cx = dr * c - r * s, cz = dr * s + r * c; t += M.clamp(((x - r * c) * cx + (z - r * s) * cz) / (cx * cx + cz * cz), -.15, .15); }
    const r = R(t), d = hypot(x - r * cos(t), z - r * sin(t)) * (hypot(x, z) > r ? 1 : -1); return { t: M.mod(t, TAU), d };
  };

  /* ---- 高度场 ---- */
  function H(t, d, x, z) {
    if (d >= 0) {
      const yR = Y(t), S = shore(t), c = rocky(t), e = (d - 4.6) / (S - 4.6);
      if (e <= 0) return yR;
      let b = e < .6 ? M.lerp(yR, 1.15, M.smooth(0, .6, e)) : e < 1 ? 1.15 * (1 - (e - .6) / .4) : -(d - S) * .105;
      let k = yR + 1.1 * M.smooth(0, .3, e) * M.noise(x / 13, z / 13) - (yR + 1.6) * M.smooth(.62, 1.03, e) ** 1.4 - max(0, d - S) * .26;
      k += M.smooth(.5, .8, e) * (M.ridge(x / 9, z / 9, 4) - .45) * 3.4 * M.smooth(60, 20, d - S);
      const y = M.lerp(b, k, c) + M.fbm(x / 8, z / 8, 3) * .7 * M.smooth(5.5, 11, d) * M.smooth(1.05, .7, e);
      return max(y, -15);
    }
    const p = Math.atan2(z, x), a0 = -d, aP = R(p) - hypot(x, z), a = M.lerp(a0, max(aP, a0 * .5), M.smooth(20, 34, a0));
    const base = M.lerp(Y(t), 9, M.smooth(20, 90, a)); if (a <= 4.6) return base;
    const v = 1 - .85 * bump(p, TV, .30) * M.smooth(75, 40, a); // 渔村处压平一块坡地
    const bank = M.smooth(4.8, 13, a) * (1.0 + 1.6 * M.noise(x / 22 + 5, z / 22)) * v;
    const m = M.smooth(11, 120, a) * (1 - (1 - v) * M.smooth(70, 30, a));
    return base + bank + M.fbm(x / 9, z / 9, 3) * 1.1 * M.smooth(5, 14, a) * v + m * (56 * M.ridge(x / 105 + 3, z / 105, 6) + 12 * M.fbm(x / 60, z / 60, 4) + 34 * exp(-(x * x + z * z) / 8100));
  }
  const height = (x, z) => {
    const p = Math.atan2(z, x), a = R(p) - hypot(x, z);
    if (a > 60) return H(p, -a, x, z); if (a < -135) return -15;
    const q = roadCoord(x, z); return H(q.t, q.d, x, z);
  };

  /* ---- 地形网格：近路处按法线展开，深处收拢到岛心 ---- */
  const NS = 1024, near = [92, 78, 66, 56, 48, 42, 37, 33, 29.5, 26.5, 24, 22, 20, 18, 16, 14.2, 12.5, 11, 9.6, 8.4, 7.3, 6.3, 5.4, 4.6, 3.2, 0, -3.2, -4.6, -5.4, -6.3, -7.3, -8.4, -9.6, -11, -12.5, -14.2, -16, -18.5, -21.5, -25, -30];
  const INN = 34, RN = near.length + INN, P = new Float32Array(NS * RN * 3 + 3), AD = new Float32Array(NS * RN * 2 + 2), q = {};
  for (let i = 0; i < NS; i++) {
    at(i / NS * LEN, q); const ex = q.x - 30 * q.nx, ez = q.z - 30 * q.nz;
    for (let j = 0; j < RN; j++) {
      let x, z, d; if (j < near.length) { d = near[j]; x = q.x + q.nx * d; z = q.z + q.nz * d; } else { const f = (j - near.length + 1) / (INN + 1), g = f ** .92; x = ex * (1 - g); z = ez * (1 - g); d = -30 - 1000 * f; }
      const o = j * NS + i; P[o * 3] = x; P[o * 3 + 1] = H(q.th, d, x, z); P[o * 3 + 2] = z; AD[o * 2] = d; AD[o * 2 + 1] = d > 4 ? 1 - rocky(q.th) : 0;
    }
  }
  const cen = NS * RN; P[cen * 3 + 1] = height(.01, .01); AD[cen * 2] = -1030;
  const I = [];
  for (let j = 0; j < RN - 1; j++) for (let i = 0; i < NS; i++) { const a = j * NS + i, b = j * NS + (i + 1) % NS; I.push(a, a + NS, b + NS, a, b + NS, b); }
  for (let i = 0; i < NS; i++) I.push((RN - 1) * NS + i, cen, (RN - 1) * NS + (i + 1) % NS);
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(P, 3)); tg.setAttribute('aD', new THREE.BufferAttribute(AD, 2));
  tg.setIndex(new THREE.BufferAttribute(new Uint32Array(I), 1)); tg.computeVertexNormals();

  let api_lamps = [];
  const LAMP = 36, lampN = Math.round(LEN / LAMP), lampStep = LEN / lampN, uLamp = { value: 0 };
  const lampGLSL = `uniform float uLamp; vec3 lampPool(float s, float d){ float a = mod(s, ${lampStep.toFixed(4)}) - ${(lampStep / 2).toFixed(4)}; float r2 = a*a + (d+3.2)*(d+3.2); return vec3(1.,.66,.34)*uLamp*(1.9/(1.+r2*.16) )*smoothstep(170.,30.,r2); }`;
  const tm = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    uniforms: { ...U, uLamp }, key: 'terrain',
    vHead: 'attribute vec2 aD; varying vec3 vWp; varying vec2 vAD;', v: { begin_vertex: '@@ vWp = position; vAD = aD;' },
    fHead: GLSL.noise + 'varying vec3 vWp; varying vec2 vAD; float tRock, tSand, tWet;',
    f: {
      color_fragment: /* glsl */`{
        vec3 wn = normalize(inverseTransformDirection(normalize(vNormal), viewMatrix)); vec2 p = vWp.xz; float h = vWp.y;
        float n1 = fb2(p*.09), n2 = fb2(p*.9+7.), n3 = fb2(p*5.+3.);
        tRock = smoothstep(.80,.62, wn.y + (n2-.5)*.22);
        tSand = smoothstep(2.4,1.0, h + (n1-.45)*2.2 + (n2-.5)*.8)*step(0., vAD.x)*mix(.35,1.,vAD.y); tRock *= 1.-tSand*vAD.y*.8;
        tWet = smoothstep(.85,.1,h + (n2-.5)*.3)*step(0.,vAD.x);
        vec3 g = mix(vec3(.090,.150,.028), vec3(.205,.225,.050), n1*1.25-.1); g = mix(g, vec3(.29,.24,.085), smoothstep(.52,.78,n2)*.55); g *= .62+.72*n3;
        g = mix(g, vec3(.055,.105,.026), smoothstep(14.,42.,h)*(.45+.5*n1));
        float st = fb2(vec2(h*1.7+n2*2.4, (p.x+p.y)*.11)); vec3 r = mix(vec3(.20,.165,.135), vec3(.44,.37,.30), st)*(.55+.85*n3); r = mix(r, r*vec3(.62,.72,.45), smoothstep(.55,.7,n1)*.6);
        vec3 s = mix(vec3(.62,.49,.33), vec3(.76,.63,.45), n2)*(.86+.24*n3);
        s = mix(s, s*vec3(.50,.47,.44), tWet);
        vec3 dirt = vec3(.33,.25,.16)*(.6+.7*n3);
        vec3 c = mix(g, s, tSand); c = mix(c, r, tRock); c = mix(c, dirt, smoothstep(5.0,3.6,abs(vAD.x)+(n2-.5)*1.6)); 
        diffuseColor.rgb = c; }`,
      roughnessmap_fragment: '@@ roughnessFactor = mix(1., .28, tWet*tSand); roughnessFactor = mix(roughnessFactor, .82, tRock);',
      normal_fragment_maps: `@@ { vec3 wn = inverseTransformDirection(normal, viewMatrix); vec2 p = vWp.xz + vWp.y*.6; float dd = length(vViewPosition); float am = smoothstep(70.,8.,dd)*(.45+1.1*tRock)*(1.-.85*tSand); if(am > .01){
          float e = .08, a = fb2(p*2.3), b = fb2((p+vec2(e,0.))*2.3), c = fb2((p+vec2(0.,e))*2.3); wn = normalize(wn - vec3(b-a,0.,c-a)/e*am*.22); }
          if(tSand > .1){ float w = sin(p.x*7.+p.y*2.+fb2(p*.8)*9.); wn = normalize(wn + vec3(w*.055,0.,w*.02)*tSand*smoothstep(40.,4.,dd)*(1.-tWet)); }
          normal = normalize((viewMatrix*vec4(wn,0.)).xyz); }`
    }
  });
  const terrain = new THREE.Mesh(tg, tm); terrain.receiveShadow = true; scene.add(terrain);

  /* 世界坐标高度贴图：给海水算水深 */
  const HN = 640, heightSize = 920, hd = new Uint16Array(HN * HN);
  for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) hd[j * HN + i] = THREE.DataUtils.toHalfFloat(height(((i + .5) / HN - .5) * heightSize, ((j + .5) / HN - .5) * heightSize));
  const heightTex = new THREE.DataTexture(hd, HN, HN, THREE.RedFormat, THREE.HalfFloatType); heightTex.minFilter = heightTex.magFilter = THREE.LinearFilter; heightTex.needsUpdate = true;

  /* 公路坐标 → 世界坐标贴图：给 GPU 草地用，直接在网格折线上插值，保证草根贴地 */
  const PW = NS, PH = 56, D0 = -18, D1 = 26, pt = new Float32Array(PW * PH * 4);
  const vil = t => bump(t, TV, .25);
  for (let k = 0; k < PH; k++) {
    const d = D0 + (D1 - D0) * k / (PH - 1); let j = near.findIndex(v => v <= d); j = max(1, j); const w = (near[j - 1] - d) / (near[j - 1] - near[j]);
    for (let i = 0; i < PW; i++) {
      const a = ((j - 1) * NS + i) * 3, b = (j * NS + i) * 3, o = (k * PW + i) * 4, t = tab.th[i * 2];
      for (let c = 0; c < 3; c++) pt[o + c] = P[a + c] + (P[b + c] - P[a + c]) * w;
      const y = pt[o + 1], sl = abs(P[a + 1] - P[b + 1]) / max(.2, abs(near[j - 1] - near[j])), n = M.fbm(pt[o] / 17, pt[o + 2] / 17, 3);
      pt[o + 3] = M.smooth(3.3, 4.6, abs(d)) * (d > 0 ? M.smooth(1.5, 3, y + n * 1.5) : 1) * M.smooth(1.1, .55, sl) * M.clamp(.78 + n * 1.3) * (d < -6 ? 1 - .8 * vil(t) : 1);
    }
  }
  const posTex = new THREE.DataTexture(pt, PW, PH, THREE.RGBAFormat, THREE.FloatType); posTex.needsUpdate = true;

  /* ---- 路面 ---- */
  {
    const B = new Builder(), ds = [-3.35, -3.2, -1.6, 0, 1.6, 3.2, 3.35], RS = 1400;
    for (let i = 0; i <= RS; i++) { const s = i / RS * LEN; at(s, q); for (const d of ds) B.vert(q.x + q.nx * d, q.y + (abs(d) > 3.3 ? -.12 : .045 - .004 * d * d), q.z + q.nz * d, 0, 1, 0, 1, 1, 1, s, d); }
    for (let i = 0; i < RS; i++) for (let j = 0; j < ds.length - 1; j++) { const a = i * ds.length + j, b = a + ds.length; B.quad(a, b, b + 1, a + 1); }
    const g = B.build(); g.computeVertexNormals();
    const rm = patch(new THREE.MeshStandardMaterial({ roughness: .9 }), {
      uniforms: { ...U, uLamp }, key: 'road', vHead: 'varying vec2 vS; varying vec3 vWp;', v: { begin_vertex: '@@ vS = uv; vWp = position;' },
      fHead: GLSL.noise + lampGLSL + 'varying vec2 vS; varying vec3 vWp; float rPud, rPaint;',
      f: {
        color_fragment: /* glsl */`{ vec2 p = vWp.xz; float dd = length(vViewPosition), ag = mix(.5, vn2(p*58.)*.6+vn2(p*121.)*.4, smoothstep(26.,3.,dd)), n = fb2(p*.7), n2 = fb2(p*.13);
          vec3 c = mix(vec3(.058,.060,.066), vec3(.135,.132,.128), ag*.75+n*.4); c *= .8+.45*n2; c = mix(c, vec3(.075,.076,.082), smoothstep(.55,.62,fb2(p*.23+9.))*.6);
          float tr = exp(-pow((abs(vS.y)-1.55)/.42,2.)); c *= 1.-.16*tr;
          float ck = abs(fb2(p*1.15+fb2(p*4.3)*.35)-.5); c *= mix(1.,mix(.55,1.,smoothstep(.0,.0045+.0006*dd,ck)),smoothstep(.50,.60,n2)*smoothstep(30.,8.,dd)); 
          float aa = fwidth(vS.y)*.9+.004, ds = mod(vS.x, 7.), wear = smoothstep(.30,.52,fb2(p*3.7)+.16);
          float mid = smoothstep(.065+aa,.065-aa*.0,abs(vS.y))*smoothstep(0.,.06,ds)*smoothstep(3.4,3.34,ds), ed = smoothstep(.055+aa,.055,abs(abs(vS.y)-2.86));
          rPaint = max(mid,ed)*wear; c = mix(c, vec3(.72,.70,.64), rPaint*.92);
          c = mix(c, vec3(.42,.33,.21), smoothstep(2.7,3.3,abs(vS.y)+(n-.5)*.9)*.8*smoothstep(.35,.6,n));
          rPud = smoothstep(.665,.70,fb2(p*.31+31.))*smoothstep(3.1,2.4,abs(vS.y)); c *= 1.-.55*rPud; diffuseColor.rgb = c; }`,
        roughnessmap_fragment: '@@ roughnessFactor = mix(.86-.2*rPaint, .055, rPud);',
        normal_fragment_maps: `@@ { float dd = length(vViewPosition); vec2 p = vWp.xz; float am = smoothstep(16.,2.,dd)*(1.-rPud); if(am > .01){ float e = .006, a = vn2(p*75.), b = vn2((p+vec2(e,0.))*75.), c = vn2((p+vec2(0.,e))*75.); vec3 wn = normalize(vec3(-(b-a),2.6,-(c-a))); normal = normalize(mix(normal, (viewMatrix*vec4(wn,0.)).xyz, am)); } }`,
        emissivemap_fragment: '@@ totalEmissiveRadiance += diffuseColor.rgb*lampPool(vS.x, vS.y);'
      }
    });
    const road = new THREE.Mesh(g, rm); road.receiveShadow = true; scene.add(road);
  }

  /* ---- 散布与实例化：按方位角分扇区，方便视锥剔除 ---- */
  const rnd = M.rng(4242), mat4 = (x, y, z, ry = 0, s = 1, rx = 0, rz = 0, sy = s) => new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new V3(s, sy, s));
  const inst = (geo, mat, list, { cast = true, recv = true, sec = 10 } = {}) => {
    const bins = Array.from({ length: sec }, () => []), e = new V3();
    for (const o of list) { e.setFromMatrixPosition(o.m); bins[min(sec - 1, floor(M.mod(Math.atan2(e.z, e.x), TAU) / TAU * sec))].push(o); }
    for (const b of bins) if (b.length) {
      const m = new THREE.InstancedMesh(geo, mat, b.length); b.forEach((o, i) => { m.setMatrixAt(i, o.m); if (o.c) m.setColorAt(i, o.c); }); m.castShadow = cast; m.receiveShadow = recv; m.computeBoundingSphere(); scene.add(m);
    }
  };
  const place = (s, d) => { at(s, q); const x = q.x + q.nx * d, z = q.z + q.nz * d; return { x, z, y: H(q.th, d, x, z), th: q.th, nx: q.nx, nz: q.nz, tx: q.tx, tz: q.tz }; };
  const windHead = 'attribute float aW; uniform float uTime;';
  const windGLSL = k => `@@ { vec3 io = instanceMatrix[3].xyz; float ph = dot(io.xz, vec2(.07,.05)); float g = sin(uTime*1.3+ph)+.5*sin(uTime*2.9+ph*2.+position.y)+.25*sin(uTime*7.+position.x*3.+position.z*3.); transformed.xz += vec2(.9,.45)*g*aW*${k}; transformed.y -= abs(g)*aW*${k}*.3; }`;
  // 叶片透光
  const leafLight = k => `{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz), Vv = normalize(vViewPosition); float b = pow(max(0.,-dot(Vv,Lv)),4.)*.9 + .25*max(0.,-dot(normal,Lv)); outgoingLight += diffuseColor.rgb*vec3(1.25,1.1,.55)*uLightCol*b*${k}; } @@`;
  // 每张叶片在着色器里裁成一枝互生小叶；离远后逐渐退回实心，避免闪烁
  const sprig = `@@ { float ax = abs(vP.x)/.62, en = max(1.-abs(vP.y)*.92, .05), yy = vP.y*2.6 - ax*1.2 + step(0.,vP.x)*.5, cl = abs(fract(yy)-.5), w = .47*sin(3.1416*clamp(ax/en,0.,1.)) + smoothstep(.10,.38,fwidth(vP.y)*2.6); if(cl > w && ax > .045) discard; diffuseColor.rgb *= .84+.42*smoothstep(.02,.4,cl); }`;
  const leafMat = (o, k, tr = .35, sp = false) => patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .72, ...o }), { uniforms: U, vHead: windHead + (sp ? 'attribute vec2 aV; varying vec2 vP;' : ''), v: { begin_vertex: windGLSL(k) + (sp ? ' vP = aV;' : '') }, fHead: 'uniform vec3 uLightDir, uLightCol;' + (sp ? 'varying vec2 vP;' : ''), f: { opaque_fragment: leafLight(tr), ...(sp ? { color_fragment: sprig } : {}) }, key: 'leaf' + k + tr + sp });

  /* 椰子树 */
  const palmGeo = seed => {
    const r = M.rng(seed), B = new Builder(), HT = 6.2 + r() * 1.6, lean = 1.2 + r() * 1.3, cx = u => lean * u * u, cy = u => HT * u;
    for (let i = 0; i <= 16; i++) for (let j = 0; j <= 8; j++) { const u = i / 16, a = j / 8 * TAU, rr = (.19 - .10 * u) * (1 + .10 * (i % 2)) + .16 * exp(-u * 14); B.vert(cx(u) + cos(a) * rr, cy(u) - .3 * (1 - u), sin(a) * rr, cos(a), .1, sin(a), .30 + .1 * (i % 2), .235 + .08 * (i % 2), .16 + .05 * (i % 2)); B.ext('aW', 1, u * u * .10); }
    for (let i = 0; i < 16; i++) for (let j = 0; j < 8; j++) { const a = i * 9 + j; B.quad(a, a + 9, a + 10, a + 1); }
    const top = new V3(cx(1), cy(1), 0), nF = 15;
    for (let f = 0; f < nF; f++) {
      const a = f / nF * TAU * 1.0 + r() * .3 + (f % 3) * .4, el = [.95, .45, .0][f % 3] + r() * .2, L = 2.5 + r() * .7, dx = cos(a), dz = sin(a), K = 20;
      let p = top.clone(), pts = [], e = el; for (let i = 0; i <= K; i++) { pts.push([p.clone(), e]); const st = L / K; p.add(new V3(dx * cos(e) * st, sin(e) * st, dz * cos(e) * st)); e -= .105 - .02 * (f % 3); }
      const side = new V3(-dz, 0, dx), old = f % 3 === 2 ? .35 : 0;
      for (let i = 1; i <= K; i++) {
        const [c, ee] = pts[i], u = i / K, len = .78 * Math.pow(sin(PI * min(1, .12 + u * .9)), .7) * (1.05 - .3 * u), fw = new V3(dx * cos(ee), sin(ee), dz * cos(ee)), up = new V3().crossVectors(side, fw).multiplyScalar(-1);
        for (const sg of [-1, 1]) {
          const dir = side.clone().multiplyScalar(sg * .85).addScaledVector(fw, .55).addScaledVector(up, .12 - .45 * old), tip = c.clone().addScaledVector(dir, len); tip.y -= len * len * .34;
          const midp = c.clone().lerp(tip, .55); midp.y += .05 * len; const w = .042, n = up.clone().addScaledVector(side, sg * .35).normalize(), sh = .8 + r() * .35;
          const g0 = [M.lerp(.10, .30, old) * sh, M.lerp(.20, .24, old) * sh, .035 * sh], g1 = [M.lerp(.20, .42, old) * sh, M.lerp(.32, .30, old) * sh, .06 * sh];
          const v0 = B.vert(c.x - fw.x * w, c.y - fw.y * w, c.z - fw.z * w, n.x, n.y, n.z, ...g0), v1 = B.vert(c.x + fw.x * w, c.y + fw.y * w, c.z + fw.z * w, n.x, n.y, n.z, ...g0);
          const v2 = B.vert(midp.x + fw.x * w, midp.y + fw.y * w, midp.z + fw.z * w, n.x, n.y, n.z, ...g1), v3 = B.vert(midp.x - fw.x * w, midp.y - fw.y * w, midp.z - fw.z * w, n.x, n.y, n.z, ...g1), v4 = B.vert(tip.x, tip.y, tip.z, n.x, n.y, n.z, ...g1);
          B.quad(v0, v1, v2, v3); B.tri(v3, v2, v4); const wv = .10 + u * .16; B.ext('aW', 1, wv, wv, wv + .05, wv + .05, wv + .11);
        }
      }
    }
    for (let i = 0; i < 5; i++) { const b = B.count; B.add(new THREE.IcosahedronGeometry(.13, 1), mat4(top.x + cos(i * 1.3) * .17, top.y - .16, sin(i * 1.3) * .17), [.22, .14, .05]); for (let k = b; k < B.count; k++) B.ext('aW', 1, .1); }
    return B.build();
  };
  const palms = [[], [], []];
  for (let i = 0; i < 900 && palms.flat().length < 210; i++) {
    const s = rnd() * LEN, out = rnd() < .72, d = out ? 7 + rnd() * 30 : -(7.5 + rnd() * 9), p = place(s, d);
    if (out && (p.y < 1.0 || d > shore(p.th) - 4 || rocky(p.th) > .55)) continue; if (!out && vil(p.th) > .3 && rnd() < .6) continue;
    if (palms.flat().some(o => hypot(o.x - p.x, o.z - p.z) < 3.4)) continue;
    palms[i % 3].push({ x: p.x, z: p.z, m: mat4(p.x, p.y - .05, p.z, Math.atan2(-p.nz, p.nx) + (rnd() - .5) * 1.6, .85 + rnd() * .45) });
  }
  const palmMat = leafMat({}, '1.0', '.15'); palms.forEach((l, i) => inst(palmGeo(11 + i * 7), palmMat, l));

  /* 阔叶树：球形法线的叶片云，远看是毛茸茸的树冠 */
  const treeGeo = (seed, cards, cardS) => {
    const r = M.rng(seed), B = new Builder(); B.add(new THREE.CylinderGeometry(.10, .2, 2.4, 6), mat4(0, 1.0, 0), [.19, .13, .085]); for (let i = 0; i < B.count; i++) { B.ext('aW', 1, 0); B.ext('aV', 2, 0, 0); }
    const blobs = []; for (let i = 0; i < 6; i++) blobs.push([(r() - .5) * 2, 2.5 + r() * 1.7, (r() - .5) * 2, .85 + r() * .55]);
    for (let i = 0; i < cards; i++) {
      const b = blobs[i % 6], z = r() * 2 - 1, a = r() * TAU, k = Math.sqrt(1 - z * z), n = new V3(k * cos(a), z, k * sin(a)), c = n.clone().multiplyScalar(b[3] * (.82 + r() * .25)).add(new V3(b[0], b[1], b[2]));
      const t = new V3(r() - .5, r() - .5, r() - .5).cross(n).normalize(), bt = new V3().crossVectors(n, t).addScaledVector(n, (r() - .5) * .9).normalize(), S = cardS * (.7 + r() * .6), nn = n.clone().add(new V3(0, .45, 0)).normalize();
      const l = (.55 + .45 * (z * .5 + .5)) * (.75 + r() * .45), col = [.085 * l + .03 * r(), .165 * l, .032 * l], ids = [];
      for (const [x, y] of [[0, -1], [.62, 0], [0, 1.1], [-.62, 0]]) { const p = c.clone().addScaledVector(t, x * S).addScaledVector(bt, y * S); ids.push(B.vert(p.x, p.y, p.z, nn.x, nn.y, nn.z, ...col)); B.ext('aW', 1, .05 + .04 * (p.y - 1.8)); B.ext('aV', 2, x, y); }
      B.quad(...ids);
    } return B.build();
  };
  const tint = () => new THREE.Color().setHSL(.21 + rnd() * .09, .35 + rnd() * .3, .62 + rnd() * .2);
  const trees = [], far = [];
  for (let i = 0; i < 1500 && trees.length < 330; i++) { const p = place(rnd() * LEN, -(13 + rnd() * 17)); if (vil(p.th) > .25 || M.noise(p.x / 24, p.z / 24) < -.08) continue; trees.push({ m: mat4(p.x, p.y - .12, p.z, rnd() * TAU, .75 + rnd() * .75), c: tint() }); }
  for (let i = 0; i < 9000 && far.length < 2600; i++) {
    const a = rnd() * TAU, f = Math.sqrt(rnd()) * .86, r = R(a) * f, x = cos(a) * r, z = sin(a) * r; if (R(a) - r < 30) continue; const y = height(x, z), sl = hypot(height(x + 1.5, z) - y, height(x, z + 1.5) - y) / 1.5;
    if (sl > 1.05 || M.noise(x / 30 + 4, z / 30) < -.18 + y * .006) continue; if (bump(a, TV, .28) > .3 && R(a) - r < 60) continue; far.push({ m: mat4(x, y - .3, z, rnd() * TAU, 1.0 + rnd() * 1.0), c: tint() });
  }
  inst(treeGeo(5, 460, .37), leafMat({}, '1.2', '.22', true), trees); const FC = { high: 150, mid: 95, low: 60 }[App.Q.tier]; inst(treeGeo(9, FC, .70 * Math.sqrt(90 / FC)), leafMat({}, '1.0', '.14', true), far, { cast: false, sec: 14 });

  /* 礁石 */
  {
    const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = .72 + .55 * M.ridge(x * .9 + z * .7 + 3, y * .9 - z * .6, 4); p.setXYZ(i, x * k, y * k * .8, z * k); } g.computeVertexNormals();
    const rm = patch(new THREE.MeshStandardMaterial({ roughness: .85, flatShading: true }), { uniforms: U, key: 'rock', vHead: 'varying vec3 vWp;', v: { begin_vertex: '@@ vWp = (instanceMatrix*vec4(position,1.)).xyz;' }, fHead: GLSL.noise + 'varying vec3 vWp;', f: { color_fragment: 'float rk = fb2(vWp.xz*1.3+vWp.y), wt = smoothstep(.9,.1,vWp.y+(rk-.5)*.6); diffuseColor.rgb = mix(vec3(.17,.145,.125),vec3(.42,.36,.30),rk)*(.7+.5*vn3(vWp*9.)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05,.055,.04), wt*.8);', roughnessmap_fragment: '@@ roughnessFactor = mix(.88,.25,wt);' } });
    const l = []; for (let i = 0; i < 4000 && l.length < 420; i++) { const s = rnd() * LEN; at(s, q); const S = shore(q.th), c = rocky(q.th); if (rnd() > .10 + c) continue; const d = S - 5 + rnd() * 17 * (.3 + c); const o = place(s, d); if (o.y < -3.2 || abs(ang(o.th, TP)) < .06) continue; const k = (.35 + rnd() ** 3 * 2.6) * (.5 + c * .6); l.push({ m: mat4(o.x, o.y + k * .15, o.z, rnd() * 6, k, rnd() * .6, rnd() * .6) }); } inst(g, rm, l);
  }

  /* ---- 护栏、路灯、里程碑 ---- */
  const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: .7, ...o }), glow = [];
  {
    const l = [], step = 3.2, n = Math.round(LEN / step), rails = new Builder(), RD = 4.15; let run = false;
    const open = t => abs(ang(t, TP)) < .035 || abs(ang(t, TL)) < .02;
    for (let i = 0; i < n; i++) { const o = place(i / n * LEN, RD); if (open(o.th)) continue; l.push({ m: mat4(o.x, o.y, o.z, Math.atan2(o.tx, o.tz)) }); }
    const pg = new Builder(); pg.add(new THREE.BoxGeometry(.11, .82, .11), mat4(0, .36, 0), [.86, .84, .78]); pg.add(new THREE.ConeGeometry(.085, .08, 4), mat4(0, .81, 0, PI / 4), [.86, .84, .78]); pg.add(new THREE.BoxGeometry(.125, .07, .02), mat4(0, .62, 0), [.75, .12, .06]);
    inst(pg.build(), std(0xffffff, { vertexColors: true }), l);
    for (const [y0, r] of [[.70, .032], [.42, .028]]) for (let i = 0; i <= 1400; i++) {
      at(i / 1400 * LEN, q); const x = q.x + q.nx * RD, z = q.z + q.nz * RD, y = Y(q.th) + y0, ok = !open(q.th), b = rails.count;
      for (let j = 0; j < 5; j++) { const a = j / 5 * TAU; rails.vert(x + q.nx * cos(a) * r, y + sin(a) * r * 1.5, z + q.nz * cos(a) * r, q.nx * cos(a), sin(a), q.nz * cos(a), .84, .82, .76); } if (ok && run && i) for (let j = 0; j < 5; j++) rails.quad(b - 5 + j, b - 5 + (j + 1) % 5, b + (j + 1) % 5, b + j); run = ok;
    }
    const rm = new THREE.Mesh(rails.build(), std(0xffffff, { vertexColors: true, side: THREE.DoubleSide })); rm.castShadow = rm.receiveShadow = true; scene.add(rm);
    const post = new Builder(), bulb = new THREE.SphereGeometry(.13, 14, 10), c = [.055, .10, .10];
    post.add(new THREE.CylinderGeometry(.035, .06, 3.9, 10), mat4(0, 1.95, 0), c); post.add(new THREE.CylinderGeometry(.09, .12, .35, 10), mat4(0, .17, 0), c);
    post.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 3.85, 0], [.05, 4.25, 0], [.45, 4.5, 0], [.9, 4.35, 0], [.98, 4.12, 0]].map(v => new V3(...v))), 20, .026, 8), null, c); post.add(new THREE.ConeGeometry(.24, .16, 18, 1, true), mat4(.98, 4.1, 0), c);
    const L1 = [], L2 = []; api_lamps = []; for (let i = 0; i < lampN; i++) { const o = place((i + .5) * lampStep, -4.25), yy = Y(o.th); L1.push({ m: mat4(o.x, yy, o.z, Math.atan2(-o.nz, o.nx)) }); L2.push({ m: mat4(o.x + o.nx * .98, yy + 4.02, o.z + o.nz * .98) }); api_lamps.push(new V3(o.x + o.nx * .98, yy + 3.9, o.z + o.nz * .98)); }
    inst(post.build(), std(0xffffff, { vertexColors: true, roughness: .4, metalness: .6, side: THREE.DoubleSide }), L1);
    const bm = new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xffa94d, emissiveIntensity: 0, roughness: .3 }); glow.push([bm, 7]); inst(bulb, bm, L2, { cast: false });
  }

  /* ---- 灯塔 ---- */
  const beams = new THREE.Group();
  {
    const o = place(sOf(TL), shore(TL) - 16), g = new THREE.Group(), y0 = o.y - .4; g.position.set(o.x, y0, o.z);
    const prof = [[2.9, 0], [2.9, .5], [2.45, .7], [2.25, 3], [1.9, 9], [1.62, 14], [1.55, 16.2], [2.1, 16.5], [2.1, 16.75], [1.3, 16.8]].map(v => new THREE.Vector2(...v)), tw = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(80), 48);
    g.add(new THREE.Mesh(tw, patch(std(0xffffff, { roughness: .55 }), { uniforms: U, key: 'lh', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'float bd = smoothstep(-.02,.02,sin((vL.y-.7)*1.17)); if(vL.y > 16.1||vL.y < .7) bd = 0.; vec3 lc = mix(vec3(.86,.84,.79), vec3(.62,.055,.035), bd); lc *= .82+.3*fb2(vec2(atan(vL.z,vL.x)*6., vL.y*.6)); if(vL.y < .7||vL.y>16.3) lc = vec3(.30,.29,.27); diffuseColor.rgb = lc;' } })));
    const dk = std(0x15262b, { roughness: .4, metalness: .5 }), rl = new THREE.Mesh(new THREE.TorusGeometry(2.02, .035, 8, 48), dk); rl.rotation.x = PI / 2; rl.position.y = 17.7; g.add(rl); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; g.add(App.rod([cos(a) * 2.02, 16.7, sin(a) * 2.02], [cos(a) * 2.02, 17.7, sin(a) * 2.02], .025, .025, dk, 5)); }
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 2, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xbfe3e6, roughness: .05, metalness: .2, transparent: true, opacity: .32, side: THREE.DoubleSide })); glass.position.y = 17.8; g.add(glass); for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; g.add(App.rod([cos(a) * 1.13, 16.8, sin(a) * 1.13], [cos(a) * 1.13, 18.8, sin(a) * 1.13], .03, .03, dk, 5)); }
    const cap = new THREE.Mesh(new THREE.LatheGeometry([[1.45, 0], [1.4, .12], [.9, .75], [.25, 1.15], [.18, 1.5], [0, 1.65]].map(v => new THREE.Vector2(...v)), 32), std(0x8c1a10, { roughness: .45 })); cap.position.y = 18.8; g.add(cap);
    const lm = new THREE.MeshStandardMaterial({ color: 0xfff4dd, emissive: 0xffdf9e, emissiveIntensity: 1 }); glow.push([lm, 40, .6]); const lamp = new THREE.Mesh(new THREE.SphereGeometry(.42, 20, 14), lm); lamp.position.y = 17.8; g.add(lamp);
    for (let i = 0; i < 4; i++) { const w = new THREE.Mesh(new THREE.BoxGeometry(.5, .8, .12), dk); const y = 3 + i * 3.4, a = 2.2 + i * .7, r = 2.26 - y * .046; w.position.set(cos(a) * r, y, sin(a) * r); w.rotation.y = -a + PI / 2; g.add(w); }
    const bmat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: U, vertexShader: 'varying vec3 vP; varying vec3 vN2, vV; void main(){ vP = position; vec4 m = modelViewMatrix*vec4(position,1.); vN2 = normalMatrix*normal; vV = -m.xyz; gl_Position = projectionMatrix*m; }', fragmentShader: 'varying vec3 vP, vN2, vV; uniform float uNight; void main(){ float f = pow(abs(dot(normalize(vN2),normalize(vV))),2.2), z = vP.y/170.; gl_FragColor = vec4(vec3(1.,.88,.62)*uNight*f*.42*pow(1.-z,2.)*smoothstep(0.,.02,z), 1.); }' });
    const cone = new THREE.CylinderGeometry(9, .35, 170, 32, 1, true); cone.translate(0, 85, 0); for (const s of [1, -1]) { const b = new THREE.Mesh(cone, bmat); b.rotation.z = s * PI / 2 * 1.015; beams.add(b); } beams.position.y = 17.8; g.add(beams);
    App.shadow(g); beams.traverse(m => { m.castShadow = m.receiveShadow = false; }); glass.castShadow = false; scene.add(g); beams.userData.pos = new V3(o.x, y0 + 17.8, o.z);
  }

  /* ---- 渔村 ---- */
  {
    const B = new Builder(), W = new Builder(), cols = [0xf2c14e, 0xe87a5d, 0x7fb7be, 0xf4ead5, 0xd96c75, 0x8fb996, 0xf7d9b0].map(lin), box = new THREE.BoxGeometry(1, 1, 1), sV = sOf(TV);
    const bx = (m, x, y, z, a, b, c, col, T = B) => T.add(box, m.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z)).multiply(new THREE.Matrix4().makeScale(a, b, c)), col);
    for (let i = 0; i < 15; i++) {
      const row = i % 3, p = place(sV + (Math.floor(i / 3) - 2) * 13.5 + row * 4 + (rnd() - .5) * 3, -(13 + row * 11 + rnd() * 2)), w = 4.4 + rnd() * 2, d = 4 + rnd() * 1.4, h = 2.7 + (rnd() < .4 ? 2.4 : 0), col = cols[i % 7], m = mat4(p.x, p.y - .2, p.z, Math.atan2(p.nx, p.nz) + (rnd() - .5) * .25);
      bx(m, 0, h / 2 - .8, 0, w, h + 1.6, d, col); bx(m, 0, .05, 0, w + .16, .5, d + .16, [.36, .33, .30]); const rf = [.42 + rnd() * .1, .12, .06], rh = 1.35, ov = .4;
      const T = (x, y, z) => new V3(x, y, z).applyMatrix4(m), a = T(-w / 2 - ov, h - .12, d / 2 + ov), b = T(w / 2 + ov, h - .12, d / 2 + ov), c = T(w / 2 + ov, h + rh, 0), e = T(-w / 2 - ov, h + rh, 0), f = T(-w / 2 - ov, h - .12, -d / 2 - ov), g = T(w / 2 + ov, h - .12, -d / 2 - ov);
      const face = (pts, cc) => { const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize(), id = pts.map((v, k) => B.vert(v.x, v.y, v.z, n.x, n.y, n.z, ...cc, k % 3 ? 1 : 0, k > 1 ? 1 : 0)); id.length === 4 ? B.quad(...id) : B.tri(...id); };
      face([a, b, c, e], rf); face([g, f, e, c], rf); face([T(-w / 2, h - .1, d / 2), T(w / 2, h - .1, d / 2), T(0, h - .1, d / 2)], col);
      face([T(w / 2, h - .3, d / 2), T(w / 2, h - .3, -d / 2), T(w / 2, h + rh * .92, 0)], col); face([T(-w / 2, h - .3, -d / 2), T(-w / 2, h - .3, d / 2), T(-w / 2, h + rh * .92, 0)], col);
      bx(m, w * .28, h + rh * .75, -d * .2, .55, 1.5, .55, [.5, .25, .18]); bx(m, 0, .95, d / 2 + .03, .95, 2, .1, [.13, .2, .23]); const wh = [.88, .85, .78];
      for (let fl = 0; fl * 2.4 + 2.4 < h + .4; fl++) for (const sx of fl ? [-1, 0, 1] : [-1, 1]) for (const sz of [1, -1]) { const x = sx * w * .31, y = 1.55 + fl * 2.4, z = sz * d / 2; bx(m, x, y, z + sz * .03, 1.0, 1.15, .1, wh); bx(m, x, y, z + sz * .07, .8, .95, .08, [1, 1, 1], W); bx(m, x, y, z + sz * .12, .05, .95, .03, wh); bx(m, x, y, z + sz * .12, .8, .05, .03, wh); bx(m, x, y - .66, z + sz * .16, 1.05, .16, .28, [.33, .2, .12]); for (let k = 0; k < 4; k++) B.add(new THREE.IcosahedronGeometry(.11, 0), m.clone().multiply(mat4(x - .36 + k * .24, y - .5, z + sz * .18)), k % 2 ? [.8, .16, .2] : [.13, .3, .07]); }
    }
    const m = new THREE.Mesh(B.build(), std(0xffffff, { vertexColors: true, roughness: .85, side: THREE.DoubleSide })); m.castShadow = m.receiveShadow = true; scene.add(m);
    const wm = new THREE.MeshStandardMaterial({ color: 0x24343c, roughness: .08, metalness: .3, emissive: 0xffb45a, emissiveIntensity: 0 }); glow.push([wm, 3.2]); scene.add(new THREE.Mesh(W.build(), wm));
  }

  /* ---- 栈桥 ---- */
  {
    const B = new Builder(), box = new THREE.BoxGeometry(1, 1, 1), s0 = sOf(TP), S = shore(TP); at(s0, q); const Q = { ...q }, dir = Math.atan2(Q.nx, Q.nz), base = new THREE.Matrix4().makeRotationY(dir).setPosition(Q.x, 0, Q.z), r = M.rng(8);
    const bx = (x, y, z, a, b, c, col, ry = 0) => B.add(box, base.clone().multiply(mat4(x, y, z, ry)).multiply(new THREE.Matrix4().makeScale(a, b, c)), col), wood = () => { const k = .75 + r() * .5; return [.36 * k, .25 * k, .16 * k]; };
    const y0 = 1.75, zA = S * .62, zB = S + 34; for (let z = zA; z < zB; z += .3) bx((r() - .5) * .06, y0 + (r() - .5) * .015, z, 2.5, .07, .26, wood(), (r() - .5) * .02);
    for (let z = zB - 5; z < zB; z += .3) bx(0, y0, z, 6.2, .07, .26, wood()); for (let z = zA + 1; z < zB; z += 3) for (const x of [-1.12, 1.12]) { bx(x, y0 - 2.2, z, .17, 6, .17, wood()); if (z > S - 4) bx(x, y0 - .15, z, .12, .16, 3, wood()); }
    const g = new THREE.Mesh(B.build(), std(0xffffff, { vertexColors: true, roughness: .9 })); g.castShadow = g.receiveShadow = true; scene.add(g);
  }

  /* ---- 起终点拱门 ---- */
  {
    const s0 = 14; at(s0, q); const g = new THREE.Group(); g.position.set(q.x, q.y, q.z); g.rotation.y = Math.atan2(q.tx, q.tz); const wm = std(0xf3ead9), rd = std(0xb8321f, { roughness: .5 });
    for (const x of [-4.6, 4.6]) { g.add(App.rod([x, -.6, 0], [x, 5.1, 0], .13, .10, wm)); for (let i = 0; i < 5; i++) g.add(App.rod([x, .5 + i, 0], [x, .95 + i, 0], .14, .14, rd)); }
    const cv = document.createElement('canvas'); cv.width = 1536; cv.height = 240; const c = cv.getContext('2d'); c.fillStyle = '#b8321f'; c.fillRect(0, 0, 1536, 240); c.fillStyle = '#f7efdf'; for (let i = 0; i < 64; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2) { c.fillRect(i * 24, j * 24, 24, 24); c.fillRect(i * 24, 192 + j * 24, 24, 24); }
    c.font = '700 104px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('鹈 鹕 环 岛 骑 行', 768, 122);
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8; const bg = new THREE.PlaneGeometry(9, 1.4, 60, 8);
    for (const f of [0, PI]) { const m = new THREE.Mesh(bg, patch(new THREE.MeshStandardMaterial({ map: tx, roughness: .8 }), { uniforms: U, key: 'flag' + f, vHead: 'uniform float uTime;', v: { begin_vertex: `@@ { float e = 1.-pow(abs(position.x)/4.5,4.); transformed.z += ${f ? '-1.' : '1.'}*sin(position.x*${f ? '-' : ''}1.3+uTime*3.)*.13*e; transformed.y -= .12*e; }` } })); m.position.set(0, 4.35, f ? -.012 : .012); m.rotation.y = f; m.castShadow = !f; g.add(m); } App.shadow(g); scene.add(g);
  }

  /* ---- GPU 草地与野花：实例常驻，里程坐标绕着骑手循环 ---- */
  const uGrass = { uPos: { value: posTex }, uS: { value: 0 }, uLen: { value: LEN } };
  const roadGLSL = `uniform sampler2D uPos; uniform float uS, uLen; uniform vec3 uRider; uniform float uTime, uSpeed;
    vec4 rp(float s, float d){ float u = mod(s,uLen)/uLen*${PW}., v = clamp((d-(${D0}.))/${D1 - D0}.,0.,1.)*${PH - 1}.; ivec2 i = ivec2(floor(u),floor(v)); vec2 f = vec2(fract(u),fract(v)); int x0 = i.x%${PW}, x1 = (i.x+1)%${PW}, y1 = min(i.y+1,${PH - 1});
      return mix(mix(texelFetch(uPos,ivec2(x0,i.y),0),texelFetch(uPos,ivec2(x1,i.y),0),f.x), mix(texelFetch(uPos,ivec2(x0,y1),0),texelFetch(uPos,ivec2(x1,y1),0),f.x), f.y); }`;
  let grassMesh, GMAX = App.Q.grass;
  {
    const g = new THREE.InstancedBufferGeometry(), v = [], n = [], u = [], ix = [], K = 4; for (let i = 0; i <= K; i++) { const t = i / K, w = i === K ? 0 : 1 - t * .55; v.push(-w, t, 0, w, t, 0); n.push(0, 1, 0, 0, 1, 0); u.push(0, t, 1, t); if (i < K) { const a = i * 2; ix.push(a, a + 1, a + 3, a, a + 3, a + 2); } }
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix);
    const r = M.rng(31), sd = new Float32Array(GMAX * 4); for (let i = 0; i < GMAX * 4; i++) sd[i] = r(); g.setAttribute('aS', new THREE.InstancedBufferAttribute(sd, 4)); g.instanceCount = GMAX;
    const RG = App.Q.tier === 'low' ? 22 : App.Q.tier === 'mid' ? 44 : 62, mat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .85 }), {
      uniforms: { ...U, ...uGrass, uLamp }, key: 'grass', vHead: GLSL.noise + roadGLSL + 'attribute vec4 aS; varying vec4 vG; varying vec2 vSD;',
      v: {
        beginnormal_vertex: 'vec3 objectNormal = vec3(0.,1.,0.);',
        begin_vertex: /* glsl */`float s = uS + (fract(aS.x - uS/${2 * RG}.) - .5)*${2 * RG}., sd = aS.y < .5 ? -1. : 1., q = fract(aS.y*2.); float d = sd > 0. ? 3.25 + 15.*pow(q,1.5) : -(3.25 + 12.5*pow(q,1.35)); vec4 P = rp(s,d);
          float cl = vn2(P.xz*.55), hh = (.13+.30*aS.z)*(.45+.95*cl)*smoothstep(3.2,5.6,abs(d)) + .05; float keep = step(aS.w, P.w*1.05); float ed = smoothstep(${RG}.,${RG - 10}.,abs(s-uS)); hh *= keep*ed;
          float a = aS.w*43.98, t = position.y; vec2 dir = vec2(cos(a),sin(a)); float gu = vn2(P.xz*.11 - uTime*vec2(1.1,.5)), wv = sin(uTime*2.6 + P.x*.6 + P.z*.4 + aS.z*3.)*.5+.5;
          vec2 bend = dir*(.25+.35*aS.x) + vec2(.8,.4)*(gu*.95 + wv*.22 - .2); vec2 tr = P.xz - uRider.xz; float td = length(tr); bend += normalize(tr+1e-4)*smoothstep(2.6,.5,td)*min(uSpeed*.12,1.1);
          vec3 transformed = P.xyz + vec3(-dir.y,0.,dir.x)*position.x*(${(.0065 * Math.sqrt(90000 / App.Q.grass) * (RG / 62) ** .5).toFixed(4)}+.006*aS.z)*(1.+smoothstep(12.,45.,length(P.xyz-cameraPosition))*2.2); transformed.y += t*hh*(1.-.22*dot(bend,bend)*t) - .02; transformed.xz += bend*t*t*hh; vG = vec4(t, cl, aS.z, 1.); vSD = vec2(s,d);`
      },
      fHead: lampGLSL + 'varying vec4 vG; varying vec2 vSD; uniform vec3 uLightDir, uLightCol;',
      f: {
        color_fragment: 'diffuseColor.rgb = mix(mix(vec3(.030,.060,.012), vec3(.12,.205,.035), vG.x), mix(vec3(.05,.07,.015), vec3(.36,.33,.10), vG.x), smoothstep(.35,.95,vG.y*.6+vG.z*.45));',
        normal_fragment_begin: 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
        emissivemap_fragment: '@@ totalEmissiveRadiance += diffuseColor.rgb*lampPool(vSD.x, vSD.y);',
        opaque_fragment: leafLight('.42*vG.x')
      }
    });
    grassMesh = new THREE.Mesh(g, mat); grassMesh.frustumCulled = false; grassMesh.receiveShadow = true; scene.add(grassMesh);

    const F = new Builder(); for (let i = 0; i < 3; i++) { const a = i / 3 * TAU; F.vert(cos(a) * .012, 0, sin(a) * .012, 0, 1, 0, .1, .2, .04); F.vert(cos(a) * .008, 1, sin(a) * .008, 0, 1, 0, .12, .24, .05); } for (let i = 0; i < 3; i++) { const a = i * 2, b = ((i + 1) % 3) * 2; F.quad(a, b, b + 1, a + 1); } for (let i = 0; i < F.count; i++) F.ext('aH', 1, 0);
    for (let k = 0; k < 6; k++) { const a = k / 6 * TAU, c = cos(a), s = sin(a), o = F.count; for (const [rr, w, y, l] of [[.12, .10, .0, .55], [.62, .42, .16, 1], [1.05, .20, .08, 1.05]]) for (const e of [-1, 1]) F.vert(c * rr - s * w * e, y, s * rr + c * w * e, c * .3, .95, s * .3, l, l, l); F.quad(o, o + 2, o + 3, o + 1); F.quad(o + 2, o + 4, o + 5, o + 3); for (let i = 0; i < 6; i++) F.ext('aH', 1, 1); }
    const cb = F.count; F.add(new THREE.SphereGeometry(.24, 7, 4), mat4(0, .08, 0), [1, 1, 1]); for (let i = cb; i < F.count; i++) F.ext('aH', 1, 2);
    const fb = F.build(), fg = new THREE.InstancedBufferGeometry(); for (const k in fb.attributes) fg.setAttribute(k, fb.attributes[k]); fg.setIndex(fb.index); const FN2 = 2600, fs = new Float32Array(FN2 * 4); for (let i = 0; i < FN2 * 4; i++) fs[i] = r(); fg.setAttribute('aS', new THREE.InstancedBufferAttribute(fs, 4)); fg.instanceCount = FN2;
    const fm = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .7, vertexColors: true }), {
      uniforms: { ...U, ...uGrass }, key: 'flower', vHead: GLSL.noise + roadGLSL + 'attribute vec4 aS; attribute float aH; varying vec3 vFC;',
      v: { begin_vertex: /* glsl */`float s = uS + (fract(aS.x - uS/124.) - .5)*124., sd = aS.y < .5 ? -1. : 1., q = fract(aS.y*2.); float d = sd*(4.2 + 9.*q*q); vec4 P = rp(s,d); float pc = smoothstep(.45,.62,vn2(P.xz*.13+5.)); float keep = step(.35,P.w)*step(aS.w,pc)*smoothstep(62.,48.,abs(s-uS));
          float hh = .24+.26*aS.z, sz = (.030+.022*aS.w)*keep; float gu = vn2(P.xz*.11 - uTime*vec2(1.1,.5)); vec2 bd = vec2(.8,.4)*(gu*.8-.1)*hh*.55; vec2 tr = P.xz - uRider.xz; bd += normalize(tr+1e-4)*smoothstep(2.4,.5,length(tr))*min(uSpeed*.06,.5)*hh;
          vec3 transformed = P.xyz; if(aH < .5){ transformed += vec3(position.x*keep + bd.x*position.y*position.y, position.y*hh*keep, position.z*keep + bd.y*position.y*position.y); } else { transformed += vec3(bd.x, hh*keep, bd.y) + vec3(position.x, position.y + position.x*.35, position.z)*sz; }
          float k = fract(aS.z*7.31+floor(vn2(P.xz*.09)*4.)*.27); vFC = aH > 1.5 ? vec3(.85,.52,.06) : aH < .5 ? vec3(1.) : k < .3 ? vec3(.92,.88,.80) : k < .55 ? vec3(.93,.36,.10) : k < .78 ? vec3(.62,.18,.52) : vec3(.95,.66,.10);` },
      fHead: 'varying vec3 vFC; uniform vec3 uLightDir, uLightCol;', f: { color_fragment: '@@ diffuseColor.rgb *= vFC;', opaque_fragment: leafLight('.35') }
    });
    const fl = new THREE.Mesh(fg, fm); fl.frustumCulled = false; fl.receiveShadow = true; scene.add(fl);
  }

  return {
    LEN, at, place, height, roadCoord, sOf, shore, rocky, Y, R, H, heightTex, heightSize, beams, lamps: api_lamps, lampStep, TL, TV, TP, uGrass, grassMesh, GMAX,
    update(dt, t) {
      const n = U.uNight.value, lit = M.smooth(.12, .5, n); uLamp.value = lit; beams.rotation.y = t * .45; beams.visible = n > .02;
      for (const [m, k, b = 0] of glow) m.emissiveIntensity = b + k * lit;
    }
  };
};
