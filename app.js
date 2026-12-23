const BUILD = '15', VER = 5, $ = i => document.getElementById(i);
const el = (t, p = {}, ...c) => { const e = Object.assign(document.createElement(t), p); e.append(...c.filter(x => x != null)); return e; };
const store = { get: k => { try { return JSON.parse(localStorage.getItem('cad.' + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('cad.' + k, JSON.stringify(v)); } catch { } } };

/* ---------- 手機內儲存（IndexedDB） ---------- */
const dbp = new Promise((ok, no) => { const r = indexedDB.open('cadview', 1); r.onupgradeneeded = () => ['meta', 'raw', 'model'].forEach(s => r.result.createObjectStore(s)); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
dbp.catch(() => { });
const tx = async (s, mode, f) => { const d = await dbp; return new Promise((ok, no) => { const t = d.transaction(s, mode), q = f(t.objectStore(s)); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
const get = (s, k) => tx(s, 'readonly', o => o.get(k)), put = (s, k, v) => tx(s, 'readwrite', o => o.put(v, k)), del = (s, k) => tx(s, 'readwrite', o => o.delete(k)), all = s => tx(s, 'readonly', o => o.getAll());

/* ---------- 解析 ---------- */
let seq = 0;
const stage = v => store.set('stage', v); // 記下進行到哪一步；若頁面被系統中斷，下次開啟時說明
function run(msg, move) { // 每次用全新的背景程式，做完就關掉，記憶體立刻還給手機
  return new Promise((ok, no) => {
    const w = new Worker('worker.js?v=' + BUILD, { type: 'module' }), id = ++seq, end = (f, v) => { w.terminate(); f(v); };
    w.onmessage = ({ data: d }) => { if (d.id !== id) return; if (d.step) { $('step').textContent = d.step + '…'; const c = store.get('stage'); if (c?.name) stage({ ...c, at: d.step }); } else if (d.error) end(no, Error(d.error)); else end(ok, d); };
    w.onerror = e => { e.preventDefault?.(); end(no, Error('圖檔太大或格式不支援（' + (e.message || '記憶體不足') + '）')); };
    w.postMessage({ ...msg, id }, move);
  });
}
async function parseFile(buf, name) {
  const h = String.fromCharCode(...new Uint8Array(buf, 0, Math.min(6, buf.byteLength)));
  if (!/^AC10\d\d/.test(h)) return (await run({ buf, name }, [buf])).model;
  const c = await run({ buf, name, conv: true }, [buf]); return (await run({ buf: c.dxf, name: 'x.dxf', sab: c.sab, top: c.top }, [c.dxf])).model;
}

/* ---------- 狀態 ---------- */
const cv = $('cv'), g = cv.getContext('2d');
let D = null, G = null, tab = 0, cur = null, W = 0, H = 0, dpr = 1; // D 整份圖、G 目前空間（模型或某張配置）
let cam = { x: 0, y: 0, k: 1 }, light = !!store.get('light'), hidden = new Set(), past = [], mark = null, sel = null;
let unit = null, sf = 1; // 單位、比例倍數
const UNITS = { mm: .1, cm: 1, m: 100 };
const SN = Object.assign({ 端點: true, 中點: true, 圓心: true, 四分點: true, 交點: true, 垂點: true, 線上: true, 追蹤: true, 上方: true }, store.get('snap'));
let hint = null, in3 = false, V3 = null, m3 = false, sel3 = null; // 3D 檢視
let mode = '', ann = '', mp = [], mvp = null, fin = false, chain = false, pv = null, finger = null, pvQ = 0, hold = 0, OFF = 64, rec = null, dr = null;
const NEED = { 距離: 2, 角度: 3, 座標: 1, 面積: 1e9 }, HINT = { 距離: ['第一點', '第二點'], 角度: ['第一邊上的點', '角的頂點', '第二邊上的點'], 座標: ['要讀的點'], 面積: ['第一個角', '下一個角', '下一個角'] };

/* ---------- 座標轉換 ---------- */
const baseM = () => [cam.k, 0, 0, -cam.k, W / 2 - cam.x * cam.k, H / 2 + cam.y * cam.k];
const vpM = v => { const b = baseM(), m = v.m; return [b[0] * m[0], b[3] * m[1], b[0] * m[2], b[3] * m[3], b[0] * m[4] + b[4], b[3] * m[5] + b[5]]; };
const map = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const unmap = (m, x, y) => { const d = m[0] * m[3] - m[1] * m[2], X = x - m[4], Y = y - m[5]; return [(X * m[3] - Y * m[2]) / d, (Y * m[0] - X * m[1]) / d]; };
const scaleOf = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
const space = v => v ? { g: D.geos[0], m: vpM(v), hid: new Set([...hidden, ...v.fz]) } : { g: G, m: baseM(), hid: hidden };
const vpAt = p => { if (!G || !tab) return null; const [x, y] = unmap(baseM(), p.x, p.y); return G.vps.find(v => x > v.r[0] && x < v.r[2] && y > v.r[1] && y < v.r[3]) || null; };

/* ---------- 繪圖 ---------- */
const snap = document.createElement('canvas'), sg = snap.getContext('2d');
let sCam = null, cost = 0, drawn = 0, pend = 0, timer = 0;
const cache = new Map();
function css(c) {
  const key = c + (light ? 'L' : 'D'); let v = cache.get(key); if (v) return v;
  if (c < 0 || (light && c === 0xffffff) || (!light && c === 0)) v = light ? '#111' : '#f4f4f4';
  else {
    let r = c >> 16, G = c >> 8 & 255, b = c & 255; const L = (.3 * r + .59 * G + .11 * b) / 255;
    if (light && L > .5) { const q = .5 / L * .85; r *= q; G *= q; b *= q; }
    if (!light && L < .3) { const q = .4; r += (255 - r) * q; G += (255 - G) * q; b += (255 - b) * q; }
    v = `rgb(${r | 0},${G | 0},${b | 0})`;
  }
  cache.set(key, v); return v;
}
const FONT = '-apple-system,"PingFang TC","Noto Sans CJK TC",sans-serif';

function drawGeo(c, o, m, hidS, rc) { // rc：螢幕上的可見矩形
  const { pts, st, ct, ly, lt, co, fl, bb, n, nf } = o, [A, B, C, E, X0, Y0] = m, k = scaleOf(m), hid = D.layers.map((_, i) => hidS.has(i));
  const cs = [[rc[0], rc[1]], [rc[2], rc[1]], [rc[0], rc[3]], [rc[2], rc[3]]].map(q => unmap(m, ...q)), xs = cs.map(q => q[0]), ys = cs.map(q => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), tiny = .6 / k;
  c.lineWidth = 1; c.lineJoin = 'round'; c.globalAlpha = .45;
  let path = false;
  for (let i = 0; i < nf; i++) {
    const j = i * 4;
    if (!hid[ly[i]] && (path || fl[i] & 2 || !(bb[j] > x1 || bb[j + 2] < x0 || bb[j + 1] > y1 || bb[j + 3] < y0))) {
      if (!path) { c.beginPath(); path = true; }
      for (let p = st[i] * 2, e = p + ct[i] * 2, s = p; p < e; p += 2) { const x = pts[p], y = pts[p + 1]; c[p === s ? 'moveTo' : 'lineTo'](A * x + C * y + X0, B * x + E * y + Y0); }
      c.closePath();
    }
    if (path && !(fl[i] & 2)) { c.globalAlpha = fl[i] & 8 ? 1 : .45; c.fillStyle = css(co[i]); c.fill('evenodd'); path = false; }
  }
  c.globalAlpha = 1;
  let last = null, cnt = 0, dash = 0; c.beginPath();
  const dk = D.pats.map(p => { if (!p) return null; const q = p.map(v => Math.max(v * k, .8)); return q.reduce((a, b) => a + b, 0) < 4 ? null : q; }); // 縮太小時線型畫成實線
  for (let i = nf; i < n; i++) {
    const j = i * 4;
    if (bb[j] > x1 || bb[j + 2] < x0 || bb[j + 1] > y1 || bb[j + 3] < y0 || hid[ly[i]]) continue;
    const L = dk[lt[i]] ? lt[i] : 0;
    if (L !== dash) { if (cnt) c.stroke(); c.beginPath(); cnt = 0; dash = L; c.setLineDash(L ? dk[L] : []); }
    if (co[i] !== last || cnt > 3000) { if (cnt) c.stroke(); c.beginPath(); c.strokeStyle = css(co[i]); last = co[i]; cnt = 0; }
    let p = st[i] * 2; const e = p + ct[i] * 2, small = bb[j + 2] - bb[j] < tiny && bb[j + 3] - bb[j + 1] < tiny;
    const ax = A * pts[p] + C * pts[p + 1] + X0, ay = B * pts[p] + E * pts[p + 1] + Y0;
    c.moveTo(ax, ay);
    if (small || e - p === 2) { c.lineTo(ax + 1, ay); cnt++; continue; }
    const skip = ct[i] > 40 && Math.max(bb[j + 2] - bb[j], bb[j + 3] - bb[j + 1]) * k < 22 ? 8 : 2;
    for (p += 2; p < e - 2; p += skip) c.lineTo(A * pts[p] + C * pts[p + 1] + X0, B * pts[p] + E * pts[p + 1] + Y0);
    c.lineTo(A * pts[e - 2] + C * pts[e - 1] + X0, B * pts[e - 2] + E * pts[e - 1] + Y0); cnt += ct[i]; drawn += ct[i];
  }
  if (cnt) c.stroke(); if (dash) c.setLineDash([]);
  const F = 40; c.font = F + 'px ' + FONT; c.textBaseline = 'alphabetic';
  for (const t of o.texts) {
    const h = t.h * k; if (h < 2.6 || hid[t.l]) continue;
    const r = t.h * (t.s.length + 2) * 1.5; if (t.x + r < x0 || t.x - r > x1 || t.y + r < y0 || t.y - r > y1) continue;
    const z = h / (F * .72), q = Math.cos(t.r), w = Math.sin(t.r), zx = z * Math.min(2, t.w) * .92 / k, zy = z / k;
    c.setTransform(dpr * zx * (A * q + C * w), dpr * zx * (B * q + E * w), -dpr * zy * (C * q - A * w), -dpr * zy * (E * q - B * w), dpr * (A * t.x + C * t.y + X0), dpr * (B * t.x + E * t.y + Y0));
    c.textAlign = t.ha === 1 ? 'center' : t.ha === 2 ? 'right' : 'left'; c.fillStyle = css(t.c);
    c.fillText(t.s, 0, t.va === 3 ? F * .72 : t.va === 2 ? F * .36 : 0);
  }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function full() {
  clearTimeout(timer); timer = 0; drawn = 0; const t0 = performance.now(), c = sg;
  if (snap.width !== cv.width || snap.height !== cv.height) { snap.width = cv.width; snap.height = cv.height; }
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = light ? '#fff' : '#15171a'; c.fillRect(0, 0, W, H);
  if (G) {
    for (const v of tab ? G.vps : []) {
      const a = map(baseM(), v.r[0], v.r[3]), b = map(baseM(), v.r[2], v.r[1]), rc = [Math.max(0, a[0]), Math.max(0, a[1]), Math.min(W, b[0]), Math.min(H, b[1])];
      if (rc[2] - rc[0] < 2 || rc[3] - rc[1] < 2) continue;
      const s = space(v); c.save(); c.beginPath(); c.rect(rc[0], rc[1], rc[2] - rc[0], rc[3] - rc[1]); c.clip(); drawGeo(c, s.g, s.m, s.hid, rc); c.restore();
    }
    drawGeo(c, G, baseM(), hidden, [0, 0, W, H]);
  }
  sCam = { ...cam }; cost = performance.now() - t0; blit();
}
const MK = '#22c55e', acc = () => light ? '#1d4ed8' : '#7ea2ff';
function blit() { // 手勢中先移動上一張畫面，停手再重畫
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = light ? '#fff' : '#15171a'; g.fillRect(0, 0, cv.width, cv.height);
  if (sCam) { const q = cam.k / sCam.k; g.drawImage(snap, dpr * (W / 2 + (sCam.x - cam.x) * cam.k - W / 2 * q), dpr * (H / 2 - (sCam.y - cam.y) * cam.k - H / 2 * q), cv.width * q, cv.height * q); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); if (!G) return;
  const A = acc(), B = baseM();
  drawAnn(B);
  if (mark) { const [x, y] = map(B, mark.x, mark.y); g.strokeStyle = A; g.lineWidth = 3; g.beginPath(); g.arc(x, y, Math.max(18, mark.h * cam.k * 1.4), 0, 7); g.stroke(); }
  if (sel) drawSel(A);
  const ps = pv ? [...base(), pv] : mp;
  if (ps.length) {
    const m = space(mvp).m, q = ps.map(p => map(m, p.x, p.y)); g.lineWidth = 2.5; g.strokeStyle = g.fillStyle = A; g.beginPath(); q.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1]));
    if (mode === '面積' && q.length > 2) { g.closePath(); g.globalAlpha = .22; g.fill(); g.globalAlpha = 1; }
    g.stroke();
    for (const [x, y] of q) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
  }
  if (pv && finger) aimMark(A);
}
function aimMark(A) { // 十字準心、追蹤線、鎖點名稱
  const m = space(mvp).m, [x, y] = map(m, pv.x, pv.y), on = pv.s, f = base().at(-1);
  if (f && /水平|垂直/.test(on)) { const [a, b] = map(m, f.x, f.y), L = Math.hypot(x - a, y - b) || 1; g.setLineDash([6, 5]); g.strokeStyle = MK; g.lineWidth = 1.5; g.beginPath(); g.moveTo(a, b); g.lineTo(x + (x - a) / L * 2e3, y + (y - b) / L * 2e3); g.stroke(); g.setLineDash([]); }
  g.strokeStyle = light ? '#111' : '#fff'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(x - 40, y); g.lineTo(x + 40, y); g.moveTo(x, y - 40); g.lineTo(x, y + 40); g.stroke();
  g.font = '600 15px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (on) { g.strokeStyle = MK; g.lineWidth = 3; g.beginPath(); if (on === '圓心' || on === '四分點') g.arc(x, y, 11, 0, 7); else if (on === '中點') { g.moveTo(x, y - 13); g.lineTo(x + 13, y + 10); g.lineTo(x - 13, y + 10); g.closePath(); } else if (on === '交點') { g.moveTo(x - 10, y - 10); g.lineTo(x + 10, y + 10); g.moveTo(x + 10, y - 10); g.lineTo(x - 10, y + 10); } else if (on === '垂點') { g.moveTo(x - 11, y - 13); g.lineTo(x - 11, y + 11); g.lineTo(x + 13, y + 11); g.moveTo(x - 11, y); g.lineTo(x, y); g.lineTo(x, y + 11); } else g.rect(x - 11, y - 11, 22, 22); g.stroke(); }
  const t = on || '未吸附', w = g.measureText(t).width + 20, tx = Math.min(W - w / 2 - 6, Math.max(w / 2 + 6, x)), ty = y - 60 < $('tip').offsetHeight + 28 ? y + 60 : y - 60;
  g.fillStyle = on ? MK : '#5a6270'; g.beginPath(); g.roundRect(tx - w / 2, ty - 14, w, 28, 14); g.fill(); g.fillStyle = on ? '#06240f' : '#fff'; g.fillText(t, tx, ty + .5);
}
function drawSel(A) {
  const s = space(sel.v), k = scaleOf(s.m); g.strokeStyle = A; g.lineWidth = 4; g.beginPath();
  if (sel.t) { const t = sel.t, w = textW(t), x = -w * t.ha / 2, y = -(t.va === 3 ? 1 : t.va === 2 ? .5 : 0) * t.h, C = Math.cos(t.r), S = Math.sin(t.r), d = t.h * .35; [[x - d, y - d], [x + w + d, y - d], [x + w + d, y + t.h + d], [x - d, y + t.h + d]].forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](...map(s.m, t.x + a * C - b * S, t.y + a * S + b * C))); g.closePath(); g.lineWidth = 2.5; }
  else { const o = s.g, a = o.st[sel.i] * 2, e = a + o.ct[sel.i] * 2; for (let p = a; p < e; p += 2) g[p === a ? 'moveTo' : 'lineTo'](...map(s.m, o.pts[p], o.pts[p + 1])); }
  g.stroke();
}
const textW = t => [...t.s].reduce((a, c) => a + (c.charCodeAt(0) > 0x2e80 ? 1.28 : .76), 0) * t.h * t.w;
function draw() { if (pend) return; pend = requestAnimationFrame(() => { pend = 0; if (cost < 13 && drawn < 12000) full(); else { blit(); clearTimeout(timer); timer = setTimeout(full, 110); } }); }
function fit(b, pad = .05) { if (!b) return; const w = Math.max(b[2] - b[0], 1e-6), h = Math.max(b[3] - b[1], 1e-6); cam = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, k: Math.min(W / w, H / h) * (1 - pad * 2) }; full(); }
new ResizeObserver(() => { const r = cv.getBoundingClientRect(); if (!r.width) return; const first = !W; W = r.width; H = r.height; dpr = Math.min(3, devicePixelRatio || 1); cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); if (first && G) fit(G.ext); else full(); }).observe(cv);

/* ---------- 手勢 ---------- */
const ptr = new Map(); let moved = false, multi = false, lastTap = 0, t0 = null;
const at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const aiming = () => mode && mode !== '圖元' && G;
function zoom(px, py, f) { const lo = G ? Math.min(W / (G.ext[2] - G.ext[0] || 1), H / (G.ext[3] - G.ext[1] || 1)) / 20 : 1e-9; f = Math.min(Math.max(f, lo / cam.k), lo * 4e6 / cam.k); const wx = cam.x + (px - W / 2) / cam.k, wy = cam.y - (py - H / 2) / cam.k; cam.k *= f; cam.x = wx - (px - W / 2) / cam.k; cam.y = wy + (py - H / 2) / cam.k; }
cv.addEventListener('pointerdown', e => {
  if (!$('sheet').hidden) close();
  cv.setPointerCapture(e.pointerId); const p = at(e); ptr.set(e.pointerId, p); clearTimeout(hold);
  if (ptr.size > 1) { multi = true; dr = null; return unaim(true); }
  moved = multi = false; t0 = p;
  if (aiming()) { OFF = e.pointerType === 'mouse' || !SN.上方 ? 0 : 64; hold = setTimeout(() => ptr.size === 1 && !multi && aim(ptr.values().next().value), 180); }
});
cv.addEventListener('pointermove', e => {
  const o = ptr.get(e.pointerId); if (!o) return; const p = at(e), far = Math.hypot(p.x - t0.x, p.y - t0.y) > 7;
  if (ptr.size === 1 && aiming()) { ptr.set(e.pointerId, p); if (!multi && (pv || far)) { clearTimeout(hold); aim(p); } return; }
  if (ptr.size === 1 && drawing()) { ptr.set(e.pointerId, p); if (!multi && (dr || far)) { moved = true; annMove(p); } return; }
  if (ptr.size === 1) { if (!moved && !far) return; moved = true; cam.x -= (p.x - o.x) / cam.k; cam.y += (p.y - o.y) / cam.k; }
  else if (ptr.size === 2) {
    let q; for (const [i, v] of ptr) if (i !== e.pointerId) q = v;
    const a = Math.hypot(o.x - q.x, o.y - q.y) || 1, b = Math.hypot(p.x - q.x, p.y - q.y) || 1, mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    cam.x -= (mx - (o.x + q.x) / 2) / cam.k; cam.y += (my - (o.y + q.y) / 2) / cam.k; zoom(mx, my, b / a);
  }
  ptr.set(e.pointerId, p); draw();
});
const up = e => {
  if (!ptr.delete(e.pointerId)) return;
  const p = at(e), bad = e.type === 'pointercancel' || multi || !G; clearTimeout(hold);
  if (aiming()) { // 輕點＝點哪定哪；按住滑動＝以十字為準
    if (bad) return unaim(true);
    const q = pv ? { x: p.x, y: p.y - OFF } : p, b = base(); if (!b.length) { mvp = vpAt(q); rec = null; }
    mp = [...b, snapTo(q, b)]; fin = false; unaim(); return record();
  }
  if (dr) { const d = dr; dr = null; if (!bad) annAdd(d); return blit(); }
  if (ptr.size || moved || bad) return;
  if (ann) return annTap(p);
  const n = performance.now(); if (n - lastTap < 320 && !mode) { sel = null; zoom(p.x, p.y, 2.5); full(); lastTap = 0; return tip(); }
  lastTap = n; pick(p);
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); const p = at(e); zoom(p.x, p.y, Math.exp(-e.deltaY * .0016)); draw(); }, { passive: false });
for (const t of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(t, e => e.preventDefault(), { passive: false });

/* ---------- 鎖點 ---------- */
const base = () => fin || mp.length >= (mode === '距離' && chain ? 1e9 : NEED[mode] || 1) ? [] : mp;
function snapTo(p, prev = base()) {
  if (!prev.length) mvp = vpAt(p);
  const { g: o, m, hid } = space(mvp), k = scaleOf(m), [wx, wy] = unmap(m, p.x, p.y), R = 24 / k, near = [], from = prev.at(-1);
  let best = null, bd = R, ld = 14 / k, on = null;
  const hit = (x, y, pen, s, key = s) => { const d = Math.hypot(x - wx, y - wy); if (SN[key] && d < R && d * pen < bd) { bd = d * pen; best = { x, y, s }; } };
  const { pts, st, ct, ly, bb, arcs } = o;
  for (let i = 0; i < o.n; i++) {
    const j = i * 4; if (bb[j] > wx + R || bb[j + 2] < wx - R || bb[j + 1] > wy + R || bb[j + 3] < wy - R || o.fl[i] & 4 || hid.has(ly[i])) continue;
    const s = st[i] * 2, e = s + ct[i] * 2, curve = ct[i] > 12;
    for (let q = s; q < e; q += 2) {
      if (!curve || q === s || q === e - 2) hit(pts[q], pts[q + 1], 1, '端點');
      if (q >= e - 2) continue;
      const a = pts[q], b = pts[q + 1], c = pts[q + 2], d = pts[q + 3]; if (!curve) hit((a + c) / 2, (b + d) / 2, 1.5, '中點');
      const L = (c - a) ** 2 + (d - b) ** 2, t = L ? Math.max(0, Math.min(1, ((wx - a) * (c - a) + (wy - b) * (d - b)) / L)) : 0, nx = a + t * (c - a), ny = b + t * (d - b), nd = Math.hypot(nx - wx, ny - wy);
      if (nd >= R) continue;
      if (from && L) { // 垂點、以及從上一點拉水平線／垂直線與此線的交點
        const u = ((from.x - a) * (c - a) + (from.y - b) * (d - b)) / L, fx = a + u * (c - a), fy = b + u * (d - b), ok = v => v > -1e-6 && v < 1 + 1e-6, off = (x, y) => Math.hypot(x - from.x, y - from.y) * k > 3;
        if (ok(u) && off(fx, fy)) hit(fx, fy, .4, '垂點');
        if (Math.abs(d - b) > 1e-9) { const v = (from.y - b) / (d - b), x = a + v * (c - a); if (ok(v) && off(x, from.y)) hit(x, from.y, .6, '水平交點', '追蹤'); }
        if (Math.abs(c - a) > 1e-9) { const v = (from.x - a) / (c - a), y = b + v * (d - b); if (ok(v) && off(from.x, y)) hit(from.x, y, .6, '垂直交點', '追蹤'); }
      }
      if (SN.線上 && nd < ld) { ld = nd; on = { x: nx, y: ny, s: '線上' }; }
      if (near.length < 60) near.push([a, b, c, d]);
    }
  }
  for (let i = 0; i < arcs.length; i += 4) {
    const x = arcs[i], y = arcs[i + 1], r = arcs[i + 2], it = arcs[i + 3]; if (it < 0 || Math.abs(x - wx) > r + R || Math.abs(y - wy) > r + R || hid.has(ly[it])) continue;
    hit(x, y, .8, '圓心'); if (!SN.四分點) continue;
    for (const [a, b] of [[x + r, y], [x - r, y], [x, y + r], [x, y - r]]) if (Math.hypot(a - wx, b - wy) < R) for (let q = st[it] * 2, e = q + ct[it] * 2; q < e; q += 2) if (Math.hypot(pts[q] - a, pts[q + 1] - b) < r * .06) { hit(a, b, .9, '四分點'); break; }
  }
  if (SN.交點) for (let i = 0; i < near.length; i++) for (let j = 0; j < i; j++) { const [a, b, c, d] = near[i], [e, f, h, q] = near[j], Z = (c - a) * (q - f) - (d - b) * (h - e); if (Math.abs(Z) < 1e-12) continue; const t = ((e - a) * (q - f) - (f - b) * (h - e)) / Z, u = ((e - a) * (d - b) - (f - b) * (c - a)) / Z; if (t > -.001 && t < 1.001 && u > -.001 && u < 1.001) hit(a + t * (c - a), b + t * (d - b), 1.1, '交點'); }
  if (best || on) return best || on;
  if (from && SN.追蹤) { if (Math.abs(wy - from.y) * k < 10) return { x: wx, y: from.y, s: '水平' }; if (Math.abs(wx - from.x) * k < 10) return { x: from.x, y: wy, s: '垂直' }; }
  return { x: wx, y: wy };
}
function aim(p) { finger = { x: p.x, y: p.y - OFF }; if (!pv) { mv0 = mvp; pv = snapTo(finger); } if (!pvQ) pvQ = requestAnimationFrame(() => { pvQ = 0; if (!finger) return; pv = snapTo(finger); if (sCam && (sCam.k !== cam.k || sCam.x !== cam.x || sCam.y !== cam.y)) full(); else blit(); tip(); }); }
let mv0 = null;
function unaim(back) { if (back && pv) mvp = mv0; cancelAnimationFrame(pvQ); pvQ = 0; pv = finger = null; blit(); tip(); }

/* ---------- 量測結果 ---------- */
const uk = () => tab && !in3 && !mvp ? .1 : unit ? UNITS[unit] : 0; // 直接量圖紙時單位是 mm
const fmt = v => v.toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 2 : 1 });
const len = d => { d *= sf; const u = uk(); if (!u) return fmt(d); d *= u; return d >= 100 ? (d / 100).toFixed(3) + ' m' : fmt(d) + ' cm'; };
const areaT = a => { a *= sf * sf; const u = uk(); if (!u) return fmt(a) + '（單位未設）'; a *= u * u / 1e4; return a >= .1 ? a.toFixed(3) + ' m²' : fmt(a * 1e4) + ' cm²'; };
const plen = (q, closed) => { let s = 0; for (let i = 1; i < q.length; i++) s += Math.hypot(q[i].x - q[i - 1].x, q[i].y - q[i - 1].y); if (closed && q.length > 2) s += Math.hypot(q[0].x - q.at(-1).x, q[0].y - q.at(-1).y); return s; };
const parea = q => { let s = 0; const o = q[0]; q.forEach((p, i) => { const r = q[(i + 1) % q.length]; s += (p.x - o.x) * (r.y - o.y) - (r.x - o.x) * (p.y - o.y); }); return Math.abs(s) / 2; };
function result(q) {
  if (mode === '距離' && q.length > 1) {
    if (q.length > 2) return [len(plen(q)), '累計，共 ' + (q.length - 1) + ' 段；最後一段 ' + len(plen(q.slice(-2)))];
    const dx = q[1].x - q[0].x, dy = q[1].y - q[0].y; let a = Math.atan2(dy, dx) * 180 / Math.PI; if (a < -.005) a += 360;
    return [len(Math.hypot(dx, dy)), '水平 ' + len(Math.abs(dx)) + '，垂直 ' + len(Math.abs(dy)) + '，角度 ' + Math.abs(a).toFixed(2) + '°'];
  }
  if (mode === '面積' && q.length > 2) { const a = parea(q), u = uk(); return [areaT(a), '周長 ' + len(plen(q, true)) + (u ? '，約 ' + (a * (sf * u) ** 2 / 1e4 * .3025).toFixed(2) + ' 坪' : '')]; }
  if (mode === '角度' && q.length > 2) { const a = Math.atan2(q[0].y - q[1].y, q[0].x - q[1].x), b = Math.atan2(q[2].y - q[1].y, q[2].x - q[1].x); let d = Math.abs(a - b) * 180 / Math.PI; if (d > 180) d = 360 - d; return [d.toFixed(2) + '°', '補角 ' + (180 - d).toFixed(2) + '°']; }
  if (mode === '座標' && q.length) return ['X ' + q[0].x.toFixed(3), 'Y ' + q[0].y.toFixed(3) + '（圖面原始座標）'];
  return null;
}
function record() { // 量完自動記錄；同一筆繼續加點就更新
  const r = result(mp); if (!r || !cur) return; cur.rec ||= [];
  if (!rec) cur.rec.push(rec = { t: Date.now() }); Object.assign(rec, { k: mode, a: r[0], b: r[1] }); saveMeta();
}
async function copy(t, b) { try { await navigator.clipboard.writeText(t); b.textContent = '已複製'; } catch { b.textContent = '無法複製'; } }
function box(a, b, ...btn) { $('tip').hidden = false; $('tip').replaceChildren(el('div', {}, el('b', { textContent: a }), b ? el('small', { textContent: b }) : null), ...btn); }
const X = f => el('button', { className: 'x', textContent: '✕', ariaLabel: '關閉', onclick: f });
function tip() {
  if (in3) return tip3();
  document.body.classList.toggle('tool', !!(mode || ann));
  if (ann) return box(ann === '移除' ? '點要移除的註記' : ann === '文字' ? '點要放文字的位置' : '在圖上拖曳畫' + ann, '兩指可移動、縮放', X(quit));
  if (sel) return selTip();
  if (!mode && hint) { const set = u => () => { unit = cur.unit = u; hint = null; saveMeta(); tip(); }; return box('單位以 ' + unit + ' 計算', '圖檔設定是 ' + hint + '，但標註數字像 ' + unit + '。請確認，量測才會正確。', ...[...new Set([unit, ...Object.keys(UNITS)])].map((u, i) => el('button', { textContent: (i ? '改成 ' : '沒錯，用 ') + u, onclick: set(u) }))); }
  if (!mode) { $('tip').hidden = true; return; }
  if (mode === '圖元') return box('點一條線、圓或文字', '顯示長度、半徑、面積或文字內容', X(quit));
  const q = pv ? [...base(), pv] : mp, r = result(q);
  if (r) return box(r[0], r[1], el('button', { textContent: '複製', onclick(e) { copy(mode + ' ' + r[0] + '，' + r[1], e.target); } }), X(quit));
  box('對準' + HINT[mode][Math.min(HINT[mode].length - 1, pv ? q.length - 1 : q.length)], SN.上方 ? '按住滑動，用手指上方的十字對準，放開定點' : '按住滑動，放開定點', X(quit));
}
function bar() { // 工具列
  if (in3) return;
  const t = $('tools'), on = (n, c) => ({ textContent: n, className: c ? 'on' : '' }); t.hidden = !(mode || ann);
  if (mode) t.replaceChildren(
    el('div', { className: 'seg' }, ...['距離', '面積', '角度', '座標', '圖元'].map(n => el('button', { ...on(n, mode === n), onclick() { mode = n; mp = []; sel = null; fin = false; bar(); tip(); blit(); } }))),
    el('div', { className: 'acts' }, el('button', { textContent: '退一點', onclick() { fin = false; mp = mp.slice(0, -1); if (rec && !result(mp) && cur?.rec) { cur.rec = cur.rec.filter(x => x !== rec); rec = null; saveMeta(); } else record(); blit(); tip(); } }),
      el('button', { textContent: '下一筆', onclick() { mp = []; sel = null; rec = null; fin = false; blit(); tip(); } }),
      mode === '距離' ? el('button', { ...on('累計', chain), ariaPressed: String(chain), onclick() { chain = !chain; bar(); } }) : null,
      el('button', { textContent: '單位 ' + (unit || '未設'), onclick() { const k = Object.keys(UNITS); unit = k[(k.indexOf(unit) + 1) % 3]; if (cur) { cur.unit = unit; saveMeta(); } hint = null; record(); bar(); tip(); } }),
      el('button', { textContent: '比例' + (sf !== 1 ? ' ×' + +sf.toPrecision(4) : ''), onclick: scaleSheet }), el('button', { textContent: '鎖點', onclick: snapSheet }), el('button', { textContent: '紀錄', onclick: recSheet })));
  else if (ann) t.replaceChildren(el('div', { className: 'seg' }, ...['手繪', '箭頭', '方框', '文字', '移除'].map(n => el('button', { ...on(n, ann === n), onclick() { ann = n; bar(); tip(); } }))),
    el('div', { className: 'acts' }, el('button', { textContent: '退一步', onclick() { if (cur?.ann?.length) { cur.ann.pop(); saveMeta(); blit(); } } }), ...COL.map((c, i) => { const b = el('button', { className: 'dot' + (col === i ? ' on' : ''), ariaLabel: '顏色 ' + (i + 1), onclick() { col = i; bar(); } }, el('i')); b.firstChild.style.background = c; return b; })));
  $('b-measure').setAttribute('aria-pressed', !!mode);
}
function quit() { mode = ann = ''; mp = []; pv = finger = sel = rec = null; fin = false; bar(); tip(); blit(); }
$('b-measure').onclick = () => { close(); if (in3) return measure3(!m3); const m = mode; quit(); if (!m) { mode = '距離'; bar(); tip(); } };

