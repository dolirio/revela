// EXIF (09/12/2026): guarda a data e a câmera da foto original e devolve na foto exportada, NUNCA a localização (GPS).
// Só os campos listados abaixo são lidos; tudo o mais (GPS, número de série, miniatura, notas do fabricante) fica para trás.
// Lê JPEG, HEIC e RAWs que usam a estrutura TIFF (DNG, NEF, ARW, CR2, ORF, RW2, PEF…) e RAF (pelo JPEG que vem dentro).
// Escreve em JPEG (bloco APP1) e PNG (bloco eXIf).

const IFD0 = { 0x010f: 'marca', 0x0110: 'modelo', 0x0132: 'dataHora' };
const EXIF = { 0x9003: 'dataOriginal', 0x9004: 'dataDigital', 0x9011: 'fuso', 0x829a: 'tempo', 0x829d: 'abertura', 0x8827: 'iso',
  0x920a: 'focal', 0xa405: 'focal35', 0xa433: 'marcaLente', 0xa434: 'lente' };
const TAG = Object.fromEntries([...Object.entries(IFD0), ...Object.entries(EXIF)].map(([k, v]) => [v, +k]));

// lê os campos de data e câmera de um arquivo (ArrayBuffer com o começo do arquivo); null se não houver
export function lerExif(buf) {
  const u = new Uint8Array(buf); let base = -1;
  if (u.length > 8 && ((u[0] === 0x49 && u[1] === 0x49) || (u[0] === 0x4d && u[1] === 0x4d))) base = 0;   // TIFF e RAWs
  else {   // JPEG, HEIC, RAF: procura o "Exif\0\0"
    const lim = Math.min(u.length - 12, 8e6);
    for (let i = 0; i < lim; i++) {
      if (u[i] === 0x45 && u[i + 1] === 0x78 && u[i + 2] === 0x69 && u[i + 3] === 0x66 && u[i + 4] === 0 && u[i + 5] === 0 && (u[i + 6] === 0x49 || u[i + 6] === 0x4d)) { base = i + 6; break; }
    }
  }
  if (base < 0) return null;
  const dv = new DataView(buf), le = u[base] === 0x49, fim = u.length;
  const r16 = (o) => dv.getUint16(base + o, le), r32 = (o) => dv.getUint32(base + o, le);
  const tags = {};
  let exifPtr = 0;
  const ifd = (off, quer) => {
    if (!off || base + off + 2 > fim) return;
    const n = r16(off);
    for (let i = 0; i < n && i < 400; i++) {
      const e = off + 2 + i * 12; if (base + e + 12 > fim) return;
      const tag = r16(e), tipo = r16(e + 2), cnt = r32(e + 4);
      if (quer === IFD0 && tag === 0x8769) { exifPtr = r32(e + 8); continue; }
      const nome = quer[tag]; if (!nome) continue;
      const tam = { 2: 1, 3: 2, 4: 4, 5: 8 }[tipo]; if (!tam || cnt > 256) continue;
      const v = tam * cnt <= 4 ? e + 8 : r32(e + 8);
      if (base + v + tam * cnt > fim) continue;
      if (tipo === 2) {
        let t = ''; for (let j = 0; j < cnt; j++) { const c = u[base + v + j]; if (!c) break; t += c < 32 || c > 126 ? '' : String.fromCharCode(c); }
        t = t.trim(); if (t) tags[nome] = t;
      } else if (tipo === 3) tags[nome] = r16(v);
      else if (tipo === 4) tags[nome] = r32(v);
      else if (tipo === 5) { const d = r32(v + 4); if (d) tags[nome] = [r32(v), d]; }
    }
  };
  try { ifd(r32(4), IFD0); if (exifPtr) ifd(exifPtr, EXIF); } catch { /* arquivo estranho: segue com o que leu */ }
  return Object.keys(tags).length ? tags : null;
}

