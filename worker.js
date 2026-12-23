// 圖檔解析：DWG 先在本機轉成 DXF，再展開成線段與文字。全程不連網。
import { tessellate, unscramble } from './acis.js?v=13';
import { readSTL, readOBJ, readIFC } from './models.js?v=13';
const VER = 5, MAXPTS = 6e6;
let dwgMod = null;

self.onmessage = async ev => {
  const { id, buf, name = '', conv, sab: given, top } = ev.data; if (given && top) given.top = new Set(top);
  try {
    let u8 = new Uint8Array(buf), sab = given || null;
    const ext = (/\.(\w+)$/.exec(name) || [])[1]?.toLowerCase();
    if (ext === 'stl' || ext === 'obj' || ext === 'ifc') {
      postMessage({ id, step: '讀取 3D 模型' });
      const m = ext === 'stl' ? readSTL(u8) : ext === 'obj' ? readOBJ(new TextDecoder().decode(u8)) : await readIFC(u8, s => postMessage({ id, step: s }));
      if (!m.three.parts.length) throw Error('檔案裡沒有可顯示的 3D 物件');
      return post(id, { ver: VER, trunc: false, geos: [], ...m });
    }
    const head = String.fromCharCode(...u8.subarray(0, 22));
    if (/^AC10\d\d/.test(head)) {
      postMessage({ id, step: '轉換 DWG' });
      [u8, sab] = await dwg2dxf(u8, s => postMessage({ id, step: s }));
      if (conv) { // 轉檔與展開分開在兩個背景程式做，轉完整個釋放，手機才不會記憶體不足
        postMessage({ id, dxf: u8.buffer, sab, top: sab?.top ? [...sab.top] : null }, [u8.buffer]); return;
      }
    } else if (head.startsWith('AutoCAD Binary DXF')) {
      throw Error('這是二進位 DXF，請改存成一般（ASCII）DXF 或 DWG');
    }
    postMessage({ id, step: '展開圖面' });
    const m = parse(decode(u8), sab);
    if (!m.geos.length && !m.three) throw Error(m.note?.proxy ? '檔案裡只有其他軟體的專用物件（' + m.note.proxy + ' 個），手機讀不了。請先在 AutoCAD 炸開或匯出成 3D 實體。' : '檔案裡沒有可顯示的圖元');
    post(id, m);
  } catch (e) {
    postMessage({ id, error: String(e && e.message || e) });
  }
};

function post(id, m) {
  const t = m.geos.flatMap(g => ['pts', 'st', 'ct', 'ly', 'lt', 'co', 'fl', 'bb', 'arcs'].map(k => g[k].buffer));
  if (m.three) for (const p of m.three.parts) t.push(p.pos.buffer, p.nor.buffer, p.edg.buffer);
  postMessage({ id, model: m }, [...new Set(t)]);
}

function solids(file) { // 從 DWG 直接取 3D 實體的原始資料（轉 DXF 會損失精度）
  const out = new Map(), r = dwgMod.dwg_read_file(file), d = r.data; if (!d) return out;
  for (let i = 0, n = dwgMod.dwg_get_num_objects(d); i < n; i++) {
    const o = dwgMod.dwg_get_object(d, i); if (!/^(3DSOLID|REGION|BODY|\w*SURFACE)$/.test(dwgMod.dwg_object_get_dxfname(o))) continue;
    const e = dwgMod.dwg_object_to_entity_tio(o); if (!e) continue;
    const g = k => dwgMod.dwg_dynapi_entity_value(e, k)?.data, p = g('acis_data'), z = g('sab_size');
    let b = p ? z > 0 ? Uint8Array.from(dwgMod.dwg_ptr_to_unsigned_char_array(p, z)) : dwgMod.UTF8ToString?.(p) : dwgMod.dwg_object_get_acds_sab?.(o); if (b && typeof b !== 'string') b = Uint8Array.from(b);
    if (b) { const h = dwgMod.dwg_obj_get_handle_value(o).toString(16).toUpperCase(); out.set(h, b); if (dwgMod.dwg_object_entity_get_entmode(dwgMod.dwg_object_to_entity(o)) === 2) (out.top ||= new Set()).add(h); }
  }
  dwgMod.dwg_free?.(d); return out;
}

async function dwg2dxf(u8, step) {
  if (!dwgMod) {
    const f = (await import('./libredwg-web.js')).default;
    dwgMod = await f({ print() {}, printErr() {}, locateFile: p => new URL(p + '?v=13', import.meta.url).href });
  }
  const FS = dwgMod.FS;
  let out, sab = null;
  try {
    FS.writeFile('a.dwg', u8);
    const err = dwgMod.dwg_write_dxf('a.dwg', 'a.dxf');
    if (FS.analyzePath('a.dxf').exists) out = FS.readFile('a.dxf');
    if (!out || out.length < 200) throw Error('代碼 ' + err);
  } catch (e) {
    dwgMod = null;
    throw Error('這個 DWG 讀不出來，請在 AutoCAD 另存成 DXF 再開（' + (e.message || e) + '）');
  }
  FS.unlink('a.dxf');
  if (mentions(out, ['3DSOLID', 'REGION', 'BODY', 'SURFACE'])) { step('解析 3D 實體'); try { sab = solids('a.dwg'); } catch { sab = null; } }
  FS.unlink('a.dwg');
  return [out, sab];
}


function mentions(u8, words) { // 直接在位元組裡找整行關鍵字，不必先轉成字串
  const w = words.map(x => [...x].map(c => c.charCodeAt(0)));
  for (let i = u8.indexOf(10); i >= 0 && i < u8.length; i = u8.indexOf(10, i + 1)) { const e = u8[i - 1] === 13 ? i - 1 : i; for (const k of w) { const p = e - k.length; if (u8[p] !== k[0]) continue; let q = 1; while (q < k.length && u8[p + q] === k[q]) q++; if (q === k.length && !(k[0] !== 83 && u8[p - 1] !== 10)) return true; } }
  return false;
}
function decode(u8) {
  const head = new TextDecoder('latin1').decode(u8.subarray(0, 20000));
  const cp = (/\$DWGCODEPAGE\s+3\s+(\S+)/.exec(head) || [])[1] || '';
  const tryDec = (n, fatal) => { try { return new TextDecoder(n, { fatal }).decode(u8); } catch { return null; } };
  const utf = tryDec('utf-8', true);
  if (utf !== null) return utf;
  const map = { 950: 'big5', 936: 'gbk', 932: 'shift_jis', 949: 'euc-kr' };
  const k = map[(/(\d+)$/.exec(cp) || [])[1]];
  if (k) return tryDec(k, false);
  // 台灣舊圖常標 1252、內容其實是 Big5
  return tryDec('big5', true) ?? tryDec('windows-1252', false);
}

function aci(i) {
  const f = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x3f5fff, 0xff00ff, -1, 0x808080, 0xc0c0c0];
  if (i < 10) return i < 1 ? -1 : f[i];
  if (i >= 250) { const g = [51, 91, 132, 173, 214, 255][i - 250]; return g << 16 | g << 8 | g; }
  const h = (Math.floor(i / 10) - 1) * 15, v = [1, .74, .51, .41, .31][(i % 10) >> 1], s = i % 2 ? .5 : 1;
  const c = n => { const k = (n + h / 60) % 6; return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return c(5) << 16 | c(3) << 8 | c(1);
}

