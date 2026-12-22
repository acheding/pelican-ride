'use strict';
/* 声音：不加载任何音频文件，全部由 WebAudio 现场合成。
   海浪/风/胎噪是滤波噪声，铃铛是非谐泛音，拨弦是 Karplus-Strong，旋律按和弦即兴生成。 */
App.createAudio = () => {
  let ac = null, out, wind, tyre, wet, mus, on = false, next = 0, step = 0, buf = {}, noise; const M = App.M, r = Math.random;
  const g = (v, to) => { const n = ac.createGain(); n.gain.value = v; n.connect(to); return n; }, flt = (type, f, q, to) => { const n = ac.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
  const src = (b, to, loop) => { const s = ac.createBufferSource(); s.buffer = b; s.loop = !!loop; s.connect(to); return s; };
  const env = (n, t, a, pk, d) => { n.gain.setValueAtTime(0.0001, t); n.gain.exponentialRampToValueAtTime(pk, t + a); n.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
  const osc = (type, f, t, d, to) => { const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.connect(to); o.start(t); o.stop(t + d); return o; };
  function pluck(m) { // Karplus-Strong 拨弦
    if (buf[m]) return buf[m]; const sr = ac.sampleRate, f = 440 * 2 ** ((m - 69) / 12), N = Math.round(sr / f - .5), L = Math.floor(sr * 1.9), b = ac.createBuffer(1, L, sr), d = b.getChannelData(0), ring = new Float32Array(N); let p = 0; for (let i = 0; i < N; i++) { p = p * .45 + (r() * 2 - 1) * .55; ring[i] = p; } for (let i = 0, k = 0; i < L; i++) { const a = ring[k], c = ring[(k + 1) % N]; d[i] = a * Math.min(1, (L - i) / 3000); ring[k] = (a * .5 + c * .5) * .9962; k = (k + 1) % N; } return buf[m] = b;
  }
  function start() {
    ac = new (window.AudioContext || window.webkitAudioContext)(); const cp = ac.createDynamicsCompressor(); cp.threshold.value = -16; cp.connect(ac.destination); out = g(0, cp);
    const n = ac.sampleRate * 4; noise = ac.createBuffer(2, n, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = noise.getChannelData(c); for (let i = 0; i < n; i++) d[i] = r() * 2 - 1; }
    const ir = ac.createBuffer(2, ac.sampleRate * 2.4, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (r() * 2 - 1) * (1 - i / d.length) ** 3.2; } const rv = ac.createConvolver(); rv.buffer = ir; rv.connect(g(.32, out)); wet = g(1, rv); mus = g(.5, out); mus.connect(g(.35, wet));
    for (const [f, per, v] of [[420, 7.3, .16], [900, 11.7, .07]]) { const a = g(v * .6, out), l = ac.createOscillator(), k = g(v * .5, a.gain); l.frequency.value = 1 / per; l.connect(k); l.start(); src(noise, flt('lowpass', f, .3, a), true).start(0, r() * 3); }
    wind = g(0, out); src(noise, flt('bandpass', 620, .6, wind), true).start(); tyre = g(0, out); src(noise, flt('lowpass', 190, .8, tyre), true).start(0, 1);
  }
  // 32 步一循环的和弦：Fmaj7 – G6 – Em7 – Am7 – Dm7 – G – Cmaj7 – C6
  const CH = [[53, 60, 64, 69], [55, 59, 64, 67], [52, 59, 62, 67], [57, 60, 64, 67], [50, 60, 65, 69], [55, 62, 65, 71], [48, 59, 64, 67], [48, 60, 64, 69]], PEN = [72, 74, 76, 79, 81, 84, 86]; let mi = 3;
  const note = (m, t, v, pan = 0) => { const p = ac.createStereoPanner(); p.pan.value = pan; p.connect(mus); const s = src(pluck(m), g(v, p)); s.start(t); };
  function sched(night) {
    const sp = (night ? 60 / 74 : 60 / 92) / 2; if (next < ac.currentTime) next = ac.currentTime + .06;
    while (next < ac.currentTime + .22) {
      const b = step % 8, c = CH[(step >> 3) % 8], t = next + (step % 2 ? sp * .16 : 0); if (b === 0) note(c[0] - 12, t, .55); if (b === 5) note(c[0] - 5, t, .28);
      if (b === 0 || b === 3 || b === 4 || b === 6 || (b === 7 && r() < .4)) c.slice(1).forEach((m, i) => note(m, t + (b % 2 ? 2 - i : i) * .014, b === 0 ? .30 : .17, -.25));
      if (r() < (b % 2 ? .32 : .58) && (step >> 3) % 8 !== 7) { mi = M.clamp(mi + Math.round((r() - .5) * 4), 0, 6); let m = PEN[mi]; note(m, t, .26, .3); if (r() < .25) note(m + 12, t + .01, .07, .4); }
      if (!night) { const a = g(0, mus); env(a, t, .004, b % 4 === 2 ? .06 : .022, .05); src(noise, flt('highpass', 6500, .5, a)).start(t, r() * 3, .08); } next += sp; step++;
    }
  }
  const say = fn => (...a) => { if (on && ac) fn(ac.currentTime + .01, ...a); };
  return {
    get on() { return on; },
    toggle() { if (!ac) start(); on = !on; ac.resume(); out.gain.setTargetAtTime(on ? .85 : 0, ac.currentTime, .12); return on; },
    update(v, night, air) { if (!on) return; const t = ac.currentTime; wind.gain.setTargetAtTime(.012 * v + air * .06, t, .2); tyre.gain.setTargetAtTime(air > .01 ? 0 : .035 * v, t, .05); sched(night); },
    bell: say(t => { for (const k of [0, .17]) for (const [m, v, d] of [[1, .22, 1.5], [2.01, .10, .9], [2.76, .13, .8], [5.4, .06, .35]]) { const a = g(0, out); a.connect(wet); env(a, t + k, .002, v * .7, d); osc('sine', 2150 * m, t + k, d + .1, a); } }),
    squawk: say(t => { for (let i = 0; i < 3; i++) { const s = t + i * .17, a = g(0, out); a.connect(wet); env(a, s, .02, .5, .13); const f1 = flt('bandpass', 620, 5, a), f2 = flt('bandpass', 1350, 7, a), o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(190 + r() * 30, s); o.frequency.exponentialRampToValueAtTime(105, s + .15); o.connect(f1); o.connect(f2); const l = ac.createOscillator(); l.frequency.value = 47; l.connect(g(38, o.frequency)); l.start(s); l.stop(s + .2); o.start(s); o.stop(s + .2); } }),
    gulp: say((t, hi) => { const a = g(0, out); env(a, t, .005, .5, .16); const o = osc('sine', 260, t, .2, a); o.frequency.exponentialRampToValueAtTime(760, t + .1); (hi ? [72, 76, 79, 84, 88] : [72, 76, 79, 84]).forEach((m, i) => note(m, t + .08 + i * .07, .32, .1)); const b = g(0, out); env(b, t + .95, .02, .35, .22); const p = osc('sine', 210, t + .95, .3, b); p.frequency.exponentialRampToValueAtTime(75, t + 1.16); }),
    splash: say((t, v = .3) => { const a = g(0, out); a.connect(wet); env(a, t, .012, v, .55); src(noise, flt('bandpass', 1500, .5, a)).start(t, r() * 3, .7); }),
    flap: say(t => { const a = g(0, out); env(a, t, .05, .28, .16); src(noise, flt('lowpass', 480, .7, a)).start(t, r() * 3, .3); }),
    thud: say(t => { const a = g(0, out); env(a, t, .004, .55, .16); const o = osc('sine', 120, t, .2, a); o.frequency.exponentialRampToValueAtTime(48, t + .14); }),
    gull: say((t, v = .08) => { const n = 2 + (r() * 3 | 0), p = ac.createStereoPanner(); p.pan.value = r() * 1.6 - .8; p.connect(wet); p.connect(out); for (let i = 0; i < n; i++) { const s = t + i * .28, a = g(0, p); env(a, s, .04, v, .2); const o = osc('triangle', 1150, s, .28, flt('bandpass', 1700, 1.4, a)); o.frequency.linearRampToValueAtTime(1650, s + .06); o.frequency.exponentialRampToValueAtTime(920, s + .25); } }),
    shutter: say(t => { for (const k of [0, .07]) { const a = g(0, out); env(a, t + k, .001, .25, .03); src(noise, flt('highpass', 2500, .7, a)).start(t + k, r(), .05); } })
  };
};