function snapSheet() {
  const r = (k, n, s) => el('label', { className: 'row' }, el('span', {}, n, s ? el('small', { textContent: s }) : null), el('input', { type: 'checkbox', checked: SN[k], onchange(e) { SN[k] = e.target.checked; store.set('snap', SN); tip(); } }));
  sheet('鎖點設定', r('端點', '端點'), r('中點', '中點'), r('圓心', '圓心'), r('四分點', '四分點', '圓的上下左右'), r('交點', '交點'), r('垂點', '垂點', '從上一點垂直到線'), r('線上', '最近點', '線上任一位置'), r('追蹤', '水平、垂直追蹤', '從上一點拉水平線或垂直線，並抓它與其他線的交點'), r('上方', '十字放在手指上方', '關掉後，十字會在手指正下方'));
}
function scaleSheet() {
  const k = el('input', { className: 'in', inputMode: 'decimal', value: String(+sf.toPrecision(6)) }), real = el('input', { className: 'in', inputMode: 'decimal', placeholder: '例如 600' }), msg = el('p', { className: 'note' });
  const set = v => { if (!(v > 0 && isFinite(v))) { msg.textContent = '請輸入大於 0 的數字。'; return; } sf = v; if (cur) { cur.sf = sf; saveMeta(); } record(); bar(); tip(); k.value = String(+sf.toPrecision(6)); msg.textContent = '已設為 ×' + +sf.toPrecision(6) + '。'; };
  const d = mode === '距離' && mp.length === 2 ? plen(mp) * uk() : 0;
  sheet('量測比例', el('p', { className: 'note', textContent: '詳圖若不是 1:1 畫，量出來要乘上倍數。只影響這張圖。' }), el('label', { className: 'fld' }, '倍數', k, el('button', { textContent: '套用', onclick: () => set(+k.value) })),
    d ? el('label', { className: 'fld' }, '剛量的這段實際是', real, 'cm', el('button', { textContent: '校正', onclick: () => set(+real.value / d) })) : el('p', { className: 'note', textContent: '先量一段已知尺寸，再回到這裡，就能直接校正。' }), el('div', { className: 'btns' }, el('button', { textContent: '還原 1:1', onclick: () => set(1) })), msg);
}
function recSheet() {
  const l = cur?.rec || [], all = l.map((r, i) => (i + 1) + '. ' + r.k + ' ' + r.a + '（' + r.b + '）').join('\n');
  const rows = l.map((r, i) => el('div', { className: 'row' }, el('span', {}, (i + 1) + '. ' + r.k + ' ' + r.a, el('small', { textContent: r.b })), el('button', { className: 'red', textContent: '刪除', onclick() { cur.rec = l.filter(x => x !== r); if (rec === r) rec = null; saveMeta(); recSheet(); } })));
  sheet('量測紀錄', ...(l.length ? [el('div', { className: 'btns' }, el('button', { textContent: '全部複製', onclick(e) { copy(cur.name + '\n' + all, e.target); } })), ...rows] : [el('p', { className: 'note', textContent: '還沒有紀錄。量完會自動記在這裡。' })]));
}