const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

function cleanText(s) {
  return s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\M\+\d([0-9A-Fa-f]{4})/g, (_, h) => { try { return new TextDecoder('big5').decode(new Uint8Array([parseInt(h.slice(0, 2), 16), parseInt(h.slice(2), 16)])); } catch { return ''; } })
    .replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%[uok]/gi, '').replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(+d)).replace(/%%%/g, '%');
}
function cleanM(s) {
  return cleanText(s).replace(/\\\\/g, '\u0001').replace(/\\P/g, '\n').replace(/\\~/g, ' ')
    .replace(/\\S([^;]*);/g, (_, a) => a.replace(/[\^#]/, '/'))
    .replace(/\\[ACHQTWFfp][^;]*;/g, '').replace(/\\[LlOoKkNX]/g, '').replace(/\\([{}])/g, (_, b) => b === '{' ? '\u0002' : '\u0003')
    .replace(/[{}]/g, '').replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}');
}

/* ---------- 3D：4x3 矩陣 [x軸, y軸, z軸, 平移] ---------- */
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const ap = (m, x, y, z) => [m[0] * x + m[3] * y + m[6] * z + m[9], m[1] * x + m[4] * y + m[7] * z + m[10], m[2] * x + m[5] * y + m[8] * z + m[11]];
const mul3 = (a, b) => { const o = []; for (let i = 0; i < 4; i++) { const p = ap(a, b[3 * i], b[3 * i + 1], b[3 * i + 2]); for (let k = 0; k < 3; k++) o.push(i < 3 ? p[k] - a[9 + k] : p[k]); } return o; };
function ocs(n) { const l = Math.hypot(...n) || 1, [x, y, z] = n.map(v => v / l); if (x === 0 && y === 0 && z > 0) return I3; let a = Math.abs(x) < 1 / 64 && Math.abs(y) < 1 / 64 ? [z, 0, -x] : [-y, x, 0]; const q = Math.hypot(...a); a = a.map(v => v / q); return [...a, y * a[2] - z * a[1], z * a[0] - x * a[2], x * a[1] - y * a[0], x, y, z, 0, 0, 0]; }
export class Scene { // 累積 3D 物件；座標以第一點為原點存成 32 位元，避免大座標抖動
  constructor() { this.parts = []; this.org = null; this.open = new Map(); this.bad = 0; }
  o(p) { return this.org ||= [...p]; }
  add(k, l, c, pos, nor, edg, x = {}) { const o = pos.length ? this.o(pos) : this.o(edg), f = a => { const r = new Float32Array(a.length); for (let i = 0; i < a.length; i++) r[i] = a[i] - o[i % 3]; return r; }; this.parts.push({ k, l, c, pos: f(pos), nor: Float32Array.from(nor), edg: f(edg), ...x }); }
  bag(k, l, c) { const q = k + l + '/' + c; let b = this.open.get(q); if (!b) this.open.set(q, b = { k, l, c, pos: [], nor: [], edg: [] }); return b; }
  face(b, ...P) { const a = P[0]; for (let i = 1; i < P.length - 1; i++) { const p = P[i], q = P[i + 1], u = p.map((v, k) => v - a[k]), v = q.map((x, k) => x - a[k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n); if (!(l > 0)) continue; b.pos.push(...a, ...p, ...q); for (let z = 0; z < 3; z++) b.nor.push(n[0] / l, n[1] / l, n[2] / l); } }
  line(b, P) { for (let i = 1; i < P.length; i++) b.edg.push(...P[i - 1], ...P[i]); }
  end() { for (const b of this.open.values()) if (b.pos.length || b.edg.length) this.add(b.k, b.l, b.c, b.pos, b.nor, b.edg); this.open.clear(); return this.parts.length ? { org: this.org, parts: this.parts, bad: this.bad } : null; }
}

function parse(txt, sab) {
  let pos = 0, code = 0, val = '';
  const L = txt.length;
  const line = () => { let e = txt.indexOf('\n', pos); if (e < 0) e = L; const s = txt.slice(pos, txt.charCodeAt(e - 1) === 13 ? e - 1 : e); pos = e + 1; return s; };
  const next = () => { if (pos >= L) return false; code = parseInt(line(), 10); val = line(); return true; };

  const layers = [], lmap = new Map();
  const layerId = n => { let i = lmap.get(n); if (i === undefined) { i = layers.length; layers.push({ name: n, color: -1, off: false }); lmap.set(n, i); } return i; };
  const blocks = new Map();
  let units = 0; const hd = { $LTSCALE: 1, $PDMODE: 0, $PDSIZE: 0 }, lts = new Map(), sty = new Map(), pats = [null], pk = new Map(), dims = []; let nThick = 0;
  const stat = {}, xref = [], acds = new Map(), keep = [], sc = new Scene();
  const lh = new Map(), br = new Map(), paper = [], lays = []; // 圖層代號、圖塊代號、圖紙空間、配置

  // 輸出緩衝
  let curLT = 0, pts, np, st, ct, lt, ly, co, fl, bb, texts, arcs, vps, total = 0, trunc = false;
  const begin = () => { pts = new Float64Array(1 << 14); np = 0; st = []; ct = []; lt = []; ly = []; co = []; fl = []; bb = []; texts = []; arcs = []; vps = []; };
  begin();
  const poly = (xy, M, l, c, flag) => {
    const n = xy.length >> 1;
    if (n < 1) return;
    if (total + np + xy.length > MAXPTS * 2) { trunc = true; return; }
    if (np + xy.length > pts.length) { const q = new Float64Array(Math.max(pts.length * 2, np + xy.length)); q.set(pts); pts = q; }
    let a = Infinity, b = Infinity, C = -Infinity, d = -Infinity;
    const s0 = np;
    for (let i = 0; i < n; i++) {
      const X = xy[2 * i], Y = xy[2 * i + 1];
      const x = M[0] * X + M[2] * Y + M[4], y = M[1] * X + M[3] * Y + M[5];
      if (!isFinite(x) || !isFinite(y)) { np = s0; return; }
      pts[np++] = x; pts[np++] = y;
      if (x < a) a = x; if (x > C) C = x; if (y < b) b = y; if (y > d) d = y;
    }
    st.push(s0 >> 1); ct.push(n); lt.push(curLT); ly.push(l); co.push(c); fl.push(flag); bb.push(a, b, C, d);
  };

  // 讀一個圖元的所有群碼
  const read = () => { const e = { t: val.trim(), g: [] }; while (next() && code !== 0) if (code < 1000 && (!(code >= 330 && code <= 369) || ((code === 330 || code === 331) && (e.t === 'LAYOUT' || e.t === 'VIEWPORT')))) e.g.push(code, val); return e; };
  const num = (e, c, d = 0) => { const g = e.g; for (let i = 0; i < g.length; i += 2) if (g[i] === c) return parseFloat(g[i + 1]); return d; };
  const str = (e, c, d = '') => { const g = e.g; for (let i = 0; i < g.length; i += 2) if (g[i] === c) return g[i + 1]; return d; };
  const list = (e, cx, cy) => { const r = [], g = e.g; for (let i = 0; i < g.length; i += 2) if (g[i] === cx) r.push(+g[i + 1], 0); else if (g[i] === cy && r.length) r[r.length - 1] = +g[i + 1]; return r; };
  const nums = (e, c) => { const r = [], g = e.g; for (let i = 0; i < g.length; i += 2) if (g[i] === c) r.push(+g[i + 1]); return r; };

  const readFull = () => { // 含 VERTEX / ATTRIB 子圖元；結束時 code/val 停在下一個 0
    const e = read();
    if (e.t === 'POLYLINE' || (e.t === 'INSERT' && num(e, 66) === 1)) {
      e.sub = [];
      while (code === 0 && (val.trim() === 'VERTEX' || val.trim() === 'ATTRIB')) e.sub.push(read());
      if (code === 0 && val.trim() === 'SEQEND') read();
    }
    return e;
  };

  const arcPts = (cx, cy, r, a0, a1, out = []) => { // 弧度，逆時針為正
    const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI * 2) * 72));
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a)); }
    return out;
  };
  const bulgePts = (v, closed) => { // v: [x,y,b,...]
    const out = [], n = v.length / 3;
    for (let i = 0; i < n; i++) {
      const x = v[3 * i], y = v[3 * i + 1], b = v[3 * i + 2];
      out.push(x, y);
      if (b && (closed || i < n - 1)) {
        const j = (i + 1) % n, X = v[3 * j], Y = v[3 * j + 1], th = 4 * Math.atan(b), ch = Math.hypot(X - x, Y - y);
        if (ch > 0) {
          const r = ch / 2 / Math.sin(th / 2), m = r * Math.cos(th / 2);
          const cx = (x + X) / 2 - (Y - y) / ch * m, cy = (y + Y) / 2 + (X - x) / ch * m, a = Math.atan2(y - cy, x - cx);
          const p = arcPts(cx, cy, Math.abs(r), a, a + th); out.push(...p.slice(2, -2));
        }
      }
    }
    if (closed && n > 1) out.push(v[0], v[1]);
    return out;
  };
  const splinePts = (deg, kn, cp, w) => {
    const n = cp.length >> 1; if (n < 2) return cp;
    if (kn.length < n + deg + 1) return cp;
    const N = Math.min(400, Math.max(16, n * 6)), a = kn[deg], b = kn[n], out = [];
    for (let s = 0; s <= N; s++) {
      const u = Math.min(a + (b - a) * s / N, b - (b - a) * 1e-9);
      let k = deg; while (k < n - 1 && u >= kn[k + 1]) k++;
      const d = [];
      for (let j = 0; j <= deg; j++) { const i = j + k - deg, W = w[i] || 1; d.push([cp[2 * i] * W, cp[2 * i + 1] * W, W]); }
      for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
        const i = j + k - deg, q = kn[i + deg - r + 1] - kn[i], t = q ? (u - kn[i]) / q : 0;
        for (let z = 0; z < 3; z++) d[j][z] = (1 - t) * d[j - 1][z] + t * d[j][z];
      }
      out.push(d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]);
    }
    return out;
  };
  const ellPts = (cx, cy, mx, my, q, a, b) => { const out = [], n = Math.max(8, Math.ceil(Math.abs(b - a) / 6.283 * 72)); for (let i = 0; i <= n; i++) { const t = a + (b - a) * i / n, c = Math.cos(t), s = Math.sin(t) * q; out.push(cx + mx * c - my * s, cy + my * c + mx * s); } return out; };

  const addText = (s, x, y, h, r, w, ha, va, M, l, c) => {
    s = s.trimEnd(); if (!s.trim() || !(h > 0)) return;
    const X = M[0] * x + M[2] * y + M[4], Y = M[1] * x + M[3] * y + M[5];
    if (!isFinite(X) || !isFinite(Y)) return;
    const ca = Math.cos(r), sa = Math.sin(r);
    const ux = M[0] * ca + M[2] * sa, uy = M[1] * ca + M[3] * sa, vx = -M[0] * sa + M[2] * ca, vy = -M[1] * sa + M[3] * ca;
    const sx = Math.hypot(ux, uy), sy = Math.hypot(vx, vy);
    let R = Math.atan2(uy, ux);
    if (ux * vy - uy * vx < 0 && Math.cos(R) < -.01) { R += Math.PI; ha = 2 - ha; } // 鏡射後保持可讀
    texts.push({ s, x: X, y: Y, h: h * sy, r: R, w: (w || 1) * sx / (sy || 1), ha, va, l, c });
  };
  const mtextLines = (s, h, width) => {
    const out = [];
    for (const ln of s.split('\n')) {
      if (!(width > h * 2)) { out.push(ln); continue; }
      let cur = '', cw = 0;
      for (const ch of ln) { const q = h * (ch.charCodeAt(0) > 0x2e80 ? 1.3 : .8); if (cw + q > width * 1.08 && cur) { out.push(cur); cur = ''; cw = 0; } cur += ch; cw += q; }
      out.push(cur);
    }
    return out;
  };

  let is3d = false, nSolid = 0, nFlat = 0;
  // 線型：以「線段正、空白負」換成交替長度；同樣的只存一份
  const pattern = p => { const key = p.join(); let i = pk.get(key); if (i === undefined) { const o = []; for (const v of p) { const gap = v < 0; if (o.length % 2 === (gap ? 1 : 0)) o.push(Math.abs(v)); else if (o.length) o[o.length - 1] += Math.abs(v); else o.push(0, Math.abs(v)); } if (o.length % 2) o.push(0); const t = o.reduce((a, b) => a + b, 0); i = t > 0 && pats.length < 65000 ? pats.push(o) - 1 : 0; pk.set(key, i); } return i; };
  const ltOf = (e, l, pt) => { let n = str(e, 6).trim().toUpperCase(); if (n === 'BYBLOCK') return pt; if (!n || n === 'BYLAYER') n = layers[l].lt || ''; const p = lts.get(n); if (!p) return 0; const k = (num(e, 48, 1) || 1) * (hd.$LTSCALE || 1); return pattern(p.map(v => +(v * k).toPrecision(6))); };
  const BODY = /^(3DSOLID|REGION|BODY|\w*SURFACE)$/;
  const body = e => { // 實體網格（只算一次）
    if (e.b !== undefined) return e.b; const h = str(e, 5).trim().toUpperCase().replace(/^0+/, ''); let d = sab?.get(h) || acds.get(h);
    if (!d) { const ls = []; for (let i = 0; i < e.g.length; i += 2) if (e.g[i] === 1) ls.push(e.g[i + 1]); else if (e.g[i] === 3 && ls.length) ls[ls.length - 1] += e.g[i + 1]; const u = unscramble(ls); if (/^\s*\d+ \d+ \d+/.test(u)) d = u; }
    try { e.b = d ? tessellate(d) : null; } catch { e.b = null; } if (!e.b || !(e.b.pos.length + e.b.edges.length)) { e.b = null; sc.bad++; } else if (e.b.bad) sc.bad++; return e.b;
  };
  const colOf = (e, l, pc) => { const tc = num(e, 420, -1), ci = num(e, 62, 256); return tc >= 0 ? tc : ci === 256 ? -2 - l : ci === 0 ? (pc === undefined ? -1 : pc) : aci(Math.abs(ci)); };
  const RAD = Math.PI / 180;
  function mesh(e) { // MESH、多邊形網格、聚合面網格 → 面清單（座標陣列）
    if (e.t === 'MESH') { const g = e.g, P = [], F = []; let i = 0; while (i < g.length && g[i] !== 92) i += 2; i += 2; for (; i < g.length && g[i] !== 93; i += 2) if (g[i] === 10) P.push([+g[i + 1], 0, 0]); else if (g[i] === 20) P.at(-1)[1] = +g[i + 1]; else if (g[i] === 30) P.at(-1)[2] = +g[i + 1]; const n = +g[i + 1]; i += 2; const L = []; for (let q = 0; q < n && g[i] === 90; q++, i += 2) L.push(+g[i + 1]); for (let q = 0; q < L.length;) { const c = L[q]; F.push(L.slice(q + 1, q + 1 + c).map(x => P[x])); q += c + 1; } return F.filter(f => f.length > 2 && f.every(Boolean)); }
    const f = num(e, 70), xyz = s => [num(s, 10), num(s, 20), num(s, 30)], F = [];
    if (f & 64) { const P = e.sub.filter(s => (num(s, 70) & 192) === 192).map(xyz); for (const s of e.sub) if ((num(s, 70) & 192) === 128) { const q = [71, 72, 73, 74].map(c => Math.abs(num(s, c))).filter(Boolean).map(i => P[i - 1]); if (q.length > 2 && q.every(Boolean)) F.push(q); } return F; }
    const sm = num(e, 75), P = e.sub.filter(s => sm ? num(s, 70) & 8 || !(num(s, 70) & 16) : !(num(s, 70) & 16)).map(xyz); let m = num(e, 71), n = num(e, 72); if (sm && num(e, 73) * num(e, 74) === P.length) { m = num(e, 73); n = num(e, 74); }
    for (let i = 0; i < (f & 1 ? m : m - 1); i++) for (let j = 0; j < (f & 32 ? n : n - 1); j++) { const a = P[i * n + j], b = P[((i + 1) % m) * n + j], c = P[((i + 1) % m) * n + (j + 1) % n], d = P[i * n + (j + 1) % n]; if (a && b && c && d) F.push([a, b, c, d]); } return F;
  }
  function emit3(e, M, pl, pc, depth) {
    if (num(e, 60) === 1) return; const ln = str(e, 8, '0'), l = ln === '0' && pl >= 0 ? pl : layerId(ln), cc = colOf(e, l, pc), c = cc <= -2 ? layers[-2 - cc].color : cc, W = (x, y, z) => ap(M, x, y, z);
    if (BODY.test(e.t)) { const b = body(e); if (!b) return; const id = M === I3, f = a => { if (id) return a; const o = new Array(a.length); for (let i = 0; i < a.length; i += 3) { const p = W(a[i], a[i + 1], a[i + 2]); o[i] = p[0]; o[i + 1] = p[1]; o[i + 2] = p[2]; } return o; }; let nn = b.nor, det = 1; if (!id) { det = Math.abs(M[0] * (M[4] * M[8] - M[5] * M[7]) - M[3] * (M[1] * M[8] - M[2] * M[7]) + M[6] * (M[1] * M[5] - M[2] * M[4])); nn = new Array(nn.length); for (let i = 0; i < nn.length; i += 3) { const p = W(b.nor[i], b.nor[i + 1], b.nor[i + 2]).map((v, k) => v - M[9 + k]), q = Math.hypot(...p) || 1; for (let k = 0; k < 3; k++) nn[i + k] = p[k] / q; } } let pp = f(b.pos); if (!id && M[0] * (M[4] * M[8] - M[5] * M[7]) - M[3] * (M[1] * M[8] - M[2] * M[7]) + M[6] * (M[1] * M[5] - M[2] * M[4]) < 0) for (const A of [pp, nn]) for (let i = 0; i < A.length; i += 9) for (let z = 3; z < 6; z++) [A[i + z], A[i + z + 3]] = [A[i + z + 3], A[i + z]]; sc.add(e.t === 'REGION' ? '面域' : /SURF/.test(e.t) ? '曲面' : '實體', l, c, pp, nn, f(b.edges), { vol: /SURF|REGION/.test(e.t) ? 0 : b.vol * det, area: b.area * det ** (2 / 3) }); return; }
    if (e.t === 'INSERT') { const b = blocks.get(str(e, 2).toUpperCase()); if (!b || depth > 11) return; const r = num(e, 50) * RAD, C = Math.cos(r), S = Math.sin(r), sx = num(e, 41, 1) || 1, sy = num(e, 42, 1) || 1, sz = num(e, 43, 1) || 1, A = mul3(M, ocs([num(e, 210), num(e, 220), num(e, 230, 1)])), nc = Math.min(200, num(e, 70, 1) || 1), nr = Math.min(200, num(e, 71, 1) || 1); for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) { const dx = i * num(e, 44), dy = j * num(e, 45), Q = mul3(mul3(A, [C * sx, S * sx, 0, -S * sy, C * sy, 0, 0, 0, sz, num(e, 10) + C * dx - S * dy, num(e, 20) + S * dx + C * dy, num(e, 30)]), [1, 0, 0, 0, 1, 0, 0, 0, 1, -b.x, -b.y, -b.z]); for (const s of b.e) emit3(s, Q, l, cc, depth + 1); } return; }
    if (e.t === '3DFACE') { const P = [0, 1, 2, 3].map(i => W(num(e, 10 + i), num(e, 20 + i), num(e, 30 + i))), q = P.filter((p, i) => !i || p.some((v, k) => v !== P[i - 1][k])), b = sc.bag('面', l, c); if (q.length > 2) { sc.face(b, ...q); const f = num(e, 70); [0, 1, 2, 3].forEach(i => { if (!(f & 1 << i)) sc.line(b, [P[i], P[(i + 1) % 4]]); }); } return; }
    if (e.t === 'MESH' || (e.t === 'POLYLINE' && num(e, 70) & 80)) { const b = { pos: [], nor: [], edg: [] }; for (const f of mesh(e)) { const P = f.map(p => W(...p)); sc.face(b, ...P); sc.line(b, [...P, P[0]]); } if (!b.pos.length) return;
      const E = new Map(), F = mesh(e), key = p => p.join(); for (const f of F) f.forEach((p, i) => { const q = f[(i + 1) % f.length], a = key(p), z = key(q); if (a !== z) { const h = a < z ? a + '|' + z : z + '|' + a; E.set(h, (E.get(h) || 0) + (a < z ? 1 : -1) + 1000); } });
      const shut = E.size && [...E.values()].every(v => v === 2000); let v = 0, ar = 0; const o = b.pos.slice(0, 3); for (let i = 0; i < b.pos.length; i += 9) { const p = b.pos.slice(i, i + 9).map((x, k) => x - o[k % 3]), n = [(p[4] - p[1]) * (p[8] - p[2]) - (p[5] - p[2]) * (p[7] - p[1]), (p[5] - p[2]) * (p[6] - p[0]) - (p[3] - p[0]) * (p[8] - p[2]), (p[3] - p[0]) * (p[7] - p[1]) - (p[4] - p[1]) * (p[6] - p[0])]; ar += Math.hypot(...n) / 2; v += (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) / 6; }
      if (shut && v < 0) for (const A of [b.pos, b.nor]) for (let i = 0; i < A.length; i += 9) for (let z = 3; z < 6; z++) [A[i + z], A[i + z + 3]] = [A[i + z + 3], A[i + z]]; if (shut && v < 0) b.nor = b.nor.map(x => -x);
      sc.add(shut ? '網格實體' : '網格', l, c, b.pos, b.nor, b.edg, { vol: shut ? Math.abs(v) : 0, area: ar }); return; }
    const b = sc.bag('線', l, c), th = num(e, 39), N = [num(e, 210), num(e, 220), num(e, 230, 1)]; let P = null, A = M, z = num(e, 30);
    if (e.t === 'LINE') { const p = [num(e, 10), num(e, 20), z], q = [num(e, 11), num(e, 21), num(e, 31)], l = Math.hypot(...N) || 1, d = N.map(v => v / l * th), P = [W(...p), W(...q)]; sc.line(b, P); if (th) { const Q = [W(...q.map((v, i) => v + d[i])), W(...p.map((v, i) => v + d[i]))]; sc.face(b, ...P, ...Q); sc.line(b, [P[1], ...Q, P[0]]); } return; }
    if (e.t === 'POLYLINE' && num(e, 70) & 8) { P = e.sub.filter(s => !(num(s, 70) & 16)).map(s => W(num(s, 10), num(s, 20), num(s, 30))); if (num(e, 70) & 1 && P.length) P.push(P[0]); sc.line(b, P); return; }
    let v = null; if (e.t === 'LWPOLYLINE') { z = num(e, 38); const q = [], g = e.g; for (let i = 0; i < g.length; i += 2) { const k = g[i]; if (k === 10) q.push(+g[i + 1], 0, 0); else if (k === 20) q[q.length - 2] = +g[i + 1]; else if (k === 42 && q.length) q[q.length - 1] = +g[i + 1]; } v = bulgePts(q, num(e, 70) & 1); }
    else if (e.t === 'POLYLINE') { const q = []; for (const s of e.sub) if (!(num(s, 70) & 16)) q.push(num(s, 10), num(s, 20), num(s, 42)); v = bulgePts(q, num(e, 70) & 1); }
    else if (e.t === 'CIRCLE') v = arcPts(num(e, 10), num(e, 20), num(e, 40), 0, Math.PI * 2); else if (e.t === 'ARC') { let a = num(e, 50) * RAD, q = num(e, 51) * RAD; if (q <= a) q += Math.PI * 2; v = arcPts(num(e, 10), num(e, 20), num(e, 40), a, q); }
    if (!v) return; A = mul3(M, ocs(N)); P = []; const Q = []; for (let i = 0; i < v.length; i += 2) { P.push(ap(A, v[i], v[i + 1], z)); if (th) Q.push(ap(A, v[i], v[i + 1], z + th)); } sc.line(b, P); if (th) { sc.line(b, Q); for (let i = 1; i < P.length; i++) sc.face(b, P[i - 1], P[i], Q[i], Q[i - 1]); sc.line(b, [P[0], Q[0]]); sc.line(b, [P.at(-1), Q.at(-1)]); }
  }
  const arc = (e, M) => { // 記圓心與半徑，供鎖點與量半徑（非等比例縮放的不記）
    const s = Math.hypot(M[0], M[1]), q = Math.hypot(M[2], M[3]), x = num(e, 10), y = num(e, 20);
    if (Math.abs(s - q) < s * 1e-4) arcs.push(M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5], num(e, 40) * s, st.length);
  };
  function emit(e, M, pl, pc, depth, pt = 0) {
    if (num(e, 60) === 1) return;
    const ln = str(e, 8, '0'); let l = ln === '0' && pl >= 0 ? pl : layerId(ln);
    let c; const tc = num(e, 420, -1), ci = num(e, 62, 256);
    if (tc >= 0) c = tc; else if (ci === 256) c = -2 - l; else if (ci === 0) c = pc === undefined ? -1 : pc; else c = aci(Math.abs(ci));
    const myLT = curLT = ltOf(e, l, pt);
    const flip = num(e, 230, 1) < 0;
    const O = flip ? mul(M, [-1, 0, 0, 1, 0, 0]) : M;
    if (e.t !== 'INSERT') nFlat++; if (num(e, 39)) nThick++;
    if (BODY.test(e.t)) { is3d = true; nSolid++; nFlat--; const b = body(e); if (b) for (let i = 0, a = b.edges; i < a.length;) { const q = [a[i], a[i + 1], a[i + 3], a[i + 4]]; i += 6; while (i < a.length && a[i] === q.at(-2) && a[i + 1] === q.at(-1)) { q.push(a[i + 3], a[i + 4]); i += 6; } poly(q, M, l, c, 0); } return; } // 平面圖上也畫出實體的輪廓
    if (e.t === '3DFACE' || e.t === 'MESH' || (e.t === 'LINE' && Math.abs(num(e, 30) - num(e, 31)) > 1e-6) || (e.t === 'POLYLINE' && num(e, 70) & 8)) is3d = true;
    switch (e.t) {
      case 'LINE': poly([num(e, 10), num(e, 20), num(e, 11), num(e, 21)], M, l, c, 0); break;
      case 'LWPOLYLINE': {
        const v = [], g = e.g;
        for (let i = 0; i < g.length; i += 2) { const k = g[i]; if (k === 10) v.push(+g[i + 1], 0, 0); else if (k === 20) v[v.length - 2] = +g[i + 1]; else if (k === 42 && v.length) v[v.length - 1] = +g[i + 1]; }
        const q = bulgePts(v, num(e, 70) & 1), w = num(e, 43) || (num(e, 40) === num(e, 41) ? num(e, 40) : 0); poly(q, O, l, c, 0);
        if (w > 0) for (let i = 0; i < q.length - 2; i += 2) { const dx = q[i + 2] - q[i], dy = q[i + 3] - q[i + 1], L = Math.hypot(dx, dy); if (!L) continue; const a = -dy / L * w / 2, b = dx / L * w / 2; poly([q[i] + a, q[i + 1] + b, q[i + 2] + a, q[i + 3] + b, q[i + 2] - a, q[i + 3] - b, q[i] - a, q[i + 1] - b], O, l, c, 9); }
        break;
      }
      case 'POLYLINE': {
        const f = num(e, 70); if (f & 80) { is3d = true; nSolid++; for (const q of mesh(e)) poly([...q, q[0]].flatMap(p => [p[0], p[1]]), M, l, c, 0); break; }
        const v = []; for (const s of e.sub) if (!(num(s, 70) & 16)) v.push(num(s, 10), num(s, 20), num(s, 42));
        poly(bulgePts(v, f & 1), O, l, c, 0); break;
      }
      case 'CIRCLE': arc(e, O); poly(arcPts(num(e, 10), num(e, 20), num(e, 40), 0, Math.PI * 2), O, l, c, 0); break;
      case 'ARC': { arc(e, O); let a = num(e, 50) * RAD, b = num(e, 51) * RAD; if (b <= a) b += Math.PI * 2; poly(arcPts(num(e, 10), num(e, 20), num(e, 40), a, b), O, l, c, 0); break; }
      case 'ELLIPSE': { let a = num(e, 41), b = num(e, 42, Math.PI * 2); if (b <= a) b += Math.PI * 2; poly(ellPts(num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 40, 1) * (flip ? -1 : 1), a, b), M, l, c, 0); break; }
      case 'SPLINE': { const cp = list(e, 10, 20); poly(cp.length ? splinePts(num(e, 71, 3), nums(e, 40), cp, nums(e, 41)) : list(e, 11, 21), M, l, c, 0); break; }
      case 'SOLID': case 'TRACE': poly([num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 13, num(e, 12)), num(e, 23, num(e, 22)), num(e, 12), num(e, 22)], O, l, c, 1); break;
      case '3DFACE': poly([num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 12), num(e, 22), num(e, 13), num(e, 23), num(e, 10), num(e, 20)], M, l, c, 0); break;
      case 'MESH': nSolid++; for (const q of mesh(e)) poly([...q, q[0]].flatMap(p => [p[0], p[1]]), M, l, c, 0); break;
      case 'LEADER': poly(list(e, 10, 20), M, l, c, 0); break;
      case 'MLINE': poly(list(e, 11, 21), M, l, c, 0); break;
      case 'HATCH': hatch(e, O, l, c, num(e, 70) === 1); break;
      case 'TEXT': case 'ATTRIB': {
        if (e.t === 'ATTRIB' && (num(e, 70) & 1)) break;
        const H = num(e, 72), V = num(e, e.t === 'ATTRIB' ? 74 : 73), al = (H || V) && H !== 3 && H !== 5;
        const ha = H === 1 || H === 4 ? 1 : H === 2 ? 2 : 0, va = H === 4 ? 2 : V;
        addText(cleanText(str(e, 1)), al ? num(e, 11) : num(e, 10), al ? num(e, 21) : num(e, 20), num(e, 40), num(e, 50) * RAD, num(e, 41, 1), ha, va, O, l, c); break;
      }
      case 'POINT': { const md = hd.$PDMODE, z = hd.$PDSIZE; if (!(md & 98) && (md & 15) < 2 || !(z > 0) || /^defpoints$/i.test(layers[l].name)) break; const x = num(e, 10), y = num(e, 20), h = z / 2, k = md & 15; curLT = 0; if (k === 2) { poly([x - h, y, x + h, y], M, l, c, 0); poly([x, y - h, x, y + h], M, l, c, 0); } if (k === 3) { poly([x - h, y - h, x + h, y + h], M, l, c, 0); poly([x - h, y + h, x + h, y - h], M, l, c, 0); } if (md & 32) poly(arcPts(x, y, h, 0, Math.PI * 2), M, l, c, 0); if (md & 64) poly([x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h, x - h, y - h], M, l, c, 0); break; }
      case 'MTEXT': {
        let s = ''; for (let i = 0; i < e.g.length; i += 2) if (e.g[i] === 3) s += e.g[i + 1]; s += str(e, 1);
        const dx = num(e, 11), dy = num(e, 21), r = dx || dy ? Math.atan2(dy, dx) : num(e, 50) * RAD;
        mtext(cleanM(s), num(e, 10), num(e, 20), num(e, 40), r, num(e, 41), num(e, 71, 1), num(e, 44, 1), M, l, c, +(/\\W([\d.]+);/.exec(s) || [])[1] || sty.get(str(e, 7).trim().toUpperCase()) || 1); break;
      }
      case 'MULTILEADER': case 'MLEADER': {
        let on = false, ln = [], s = '', h = 0, tx = NaN, ty = 0;
        const g = e.g;
        for (let i = 0; i < g.length; i += 2) {
          const k = g[i], v = g[i + 1];
          if (k === 304 && !/^LEADER/.test(v)) s = s || v; else if (/LEADER_LINE\{/.test(v)) { on = true; ln = []; } else if (on && k === 10) ln.push(+v, 0); else if (on && k === 20 && ln.length) ln[ln.length - 1] = +v;
          else if (on && v.trim() === '}') { on = false; poly(ln, M, l, c, 0); } else if (k === 41 && !h) h = +v; else if (k === 12 && isNaN(tx)) tx = +v; else if (k === 22 && !ty) ty = +v;
        }
        if (s && !isNaN(tx)) mtext(cleanM(s), tx, ty, h, 0, 0, 1, 1, M, l, c); break;
      }
      case 'DIMENSION': case 'ARC_DIMENSION': { const mv = num(e, 42); if (mv > 0 && (num(e, 70) & 7) < 2) dims.push(mv); const b = blocks.get(str(e, 2).toUpperCase()); if (b) for (const s of b.e) emit(s, M, l, c, depth + 1, myLT); else if (num(e, 13) || num(e, 14)) poly([num(e, 13), num(e, 23), num(e, 14), num(e, 24)], M, l, c, 0); break; }
      case 'VIEWPORT': {
        const id = num(e, 69), w = num(e, 40), h = num(e, 41), vh = num(e, 45); if (id === 1 || depth || !(w > 0 && h > 0 && vh > 0)) break;
        const s = h / vh, t = num(e, 51) * RAD, C = s * Math.cos(t), S = s * Math.sin(t), tx = num(e, 17), ty = num(e, 27), px = num(e, 10), py = num(e, 20);
        vps.push({ r: [px - w / 2, py - h / 2, px + w / 2, py + h / 2], s, m: [C, S, -S, C, px - s * num(e, 12) - C * tx + S * ty, py - s * num(e, 22) - S * tx - C * ty], fz: e.g.flatMap((k, i, g) => i % 2 === 0 && k === 331 && lh.has(g[i + 1].trim()) ? [lh.get(g[i + 1].trim())] : []) });
        break;
      }
      case 'INSERT': case 'ACAD_TABLE': {
        const b = blocks.get(str(e, 2).toUpperCase());
        if (b && depth < 12 && !trunc) {
          const r = e.t === 'INSERT' ? num(e, 50) * RAD : 0, sx = e.t === 'INSERT' ? num(e, 41, 1) || 1 : 1, sy = e.t === 'INSERT' ? num(e, 42, 1) || 1 : 1, C = Math.cos(r), S = Math.sin(r);
          const nc = e.t === 'INSERT' ? Math.min(200, num(e, 70, 1) || 1) : 1, nr = e.t === 'INSERT' ? Math.min(200, num(e, 71, 1) || 1) : 1, dx = num(e, 44), dy = num(e, 45);
          for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) {
            const T = mul(O, [C * sx, S * sx, -S * sy, C * sy, num(e, 10) + C * i * dx - S * j * dy, num(e, 20) + S * i * dx + C * j * dy]);
            const Q = mul(T, [1, 0, 0, 1, -b.x, -b.y]);
            for (const s of b.e) emit(s, Q, l, c, depth + 1, myLT);
          }
        }
        if (e.sub) for (const s of e.sub) emit(s, M, l, c, depth);
      }
    }
  }
  function mtext(s, x, y, h, r, width, at, lsp, M, l, c, wf = 1) {
    const ls = mtextLines(s, h, width / wf), n = ls.length, dy = h * 1.66 * (lsp || 1), ha = (at - 1) % 3, row = Math.floor((at - 1) / 3), tot = h + (n - 1) * dy;
    const top = row === 0 ? 0 : row === 1 ? tot / 2 : tot, S = Math.sin(r), C = Math.cos(r);
    ls.forEach((t, i) => { const o = top - h - i * dy; addText(t, x - S * o, y + C * o, h, r, wf, ha, 0, M, l, c); });
  }
  function hatch(e, M, l, c, solid) {
    const g = e.g, loops = []; let i = 0;
    while (i < g.length && g[i] !== 91) i += 2;
    const nl = +g[i + 1] || 0; i += 2;
    const take = k => { while (i < g.length && g[i] !== k) i += 2; const v = +g[i + 1]; i += 2; return v; };
    for (let q = 0; q < nl && i < g.length; q++) {
      const f = take(92); let out = [];
      if (f & 2) {
        const hb = take(72), cl = take(73), n = take(93), v = [];
        for (let k = 0; k < n && i < g.length; k++) v.push(take(10), take(20), hb && g[i] === 42 ? take(42) : 0);
        out = bulgePts(v, cl);
      } else {
        const n = take(93);
        for (let k = 0; k < n && i < g.length; k++) {
          const t = take(72);
          if (t === 1) out.push(take(10), take(20), take(11), take(21));
          else if (t === 2) { const x = take(10), y = take(20), r = take(40); let a = take(50) * RAD, b = take(51) * RAD; const cc = take(73); if (b < a) b += Math.PI * 2; if (!cc) { a = -a; b = -b; } arcPts(x, y, r, a, b, out); }
          else if (t === 3) { const x = take(10), y = take(20), mx = take(11), my = take(21), r = take(40); let a = take(50) * RAD, b = take(51) * RAD; const cc = take(73); if (!cc) { a = -a; b = -b; } out.push(...ellPts(x, y, mx, my, r, a, b)); }
          else if (t === 4) { const d = take(94), ra = take(73); take(74); const nk = take(95), nc = take(96), kn = [], cp = [], w = []; for (let z = 0; z < nk; z++) kn.push(take(40)); for (let z = 0; z < nc; z++) { cp.push(take(10), take(20)); if (ra) w.push(take(42)); } out.push(...splinePts(d, kn, cp, w)); }
          else break;
        }
      }
      if (out.length > 5) loops.push(out);
    }
    curLT = 0;
    if (solid) return loops.forEach((o, k) => poly(o, M, l, c, k < loops.length - 1 ? 3 : 1)); // 2 = 與下一個迴圈同一填滿
    while (i < g.length && g[i] !== 78) i += 2; const np = +g[i + 1] || 0; i += 2; let made = 0;
    for (let q = 0; q < np && i < g.length; q++) { // 每組平行線：逐條與邊界求交，奇偶配對
      const an = take(53) * RAD, bx = take(43), by = take(44), ox = take(45), oy = take(46), nd = take(79), ds = []; for (let k = 0; k < nd; k++) ds.push(take(49));
      const C = Math.cos(an), S = Math.sin(an), sp = -ox * S + oy * C; if (!(Math.abs(sp) > 1e-9)) continue;
      let lo = Infinity, hi = -Infinity; const E = []; for (const o of loops) for (let k = 0, n = o.length / 2; k < n; k++) { const j = (k + 1) % n, X = o[2 * k] - bx, Y = o[2 * k + 1] - by, X2 = o[2 * j] - bx, Y2 = o[2 * j + 1] - by, a = [X * C + Y * S, (-X * S + Y * C) / sp, X2 * C + Y2 * S, (-X2 * S + Y2 * C) / sp]; lo = Math.min(lo, a[1], a[3]); hi = Math.max(hi, a[1], a[3]); if (a[1] !== a[3]) E.push(a); }
      if (!(hi - lo < 3000) || hi - lo > 20 && (made += hi - lo) > 6000) continue; curLT = ds.length ? pattern(ds) : 0;
      for (let k = Math.ceil(lo); k <= hi; k++) { const t = []; for (const a of E) if ((a[1] <= k) !== (a[3] <= k)) t.push(a[0] + (k - a[1]) / (a[3] - a[1]) * (a[2] - a[0])); t.sort((x, y) => x - y); for (let z = 0; z + 1 < t.length; z += 2) { const d = k * sp; poly([bx + t[z] * C - d * S, by + t[z] * S + d * C, bx + t[z + 1] * C - d * S, by + t[z + 1] * S + d * C], M, l, c, 4); } }
    }
    curLT = 0;
  }

  // 主流程
  next();
  let section = '';
  while (pos < L) {
    if (code !== 0) { if (!next()) break; continue; }
    const v = val.trim();
    if (v === 'EOF') break;
    if (v === 'SECTION') { next(); section = val.trim(); if (!next()) break; if (section === 'HEADER') { while (code !== 0) { if (code === 9) { const k = val.trim(); if (k === '$INSUNITS' || k === '$LTSCALE' || k === '$PDMODE' || k === '$PDSIZE') { next(); if (k === '$INSUNITS') units = +val; else hd[k] = +val; } } if (!next()) break; } } continue; }
    if (v === 'ENDSEC') { section = ''; next(); continue; }
    if (section === 'TABLES' && v === 'LAYER') { const e = read(), li = layerId(str(e, 2, '0')), y = layers[li], q = num(e, 62, 7), t = num(e, 420, -1); y.color = t >= 0 ? t : aci(Math.abs(q)); y.off = q < 0 || !!(num(e, 70) & 1); y.lt = str(e, 6).trim().toUpperCase(); lh.set(str(e, 5).trim(), li); continue; }
    if (section === 'TABLES' && v === 'LTYPE') { const e = read(), p = nums(e, 49); if (p.length > 1 && p.some(x => x < 0)) lts.set(str(e, 2).toUpperCase(), p); continue; }
    if (section === 'TABLES' && v === 'STYLE') { const e = read(); sty.set(str(e, 2).toUpperCase(), num(e, 41, 1) || 1); continue; }
    if (section === 'TABLES' && v === 'BLOCK_RECORD') { const e = read(); br.set(str(e, 5).trim(), str(e, 2).toUpperCase()); continue; }
    if (section === 'OBJECTS' && v === 'LAYOUT') { const e = read(), i = e.g.findIndex((k, j) => j % 2 === 0 && k === 100 && e.g[j + 1].trim() === 'AcDbLayout'), a = { t: '', g: e.g.slice(Math.max(0, i)) }, h = a.g.filter((k, j) => j % 2 && a.g[j - 1] === 330); lays.push({ name: str(a, 1), o: num(a, 71), h: (h.at(-1) || '').trim() }); continue; }
    if (section === 'ACDSDATA' && v === 'ACDSRECORD') { const e = read(), h = str(e, 320).trim().toUpperCase(), x = e.g.filter((k, i) => i % 2 && e.g[i - 1] === 310).join(''); if (h && x.length > 60) { const a = new Uint8Array(x.length >> 1); for (let i = 0; i < a.length; i++) a[i] = parseInt(x.substr(2 * i, 2), 16); acds.set(h.replace(/^0+/, ''), a); } continue; }
    if (section === 'BLOCKS' && v === 'BLOCK') {
      const h = read(), b = { x: num(h, 10), y: num(h, 20), z: num(h, 30), e: [], name: str(h, 2), xref: !!(num(h, 70) & 12) };
      while (code === 0 && val.trim() !== 'ENDBLK' && val.trim() !== 'ENDSEC') { const e = readFull(); if (e.t !== 'ATTDEF') b.e.push(e); if (pos >= L) break; }
      if (!/^\*MODEL_SPACE/i.test(str(h, 2))) blocks.set(str(h, 2).toUpperCase(), b);
      continue;
    }
    if (section === 'ENTITIES') { const e = readFull(); num(e, 67) === 1 ? paper.push(e) : keep.push(e); continue; }
    if (!next()) break;
  }

  const geos = [], done = name => { const g = finish(); total += np; if (g.n || g.texts.length || g.vps.length) geos.push({ name, ...g }); begin(); };
  const seen = new Set(), scan = l => { for (const e of l) { stat[e.t] = (stat[e.t] || 0) + 1; if (BODY.test(e.t)) seen.add(str(e, 5).trim().toUpperCase().replace(/^0+/, '')); } };
  scan(keep); for (const b of blocks.values()) { scan(b.e); if (b.xref) xref.push(b.name); }
  if (sab?.top) for (const h of sab.top) if (!seen.has(h)) keep.push({ t: '3DSOLID', g: [5, h, 8, '0'] }); // 轉檔時漏掉的實體
  for (const e of keep) emit(e, I, -1, undefined, 0);
  if (nThick * 5 > nFlat) is3d = true; // 只有少數線帶厚度，多半是平面圖殘留，不算 3D
  // 3D 場景：有實體、網格、3DFACE 或厚度才建立
  if (is3d) for (const e of keep) emit3(e, I3, -1, undefined, 0);
  const three = is3d ? sc.end() : null; 
  done('模型');
  if (paper.length && !lays.some(l => br.get(l.h) === '*PAPER_SPACE')) lays.push({ name: '配置', o: 1, h: '' });
  lays.sort((a, b) => a.o - b.o);
  for (const l of lays) {
    const bn = l.h ? br.get(l.h) : '*PAPER_SPACE'; if (!bn || bn.startsWith('*MODEL')) continue;
    const es = [...(blocks.get(bn)?.e || []), ...(bn === '*PAPER_SPACE' ? paper : [])];
    for (const e of es) emit(e, I, -1, undefined, 0);
    if (st.length || texts.length || vps.length) done(l.name || '配置'); else begin();
  }
  const T3 = three?.parts.length ? three : null; if (T3) T3.first = nSolid * 60 > nFlat; // 以 3D 為主的圖，直接開 3D
  return { ver: VER, units, guess: guess(dims, units), pats, trunc, layers, geos, three: T3, note: { proxy: (stat.ACAD_PROXY_ENTITY || 0) + Object.keys(stat).filter(k => /^(AEC|TCH|ACDB|UNKNOWN)/.test(k)).reduce((a, k) => a + stat[k], 0), xref: xref.slice(0, 12), bad: sc.bad } };

  // 依「填滿、顏色、圖層」排序，繪圖時可成批
  function finish() {
    const n = st.length, col = c => c <= -2 ? layers[-2 - c].color : c;
    const fills = [], lines = [];
    for (let i = 0; i < n; i++) { if (lt[i]) { const k = 4 * i, d = Math.max(bb[k + 2] - bb[k], bb[k + 3] - bb[k + 1]), t = pats[lt[i]].reduce((a, b) => a + b, 0); if (d / t > 2500) lt[i] = 0; } (fl[i] & 1 ? fills : lines).push(i); co[i] = col(co[i]); }
    lines.sort((a, b) => co[a] - co[b] || lt[a] - lt[b] || a - b);
    const ord = fills.concat(lines), back = new Uint32Array(n);
    const m = { n, nf: fills.length, texts, vps, layers, pts: pts.slice(0, np), st: new Uint32Array(n), ct: new Uint32Array(n), ly: new Uint16Array(n), lt: new Uint16Array(n), co: new Int32Array(n), fl: new Uint8Array(n), bb: new Float64Array(n * 4) };
    ord.forEach((o, i) => { back[o] = i; m.st[i] = st[o]; m.ct[i] = ct[o]; m.ly[i] = ly[o]; m.lt[i] = lt[o]; m.co[i] = co[o]; m.fl[i] = fl[o]; for (let k = 0; k < 4; k++) m.bb[4 * i + k] = bb[4 * o + k]; });
    m.arcs = new Float64Array(arcs); for (let i = 3; i < arcs.length; i += 4) m.arcs[i] = back[arcs[i]] ?? -1;
    for (const t of texts) t.c = col(t.c);
    m.ext = extent(m); delete m.layers;
    return m;
  }
}