// monta um bloco TIFF (little-endian) só com os campos guardados, mais "Software: Revela"
function montaTiff(tags) {
  const tipoDe = (k) => (typeof tags[k] === 'string' ? 2 : Array.isArray(tags[k]) ? 5 : k === 'iso' || k === 'focal35' ? 3 : 4);
  const l0 = [[0x0131, 2, 'Revela']], l1 = [];
  for (const [k, v] of Object.entries(tags)) { if (!(k in TAG)) continue; (Object.values(IFD0).includes(k) ? l0 : l1).push([TAG[k], tipoDe(k), v]); }
  const bytes = ([, t, v]) => {
    if (t === 2) { const b = [...String(v)].map((c) => { const n = c.charCodeAt(0); return n > 126 || n < 32 ? 63 : n; }); b.push(0); return { cnt: b.length, b }; }
    if (t === 3) return { cnt: 1, b: [v & 255, (v >> 8) & 255] };
    const l32 = (x) => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, (x >>> 24) & 255];
    if (t === 4) return { cnt: 1, b: l32(v) };
    return { cnt: 1, b: [...l32(v[0]), ...l32(v[1])] };
  };
  if (l1.length) l0.push([0x8769, 4, 0]);   // aponta para a parte Exif (valor preenchido abaixo)
  l0.sort((a, b) => a[0] - b[0]); l1.sort((a, b) => a[0] - b[0]);
  const tamIfd = (l) => (l.length ? 2 + l.length * 12 + 4 : 0);
  const off0 = 8, off1 = off0 + tamIfd(l0); let dados = off1 + tamIfd(l1);
  const extra = [];   // valores que não cabem em 4 bytes
  const ent = (l) => l.map((x) => { const { cnt, b } = bytes(x); if (b.length <= 4) return { tag: x[0], t: x[1], cnt, b }; const o = dados; extra.push(...b); if (b.length & 1) extra.push(0); dados += b.length + (b.length & 1); return { tag: x[0], t: x[1], cnt, off: o }; });
  if (l1.length) l0.find((x) => x[0] === 0x8769)[2] = off1;
  const e0 = ent(l0), e1 = ent(l1);
  const out = new Uint8Array(dados), dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); dv.setUint32(4, off0, true);
  const escreve = (off, es) => {
    if (!es.length) return;
    dv.setUint16(off, es.length, true);
    es.forEach((e, i) => { const p = off + 2 + i * 12; dv.setUint16(p, e.tag, true); dv.setUint16(p + 2, e.t, true); dv.setUint32(p + 4, e.cnt, true); if (e.off !== undefined) dv.setUint32(p + 8, e.off, true); else out.set(e.b, p + 8); });
    dv.setUint32(off + 2 + es.length * 12, 0, true);
  };
  escreve(off0, e0); escreve(off1, e1); out.set(extra, off1 + tamIfd(l1));
  return out;
}

const crcTab = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTab[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

// devolve o arquivo (Blob) com a data e a câmera gravadas; se algo der errado, devolve o arquivo como veio
export async function comExif(blob, tags, png = false) {
  if (!tags) return blob;
  try {
    const tiff = montaTiff(tags), u = new Uint8Array(await blob.arrayBuffer());
    if (png) {
      if (u[12] !== 0x49 || u[13] !== 0x48) return blob;   // IHDR tem de ser o primeiro bloco
      const tipo = [0x65, 0x58, 0x49, 0x66], corpo = new Uint8Array(4 + tiff.length); corpo.set(tipo); corpo.set(tiff, 4);
      const ch = new Uint8Array(12 + tiff.length), dv = new DataView(ch.buffer);
      dv.setUint32(0, tiff.length); ch.set(corpo, 4); dv.setUint32(8 + tiff.length, crc32(corpo));
      return new Blob([u.subarray(0, 33), ch, u.subarray(33)], { type: blob.type });
    }
    if (u[0] !== 0xff || u[1] !== 0xd8) return blob;
    let p = 2; if (u[2] === 0xff && u[3] === 0xe0) p = 4 + ((u[4] << 8) | u[5]);   // depois do JFIF, se houver
    const len = 2 + 6 + tiff.length; if (len > 65535) return blob;
    const app1 = new Uint8Array(4 + 6 + tiff.length);
    app1.set([0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]); app1.set(tiff, 10);
    return new Blob([u.subarray(0, p), app1, u.subarray(p)], { type: blob.type });
  } catch { return blob; }
}