/* ---------- 點選圖元 ---------- */
function pick(p) {
  const v = vpAt(p); let s = null, bd = 16;
  for (const q of v ? [v, null] : [null]) {
    const { g: o, m, hid } = space(q), k = scaleOf(m), [x, y] = unmap(m, p.x, p.y), R = 16 / k;
    for (const t of o.texts) { if (hid.has(t.l) || t.h * k < 5) continue; const C = Math.cos(t.r), S = Math.sin(t.r), a = (x - t.x) * C + (y - t.y) * S, b = -(x - t.x) * S + (y - t.y) * C, w = textW(t), x0 = -w * t.ha / 2, y0 = -(t.va === 3 ? 1 : t.va === 2 ? .5 : 0) * t.h, e = 4 / k; if (a > x0 - e && a < x0 + w + e && b > y0 - e && b < y0 + t.h + e) { s = { v: q, t }; bd = 5; } }
    for (let i = 0; i < o.n; i++) { const j = i * 4, B = o.bb; if (B[j] > x + R || B[j + 2] < x - R || B[j + 1] > y + R || B[j + 3] < y - R || o.fl[i] & 4 || hid.has(o.ly[i])) continue; for (let a = o.st[i] * 2, e = a + o.ct[i] * 2 - 2; a < e; a += 2) { const X = o.pts[a], Y = o.pts[a + 1], c = o.pts[a + 2] - X, d = o.pts[a + 3] - Y, L = c * c + d * d, t = L ? Math.max(0, Math.min(1, ((x - X) * c + (y - Y) * d) / L)) : 0, z = Math.hypot(X + t * c - x, Y + t * d - y) * k; if (z < bd) { bd = z; s = { v: q, i }; } } }
  }
  sel = s; tip(); blit();
}
function selTip() {
  const o = space(sel.v).g, li = sel.t ? sel.t.l : o.ly[sel.i], keep = mvp; mvp = sel.v; let a, b = '圖層 ' + D.layers[li].name;
  if (sel.t) a = sel.t.s;
  else {
    const q = []; for (let p = o.st[sel.i] * 2, e = p + o.ct[sel.i] * 2; p < e; p += 2) q.push({ x: o.pts[p], y: o.pts[p + 1] });
    let r = 0; for (let i = 0; i < o.arcs.length; i += 4) if (o.arcs[i + 3] === sel.i) r = o.arcs[i + 2];
    const cl = q.length > 3 && Math.hypot(q[0].x - q.at(-1).x, q[0].y - q.at(-1).y) < 1e-6 * (1 + plen(q)) || o.fl[sel.i] && q.length > 2;
    if (r && cl) { a = '半徑 ' + len(r); b = '直徑 ' + len(2 * r) + '，周長 ' + len(2 * Math.PI * r) + '，面積 ' + areaT(Math.PI * r * r) + '；' + b; }
    else if (r) { a = '半徑 ' + len(r); b = '弧長 ' + len(plen(q)) + '；' + b; }
    else if (cl) { a = '面積 ' + areaT(parea(q)); b = '周長 ' + len(plen(q, true)) + '；' + b; }
    else a = '長度 ' + len(plen(q));
  }
  mvp = keep; const lay = f => () => { pushL(); f(); sel = null; saveL(); tip(); };
  box(a, b, el('button', { textContent: '關閉此圖層', onclick: lay(() => hidden.add(li)) }), el('button', { textContent: '只看此圖層', onclick: lay(() => { hidden = new Set(D.layers.keys()); hidden.delete(li); }) }), el('button', { textContent: '複製', onclick(e) { copy(a, e.target); } }), X(() => { sel = null; tip(); blit(); }));
}