function guess(d, units) { // 圖檔單位常沒設對：用標註數字判斷實際畫圖單位
  if (d.length < 8) return null; const a = [...d].sort((x, y) => x - y), med = a[a.length >> 1], p9 = a[Math.floor(a.length * .9)], max = a.at(-1), frac = a.filter(x => Math.abs(x - Math.round(x)) > .02).length / a.length;
  if (max < 100 && p9 < 40) return 'm'; if (med < 300 && (frac > .1 || max > 2500)) return 'cm'; return med >= 300 && units !== 5 || med > 1500 ? 'mm' : null;
}

function extent(m) { // 去掉離群圖元後的範圍，避免一條飛線讓全圖縮成一點
  const xs = [], ys = [], add = (a, b, c, d) => { xs.push(a, c); ys.push(b, d); };
  const step = Math.max(1, Math.floor(m.n / 60000));
  for (let i = 0; i < m.n; i += step) if (!m.layers[m.ly[i]].off) add(m.bb[4 * i], m.bb[4 * i + 1], m.bb[4 * i + 2], m.bb[4 * i + 3]);
  for (const t of m.texts) add(t.x, t.y, t.x, t.y);
  for (const v of m.vps) add(...v.r);
  if (!xs.length && !m.n) return [0, 0, 1, 1];
  if (!xs.length) for (let i = 0; i < m.n; i++) add(m.bb[4 * i], m.bb[4 * i + 1], m.bb[4 * i + 2], m.bb[4 * i + 3]);
  const rng = a => { a.sort((p, q) => p - q); if (a.length < 1000) return [a[0], a[a.length - 1]]; const lo = a[Math.floor(a.length * .02)], hi = a[Math.ceil(a.length * .98) - 1], w = (hi - lo) || 1; let i = 0, j = a.length - 1; while (a[i] < lo - w * 1.5) i++; while (a[j] > hi + w * 1.5) j--; return [a[i], a[j]]; };
  const X = rng(xs), Y = rng(ys);
  return [X[0], Y[0], X[1], Y[1]];
}
