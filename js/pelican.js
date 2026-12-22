'use strict';
/* 鹈鹕（白鹈鹕配色）：
   - 躯干—脖子—头是一条放样曲面，约四千片羽毛直接“种”在曲面上，合批成一个蒙皮网格；
   - 翅膀每侧上百片飞羽/覆羽，由翼骨逐帧驱动，可以握把，也可以展开滑翔；
   - 腿是两段式 IK：鸟类看起来“反着弯”的膝盖其实是脚踝；
   - 喉囊带弹簧和透光，吞下的鱼会沿脖子滑下去；头部反向补偿车身晃动（鸟类的稳头本能）。 */
App.createPelican = bike => {
  const { Builder, surface, tube, rod, patch, M, U, GLSL, lin } = App, { sin, cos, PI, pow, sqrt, abs, min, max, exp, acos, hypot } = Math, V3 = THREE.Vector3, TAU = PI * 2;
  const root = new THREE.Group(), rnd = M.rng(1207);

  /* ---- 1. 中轴线：尾 → 躯干 → S 形脖子 → 头。每行 [z, y, 半宽, 半高] ---- */
  const ST = [[-.66, .80, .012, .010], [-.605, .822, .055, .030], [-.50, .868, .105, .070], [-.375, .925, .155, .125], [-.235, .990, .188, .168], [-.095, 1.058, .194, .178], [.030, 1.135, .172, .160], [.128, 1.225, .126, .122], [.192, 1.320, .083, .086], [.212, 1.420, .061, .065], [.186, 1.515, .051, .054], [.150, 1.600, .047, .049], [.146, 1.678, .047, .050], [.180, 1.742, .053, .057], [.243, 1.777, .056, .059], [.305, 1.778, .047, .049], [.352, 1.764, .035, .036]];
  const col = (k, t) => { const i = M.clamp(Math.floor(t), 0, 15), f = t - i, g = n => ST[M.clamp(n, 0, 16)][k], a = g(i - 1), b = g(i), c = g(i + 1), d = g(i + 2); return .5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - 3 * c + d - a) * f * f * f); };
  const surf = (t, a) => {
    const e = .02, dz = col(0, min(16, t + e)) - col(0, max(0, t - e)), dy = col(1, min(16, t + e)) - col(1, max(0, t - e)), l = hypot(dz, dy), s = sin(a), body = M.smooth(8, 6, t) * M.smooth(0, 2, t), ry = col(3, t) * (s < 0 ? 1 + .10 * body : 1), rx = col(2, t), k = s * ry, sq = 1 + .05 * body * sin(2 * a) ** 2;
    return [cos(a) * rx * sq, col(1, t) + k * dz / l, col(0, t) - k * dy / l];
  };
  const BT = [4, 7, 8, 9, 10, 11, 12, 13], skinOf = t => { const b = M.clamp(t - 6.5, 0, 7), i = min(6, Math.floor(b)), w = M.smooth(.1, .9, b - i); return [i, i + 1, 1 - w, w]; };
  const B = new Builder(), v3 = p => new V3(...p), pushSkin = (t, n, ns) => { const [a, b, w0, w1] = skinOf(t); for (let i = 0; i < ns; i++) { B.ext('skinIndex', 4, a, b, 0, 0); B.ext('skinWeight', 4, w0, w1, 0, 0); B.ext('aSurf', 4, n.x, n.y, n.z, t); } };
  const plume = (t, a) => { // 羽色：身白、胸口淡黄、颈后奶油色
    const chest = exp(-(((t - 7.4) / 1.3) ** 2)) * M.smooth(.2, -.8, sin(a)), nape = M.smooth(9, 12, t) * M.smooth(.2, .9, sin(a)), pink = .5 * M.smooth(5, 2.5, t);
    let c = [.90, .875, .83]; c = c.map((v, i) => M.lerp(v, [.93, .74, .38][i], chest * .62)); c = c.map((v, i) => M.lerp(v, [.93, .80, .56][i], nape * .5)); return c.map((v, i) => v * [1, .955, .92][i] ** pink);
  };
  // 皮肤底模
  {
    const nu = 128, nv = 44, base = B.count, P = []; for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) P.push(v3(surf(i / nu * 16, j / nv * TAU)));
    const id = (i, j) => i * (nv + 1) + ((j + nv) % nv);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const t = i / nu * 16, du = P[id(min(nu, i + 1), j)].clone().sub(P[id(max(0, i - 1), j)]), dv = P[id(i, j + 1)].clone().sub(P[id(i, j - 1)]), n = dv.cross(du).normalize(), p = P[i * (nv + 1) + j], c = plume(t, j / nv * TAU).map(x => x * .8); if (n.lengthSq() < .5) n.set(0, 0, -1);
      B.vert(p.x, p.y, p.z, n.x, n.y, n.z, ...c, .5, 0); pushSkin(t, n, 1);
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = base + i * (nv + 1) + j; B.quad(a, a + 1, a + nv + 2, a + nv + 1); }
  }
  // 一片羽毛：5 行 × 3 列，带拱度；法线大部分取自体表，远看柔软、近看有层次
  const VR = [0, .34, .68, .89, 1], feather = (T, o, D, S, N, L, W, c, { t = 4, lift = .12, curl = .05, tip = 1, soft = .7, skin = true } = {}) => {
    const b = T.count; for (const v of VR) for (const u of [-1, 0, 1]) {
      const w = W * .5 * pow(v + .10, .38) * sqrt(max(0, 1 - pow(v, 3.4))) * 1.12, h = L * (lift * v - curl * v * v * 2) - u * u * w * .28, p = o.clone().addScaledVector(D, v * L).addScaledVector(S, u * w).addScaledVector(N, h + .0012);
      const n = N.clone().multiplyScalar(soft).addScaledVector(S, u * .42).addScaledVector(D, (1 - soft) * (lift - v * .2) + .10).normalize(), k = M.lerp(.58, 1, pow(v, .7)) * M.lerp(1, tip, M.smooth(.6, 1, v));
      T.vert(p.x, p.y, p.z, n.x, n.y, n.z, c[0] * k, c[1] * k, c[2] * k, u * .5 + .5, v);
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const a = b + i * 3 + j; T.quad(a, a + 3, a + 4, a + 1); } if (skin) pushSkin(t, N, 15);
  };
  const LEN = t => t > 13 ? .021 : t > 9 ? M.lerp(.036, .022, (t - 9) / 4) : t > 6 ? M.lerp(.080, .036, (t - 6) / 3) : t > 1.5 ? .088 : .074, WID = t => LEN(t) * (t > 9 ? .56 : .46), EYE = [1.790, .270];
  let nF = 0;
  for (let t = 15.75, row = 0; t > .35; row++) {
    const L = LEN(t), W = WID(t), e = .05, pt = a => v3(surf(t, a)), cir = PI * (col(2, t) + col(3, t)), n = max(6, Math.round(cir / (W * .60)));
    for (let i = 0; i < n; i++) {
      const a = (i + (row % 2) * .5 + (rnd() - .5) * .5) / n * TAU, tt = M.clamp(t + (rnd() - .5) * .10, .3, 15.8), p = v3(surf(tt, a)); if (tt > 13.1 && ((p.z - EYE[1]) / .044) ** 2 + ((p.y - EYE[0] + .004) / .029) ** 2 < 1 && abs(p.x) > .02) continue; if (tt > 15.0 && sin(a) < .1) continue;
      const T1 = v3(surf(tt + e, a)).sub(v3(surf(tt - e, a))).normalize(), S0 = v3(surf(tt, a + .05)).sub(v3(surf(tt, a - .05))).normalize(), N = S0.clone().cross(T1).normalize(), jit = (rnd() - .5) * .34, D = T1.clone().negate().applyAxisAngle(N, jit).normalize(), S = new V3().crossVectors(N, D).normalize();
      const k = .93 + rnd() * .11, c = plume(tt, a).map(x => min(.97, x * k)), belly = M.smooth(-.2, -.9, sin(a)) * M.smooth(8, 6, tt); feather(B, p, D, S, N, L * (.85 + rnd() * .35), W * (.9 + rnd() * .3), c, { t: tt, lift: .10 + rnd() * .09 + belly * .10 + (tt > 12 && sin(a) > .5 ? .12 : 0), curl: .04 + rnd() * .03 }); nF++;
    }
    t -= L * .36 / (hypot(col(0, t + .1) - col(0, t - .1), col(1, t + .1) - col(1, t - .1)) / .2);
  }
  // 尾扇与冠羽
  for (let i = 0; i < 18; i++) { const f = i / 17 * 2 - 1, D = new V3(sin(f * .85), .02 - .10 * abs(f), -cos(f * .85)).normalize(), N = new V3(f * .25, 1, .25).normalize(), S = new V3().crossVectors(N, D).normalize(); N.crossVectors(D, S); feather(B, new V3(f * .045, .826 - abs(f) * .008 + (i % 2) * .003, -.575), D, S, N, .205 - .05 * abs(f), .052, [.86, .84, .80], { t: 1, lift: .04, curl: .05, tip: .78, soft: .5 }); }
  for (let i = 0; i < 22; i++) { const t = 12.0 + rnd() * 2.0, a = PI / 2 + (rnd() - .5) * 1.1, p = v3(surf(t, a)), D = new V3((rnd() - .5) * .5, .10 + rnd() * .45, -1).normalize(), N = new V3(0, 1, .3).normalize(), S = new V3().crossVectors(N, D).normalize(); N.crossVectors(D, S); feather(B, p, D, S, N, .075 + rnd() * .06, .0085, [.95, .84, .58], { t: 13, lift: .02, curl: .16 + rnd() * .1, soft: .5 }); }

  const uP = { uBulge: { value: new THREE.Vector3(0, 0, 1) }, uBreath: { value: 0 }, uRuf: { value: 0 } };
  const barb = 'varying vec2 vQ;', barbC = `{ float ac = abs(vQ.x-.5)*2., ph = (vQ.y*1.05-ac*.32)*62., fw = fwidth(ph); float bb = sin(ph*3.)*smoothstep(2.2,.5,fw*3.); diffuseColor.rgb *= 1.+.055*bb*step(.02,vQ.y); diffuseColor.rgb *= mix(1.,.86,smoothstep(.10,.03,ac)*step(.05,vQ.y)*smoothstep(1.,.3,fw)); }`;
  const downy = k => `{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz), Vv = normalize(vViewPosition); float rim = pow(1.-abs(dot(normal,Vv)),3.), bk = pow(max(0.,-dot(Vv,Lv)),3.); outgoingLight += diffuseColor.rgb*uLightCol*(rim*(.05+.5*bk) + .10*max(0.,dot(-normal,Lv))*bk)*${k}; } @@`;
  const plumMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .78 }), {
    uniforms: { ...U, ...uP }, key: 'plume', vHead: 'attribute vec4 aSurf; varying vec2 vQ; uniform float uTime, uBreath, uRuf, uSpeed; uniform vec3 uBulge;',
    v: { begin_vertex: `@@ { vQ = uv; float t = aSurf.w, b = uBulge.x*exp(-pow((t-uBulge.y)/uBulge.z,2.)); b += uBreath*smoothstep(2.,5.,t)*smoothstep(8.5,6.,t); float g = sin(uTime*13.+position.z*38.+position.x*21.)*.5+sin(uTime*21.+position.y*47.)*.5;
      transformed += aSurf.xyz*(b + uv.y*uv.y*((.0015+.0045*max(0.,g))*(.25+uSpeed*.10) + uRuf*.022)); }` },
    fHead: barb + 'uniform vec3 uLightDir, uLightCol;', f: { color_fragment: '@@ ' + barbC, opaque_fragment: downy('1.') }
  });
  const body = new THREE.SkinnedMesh(B.build(), plumMat); body.frustumCulled = false; body.castShadow = body.receiveShadow = true;
  const bones = BT.map(() => new THREE.Bone()), rest = BT.map(t => new V3(0, col(1, t), col(0, t))); bones.forEach((b, i) => { b.position.copy(rest[i]); if (i) { b.position.sub(rest[i - 1]); bones[i - 1].add(b); } }); body.add(bones[0]); root.add(body); body.updateMatrixWorld(true); body.bind(new THREE.Skeleton(bones));
  const at = (i, o) => { const g = new THREE.Group(); g.position.copy(rest[i]).negate(); g.add(o); bones[i].add(g); return o; };

  /* ---- 2. 头部：裸皮、眼睛、喙与喉囊 ---- */
  const head = at(7, new THREE.Group()), phys = (c, o) => new THREE.MeshPhysicalMaterial({ color: c, roughness: .45, ...o });
  const skinM = patch(phys(0xf0a184, { roughness: .5, clearcoat: .3, clearcoatRoughness: .4 }), { key: 'face', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'diffuseColor.rgb = mix(vec3(.90,.50,.34), vec3(.95,.62,.22), smoothstep(-.4,.9,vL.z)); diffuseColor.rgb *= .78+.4*vn3(vL*14.);' } });
  const eyes = []; for (const s of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), skinM); f.scale.set(.0155, .0265, .043); f.position.set(s * .0425, EYE[0] - .004, EYE[1] + .008); f.rotation.set(.15, s * -.20, 0); head.add(f);
    const g = new THREE.Group(); g.position.set(s * .0475, EYE[0] + .002, EYE[1]); g.rotation.y = s * -.28; head.add(g);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(.0165, 28, 20), patch(phys(0xffffff, { roughness: .08, clearcoat: 1, clearcoatRoughness: .02 }), { key: 'eye', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: 'varying vec3 vL;', f: { color_fragment: 'float a = acos(clamp(abs(normalize(vL).x),0.,1.)); float an = atan(vL.y,vL.z); vec3 ir = mix(vec3(.42,.10,.03),vec3(.16,.03,.015),smoothstep(.55,.95,a))*(.8+.35*sin(an*31.)*sin(an*17.)); diffuseColor.rgb = mix(vec3(.004), ir, smoothstep(.52,.58,a)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012,.008,.008), smoothstep(.92,1.0,a));' } })); g.add(ball);
    const lids = [1, -1].map(() => { const l = new THREE.Mesh(new THREE.SphereGeometry(.0182, 24, 10, 0, TAU, 0, PI / 2), skinM); l.material.side = THREE.DoubleSide; g.add(l); return l; }); eyes.push({ s, g, lids });
  }
  const BL = .445, bw = u => u < .15 ? M.lerp(.034, .0265, u / .15) : u < .55 ? M.lerp(.0265, .0215, (u - .15) / .4) : u < .84 ? M.lerp(.0215, .0245, M.smooth(.55, .84, u)) : .0245 * sqrt(max(.012, 1 - pow((u - .84) / .16, 2.2))), bh = u => M.lerp(.036, .012, M.smooth(0, .38, u)) * M.lerp(1, .8, M.smooth(.4, 1, u)), droop = u => -.016 * pow(M.smooth(.90, 1, u), 1.4) + .012 * sin(u * PI) * -.5;
  const beak = new THREE.Group(); beak.position.set(0, 1.762, .318); beak.rotation.x = .33; head.add(beak);
  const beakM = patch(phys(0xffffff, { vertexColors: true, roughness: .34, clearcoat: .55, clearcoatRoughness: .22, side: THREE.DoubleSide }), { key: 'beak', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL; uniform vec3 uX;', f: { color_fragment: '@@ diffuseColor.rgb *= .84+.26*fb3(vL*vec3(160.,160.,26.));' } });
  beakM.onBeforeCompile = (o => s => { o(s); s.fragmentShader = s.fragmentShader.replace(' uniform vec3 uX;', ''); })(beakM.onBeforeCompile);
  const mix3 = (a, b, k) => a.map((v, i) => M.lerp(v, b[i], M.clamp(k)));
  beak.add(new THREE.Mesh(surface(70, 26, (u, v) => {
    const a = v * TAU, s = sin(a), c = cos(a), w = bw(u), h = bh(u), ridge = pow(max(0, s), 3) * .35; let cl = mix3([.96, .60, .10], [.62, .56, .60], pow(max(0, s), 1.6) * .85 * M.smooth(1, .7, u)); cl = mix3(cl, [.93, .50, .32], M.smooth(.16, 0, u) * .9); cl = mix3(cl, [.86, .17, .05], M.smooth(.90, .965, u));
    return { p: [c * w * (1 - .12 * abs(s)), (s > 0 ? s * h * (.62 + ridge) : s * .0045) + droop(u), u * BL], c: cl };
  }).build(), beakM));
  const jaw = new THREE.Group(); beak.add(jaw); for (const s of [-1, 1]) { const p = []; for (let i = 0; i <= 14; i++) { const u = -.06 + i / 14 * 1.03; p.push([s * bw(M.clamp(u, 0, .985)) * .90, -.0095 + droop(M.clamp(u)) * .7, u * BL]); } jaw.add(tube(p, .0052, phys(0xf0962a, { roughness: .38, clearcoat: .5 }), 60, 10)); }
  const uPouch = { uSag: { value: new V3() }, uFull: { value: 0 } }, depth = u => (.012 + .112 * pow(M.clamp(sin(PI * pow(M.clamp(u * .94 + .06), .62))), 1.15)) * M.smooth(1.02, .86, u);
  const pouch = new THREE.Mesh(surface(56, 40, (u, v) => { const z = M.lerp(-.055, BL * .955, u), uu = M.clamp(z / BL), w = bw(uu) * .9, a = v * PI, s = sin(a), D = depth(u); return { p: [cos(a) * w * (1 + s * .55 * M.smooth(0, .3, u) * M.smooth(1, .5, u)), -.010 - pow(s, .82) * D, z - s * .022 * M.smooth(.3, 0, u)], c: mix3([.98, .60, .16], [.96, .46, .20], s * .8 + (1 - uu) * .2), m: s * M.smooth(0, .2, u) * M.smooth(1, .6, u) }; }, { extra: (b, u, v, q) => b.ext('aM', 1, q.m) }).build(),
    patch(phys(0xffffff, { vertexColors: true, roughness: .42, clearcoat: .35, clearcoatRoughness: .3, side: THREE.DoubleSide }), {
      uniforms: { ...U, ...uPouch }, key: 'pouch', vHead: 'attribute float aM; varying vec3 vL; varying float vM; uniform vec3 uSag; uniform float uFull, uTime;', v: { begin_vertex: '@@ vL = position; vM = aM; transformed += uSag*aM; transformed.x *= 1.+uFull*aM*1.1; transformed.y += -uFull*aM*.035 + sin(uTime*17.+position.z*40.)*.0012*aM;' },
      fHead: GLSL.noise + 'varying vec3 vL; varying float vM; uniform vec3 uLightDir, uLightCol;', f: {
        color_fragment: '@@ { float q = fb3(vec3(vL.x*30.,vL.y*70.,vL.z*22.)); float vein = smoothstep(.055,.0,abs(fb3(vec3(vL.xy*34.,vL.z*15.)+4.)-.5)); diffuseColor.rgb *= .80+.38*q; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72,.20,.10), vein*.42*vM); }',
        normal_fragment_maps: '@@ { float e = .0015; vec3 p = vec3(vL.x*46.,vL.y*120.,vL.z*26.); float a = fb3(p), b = fb3(p+vec3(0.,e*120.,0.)), c = fb3(p+vec3(0.,0.,e*60.)); normal = normalize(normal - (viewMatrix*vec4(0.,(b-a),(c-a)*.6,0.)).xyz*2.2*vM); }',
        opaque_fragment: '{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz), Vv = normalize(vViewPosition); float th = max(0.,dot(-normal,Lv))*.8 + .2, b = pow(max(0.,-dot(Vv,Lv)*.6+.4),2.); outgoingLight += diffuseColor.rgb*vec3(1.,.42,.12)*uLightCol*th*b*.34; } @@' }
    })); jaw.add(pouch);
  const catchPt = new THREE.Object3D(); catchPt.position.set(0, -.02, BL * .7); beak.add(catchPt);

  /* ---- 3. 翅膀 ---- */
  let lp = null;
  const FG = new Builder(); { const R = 9; for (let i = 0; i < R; i++) { const v = i / (R - 1), w = .5 * pow(v + .06, .22) * sqrt(max(0, 1 - pow(v, 5.5))); for (const u of [-1, 0, 1]) FG.vert(u * w, -u * u * .018 * (1 - v * .4), v, u * .30, .95, 0, ...[1, 1, 1].map(() => M.lerp(.72, 1, pow(v, .5))), u * .5 + .5, v); } for (let i = 0; i < R - 1; i++) for (let j = 0; j < 2; j++) { const a = i * 3 + j; FG.quad(a, a + 3, a + 4, a + 1); } }
  const specs = []; { // 每侧羽毛清单
    const add = (seg, n, o) => { for (let i = 0; i < n; i++) { const f = n > 1 ? i / (n - 1) : 0; specs.push({ seg, f, i, n, r: rnd(), ...o(f, i) }); } }, blk = [.030, .029, .034], gry = [.30, .29, .29], wht = [.90, .87, .82];
    add('H', 10, (f, i) => ({ prim: 1, len: .33 + .13 * sin(PI * (.25 + f * .62)), wid: .052, lay: 0, c: blk, finger: i >= 5 ? i - 5 : -1 }));
    add('F', 15, f => ({ len: .285 + .03 * f, wid: .060, lay: 0, c: mix3(gry, blk, f * 1.3) })); add('U', 8, f => ({ len: .255, wid: .066, lay: 0, c: mix3(wht, gry, f * .8) }));
    add('H', 9, f => ({ cov: 1, len: .16, wid: .046, lay: 1, c: mix3(wht, gry, f * .5) })); add('F', 15, () => ({ len: .175, wid: .052, lay: 1, c: wht })); add('U', 9, () => ({ len: .18, wid: .058, lay: 1, c: wht }));
    add('H', 7, () => ({ cov: 1, len: .10, wid: .040, lay: 2, c: wht })); add('F', 15, () => ({ len: .115, wid: .046, lay: 2, c: wht })); add('U', 10, () => ({ len: .125, wid: .052, lay: 2, c: wht }));
    add('F', 16, () => ({ len: .070, wid: .038, lay: 3, c: wht })); add('U', 11, () => ({ len: .085, wid: .046, lay: 3, c: wht })); add('F', 14, () => ({ len: .055, wid: .034, lay: 4, c: wht })); add('U', 11, () => ({ len: .065, wid: .042, lay: 4, c: wht }));
  }
  const NW = specs.length * 2, bend = new THREE.InstancedBufferAttribute(new Float32Array(NW), 1); bend.setUsage(THREE.DynamicDrawUsage); const fgeo = FG.build(); fgeo.setAttribute('aBend', bend);
  const wing = new THREE.InstancedMesh(fgeo, patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .62 }), { uniforms: U, key: 'wing', vHead: 'attribute float aBend; varying vec2 vQ;', v: { begin_vertex: '@@ vQ = uv; { float k = aBend + 1e-4, z = transformed.z; float y = transformed.y; transformed.z = sin(k*z)/k + y*sin(k*z); transformed.y = y*cos(k*z) - (1.-cos(k*z))/k; }' }, fHead: barb + 'uniform vec3 uLightDir, uLightCol;', f: { color_fragment: '@@ ' + barbC, opaque_fragment: downy('.8') } }), NW);
  wing.frustumCulled = false; wing.castShadow = wing.receiveShadow = true; root.add(wing); { const c = new THREE.Color(); for (let i = 0; i < NW; i++) { const s = specs[i % specs.length], k = .92 + s.r * .14; wing.setColorAt(i, c.setRGB(s.c[0] * k, s.c[1] * k, s.c[2] * k)); } }
  const limb = (len, r0, r1, L0) => { // 长满覆羽的肢体：沿 +Y 生长，羽毛朝末端倒伏
    const T = new Builder(), rad = u => M.lerp(r0, r1, u) * (.72 + .28 * sin(PI * min(1, .25 + u * .7))), pt = (u, a) => new V3(cos(a) * rad(u), u * len, sin(a) * rad(u)); T.add(new THREE.CapsuleGeometry(1, 1, 4, 10), new THREE.Matrix4().compose(new V3(0, len / 2, 0), new THREE.Quaternion(), new V3(r1 * .92, len / 2.6, r1 * .92)), [.8, .77, .72]);
    for (let u = -.10; u < .98;) { const L = M.lerp(L0, L0 * .7, max(0, u)), W = L * .58, n = max(7, Math.round(TAU * rad(max(0, u)) / (W * .5))); for (let i = 0; i < n; i++) { const a = (i + rnd() * .8) / n * TAU, o = pt(max(-.02, u), a), S0 = new V3(-sin(a), 0, cos(a)), D = new V3((rnd() - .5) * .22, 1, (rnd() - .5) * .22).addScaledVector(new V3(cos(a), 0, sin(a)), u < .05 ? .25 : .02).normalize(), N = new V3(cos(a), 0, sin(a)), S = new V3().crossVectors(N, D).normalize(); N.crossVectors(D, S); const k = .94 + rnd() * .1; feather(T, o, D, S, N, L * (.85 + rnd() * .4), W, [.90 * k, .87 * k, .82 * k], { lift: .13, skin: false }); } u += L * .34 / len; }
    return T.build();
  };
  const limbs = [limb(.235, .056, .040, .070), limb(.275, .042, .025, .050), limb(.10, .022, .012, .030)], arms = [-1, 1].map(s => { const g = limbs.map(q => { const m = new THREE.Mesh(q, legPlume()); m.castShadow = m.receiveShadow = true; root.add(m); return m; }); return { s, g, S: new V3(), E: new V3(), W: new V3(), T: new V3() }; });

  /* ---- 4. 腿：胫羽 + 跗跖 + 全蹼足 ---- */
  const TIB = .355, TAR = .335, skinO = patch(phys(0xf07a1c, { roughness: .45, clearcoat: .3, clearcoatRoughness: .35 }), { key: 'leg', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL;', f: { color_fragment: 'float sc = abs(fract(vL.y*95.)-.5)*2.; diffuseColor.rgb *= .72+.25*smoothstep(.0,.35,sc)+.2*vn3(vL*120.);' } });
  const webM = patch(phys(0xf58a26, { roughness: .4, side: THREE.DoubleSide, clearcoat: .4, clearcoatRoughness: .3 }), { uniforms: U, key: 'web', vHead: 'varying vec3 vL;', v: { begin_vertex: '@@ vL = position;' }, fHead: GLSL.noise + 'varying vec3 vL; uniform vec3 uLightDir, uLightCol;', f: { color_fragment: 'diffuseColor.rgb *= .78+.35*fb3(vL*110.);', opaque_fragment: '{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz); outgoingLight += diffuseColor.rgb*vec3(1.,.5,.2)*uLightCol*max(0.,dot(-normal,Lv))*.14; } @@' } });
  const legs = [-1, 1].map(s => {
    const TB = new Builder(), rad = u => M.lerp(.082, .030, pow(M.smooth(0, .72, u), .8)) * (1 - .35 * M.smooth(.72, 1, u)), sf = (u, a) => new V3(cos(a) * rad(u) * .88, u * TIB, sin(a) * rad(u) * 1.12);
    const tg = new THREE.Group(); TB.add(new THREE.LatheGeometry(Array.from({ length: 20 }, (_, i) => new THREE.Vector2(rad(i / 19) * .86, i / 19 * TIB)), 20), new THREE.Matrix4().makeScale(.88, 1, 1.12), [.84, .81, .76]);
    for (let u = .02; u < .80;) { const L = M.lerp(.075, .036, u), W = L * .5, n = Math.round(TAU * rad(u) / (W * .62)); for (let i = 0; i < n; i++) { const a = (i + rnd()) / n * TAU, o = sf(u, a), D = sf(u + .03, a).sub(sf(u - .0, a)).normalize(), S0 = new V3(-sin(a), 0, cos(a)), N = D.clone().cross(S0).normalize(); if (N.dot(new V3(cos(a), 0, sin(a))) < 0) N.negate(); const S = new V3().crossVectors(N, D); feather(TB, o, D, S, N, L * (.85 + rnd() * .4), W, wh(rnd()), { lift: .14, skin: false }); } u += L * .36 / TIB; }
    function wh(r) { const k = .93 + r * .1; return [.90 * k, .87 * k, .82 * k]; }
    tg.add(new THREE.Mesh(TB.build(), legPlume())); const jt = new THREE.Mesh(new THREE.SphereGeometry(.0195, 16, 12), skinO); jt.position.y = TIB; tg.add(jt, rod([0, TIB * .7, 0], [0, TIB, 0], .020, .0145, skinO, 14)); root.add(tg);
    const ta = new THREE.Group(); ta.add(rod([0, 0, 0], [0, TAR * .5, 0], .0155, .0115, skinO, 14), rod([0, TAR * .5, 0], [0, TAR, 0], .0115, .0145, skinO, 14)); root.add(ta);
    const ft = new THREE.Group(); { // 四趾全蹼：鹈形目特征，后趾也被蹼连住
      const toe = [[-.052 * s, -.052, -.004], [-.040 * s, -.014, .082], [.004 * s, -.012, .112], [.048 * s, -.014, .088]].map((p, i) => i ? [[0, .004, 0], [p[0] * .45, .006, p[2] * .5], p] : [[0, .002, 0], [-.030 * s, -.004, .006], [-.046 * s, -.012, .012]]);
      toe.forEach(p => { ft.add(tube(p, .0062, skinO, 14, 8)); const e = p[2], c = new THREE.Mesh(new THREE.ConeGeometry(.0042, .016, 8), new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: .4 })); c.position.set(e[0] * 1.07, e[1] - .003, e[2] * 1.06); c.rotation.x = PI / 2 + .35; ft.add(c); });
      const c = toe.map(p => new THREE.CatmullRomCurve3(p.map(q => new V3(...q)))); for (let k = 0; k < 3; k++) ft.add(new THREE.Mesh(surface(12, 10, (u, v) => { const q = u * (1 - .24 * sin(v * PI)) * .97, a = c[k].getPoint(q), b = c[k + 1].getPoint(q); return { p: [M.lerp(a.x, b.x, v), M.lerp(a.y, b.y, v) - .003 * sin(v * PI), M.lerp(a.z, b.z, v)] }; }).build(), webM));
    } root.add(ft); return { s, tg, ta, ft };
  });
  function legPlume() { return lp ||= patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .78 }), { uniforms: U, key: 'legp', vHead: 'varying vec2 vQ;', v: { begin_vertex: '@@ vQ = uv;' }, fHead: barb + 'uniform vec3 uLightDir, uLightCol;', f: { color_fragment: '@@ ' + barbC, opaque_fragment: downy('1.') } }); }

  /* ---- 5. 红围巾：颈圈 + Verlet 布料 ---- */
  const knit = patch(new THREE.MeshStandardMaterial({ color: 0xc4281c, roughness: .92, side: THREE.DoubleSide }), { uniforms: U, key: 'knit', vHead: 'varying vec2 vQ;', v: { begin_vertex: '@@ vQ = uv;' }, fHead: 'varying vec2 vQ; uniform vec3 uLightDir, uLightCol;', f: { color_fragment: '{ vec2 q = vQ*vec2(26.,150.); q.y += abs(fract(q.x)-.5)*1.3; float k = .5+.5*sin(q.y*6.2832), fw = fwidth(q.y); k = mix(k,.6,smoothstep(.25,.7,fw)); float st = step(.80,vQ.y)*step(fract((vQ.y-.80)*14.),.5); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.93,.86,.72), st)*(.55+.55*k)*(.8+.2*smoothstep(.0,.14,abs(fract(q.x)-.5))); }', opaque_fragment: '{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz); outgoingLight += diffuseColor.rgb*uLightCol*max(0.,dot(-normal,Lv))*.10; } @@' } });
  const wrap = at(2, new THREE.Group()); for (const [t0, r, k, ph] of [[8.05, .027, 1.24, 0], [8.42, .025, 1.30, 2.2]]) { const p = []; for (let i = 0; i < 36; i++) { const a = i / 36 * TAU, q = surf(t0 + .22 * sin(a * 1 + ph), a), c = [0, col(1, t0), col(0, t0)]; p.push(q.map((v, j) => c[j] + (v - c[j]) * (k + .05 * sin(a * 3 + ph)))); } const cv = new THREE.CatmullRomCurve3(p.map(q => new V3(...q)), true), P0 = Array.from({ length: 121 }, (_, i) => cv.getPointAt((i % 120) / 120)), cc = new V3(0, col(1, t0), col(0, t0)), ax = new V3(0, col(1, t0 + .3) - col(1, t0 - .3), col(0, t0 + .3) - col(0, t0 - .3)).normalize(); const g = surface(120, 26, (u, v) => { const i = Math.round(u * 120), c = P0[i], ou = c.clone().sub(cc); ou.addScaledVector(ax, -ou.dot(ax)).normalize(); const a = v * TAU, w = u * TAU, fold = 1 + .20 * sin(a * 3 + w * 2 + ph) + .13 * sin(a * 5 - w * 3 + ph * 2) + .08 * sin(w * 7 + a * 2), h = .040 * fold * (1 + .18 * sin(w * 2 + ph)), d = r * .82 * fold; return { p: [0, 1, 2].map(k => { const q = [c.x, c.y, c.z][k], o = [ou.x, ou.y, ou.z][k], x = [ax.x, ax.y, ax.z][k]; return q + o * cos(a) * d + x * sin(a) * h; }) }; }, { e: 1 / 120 }).build(); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 1.6, uv.getX(i) * .78); wrap.add(new THREE.Mesh(g, knit)); }
  const kn = new THREE.Mesh(new THREE.SphereGeometry(.036, 16, 12), knit); kn.position.set(-.045, 1.335, .098); kn.scale.set(1, 1.1, .8); wrap.add(kn); const knot = new THREE.Object3D(); knot.position.set(-.045, 1.335, .075); wrap.add(knot);
  const cloths = [[25, 5, .034, .135, .0], [17, 5, .034, .120, .6]].map(([n, m, d, w, ph]) => {
    const g = new THREE.PlaneGeometry(1, 1, m - 1, n - 1), N = n * m, p = new Float32Array(N * 3), q = new Float32Array(N * 3); for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const o = (i * m + j) * 3; p[o] = -.045 + (j / (m - 1) - .5) * w; p[o + 1] = 1.335 - i * d * .2; p[o + 2] = .07 - i * d; g.attributes.uv.setXY(i * m + j, j / (m - 1), i / (n - 1)); } q.set(p);
    g.setAttribute('position', new THREE.BufferAttribute(p, 3).setUsage(THREE.DynamicDrawUsage)); const mesh = new THREE.Mesh(g, knit); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; root.add(mesh); return { n, m, d, w, ph, p, q, g };
  });
  const colS = [[2.6, .10], [3.6, .15], [4.6, .19], [5.6, .185], [6.4, .15], [7.2, .12]].map(([t, r]) => [0, col(1, t), col(0, t), r + .012]);
  let acc = 0; const kp = new V3(), kx = new V3();
  const stepCloth = (dt, speed, time, out) => {
    knot.updateWorldMatrix(true, false); root.worldToLocal(knot.getWorldPosition(kp)); acc = min(acc + dt, .05); const h = 1 / 100;
    while (acc >= h) {
      acc -= h; time += h;
      for (const c of cloths) {
        const { n, m, d, w, p, q, ph } = c, wd = w / (m - 1);
        for (let i = 1; i < n; i++) for (let j = 0; j < m; j++) {
          const o = (i * m + j) * 3, f = i / n, x = p[o], y = p[o + 1], z = p[o + 2], vx = (x - q[o]) / h, vy = (y - q[o + 1]) / h, vz = (z - q[o + 2]) / h, k = 3.4 + 1.2 * f, a = time * 11 + z * 13 + ph * 5;
          const ax = (sin(a) * 1.9 + sin(a * .47 + y * 9 + ph) * 1.5) * (.35 + speed * .20) + out - vx, ay = (cos(a * .83 + x * 14) * 1.7 + sin(a * .39 + ph) * .8 + .62) * (.2 + speed * .17) - vy, az = -(speed * .66 + .3) + sin(a * .61) * 1.3 - vz;
          q[o] = x; q[o + 1] = y; q[o + 2] = z; p[o] = x + (x - (x - vx * h)) * .995 + ax * k * h * h; p[o + 1] = y + vy * h * .995 + (ay * k - 9.8 * .86) * h * h; p[o + 2] = z + vz * h * .995 + az * k * h * h;
        }
        for (let j = 0; j < m; j++) { const o = j * 3; p[o] = q[o] = kp.x + (j / (m - 1) - .5) * w * .35; p[o + 1] = q[o + 1] = kp.y + (j / (m - 1) - .5) * w * .75 - ph * .03; p[o + 2] = q[o + 2] = kp.z; }
        const link = (a, b, L, pa) => { const dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], l = hypot(dx, dy, dz) + 1e-9, e = (l - L) / l, ka = pa ? 0 : .5, kb = pa ? 1 : .5; p[a] += dx * e * ka; p[a + 1] += dy * e * ka; p[a + 2] += dz * e * ka; p[b] -= dx * e * kb; p[b + 1] -= dy * e * kb; p[b + 2] -= dz * e * kb; };
        for (let it = 0; it < 5; it++) {
          for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const o = (i * m + j) * 3; if (j < m - 1 && i) link(o, o + 3, wd * (i < 3 ? .8 : 1), false); if (i < n - 1) link(o, o + m * 3, d, i === 0); if (i < n - 1 && j < m - 1 && i) { link(o, o + m * 3 + 3, hypot(d, wd), false); } if (i < n - 2) link(o, o + m * 6, d * 1.96, i === 0); }
          for (let i = 1; i < n; i++) for (let j = 0; j < m; j++) { const o = (i * m + j) * 3; for (const [cx, cy, cz, r] of colS) { const dx = p[o] - cx, dy = p[o + 1] - cy, dz = p[o + 2] - cz, l2 = dx * dx + dy * dy + dz * dz; if (l2 < r * r) { const k = r / sqrt(l2 + 1e-9); p[o] = cx + dx * k; p[o + 1] = cy + dy * k; p[o + 2] = cz + dz * k; } } }
        }
      }
    }
    for (const c of cloths) { c.g.attributes.position.needsUpdate = true; c.g.computeVertexNormals(); }
  };
  App.shadow(head); App.shadow(wrap); for (const l of legs) App.shadow(l.tg), App.shadow(l.ta), App.shadow(l.ft);

  /* ---- 6. 每帧姿态 ---- */
  const S0 = new V3(.150, 1.150, .045), HIP = new V3(.088, .905, -.115), t1 = new V3(), t2 = new V3(), t3 = new V3(), t4 = new V3(), X = new V3(), Yv = new V3(), Z = new V3(), mt = new THREE.Matrix4(), g1 = new V3(), UPY = new V3(0, 1, 0);
  const ik = (a, c, l1, l2, pole, out) => { const d = t1.copy(c).sub(a), L = M.clamp(d.length(), abs(l1 - l2) + .01, (l1 + l2) * .999); d.normalize(); const x = (L * L + l1 * l1 - l2 * l2) / (2 * L), h = sqrt(max(0, l1 * l1 - x * x)); t2.copy(pole).addScaledVector(d, -pole.dot(d)).normalize(); return out.copy(a).addScaledVector(d, x).addScaledVector(t2, h); };
  const place = (g, a, b, ref) => { Yv.copy(b).sub(a).normalize(); X.copy(ref).addScaledVector(Yv, -ref.dot(Yv)).normalize(); Z.crossVectors(X, Yv); g.position.copy(a); g.quaternion.setFromRotationMatrix(mt.makeBasis(X, Yv, Z)); };
  const st = { open: 0, blink: 0, nextBlink: 2, jaw: 0, sag: new V3(), sagV: new V3(), full: 0, sw: -1, yaw: 0, pitch: 0, lookT: 0, ly: 0, lp: 0, roll: 0, ruf: 0, flap: 0, py: 0, vy: 0, reach: 0 };
  const seg = (a, b, r, m) => { t1.copy(b).sub(a); const L = t1.length(); m.position.copy(a); m.quaternion.setFromUnitVectors(UPY, t1.normalize()); m.scale.set(1, L / r, 1); };
  const dirH = new V3(), dirO = new V3(), nH = new V3(), nO = new V3(), dir = new V3(), nor = new V3(), bas = new V3(), trail = new V3(), arm = new V3(), hand = new V3();

  function wings(time, speed) {
    const o = M.smooth(0, 1, st.open), fl = sin(st.flap) * .62 * o; let id = 0;
    for (const A of arms) {
      const s = A.s; bones[0].updateMatrix(); A.S.set(S0.x * s, S0.y, S0.z).sub(rest[0]).applyMatrix4(bones[0].matrix); root.worldToLocal(bike.grips[s].getWorldPosition(g1));
      const el = (e, sw) => t3.set(s * cos(e) * cos(sw), sin(e), sin(sw)).normalize();
      ik(A.S, g1, .235, .275, t4.set(s * .85, -.05, -.62), A.E); A.W.copy(g1); A.T.copy(g1).add(t4.set(-s * .012, .004, .055));
      const e1 = .30 + fl * .8, E = A.S.clone().addScaledVector(el(e1, -.12), .235), W = E.clone().addScaledVector(el(.10 + fl * 1.05 - .25 * cos(st.flap) * o, .22), .30), T = W.clone().addScaledVector(el(-.02 + fl * 1.2 - .45 * cos(st.flap) * o, -.16), .20); A.E.lerp(E, o); A.W.lerp(W, o); A.T.lerp(T, o);
      seg(A.S, A.E, .235, A.g[0]); seg(A.E, A.W, .275, A.g[1]); seg(A.W, A.T, .10, A.g[2]);
      for (const f of specs) {
        const a = f.seg === 'H' ? A.W : f.seg === 'F' ? A.E : A.S, b = f.seg === 'H' ? A.T : f.seg === 'F' ? A.W : A.E; arm.copy(b).sub(a).normalize(); hand.copy(A.T).sub(A.W).normalize(); bas.lerpVectors(a, b, f.f * (f.seg === 'H' ? 1 : .97));
        // 展开：后缘朝后，初级飞羽向翼尖扇形散开
        trail.set(0, -.10 + .12 * fl, -1).normalize(); dirO.copy(trail); if (f.seg === 'H') dirO.lerp(hand, pow(f.f, 1.15) * (f.prim ? .93 : .7)).normalize(); else if (f.seg === 'U') dirO.addScaledVector(arm, -.12 * (1 - f.f)); nO.crossVectors(arm, trail).multiplyScalar(s).normalize();
        // 握把：袖子一样垂在身侧，末端 5 根飞羽绕住把套当“手指”
        let lenK = 1, bend0 = .25, lh = .74; dirH.set(s * (.16 + .12 * f.f), -.66 + (f.seg === 'F' ? .22 * f.f : 0), -.74); nH.set(s * .80, .56, -.05);
        if (f.seg === 'H') { if (f.finger >= 0) { bas.lerpVectors(g1, bas, o).add(t4.set(s * .018, .008, (f.finger - 2) * .021).multiplyScalar(1 - o)); dirH.set(-s, .18, (f.finger - 2) * .06); nH.set(s * .15, 1, 0); lh = .26; bend0 = 2.5; } else { dirH.set(s * .30, -.42 + f.f * .2, -.86); lh = f.prim ? .56 : .8; if (f.cov && f.f > .5) lh = .45; } }
        else if (f.seg === 'U') { dirH.set(s * .12, -.55, -.83); nH.set(s * .86, .5, .1); }
        dirH.normalize(); dir.lerpVectors(dirH, dirO, o); const wob = sin(time * 15 + f.i * 1.7 + f.lay * 2 + s) * (.010 + .004 * speed) * (1 - f.lay * .22); dir.x += wob * s * .8; dir.y += wob; dir.normalize(); nor.lerpVectors(nH, nO, o); nor.addScaledVector(dir, -nor.dot(dir)).normalize(); X.crossVectors(nor, dir);
        lenK = M.lerp(lh, 1, o) * f.len * (.96 + f.r * .08); const w = f.wid * M.lerp(f.finger >= 0 ? .42 : .92, f.prim ? .95 : 1.12, o), r = f.seg === 'U' ? .040 : f.seg === 'F' ? .026 : .010, up = f.lay >= 3 ? (f.lay === 4 ? r * 1.05 : r * .95) : r * (.25 + f.lay * .26); bas.addScaledVector(nor, up + (f.i % 2) * .0012).addScaledVector(dir, f.lay === 4 ? -.030 : f.lay === 3 ? -.012 : 0);
        mt.makeBasis(X.multiplyScalar(w), t4.copy(nor).multiplyScalar(lenK), t2.copy(dir).multiplyScalar(lenK)); mt.setPosition(bas); wing.setMatrixAt(id, mt); bend.array[id] = M.lerp(bend0, .30 - cos(st.flap) * .55 * o * (f.prim ? 1 : .5), o); id++;
      }
    }
    wing.instanceMatrix.needsUpdate = true; bend.needsUpdate = true;
  }

  const api = {
    root, head, bones, catchPt, st, feathers: nF + NW, beak,
    squawk() { st.jawKick = .5; st.ruf = 1; }, swallow() { st.sw = 0; st.full = 1; },
    // s: { speed, lean, steer, bob, air(0..1 展翅), flapRate, lookYaw, lookPitch, reach, open(张嘴) , acc }
    update(dt, time, s) {
      const ca = bike.crankAngle, ped = s.pedal;
      st.open = M.damp(st.open, s.air, s.air > st.open ? 9 : 5, dt); st.flap += dt * s.flapRate; st.reach = M.damp(st.reach, s.reach || 0, 7, dt);
      // 躯干随踏频左右摇，身体微微前后送
      const roll = sin(ca) * .050 * ped, yaw = sin(ca + .6) * .035 * ped; bones[0].rotation.set(sin(ca * 2) * .012 * ped + .10 * st.reach - .10 * st.open + s.speed * .004, yaw, roll); bones[0].position.set(sin(ca) * .010 * ped, rest[0].y + cos(ca * 2) * .005 * ped + s.bob * .4, rest[0].z);
      // 视线：随机张望 + 外部指定，稳头补偿掉车身的倾斜和摇晃
      st.lookT -= dt; if (st.lookT < 0) { st.lookT = 1.2 + rnd() * 3.2; const w = rnd(); st.ly = w < .45 ? 0 : (rnd() - .5) * 1.5; st.lp = (rnd() - .4) * .28; }
      const ty = s.lookYaw ?? (st.ly * .85 - s.steer * .9), tp = s.lookPitch ?? st.lp; st.yaw = M.damp(st.yaw, ty, 5, dt); st.pitch = M.damp(st.pitch, tp, 5, dt);
      const back = -(roll + s.lean * .85) / 7, by = -yaw / 7, aero = M.smooth(4, 11, s.speed), nod = sin(ca * 2 + .8) * .018 * ped, R = st.reach;
      const px = [0, .10 * aero + .16 * R, .10 * aero + .20 * R, .05 * aero + .12 * R, -.03 * aero - .02 * R, -.06 * aero - .12 * R, -.06 * aero - .16 * R, -.08 * aero - .10 * R];
      for (let i = 1; i < 8; i++) { const w = [0, .05, .08, .12, .15, .18, .20, .22][i]; bones[i].rotation.set(px[i] + nod * (i < 4 ? 1 : -1) + st.pitch * (i > 4 ? .33 : 0) + sin(time * 1.1 + i * .5) * .006, st.yaw * w + by, back + (i > 5 ? st.yaw * .06 : 0)); }
      // 眨眼
      st.nextBlink -= dt; if (st.nextBlink < 0) { st.blink = 1; st.nextBlink = 1.4 + rnd() * 4; } st.blink = max(0, st.blink - dt * 5.5); const bl = sin(st.blink * PI), sq = .10 * aero + (s.open > .3 ? -.08 : 0);
      for (const e of eyes) e.lids.forEach((l, k) => { const a = k ? M.lerp(-2.62 + sq, -1.05, bl) : M.lerp(2.50 - sq * 2, 1.05, bl); l.rotation.z = e.s > 0 ? a - PI / 2 : PI / 2 - a; });
      // 张嘴、喉囊弹簧
      st.jawKick = max(0, (st.jawKick || 0) - dt * 1.4); const jt = max(s.open || 0, st.jawKick > 0 ? .55 * (.6 + .4 * sin(time * 34)) : 0, .02 + .015 * sin(time * 2.1)); st.jaw = M.damp(st.jaw, jt, 16, dt); jaw.rotation.x = st.jaw * .62; beak.rotation.x = .33 - st.jaw * .16 - .05 * R;
      const k = 190, c = 9, tx = -s.lean * .05 - roll * .10, tY = -s.acc * .0035, tz = -.010 - s.speed * .0028; const F = (p, q, tg) => { st.sagV[p] += ((tg - st.sag[p]) * k - st.sagV[p] * c) * min(dt, .02); st.sag[p] += st.sagV[p] * min(dt, .02); }; F('x', 0, tx + sin(time * 5.3) * .003); F('y', 0, tY + s.bob * -1.2 + cos(ca * 2) * .004 * ped); F('z', 0, tz + sin(time * 7.1) * .002 * s.speed * .3); st.sag.clampScalar(-.05, .05); uPouch.uSag.value.copy(st.sag);
      if (st.sw >= 0) { st.sw += dt; st.full = M.smooth(1.25, .75, st.sw); const q = M.smooth(.8, 2.6, st.sw); uP.uBulge.value.set(.034 * M.smooth(.8, 1.05, st.sw) * M.smooth(2.6, 2.1, st.sw), M.lerp(14.4, 6.0, q), .75); if (st.sw > 2.7) st.sw = -1; } uPouch.uFull.value = M.damp(uPouch.uFull.value, st.full * (st.sw >= 0 ? 1 : 0), 14, dt);
      uP.uBreath.value = .0035 * sin(time * 2.4); st.ruf = M.damp(st.ruf, 0, 3, dt); uP.uRuf.value = st.ruf + st.open * .15;
      // 腿
      bones[0].updateMatrix(); for (const l of legs) {
        const h = new V3(HIP.x * l.s, HIP.y, HIP.z).sub(rest[0]).applyMatrix4(bones[0].matrix), p = bike.pedal(l.s, new V3()), a = ca + (l.s > 0 ? 0 : PI), tilt = .10 + sin(a + .5) * .30; const foot = p.clone().add(new V3(0, .024 + sin(tilt) * .035, -.036)), kn = ik(h, foot, TIB, TAR, t3.set(l.s * .16, .12, -1), new V3()); place(l.tg, h, kn, X.set(1, 0, 0).clone()); place(l.ta, kn, foot, new V3(1, 0, 0)); l.ft.position.copy(foot); l.ft.rotation.set(tilt, l.s * .10, 0);
      }
      wings(time, s.speed); stepCloth(dt, s.speed, time, -s.lean * 2.2);
    }
  };
  return api;
};