/* ---------- 註記 ---------- */
const COL = ['#ef4444', '#f5b301', '#2f9bff']; let col = 0;
const drawing = () => ann === '手繪' || ann === '箭頭' || ann === '方框';
function drawAnn(B) {
  for (const a of [...(cur?.ann || []), ...(dr ? [dr] : [])]) {
    if (a.tab !== tab) continue; const q = []; for (let i = 0; i < a.p.length; i += 2) q.push(map(B, a.p[i], a.p[i + 1]));
    g.strokeStyle = g.fillStyle = COL[a.c] || COL[0]; g.lineWidth = 3; g.lineJoin = g.lineCap = 'round'; g.beginPath(); const [x, y] = q[0], [u, v] = q.at(-1);
    if (a.k === '文字') { const h = Math.max(4, a.h * B[0]); g.font = '600 ' + h + 'px ' + FONT; g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineWidth = h / 5; g.strokeStyle = light ? '#fff' : '#15171a'; g.strokeText(a.s, x, y); g.fillText(a.s, x, y); continue; }
    if (a.k === '方框') g.rect(x, y, u - x, v - y); else q.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](p[0], p[1]));
    if (a.k === '箭頭') { const t = Math.atan2(v - y, u - x); g.moveTo(u - 16 * Math.cos(t - .45), v - 16 * Math.sin(t - .45)); g.lineTo(u, v); g.lineTo(u - 16 * Math.cos(t + .45), v - 16 * Math.sin(t + .45)); }
    g.stroke(); g.lineCap = 'butt';
  }
}
function annMove(p) { const w = unmap(baseM(), p.x, p.y); if (!dr) dr = { k: ann, c: col, tab, p: [...unmap(baseM(), t0.x, t0.y)] }; if (ann === '手繪') dr.p.push(...w); else dr.p = [dr.p[0], dr.p[1], ...w]; if (!pend) pend = requestAnimationFrame(() => { pend = 0; blit(); }); }
function annAdd(a) { if (cur) { (cur.ann ||= []).push(a); saveMeta(); } blit(); }
function annTap(p) {
  const w = unmap(baseM(), p.x, p.y);
  if (ann === '文字') { const t = el('input', { id: 'q', placeholder: '輸入註記文字', autocomplete: 'off' }), ok = () => { const s = t.value.trim(); close(); if (s) annAdd({ k: '文字', c: col, tab, p: w, s, h: 20 / cam.k }); }; t.onkeydown = e => e.key === 'Enter' && !e.isComposing && ok(); sheet('文字註記', t, el('div', { className: 'btns' }, el('button', { className: 'on', textContent: '放上去', onclick: ok }))); return t.focus(); }
  if (ann !== '移除' || !cur?.ann) return;
  let best = -1, bd = 24; cur.ann.forEach((a, i) => { if (a.tab !== tab) return; let P = a.p; if (a.k === '方框') P = [P[0], P[1], P[2], P[1], P[2], P[3], P[0], P[3], P[0], P[1]]; if (a.k === '文字') P = [P[0], P[1], P[0] + a.h * a.s.length * .8, P[1]]; const q = []; for (let j = 0; j < P.length; j += 2) q.push(map(baseM(), P[j], P[j + 1])); for (let j = 1; j < q.length; j++) { const [x, y] = q[j - 1], c = q[j][0] - x, d = q[j][1] - y, L = c * c + d * d, t = L ? Math.max(0, Math.min(1, ((p.x - x) * c + (p.y - y) * d) / L)) : 0, z = Math.hypot(x + t * c - p.x, y + t * d - p.y); if (z < bd) { bd = z; best = i; } } });
  if (best >= 0) { cur.ann.splice(best, 1); saveMeta(); blit(); }
}

