// 其他 3D 格式：STL、OBJ、IFC（Revit 可匯出 IFC）
const one = (name, l, c, pos, nor, edg, x) => ({ k: name, l, c, pos, nor, edg, ...x });
function finish(P, name) { // 平移到原點、算法線、表面積、體積與稜線
  const n = P.length, org = [P[0], P[1], P[2]], pos = new Float32Array(n), nor = new Float32Array(n); let vol = 0, area = 0;
  for (let i = 0; i < n; i++) pos[i] = P[i] - org[i % 3];
  const E = new Map(), key = i => Math.fround(pos[i]) + ',' + Math.fround(pos[i + 1]) + ',' + Math.fround(pos[i + 2]), small = n < 9 * 200000;
  for (let i = 0; i < n; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2]; let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = Math.hypot(x, y, z) || 1;
    area += l / 2; vol += (pos[i] * x + pos[i + 1] * y + pos[i + 2] * z) / 6; x /= l; y /= l; z /= l; for (let k = 0; k < 9; k += 3) { nor[i + k] = x; nor[i + k + 1] = y; nor[i + k + 2] = z; }
    if (small) { const q = [key(i), key(i + 3), key(i + 6)]; for (let k = 0; k < 3; k++) { const a = q[k], b = q[(k + 1) % 3], h = a < b ? a + '|' + b : b + '|' + a, o = E.get(h); if (!o) E.set(h, [i + 3 * k, i + 3 * ((k + 1) % 3), x, y, z, 1]); else { o[5]++; if (Math.abs(o[2] * x + o[3] * y + o[4] * z) > .94) o[5] = -9; } } }
  }
  const e = []; for (const o of E.values()) if (o[5] > 0) for (const q of [o[0], o[1]]) e.push(pos[q], pos[q + 1], pos[q + 2]);
  return { org, part: one(name, 0, 0x9fb3c8, pos, nor, new Float32Array(e), { vol: Math.abs(vol), area }) };
}
const pack = (P, name) => { if (!P.length) return { layers: [], units: 0, three: { parts: [] } }; const r = finish(P, name); return { units: 0, layers: [{ name, color: 0x9fb3c8, off: false }], three: { org: r.org, parts: [r.part], bad: 0, first: true } }; };
export function readSTL(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), P = []; const n = u8.length > 84 ? dv.getUint32(80, true) : 0;
  if (n && 84 + n * 50 === u8.length) { for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) P.push(dv.getFloat32(84 + i * 50 + 12 + k * 4, true)); }
  else for (const m of new TextDecoder().decode(u8).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) P.push(+m[1], +m[2], +m[3]);
  return pack(P, 'STL 模型');
}
export function readOBJ(s) {
  const v = [], P = []; for (const l of s.split('\n')) { const a = l.trim().split(/\s+/); if (a[0] === 'v') v.push([+a[1], +a[2], +a[3]]); else if (a[0] === 'f') { const f = a.slice(1).map(x => { const i = parseInt(x, 10); return v[i < 0 ? v.length + i : i - 1]; }); for (let i = 1; i < f.length - 1; i++) if (f[0] && f[i] && f[i + 1]) P.push(...f[0], ...f[i], ...f[i + 1]); } }
  return pack(P, 'OBJ 模型');
}
const ZH = { COLUMN: '柱', BEAM: '梁', SLAB: '版', WALL: '牆', WALLSTANDARDCASE: '牆', FOOTING: '基礎', PILE: '樁', STAIR: '樓梯', STAIRFLIGHT: '樓梯', RAMP: '坡道', RAMPFLIGHT: '坡道', RAILING: '欄杆', ROOF: '屋頂', DOOR: '門', WINDOW: '窗', COVERING: '面材', CURTAINWALL: '帷幕牆', PLATE: '板件', MEMBER: '桿件', REINFORCINGBAR: '鋼筋', REINFORCINGMESH: '鋼筋網', OPENINGELEMENT: '開口', SPACE: '空間', SITE: '基地', BUILDINGELEMENTPROXY: '其他構件', FURNISHINGELEMENT: '家具', FLOWSEGMENT: '管線', FLOWFITTING: '管件', FLOWTERMINAL: '末端設備' };
export async function readIFC(u8, step) {
  const W = await import('./web-ifc-api.js'), api = new W.IfcAPI(); step('啟動 IFC 讀取器'); await api.Init(p => new URL(p, import.meta.url).href, true); api.SetLogLevel?.(6);
  const id = api.OpenModel(u8, { COORDINATE_TO_ORIGIN: false, CIRCLE_SEGMENTS: 24 }), layers = [], lm = new Map(), parts = []; step('建立 3D 構件'); let bad = 0;
  if (id < 0) throw Error('這個 IFC 讀不出來');
  let org = null; const add = m => { // web-ifc 以 Y 為上，轉回 Z 為上
    let type = 'OTHER', name = ''; try { type = String(api.GetNameFromTypeCode(api.GetLineType(id, m.expressID))).replace(/^IFC/i, '').toUpperCase(); const n = api.GetLine(id, m.expressID); name = n?.Name?.value || ''; } catch { }
    const label = ZH[type] || type; if (!lm.has(label)) { lm.set(label, layers.length); layers.push({ name: label, color: -1, off: label === '空間' || label === '開口' }); } const l = lm.get(label), by = new Map();
    for (let i = 0; i < m.geometries.size(); i++) {
      const g = m.geometries.get(i), G = api.GetGeometry(id, g.geometryExpressID), v = api.GetVertexArray(G.GetVertexData(), G.GetVertexDataSize()), ix = api.GetIndexArray(G.GetIndexData(), G.GetIndexDataSize()), t = g.flatTransformation, c = Math.round(g.color.x * 255) << 16 | Math.round(g.color.y * 255) << 8 | Math.round(g.color.z * 255), key = c + '/' + (g.color.w < .95 ? g.color.w : 1); let P = by.get(key); if (!P) by.set(key, P = []);
      for (const k of ix) { const x = v[6 * k], y = v[6 * k + 1], z = v[6 * k + 2], X = t[0] * x + t[4] * y + t[8] * z + t[12], Y = t[1] * x + t[5] * y + t[9] * z + t[13], Z = t[2] * x + t[6] * y + t[10] * z + t[14]; P.push(X, -Z, Y); } G.delete();
    }
    for (const [key, P] of by) { if (!P.length) continue; const r = finish(P, label), p = r.part; org ||= r.org; for (const a of [p.pos, p.edg]) for (let i = 0; i < a.length; i++) a[i] += r.org[i % 3] - org[i % 3]; const [c, w] = key.split('/'); if (layers[l].color === -1) layers[l].color = +c; parts.push({ ...p, k: '構件', l, c: +c, a: +w, name }); }
  };
  api.StreamAllMeshes(id, m => { try { add(m); } catch { bad++; } }); api.CloseModel(id);
  return { units: 6, layers, three: { org: org || [0, 0, 0], parts, bad, first: true } };
}
