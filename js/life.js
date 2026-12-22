'use strict';
/* 路上的热闹：海鸥群（Boids）、跃出海面的海豚、帆船、可以叼住的飞鱼、水花、飘羽、花粉与萤火虫。 */
App.createLife = (renderer, scene, island, bike) => {
  const { M, U, surface, Builder, patch, GLSL, lin } = App, { sin, cos, PI, pow, max, min, hypot, atan2, sqrt } = Math, V3 = THREE.Vector3, TAU = PI * 2, rnd = M.rng(555);

  /* ---- 海鸥：CPU 上跑群体规则，GPU 上扇翅膀 ---- */
  const GN = 34, gb = surface(16, 10, (u, v) => { const a = v * TAU, w = pow(sin(PI * M.clamp(.03 + u * .95)), .8) * .062 + .003, c = u > .93 ? [.95, .55, .1] : u < .08 ? [.8, .8, .8] : [.92, .92, .90]; return { p: [cos(a) * w * (u < .15 ? 1.8 : 1), sin(a) * w * (u < .15 ? .3 : 1), (u - .5) * .52], c }; });
  for (let i = 0; i < gb.count; i++) gb.ext('aF', 1, 0);
  for (const s of [-1, 1]) { const b = gb.count, K = 8; for (let i = 0; i <= K; i++) { const u = i / K, x = s * (.03 + u * .60), sw = .10 * sin(u * PI) - u * u * .20, ch = .15 * (1 - pow(u, 2.2)) + .01, cl = u > .82 ? [.05, .05, .06] : [.60, .64, .68]; for (const q of [0, 1]) { gb.vert(x, .02, .06 + sw - q * ch, 0, 1, 0, ...(q && u < .82 ? [.86, .87, .88] : cl)); gb.ext('aF', 1, u); } } for (let i = 0; i < K; i++) { const a = b + i * 2; s > 0 ? gb.quad(a, a + 2, a + 3, a + 1) : gb.quad(a, a + 1, a + 3, a + 2); } }
  const gg = gb.build(), gp = new THREE.InstancedBufferAttribute(new Float32Array(GN * 2), 2); gg.setAttribute('aP', gp);
  const gulls = new THREE.InstancedMesh(gg, patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .7 }), { uniforms: U, key: 'gull', vHead: 'attribute float aF; attribute vec2 aP;', v: { begin_vertex: '@@ { float a = (sin(aP.x)*.62*aP.y + .16)*(1.-.35*aF), b = sin(aP.x-1.1)*.55*aP.y*aF; float x = transformed.x; transformed.y += abs(x)*sin(a) + abs(x)*aF*sin(b)*.8; transformed.x = x*cos(a*.8+b*.4); transformed.z -= aF*aF*.05*(1.-aP.y); }' } }), GN);
  gulls.frustumCulled = false; gulls.castShadow = true; scene.add(gulls); const boids = Array.from({ length: GN }, () => ({ p: new V3((rnd() - .5) * 30, rnd() * 6, (rnd() - .5) * 30), v: new V3(rnd() - .5, 0, rnd() - .5).multiplyScalar(8), f: rnd() * 6, fl: 1, fs: 9 + rnd() * 3, bank: 0 })), ctr = new V3(), home = new V3(), a = new V3(), d = new V3(), mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new V3(1, 1, 1); let placed = false;
  const stepGulls = (dt, t, rider, q0) => {
    const R = 27 + 9 * sin(t * .11); home.set(rider.x + q0.nx * R + q0.tx * (14 + 12 * sin(t * .17)), rider.y + 9.5 + 3.5 * sin(t * .23), rider.z + q0.nz * R + q0.tz * (14 + 12 * sin(t * .17)));
    if (!placed || ctr.distanceTo(home) > 220) { boids.forEach(b => b.p.set(home.x + (rnd() - .5) * 26, home.y + rnd() * 6, home.z + (rnd() - .5) * 26)); placed = true; }
    ctr.set(0, 0, 0); for (const b of boids) ctr.addScaledVector(b.p, 1 / GN);
    boids.forEach((b, i) => {
      a.copy(home).sub(b.p); const L = a.length(); a.multiplyScalar(L > 8 ? .85 : .1); d.set(-(b.p.z - home.z), 0, b.p.x - home.x).multiplyScalar(.13); a.add(d); a.x += sin(t * .9 + i * 2.3) * 4; a.z += cos(t * .8 + i * 1.7) * 4; a.y += sin(t * .7 + i) * 2.4;
      let n = 0; for (const c of boids) if (c !== b) { d.copy(b.p).sub(c.p); const l = d.lengthSq(); if (l < 14) a.addScaledVector(d, 7 / (l + .3)); else if (l < 90) { a.x += (c.v.x - b.v.x) * .05; a.y += (c.v.y - b.v.y) * .05; a.z += (c.v.z - b.v.z) * .05; if (++n > 7) break; } }
      if (b.p.y < 4) a.y += (4 - b.p.y) * 6; a.clampLength(0, 16); b.v.addScaledVector(a, dt); const sp = b.v.length(); b.v.multiplyScalar(M.clamp(sp, 6, 13.5) / sp); b.p.addScaledVector(b.v, dt);
      const turn = (a.x * b.v.z - a.z * b.v.x) / (sp * 9); b.bank = M.damp(b.bank, M.clamp(turn * .7, -.95, .95), 3, dt); b.fl = M.damp(b.fl, b.v.y > -.3 && sin(t * .5 + i * 1.9) > -.35 ? 1 : .07, 2.5, dt); b.f += dt * b.fs * (.5 + b.fl * .6); gp.setXY(i, b.f, b.fl);
      e.set(-atan2(b.v.y, hypot(b.v.x, b.v.z)), atan2(b.v.x, b.v.z), -b.bank, 'YXZ'); q.setFromEuler(e); gulls.setMatrixAt(i, mt.compose(b.p, q, one));
    }); gulls.instanceMatrix.needsUpdate = true; gp.needsUpdate = true;
  };

  /* ---- 海豚 ---- */
  const db = surface(40, 18, (u, v) => { const an = v * TAU, w = u < .1 ? M.lerp(.012, .05, u / .1) : .185 * pow(sin(PI * M.clamp(.06 + (u - .1) * .98)), .85) + .012, s = sin(an), k = M.smooth(-.55, .05, s); return { p: [cos(an) * w * .82, s * w, 1.05 - u * 2.1], c: [M.lerp(.62, .10, k), M.lerp(.66, .15, k), M.lerp(.70, .21, k)] }; }, { flip: true });
  const tri = (pts, c) => { const id = pts.map(p => db.vert(...p, ...(Math.abs(pts[0][1] - pts[1][1]) < .03 ? [0, 1, 0] : [1, 0, 0]), ...c)); for (let i = 1; i < id.length - 1; i++) db.tri(id[0], id[i], id[i + 1]); }, dc = [.08, .12, .17]; tri([[0, .17, .12], [0, .38, -.16], [0, .33, -.2], [0, .15, -.22]], dc); for (const s of [-1, 1]) { tri([[0, 0, -.95], [s * .30, .01, -1.17], [s * .26, .01, -1.22], [0, 0, -1.08]], dc); tri([[s * .12, -.08, .42], [s * .38, -.10, .16], [s * .34, -.1, .10], [s * .13, -.08, .22]], dc); }
  const dolG = db.build(), dolM = patch(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .16, clearcoat: 1, clearcoatRoughness: .05, side: THREE.DoubleSide }), { uniforms: U, key: 'dol', vHead: 'uniform float uArc;', v: { begin_vertex: '@@ transformed.y -= transformed.z*transformed.z*uArc;' } });
  const dolphins = [0, 1, 2].map(i => { const m = dolM.clone(); const uArc = { value: 0 }; patch(m, { uniforms: { uArc }, key: 'dol', vHead: 'uniform float uArc;', v: { begin_vertex: '@@ transformed.y -= transformed.z*transformed.z*uArc;' } }); const o = new THREE.Mesh(dolG, m); o.visible = false; o.castShadow = true; scene.add(o); return { o, uArc, ph: i * .19, off: i * 2.4, wet: false }; }); let dolT = 5, dolS = 0, dolD = 0;

  /* ---- 帆船 ---- */
  const boats = []; { const hull = surface(30, 14, (u, v) => { const an = PI + v * PI, w = .85 * pow(sin(PI * M.clamp(.10 + u * .87)), .7), z = (u - .5) * 6; return { p: [cos(an) * w, sin(an) * .75 * (1 - .4 * pow(Math.abs(u - .5) * 2, 3)) + .35 + .35 * pow(u, 3), z], c: v > .12 && v < .88 ? [.86, .84, .78] : [.10, .30, .36] }; });
    hull.add(new THREE.CylinderGeometry(.035, .05, 7.5, 8), new THREE.Matrix4().makeTranslation(0, 4, .4), [.6, .45, .3]); hull.add(new THREE.BoxGeometry(1.2, .06, 4.4), new THREE.Matrix4().makeTranslation(0, .32, 0), [.52, .36, .22]); const hg = hull.build(), hm = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .5 });
    const sail = (A, C, D, bl) => surface(10, 10, (u, v) => { const x = [0, 1, 2].map(k => M.lerp(M.lerp(A[k], C[k], u), M.lerp(A[k], D[k], u), v)); x[0] += bl * sin(PI * v) * u * sin(PI * min(1, u * .9)); return { p: x }; }).build(), s1 = sail([0, 7.5, .3], [0, 1.1, .3], [0, 1.0, -2.6], .55), s2 = sail([0, 6.8, .45], [0, .9, .6], [0, .8, 2.9], .4), cs = [0xf7f1e3, 0xd9482b, 0xf0b13a, 0xf7f1e3, 0x2a8c8c];
    for (let i = 0; i < 9; i++) { const g = new THREE.Group(), th = i / 9 * TAU + .3, r = island.R(th) + 75 + rnd() * 150, sm = patch(new THREE.MeshStandardMaterial({ color: cs[i % 5], side: THREE.DoubleSide, roughness: .85 }), { uniforms: U, key: 'sail', fHead: 'uniform vec3 uLightDir, uLightCol;', f: { opaque_fragment: '{ vec3 Lv = normalize((viewMatrix*vec4(uLightDir,0.)).xyz); outgoingLight += diffuseColor.rgb*uLightCol*max(0.,dot(-normal,Lv))*.16; } @@' } }); g.add(new THREE.Mesh(hg, hm), new THREE.Mesh(s1, sm), new THREE.Mesh(s2, sm)); const l = new THREE.Mesh(new THREE.SphereGeometry(.07, 8, 6), new THREE.MeshStandardMaterial({ emissive: 0xffc46b, emissiveIntensity: 0 })); l.position.set(0, 7.75, .4); g.add(l); g.scale.setScalar(1.25); scene.add(g); boats.push({ g, th, r, l, i }); }
  }

  /* ---- 水花粒子 ---- */
  const DN = 500, dg = new THREE.BufferGeometry(), dp = new Float32Array(DN * 3), ds = new Float32Array(DN), dv = new Float32Array(DN * 3), dl = new Float32Array(DN); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('aS', new THREE.BufferAttribute(ds, 1)); let di = 0;
  const pxu = { value: 900 }, drops = new THREE.Points(dg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...U, uPx: pxu }, vertexShader: 'attribute float aS; uniform float uPx; varying float vS; void main(){ vec4 m = viewMatrix*vec4(position,1.); vS = aS; gl_Position = aS > 0. ? projectionMatrix*m : vec4(2.,2.,2.,1.); gl_PointSize = clamp(aS*uPx/-m.z, 0., 40.); }', fragmentShader: `precision highp float;${GLSL.sky} varying float vS; uniform vec3 uLightCol; uniform float uNight; void main(){ vec2 p = gl_PointCoord*2.-1.; float r = dot(p,p); if(r > 1.) discard; float h = smoothstep(.5,.0,length(p-vec2(-.3,-.35))); vec3 c = skyLow(vec3(.2,.6,.3))*1.6 + uLightCol*(.10+.55*h) + vec3(.05,.4,.7)*uNight*.8; gl_FragColor = vec4(c, (.35+.5*h)*(1.-r*r)); }` })); drops.frustumCulled = false; drops.renderOrder = 8; scene.add(drops);
  const splash = (p, n, sp, up, vx = 0, vz = 0) => { for (let i = 0; i < n; i++) { const k = di = (di + 1) % DN, an = rnd() * TAU, r = sqrt(rnd()) * sp; dp[k * 3] = p.x + cos(an) * .06; dp[k * 3 + 1] = p.y; dp[k * 3 + 2] = p.z + sin(an) * .06; dv[k * 3] = cos(an) * r + vx; dv[k * 3 + 1] = up * (.35 + rnd() * .8); dv[k * 3 + 2] = sin(an) * r + vz; ds[k] = .012 + rnd() * .03 * (1 + up * .12); dl[k] = 1.3 + rnd(); } };

  /* ---- 飘落的羽毛 ---- */
  const FN = 46, fb = new Builder(); for (let i = 0; i <= 6; i++) { const v = i / 6, w = .5 * pow(v + .06, .35) * sqrt(max(0, 1 - pow(v, 3))); for (const u of [-1, 0, 1]) fb.vert(u * w * .34, -u * u * .06 + .22 * (v - .5) ** 2, v - .5, 0, 1, 0, .92, .90, .86); if (i < 6) for (let j = 0; j < 2; j++) { const k = i * 3 + j; fb.quad(k, k + 3, k + 4, k + 1); } }
  const fe = new THREE.InstancedMesh(fb.build(), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .8 }), FN); fe.frustumCulled = false; fe.castShadow = true; scene.add(fe); const fs = Array.from({ length: FN }, () => ({ p: new V3(), v: new V3(), r: new V3(), w: rnd() * 6, l: 0, s: .05 })); let fi = 0;
  const poof = (p, n, vx, vz) => { for (let i = 0; i < n; i++) { const f = fs[fi = (fi + 1) % FN]; f.p.copy(p).add(a.set(rnd() - .5, rnd() - .3, rnd() - .5).multiplyScalar(.5)); f.v.set(vx * .6 + (rnd() - .5) * 3, 1 + rnd() * 2, vz * .6 + (rnd() - .5) * 3); f.r.set(rnd() * 6, rnd() * 6, rnd() * 6); f.l = 5 + rnd() * 3; f.s = .045 + rnd() * .07; } };

  /* ---- 花粉 / 萤火虫：绕相机循环的 GPU 粒子 ---- */
  const AN = 700, ag = new THREE.BufferGeometry(), as = new Float32Array(AN * 4); for (let i = 0; i < AN * 4; i++) as[i] = rnd(); ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(AN * 3), 3)); ag.setAttribute('aR', new THREE.BufferAttribute(as, 4));
  const motes = new THREE.Points(ag, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...U, uPx: pxu }, vertexShader: 'attribute vec4 aR; uniform vec3 uCam; uniform float uTime, uPx, uNight; varying float vA, vN; void main(){ vec3 B = vec3(26.,7.,26.), d = aR.xyz*B + vec3(uTime*(.5+aR.w), sin(uTime*(.4+aR.w)+aR.x*40.)*.6, uTime*.25 + cos(uTime*.5+aR.y*30.)*.7)*mix(1.,.35,uNight); vec3 w = uCam + mod(d-uCam, B) - B*.5; vec4 m = viewMatrix*vec4(w,1.); float r = length(m.xyz); vN = uNight; float bl = pow(max(0.,sin(uTime*(.7+aR.w*1.2)+aR.z*50.)),4.); vA = smoothstep(13.,6.,r)*smoothstep(.4,1.6,r)*mix(1., bl*step(aR.w,.30), uNight); gl_Position = projectionMatrix*m; gl_PointSize = clamp(mix(.006+.008*aR.w,.05,uNight)*uPx/-m.z, 1., 34.); }', fragmentShader: 'precision highp float; varying float vA, vN; uniform vec3 uLightCol; void main(){ float r = length(gl_PointCoord*2.-1.); vec3 c = mix(uLightCol*.035, vec3(1.5,1.9,.35)*1.6, vN); gl_FragColor = vec4(c*vA*(exp(-r*r*mix(3.,7.,vN))-.02)*step(r,1.), 1.); }' })); motes.frustumCulled = false; motes.renderOrder = 9; scene.add(motes);

  /* ---- 飞鱼：抛物线由“骑手还有几秒到”反推，所以一定会在嘴边相遇 ---- */
  const fish = { m: new THREE.Mesh(bike.fishG, bike.fishM), on: false, s: 0, d: 0, y: 0, tau: 0, held: 0, next: 5 }; fish.m.visible = false; fish.m.castShadow = true; fish.m.scale.setScalar(.36); scene.add(fish.m); const q1 = {}, last = new V3();
  const spawnFish = (s, lane, high) => { Object.assign(fish, { on: true, s, d: lane, y: high ? 2.55 : 1.62, high, tau: 0, held: 0 }); fish.m.visible = true; fish.m.scale.setScalar(.36); island.at(s, q1); last.set(q1.x + q1.nx * 9, q1.y - 2, q1.z + q1.nz * 9); };

  return {
    gulls, fish, spawnFish, splash, poof, pxu, dolphins,
    /* ctx: { t, s, speed, rider(V3), frame(at 结果), catchW(嘴的世界坐标), reach, lane, onCatch, onMiss } */
    update(dt, c) {
      const t = c.t, F = c.frame; stepGulls(dt, t, c.rider, F);
      dolT -= dt; if (dolT < 0) { dolT = 17 + rnd() * 9; dolS = c.s + 16 + c.speed * 1.5; island.at(dolS, q1); dolD = island.shore(q1.th) + 17 + rnd() * 8; dolphins.forEach(o => { o.k = -o.ph * 4; o.go = true; o.wet = false; o.last = null; }); }
      for (const o of dolphins) {
        if (!o.go) { o.o.visible = false; continue; } o.k += dt * .62; const n = Math.floor(o.k), k = o.k - n; if (o.k > 3) { o.go = false; continue; } if (o.k < 0) continue; island.at(dolS + o.k * 6.2 + o.off, q1); const D = dolD + o.off * .9, y = -.55 + 2.3 * 4 * k * (1 - k) - .5, vy = 2.3 * 4 * (1 - 2 * k) * .62, vs = 3.85; o.o.visible = true; o.o.position.set(q1.x + q1.nx * D, y, q1.z + q1.nz * D); o.o.rotation.set(-atan2(vy, vs), atan2(q1.tx, q1.tz), 0, 'YXZ'); o.uArc.value = .16;
        const wet = y > -.1; if (wet !== o.wet) { o.wet = wet; splash(a.set(o.o.position.x, .15, o.o.position.z), 46, 1.7, 4.2, q1.tx * 2, q1.tz * 2); c.onSplash?.(o.o.position); }
      }
      for (const b of boats) { b.th += dt * .0016 * (b.i % 2 ? 1 : -1); const x = cos(b.th) * b.r, z = sin(b.th) * b.r; b.g.position.set(x, .05 + sin(t * .8 + b.i) * .22, z); b.g.rotation.set(sin(t * .7 + b.i * 2) * .05, -b.th + (b.i % 2 ? 0 : PI), .14 + sin(t * .55 + b.i) * .06); b.l.material.emissiveIntensity = 18 * U.uNight.value; }
      // 飞鱼
      if (fish.on) {
        const v = max(1.1, c.speed), rem = M.wrapDiff(fish.s, c.s, island.LEN) - c.reach, m = fish.m;
        if (fish.held > 0) { fish.held -= dt; m.position.lerp(c.catchW, 1 - Math.exp(-dt * 30)); m.scale.setScalar(.36 * M.clamp(fish.held / .22)); if (fish.held <= 0) { fish.on = false; m.visible = false; fish.next = 9 + rnd() * 7; } }
        else {
          fish.tau = 1 - rem / v / 1.75; const T = fish.tau; island.at(fish.s, q1); const D = fish.d + (1 - T) * 9.5; m.position.set(q1.x + q1.nx * D, q1.y + fish.y - 3.3 * (T - 1) ** 2, q1.z + q1.nz * D); d.copy(m.position).sub(last); if (d.lengthSq() > 1e-7) { m.rotation.set(-atan2(d.y, hypot(d.x, d.z)) + sin(t * 26) * .1, atan2(d.x, d.z) + sin(t * 26) * .28, sin(t * 13) * .3, 'YXZ'); } last.copy(m.position); if (rnd() < dt * 40 && T > -.1 && T < 1.4) splash(m.position, 1, .4, .3); m.visible = T > -.35;
          if (Math.abs(rem) < .16 + v * dt && T > .8) { const ok = m.position.distanceTo(c.catchW) < .52; if (ok) { fish.held = .22; splash(m.position, 34, 1.6, 1.7, F.tx * v * .8, F.tz * v * .8); c.onCatch(fish.high); } }
          if (T > 2.1) { fish.on = false; m.visible = false; fish.next = 5 + rnd() * 5; c.onMiss(); }
        }
      } else fish.next -= dt;
      // 粒子积分
      for (let i = 0; i < DN; i++) if (dl[i] > 0) { dl[i] -= dt; dv[i * 3 + 1] -= 9.8 * dt; dp[i * 3] += dv[i * 3] * dt; dp[i * 3 + 1] += dv[i * 3 + 1] * dt; dp[i * 3 + 2] += dv[i * 3 + 2] * dt; if (dl[i] <= 0) ds[i] = 0; } dg.attributes.position.needsUpdate = dg.attributes.aS.needsUpdate = true;
      fs.forEach((f, i) => { if (f.l > 0) { f.l -= dt; const g = island.height(f.p.x, f.p.z) + .04; if (f.p.y > g) { f.v.x += (1.1 - f.v.x) * dt * 1.6; f.v.z += (.5 - f.v.z) * dt * 1.6; f.v.y += (-.62 - f.v.y) * dt * 3; f.p.addScaledVector(f.v, dt); f.p.x += sin(t * 2.6 + f.w) * dt * .5; f.p.z += cos(t * 2.2 + f.w) * dt * .5; f.r.x += dt * sin(t * 2 + f.w) * 2; f.r.y += dt * 1.4; } } e.set(f.r.x * .3, f.r.y, sin(t * 2.6 + f.w) * .7); q.setFromEuler(e); fe.setMatrixAt(i, mt.compose(f.p, q, d.setScalar(f.l > 0 ? f.s * min(1, f.l) : 0))); }); fe.instanceMatrix.needsUpdate = true;
    }
  };
};