/* ---------- 面板 ---------- */
function sheet(title, ...c) { $('st').textContent = title; $('body').replaceChildren(...c.filter(Boolean)); $('body').scrollTop = 0; $('sheet').hidden = false; }
function close() { $('sheet').hidden = true; if (document.activeElement) document.activeElement.blur(); }
$('sx').onclick = close;
$('b-fit').onclick = () => { close(); if (in3) V3.fit(); else if (G) fit(G.ext); };
const saveMeta = () => cur && cur.id !== 'demo' ? put('meta', cur.id, cur).catch(() => { }) : 0;
const pushL = () => { past.push(new Set(hidden)); if (past.length > 30) past.shift(); };
const saveL = () => { if (cur) { cur.hidden = [...hidden].map(i => D.layers[i].name); saveMeta(); } if (in3) { sel3 = null; V3.setHidden(hidden); tip3(); } else full(); };

$('b-layers').onclick = layers;
function layers() {
  if (!D) return sheet('圖層', el('p', { className: 'note', textContent: '先開啟一張圖。' }));
  const used = new Set(); D.geos.forEach(o => { o.ly.forEach(i => used.add(i)); o.texts.forEach(t => used.add(t.l)); }); D.three?.parts.forEach(p => used.add(p.l));
  const ids = [...used].sort((a, b) => D.layers[a].name.localeCompare(D.layers[b].name, 'zh-Hant'));
  const rows = ids.map(i => { const y = D.layers[i], s = el('i', { className: 'sw' }); s.style.background = css(y.color); return el('label', { className: 'row' }, el('span', { textContent: y.name }), s, el('input', { type: 'checkbox', checked: !hidden.has(i), onchange(e) { pushL(); e.target.checked ? hidden.delete(i) : hidden.add(i); saveL(); } })); });
  const sync = () => ids.forEach((i, n) => { rows[n].querySelector('input').checked = !hidden.has(i); }), act = f => () => { f(); sync(); saveL(); };
  const q = ids.length > 10 ? el('input', { id: 'q', type: 'search', placeholder: '篩選圖層名稱', oninput(e) { const k = e.target.value.toLowerCase(); rows.forEach((r, n) => { r.hidden = !D.layers[ids[n]].name.toLowerCase().includes(k); }); } }) : null;
  sheet('圖層', el('div', { className: 'btns' }, el('button', { textContent: '全部開', onclick: act(() => { pushL(); hidden.clear(); }) }), el('button', { textContent: '全部關', onclick: act(() => { pushL(); ids.forEach(i => hidden.add(i)); }) }), el('button', { textContent: '回上一步', onclick: act(() => { if (past.length) hidden = past.pop(); }) })),
    el('p', { className: 'note', textContent: '也可以直接點圖上的線或物件，再選「關閉此圖層」。' }), q, ...rows);
}

$('b-find').onclick = () => {
  const out = el('div'), q = el('input', { id: 'q', type: 'search', placeholder: '輸入圖上的字，例如 G13', autocomplete: 'off', autocapitalize: 'off', spellcheck: false });
  const norm = s => s.normalize('NFKC').toLowerCase().replace(/\s/g, '');
  q.oninput = () => {
    const k = norm(q.value); if (!k || !D) return out.replaceChildren(); const ps = (D.three?.parts || []).filter(p => p.name && !hidden.has(p.l) && norm(p.name).includes(k)).slice(0, 60);
    const r = D.geos.flatMap((o, i) => o.texts.filter(t => !hidden.has(t.l) && norm(t.s).includes(k)).map(t => [t, i])); r.sort((a, b) => norm(a[0].s).length - norm(b[0].s).length);
    out.replaceChildren(el('p', { className: 'note', textContent: r.length + ps.length ? '找到 ' + (r.length + ps.length) + ' 處' + (r.length > 80 ? '，列出前 80 處' : '') : '找不到。如果字在圖上看得到，可能是被炸開成線條。' }),
      ...ps.map(p => el('button', { className: 'row', async onclick() { close(); if (!in3) await setTab(D.geos.length); sel3 = p; V3.focus(p); tip3(); } }, el('span', {}, p.name, el('small', { textContent: '3D 物件，' + D.layers[p.l].name })))),
      ...r.slice(0, 80).map(([t, i]) => el('button', { className: 'row', onclick() { close(); if (i !== tab) setTab(i); const L = textW(t) * (1 - t.ha) / 2; mark = { x: t.x + L * Math.cos(t.r), y: t.y + L * Math.sin(t.r), h: t.h }; cam = { x: mark.x, y: mark.y, k: 22 / t.h }; full(); setTimeout(() => { mark = null; blit(); }, 3500); } }, el('span', {}, t.s, el('small', { textContent: (D.geos.length > 1 ? D.geos[i].name + '，' : '') + '圖層 ' + D.layers[t.l].name })))));
  };
  sheet('找字', q, out); q.focus();
};

async function setTab(i) {
  if (i === D.geos.length && !D.three) return no3();
  const to3 = i === D.geos.length; if (to3 || in3) mode = ann = ''; mp = []; mvp = sel = rec = sel3 = null; m3 = false; in3 = false; bar(); in3 = to3; tab = i; G = in3 ? null : D.geos[i]; document.body.classList.toggle('three', in3); tabs();
  if (!in3) { V3?.show(false); tip(); if (W && G) fit(G.ext); return; }
  $('tip').hidden = true;
  try {
    if (!V3) { busy('準備 3D'); const { create3D } = await import('./view3d.js?v=' + BUILD); V3 = create3D($('gl'), $('ov'), hook3); }
    if (V3.data !== D) { V3.load(D.three); V3.data = D; } V3.measure(false); V3.setHidden(hidden); V3.show(true); bar3(); tip3();
  } catch (e) { fail(cur?.name || '3D', Error('這支手機無法顯示 3D：' + (e.message || e))); }
  busy();
}
function no3() { // 沒有 3D 物件時說明原因
  const n = D.note || {}, l = [];
  if (n.bad) l.push('圖裡有 ' + n.bad + ' 個 3D 實體，但資料讀不出來。請在 AutoCAD 另存成 2018 DWG 再試；或輸入 STLOUT 匯出 STL，也能開。');
  if (n.xref?.length) l.push('這張圖用了外部參考：' + n.xref.join('、') + '。3D 模型可能在那些檔案裡，請直接開那些檔，或先在 AutoCAD 併入（BIND）。');
  if (n.proxy) l.push('有 ' + n.proxy + ' 個其他軟體的專用物件（例如 Civil 3D、建築外掛），手機讀不了。請先在 AutoCAD 炸開，或匯出成 3D 實體。');
  if (!l.length) l.push('這張圖裡只有平面線條，沒有 3D 實體、網格或 3D 面。');
  sheet('這張圖沒有可顯示的 3D', ...l.map(t => el('p', { textContent: t })), el('p', { className: 'note', textContent: '可以開的 3D：AutoCAD 3D 實體（DWG、DXF）、Revit 匯出的 IFC、STL、OBJ。' }), el('div', { className: 'btns' }, el('button', { textContent: '看 3D 示範模型', onclick() { close(); demo(); } })));
}
function tabs() { const t = $('tabs'), n = D ? [...D.geos.map(o => o.name), '3D'] : []; t.hidden = n.length < 2; if (!t.hidden) t.replaceChildren(...n.map((o, i) => el('button', { textContent: o, className: i === tab ? 'on' : '', onclick() { close(); setTab(i); } }))); }

/* ---------- 3D ---------- */
const vol = v => { const u = uk(); v *= sf ** 3; if (!u) return fmt(v) + '（單位未設）'; v *= u ** 3 / 1e6; return v >= .001 ? v.toFixed(3) + ' m³' : fmt(v * 1e6) + ' cm³'; };
const r3 = r => [len(r.d), 'ΔX ' + len(Math.abs(r.v[0])) + '，ΔY ' + len(Math.abs(r.v[1])) + '，ΔZ ' + len(Math.abs(r.v[2]))];
let live3 = { n: 0 };
const hook3 = {
  light: () => light, css, snap: () => SN, down() { if (!$('sheet').hidden) close(); },
  live(r) { live3 = r; tip3(); }, pick(p) { sel3 = p; tip3(); },
  done(r) { live3 = r; if (r.n === 2 && cur) { const [a, b] = r3(r); (cur.rec ||= []).push({ t: Date.now(), k: '3D 距離', a, b }); saveMeta(); } tip3(); },
  cross(c, x, y, z, s, w) { c.strokeStyle = light ? '#111' : '#fff'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x - 40, y); c.lineTo(x + 40, y); c.moveTo(x, y - 40); c.lineTo(x, y + 40); c.stroke(); const free = s === '面上', K = free ? '#5a6270' : MK; if (!free) { c.strokeStyle = MK; c.lineWidth = 3; c.strokeRect(x - 11, y - 11, 22, 22); } c.font = '600 15px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; const q = c.measureText(s).width + 20, tx = Math.min(w - q / 2 - 6, Math.max(q / 2 + 6, x)), ty = y - 60 < $('tip').offsetHeight + 28 ? y + 60 : y - 60; c.fillStyle = K; c.beginPath(); c.roundRect(tx - q / 2, ty - 14, q, 28, 14); c.fill(); c.fillStyle = free ? '#fff' : '#06240f'; c.fillText(s, tx, ty + .5); }
};
function measure3(v) { m3 = v; sel3 = null; live3 = { n: 0 }; V3.measure(v); bar3(); tip3(); }
function tip3() {
  if (!in3) return;
  if (m3) { if (live3.n > 1) { const [a, b] = r3(live3); return box(a, b, el('button', { textContent: '複製', onclick(e) { copy('3D 距離 ' + a + '，' + b, e.target); } }), X(() => measure3(false))); } return box('對準' + (live3.n ? '第二點' : '第一點'), '按住模型滑動對點；從空白處拖曳可旋轉', X(() => measure3(false))); }
  const p = sel3; if (!p) { $('tip').hidden = true; return; }
  const y = D.layers[p.l].name, lay = f => () => { pushL(); f(); V3.unpick(); saveL(); }, sz = [3, 4, 5].map(i => len(p.bb[i] - p.bb[i - 3])).join(' × ');
  const a = p.vol > 0 ? '體積 ' + vol(p.vol) : p.name || p.k, b = [p.vol > 0 ? p.name || p.k : '', p.area ? '表面積 ' + areaT(p.area) : '', '外形 ' + sz, (D.ifc ? '類別 ' : '圖層 ') + y].filter(Boolean).join('；');
  box(a, b, el('button', { textContent: '隱藏物件', onclick() { V3.hide(p); sel3 = null; bar3(); tip3(); } }), el('button', { textContent: '關閉此圖層', onclick: lay(() => hidden.add(p.l)) }), el('button', { textContent: '只看此圖層', onclick: lay(() => { hidden = new Set(D.layers.keys()); hidden.delete(p.l); }) }), el('button', { textContent: '複製', onclick(e) { copy(a + '；' + b, e.target); } }), X(() => { sel3 = null; V3.unpick(); tip3(); }));
}
function bar3() {
  const t = $('tools'), on = (n, c) => ({ textContent: n, className: c ? 'on' : '' }), s = V3.section(), n = V3.hiddenCount(); t.hidden = false; $('b-measure').setAttribute('aria-pressed', m3);
  t.replaceChildren(...[el('div', { className: 'seg' }, ...['等角', '上', '前', '後', '左', '右'].map(v => el('button', { textContent: v, onclick: () => V3.view(v) }))),
    s ? el('div', { className: 'cut' }, el('input', { id: 'cut', type: 'range', min: 0, max: 1000, value: s.f * 1000, ariaLabel: '剖切位置', oninput(e) { V3.section({ f: e.target.value / 1000 }); lv(); } }), el('output', { id: 'lv' })) : null,
    s ? el('div', { className: 'acts' }, ...['X', 'Y', 'Z'].map((v, i) => el('button', { ...on(v + ' 向', s.a === i), onclick() { V3.section({ a: i }); bar3(); } })), el('button', { textContent: '反向', onclick() { V3.section({ s: -s.s }); bar3(); } }), el('button', { textContent: '結束剖切', onclick() { V3.section(null); bar3(); } }))
      : el('div', { className: 'acts' }, ...['著色', '透明', '線框'].map(v => el('button', { ...on(v, V3.mode() === v), onclick() { V3.mode(v); bar3(); } })), el('button', { textContent: '剖切', onclick() { V3.section({}); bar3(); } }), n ? el('button', { textContent: '顯示隱藏的 ' + n + ' 個', onclick() { V3.unhide(); bar3(); } }) : null,
        m3 ? el('button', { textContent: '退一點', onclick: () => V3.undo() }) : null, el('button', { textContent: '單位 ' + (unit || '未設'), onclick() { const k = Object.keys(UNITS); unit = k[(k.indexOf(unit) + 1) % 3]; if (cur) { cur.unit = unit; saveMeta(); } bar3(); tip3(); } }), el('button', { textContent: '鎖點', onclick: snapSheet }), el('button', { textContent: '紀錄', onclick: recSheet }))].filter(Boolean)); if (s) lv();
}
const lv = () => { const s = V3.section(), u = uk(), v = V3.level() * sf; $('lv').textContent = 'XYZ'[s.a] + ' ' + (u ? (v * u / 100).toFixed(2) + ' m' : fmt(v)); };

const big = v => { document.body.classList.toggle('big', v); $('unbig').hidden = !v; };
$('unbig').onclick = () => big(false);
$('b-more').onclick = () => sheet('更多', ...[
  ...(in3 ? [] : [['註記', '在圖上手繪、畫箭頭、方框、寫字', () => { quit(); ann = '手繪'; bar(); tip(); }]]), ['匯出圖片', '把目前畫面連同量測、註記存成圖片', shot], ['量測紀錄', '這張圖量過的尺寸', recSheet], ['鎖點設定', '選擇要吸附哪些點', snapSheet],
  [light ? '改成黑底' : '改成白底', '大太陽下白底比較清楚', () => { light = !light; store.set('light', light); in3 ? V3.look() : full(); }], ['全螢幕看圖', '收起上下工具列', () => big(true)]
].map(([a, b, f]) => el('button', { className: 'row', onclick() { close(); f(); } }, el('span', {}, a, el('small', { textContent: b })))), el('p', { className: 'note', textContent: '版本 ' + BUILD }));

function shot() {
  if (!G && !in3) return; if (!in3) full();
  (in3 ? V3.shot() : cv).toBlob(b => {
    if (!b) return sheet('匯出圖片', el('p', { textContent: '圖片產生失敗，請縮小畫面再試。' }));
    const n = (cur?.name || '圖面').replace(/\.\w+$/, '') + '.png', f = new File([b], n, { type: 'image/png' }), im = el('img', { src: URL.createObjectURL(b), alt: '目前畫面' }); let ok = false; try { ok = navigator.canShare?.({ files: [f] }); } catch { }
    sheet('匯出圖片', ok ? el('div', { className: 'btns' }, el('button', { className: 'on', textContent: '分享或儲存', onclick: () => navigator.share({ files: [f] }).catch(() => { }) })) : null, el('p', { className: 'note', textContent: '也可以長按圖片，選「儲存到照片」。' }), im);
  }, 'image/png');
}

$('b-files').onclick = files;
async function files() {
  const l = (await all('meta').catch(() => [])).sort((a, b) => b.t - a.t);
  sheet('圖檔', el('label', { className: 'pri pick wide' }, '從手機選圖檔', picker(el('input', { type: 'file', multiple: true, ariaLabel: '從手機選圖檔' }))), ...(l.length ? l.map(d => {
    const rm = el('button', { className: 'red', textContent: '刪除' }); rm.onclick = async () => { if (rm.dataset.s) { await Promise.all(['meta', 'raw', 'model'].map(s => del(s, d.id))); if (cur?.id === d.id) demo(); files(); } else { rm.dataset.s = 1; rm.textContent = '確定刪除'; setTimeout(() => { delete rm.dataset.s; rm.textContent = '刪除'; }, 3000); } };
    return el('div', { className: 'row' }, el('button', { onclick: () => { close(); load(d); } }, d.name + (cur?.id === d.id ? '（目前）' : ''), el('small', { textContent: new Date(d.t).toLocaleDateString('zh-TW') + '，' + (d.size / 1048576).toFixed(1) + ' MB' })), rm);
  }) : [el('p', { className: 'note', textContent: '可以開 DWG、DXF、IFC、STL、OBJ。LINE 收到的圖，先在 LINE 按「分享」存到「檔案」，再回來這裡選。開過的圖會列在這裡。' })]),
    cur?.id === 'demo' ? null : el('div', { className: 'btns' }, el('button', { textContent: '看示範圖', onclick() { close(); demo(); } })));
}

/* ---------- 開檔 ---------- */
const busy = s => { $('busy').hidden = !s; if (s) $('step').textContent = s; };
const fail = (n, e) => sheet('打不開這個檔案', el('p', { textContent: n }), el('p', { className: 'note', textContent: e.message || String(e) }));
function show(m, meta) {
  D = m; cur = meta; mode = ann = ''; past = []; mark = null; cost = 0; fin = false; pv = finger = null; sf = meta.sf || 1; const fu = { 4: 'mm', 5: 'cm', 6: 'm' }[m.units]; unit = meta.unit || m.guess || fu || null; hint = !meta.unit && m.guess && m.guess !== fu ? fu : null; if (!meta.unit && m.guess && !fu) hint = '未設定';
  const h = meta.hidden && new Set(meta.hidden); hidden = new Set(m.layers.flatMap((y, i) => (h ? h.has(y.name) : y.off) ? [i] : []));
  $('name').textContent = meta.name; D.ifc = /\.ifc$/i.test(meta.name); const ready = setTab(m.three && (m.three.first || !m.geos.length) ? m.geos.length : 0);
  if (m.trunc) sheet('圖太大', el('p', { textContent: '這張圖的線條超過手機能負荷的量，只顯示了一部分。請在 AutoCAD 分樓層另存後再開。' }));
  else if (m.three?.bad) sheet('部分 3D 物件無法完整顯示', el('p', { textContent: '有 ' + m.three.bad + ' 個物件含有不支援的曲面，或資料讀不出來，畫面上可能缺少或只有近似形狀，體積也不可靠。' }));
  return ready;
}
async function load(d) {
  busy('開啟 ' + d.name); stage({ name: d.name, at: '開啟' });
  try {
    let m = await get('model', d.id).catch(() => null);
    if (!m || m.ver !== VER) { const raw = await get('raw', d.id); if (!raw) throw Error('手機裡找不到這個檔案，請重新開啟原檔'); m = await parseFile(raw, d.name); put('model', d.id, m).catch(() => { }); }
    await show(m, d); store.set('last', d.id); setTimeout(() => stage(null), 1500);
  } catch (e) { stage(null); fail(d.name, e); }
  busy();
}
$('ver').textContent = '版本 ' + BUILD;
// 選檔一律用真正的檔案欄位蓋在按鈕上，手指直接點到它，手機一定會跳出選檔視窗
function picker(i) { i.onclick = () => stage({ at: '選擇檔案' }); i.oncancel = () => stage(null); i.onchange = opened; return i; }
picker($('file'));
document.addEventListener('visibilitychange', () => { if (!document.hidden && store.get('stage')?.at === '選擇檔案') setTimeout(() => store.get('stage')?.at === '選擇檔案' && stage(null), 4000); });
async function opened(e) {
  const fs = [...e.target.files]; e.target.value = ''; close(); let err = null;
  navigator.storage?.persist?.().catch(() => { });
  for (const f of fs) {
    busy('讀取 ' + f.name);
    try {
      if (/\.rvt$/i.test(f.name)) throw Error('RVT 只有 Revit 讀得懂。請在 Revit 用「匯出 > IFC」，再開那個 .ifc 檔。');
      if (!/\.(dwg|dxf|ifc|stl|obj)$/i.test(f.name)) throw Error('只能開 DWG、DXF、IFC、STL、OBJ。');
      const old = (await all('meta').catch(() => [])).find(d => d.name === f.name), raw = await f.arrayBuffer();
      const d = { ...(old || { id: 'f' + Date.now() + Math.random().toString(36).slice(2, 6) }), name: f.name, size: f.size, t: Date.now() };
      stage({ name: f.name, at: '讀取檔案' }); let kept = true;
      try { await put('raw', d.id, raw); await put('meta', d.id, d); await del('model', d.id); } catch { kept = false; }
      const m = await parseFile(raw, f.name); stage({ name: f.name, at: '畫出圖面' });
      await show(m, d); store.set('last', kept ? d.id : null); if (kept) put('model', d.id, m).catch(() => { });
      else err = [f.name, Error('圖打開了，但手機空間不足，沒辦法留存，下次要重新選檔。')];
      setTimeout(() => stage(null), 1500);
    } catch (x) { stage(null); err = [f.name, x]; }
  }
  busy(); if (err) fail(...err);
}
async function demo() {
  busy('載入示範圖'); store.set('last', null);
  try { const { demoDXF } = await import('./demo.js?v=' + BUILD); await show(await parseFile(new TextEncoder().encode(demoDXF()).buffer, 'demo.dxf'), { id: 'demo', name: '示範圖（非真實圖面）' }); } catch (e) { fail('示範圖', e); }
  busy();
}
(async () => { // 啟動：若上次中途被中斷，先不自動開同一張，避免一直重來
  const cut = store.get('stage'); stage(null); const id = store.get('last'), d = id && !cut && await get('meta', id).catch(() => null);
  await (d ? load(d) : demo());
  if (cut) sheet('上次開圖被中斷', el('p', { textContent: (cut.name ? '「' + cut.name + '」' : '') + '在「' + cut.at + '」這一步時，頁面被手機重新載入了，多半是記憶體不足。' }), el('p', { className: 'note', textContent: '圖檔若已存進來，可以從「圖檔」再開一次。還是不行的話，請截圖這個畫面。' }), el('div', { className: 'btns' }, el('button', { className: 'on', textContent: '看已存的圖檔', onclick: files })));
})();
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
