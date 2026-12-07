// Importar receitas de fora (08/12/2026): presets do Lightroom (.lrtemplate e .xmp de ajustes) e receitas de câmera da
// Fujifilm (o texto que os sites e apps publicam). Tudo vira uma edição do Revela, que continua ajustável.
// Decisão do usuário: perfis com tabela de cor própria (RGBTable/LookTable, como os do RNI) NÃO são lidos; só ajustes.
// Saída: { nome, s, aviso } — s com as chaves do estado do Revela; quem chama passa por valida() antes de guardar.

const HSL_LR = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];   // a mesma ordem de Cores
const lim = (v, a = -1, b = 1) => Math.min(b, Math.max(a, v));
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(String(v).replace(',', '.')));

// ------------------------------------------------------------------ leitura dos arquivos do Lightroom
// .lrtemplate: tabela Lua ("Chave = valor," e listas { 0, 17, 44, … })
function lerLrtemplate(txt) {
  const s = {}, m = txt.match(/settings\s*=\s*\{([\s\S]*)\},\s*uuid/) || txt.match(/settings\s*=\s*\{([\s\S]*)\}/);
  if (!m) return null;
  const corpo = m[1];
  for (const x of corpo.matchAll(/(\w+)\s*=\s*\{([^{}]*)\}/g)) s[x[1]] = x[2].split(',').map((v) => v.trim()).filter(Boolean).map(Number);
  for (const x of corpo.matchAll(/(\w+)\s*=\s*("([^"]*)"|[-\d.]+|true|false)\s*,/g)) if (!(x[1] in s)) s[x[1]] = x[3] ?? (x[2] === 'true' ? true : x[2] === 'false' ? false : Number(x[2]));
  const t = txt.match(/title\s*=\s*"([^"]*)"/) || txt.match(/internalName\s*=\s*"([^"]*)"/);
  return { nome: t?.[1], s };
}
// .xmp: atributos crs:Chave="valor" e curvas em <rdf:li>x, y</rdf:li>
function lerXmp(txt) {
  if (!/camera-raw-settings/.test(txt)) return null;
  const s = {};
  for (const x of txt.matchAll(/crs:(\w+)="([^"]*)"/g)) s[x[1]] = /^-?[\d.]+$/.test(x[2]) ? Number(x[2]) : x[2] === 'True' ? true : x[2] === 'False' ? false : x[2];
  for (const x of txt.matchAll(/<crs:(ToneCurvePV2012\w*)>\s*<rdf:Seq>([\s\S]*?)<\/rdf:Seq>/g))
    s[x[1]] = [...x[2].matchAll(/<rdf:li>\s*([-\d.]+)\s*,\s*([-\d.]+)\s*<\/rdf:li>/g)].flatMap((p) => [Number(p[1]), Number(p[2])]);
  const t = txt.match(/<crs:Name>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]*)</);
  return { nome: t?.[1], s };
}

// curva paramétrica do Lightroom (Sombras, Escuros, Claros, Realces nas faixas divididas pelos 3 pontos)
function parametrica(x, P) {
  const s1 = (P.ParametricShadowSplit ?? 25) / 100, s2 = (P.ParametricMidtoneSplit ?? 50) / 100, s3 = (P.ParametricHighlightSplit ?? 75) / 100;
  const b = (a, c) => { if (x <= a || x >= c) return 0; const t = (x - a) / (c - a); return Math.sin(Math.PI * t); };
  const k = 0.12;   // ±100 ≈ ±0,12 no meio de cada faixa
  return lim(x + k * ((P.ParametricShadows || 0) / 100 * b(0, s2) + (P.ParametricDarks || 0) / 100 * b(s1 * 0.5, s3) * 0.9 +
    (P.ParametricLights || 0) / 100 * b(s1, (s3 + 1) / 2) * 0.9 + (P.ParametricHighlights || 0) / 100 * b(s2, 1)), 0, 1);
}
const pontos = (arr) => { const p = []; for (let i = 0; i + 1 < (arr?.length || 0); i += 2) p.push([arr[i] / 255, arr[i + 1] / 255]); return p.length >= 2 ? p : null; };
function interp(p, x) { for (let i = 1; i < p.length; i++) if (x <= p[i][0]) { const [a, b] = [p[i - 1], p[i]], t = (x - a[0]) / Math.max(1e-6, b[0] - a[0]); return a[1] + t * (b[1] - a[1]); } return p[p.length - 1][1]; }

// Lightroom -> Revela
function deLightroom(P) {
  const o = {}, avisos = [];
  const v = (k, d = 0) => (typeof P[k] === 'number' ? P[k] : d);
  o.filme = null;   // o preset age sobre a foto (Digital), como no Lightroom
  if (P.Exposure2012 !== undefined || P.Exposure !== undefined) o.exposicao = lim(v('Exposure2012', v('Exposure')), -3, 3);
  o.contraste = lim(v('Contrast2012', v('Contrast')) / 100);
  o.realces = lim(v('Highlights2012', v('HighlightRecovery') * -1) / 100);
  o.sombras = lim(v('Shadows2012', v('FillLight')) / 100);
  o.brancos = lim(v('Whites2012') / 100);
  o.pretos = lim(v('Blacks2012') / 100);
  o.clareza = lim((v('Clarity2012', v('Clarity')) + 0.5 * v('Texture') + 0.4 * v('Dehaze')) / 100);
  o.saturacao = P.ConvertToGrayscale === true ? -1 : lim(v('Saturation') / 100);
  o.vibracao = lim(v('Vibrance') / 100);
  if (P.Sharpness !== undefined) o.nitidez = lim((v('Sharpness') - 25) / 120);
  if (P.GrainAmount) { o.grao = lim(v('GrainAmount') / 100 * 0.9, 0, 1); o.graoTamanho = lim(0.6 + v('GrainSize', 25) / 40, 0.5, 2.5); o.graoTipo = v('GrainFrequency', 50) > 70 ? 'fino' : v('GrainFrequency', 50) < 30 ? 'aspero' : 'classico'; }
  if (P.PostCropVignetteAmount) o.vinheta = lim(-v('PostCropVignetteAmount') / 100);
  // temperatura: nas fotos JPEG o Lightroom usa a escala relativa (−100…100); nos RAW, Kelvin
  if (P.IncrementalTemperature !== undefined) o.cenaTemp = lim(v('IncrementalTemperature') / 100);
  else if (typeof P.Temperature === 'number') o.cenaTemp = lim((P.Temperature - 5500) / 4000);
  if (P.IncrementalTint !== undefined) o.cenaMatiz = lim(v('IncrementalTint') / 100);
  else if (typeof P.Tint === 'number') o.cenaMatiz = lim(P.Tint / 100);
  // cores: matiz, saturação e luminância das 8 faixas (mesma ordem) + calibração aproximada pelas faixas vizinhas
  const hsl = HSL_LR.map((c) => [v('HueAdjustment' + c) / 100, v('SaturationAdjustment' + c) / 100, v('LuminanceAdjustment' + c) / 100]);
  const cal = (idx, kH, kS) => { for (const [i, p] of idx) { hsl[i][0] += p * v(kH) / 100 * 0.5; hsl[i][1] += p * v(kS) / 100 * 0.5; } };
  cal([[0, 1], [1, 0.5], [7, 0.5]], 'RedHue', 'RedSaturation');
  cal([[3, 1], [2, 0.5], [4, 0.5]], 'GreenHue', 'GreenSaturation');
  cal([[5, 1], [4, 0.5], [6, 0.5]], 'BlueHue', 'BlueSaturation');
  if (v('RedHue') || v('GreenHue') || v('BlueHue')) avisos.push('a calibração de cor foi aproximada');
  o.hsl = hsl.map((c) => c.map((x) => lim(x)));
  // curvas: a de pontos combinada com a paramétrica (luminância) e as de cada canal
  const pl = pontos(P.ToneCurvePV2012) || [[0, 0], [1, 1]], temPar = ['ParametricShadows', 'ParametricDarks', 'ParametricLights', 'ParametricHighlights'].some((k) => v(k));
  const curvas = { l: pl, r: pontos(P.ToneCurvePV2012Red) || [[0, 0], [1, 1]], g: pontos(P.ToneCurvePV2012Green) || [[0, 0], [1, 1]], b: pontos(P.ToneCurvePV2012Blue) || [[0, 0], [1, 1]] };
  if (temPar) curvas.l = Array.from({ length: 11 }, (_, i) => { const x = i / 10; return [x, parametrica(interp(pl, x), P)]; });
  for (const k of ['l', 'r', 'g', 'b']) curvas[k] = curvas[k].slice(0, 16);
  o.curvas = curvas;
  // divisão de tons (o "Split Toning" antigo e o "Color Grading" novo)
  const sh = [v('SplitToningShadowHue', v('ColorGradeShadowHue')), v('SplitToningShadowSaturation', v('ColorGradeShadowSat'))];
  const hi = [v('SplitToningHighlightHue', v('ColorGradeHighlightHue')), v('SplitToningHighlightSaturation', v('ColorGradeHighlightSat'))];
  if (sh[1] || hi[1]) { o.tonsSomH = sh[0]; o.tonsSomS = lim(sh[1] / 100, 0, 1); o.tonsRealH = hi[0]; o.tonsRealS = lim(hi[1] / 100, 0, 1); o.tonsEquil = lim(v('SplitToningBalance', v('ColorGradeBlending') - 50) / 100); }
  if (P.RGBTable || P.LookTable || P.Look) avisos.push('a tabela de cor do perfil não é lida (só os ajustes)');
  return { s: o, avisos };
}

// ------------------------------------------------------------------ receitas de câmera da Fujifilm (texto)
// Cada simulação vira o filme do Revela mais próximo + um acerto, a partir dos gráficos oficiais da Fuji e da medição
// da X-T50 (pesquisa/fuji_simulacoes.md). É uma aproximação: a câmera trabalha no RAW e com a própria ciência de cor.
const SIMS = [
  [/eterna\s*bleach|bleach\s*bypass/i, { filme: null, saturacao: -0.55, contraste: 0.8, realces: 0.15 }],
  [/eterna|cinema/i, { filme: 'portrait160', contraste: -0.6, saturacao: -0.3, sombras: 0.25 }],
  [/classic\s*neg/i, { filme: 'pro400', contraste: 0.55, saturacao: -0.15, realces: 0.2, tonsSomH: 175, tonsSomS: 0.22, tonsRealH: 330, tonsRealS: 0.08, exposicao: 0.15 }],
  [/nostalgic/i, { filme: 'gold200', saturacao: -0.1, tonsRealH: 40, tonsRealS: 0.2, tonsSomH: 30, tonsSomS: 0.08 }],
  [/classic\s*chrome/i, { filme: 'chrome64', saturacao: -0.15, sombras: -0.1 }],
  [/reala/i, { filme: 'portrait400', saturacao: -0.1, realces: 0.1 }],
  [/pro\s*neg\.?\s*hi/i, { filme: 'portrait400', contraste: 0.2 }],
  [/pro\s*neg/i, { filme: 'portrait160', saturacao: -0.05 }],
  [/forte/i, { filme: 'vivid50', intensidade: 0.75, saturacao: 0.1 }],
  [/velvia|vivid/i, { filme: 'vivid50' }],
  [/astia|soft/i, { filme: 'portrait160', saturacao: 0.1 }],
  [/acros.*\+?\s*g\b|acros.*green|acros\s*g/i, { filme: 'silverportrait' }],
  [/acros|monochrome|mono|b\s*&\s*w|p&b/i, { filme: 'silver400' }],
  [/sepia|sépia/i, { filme: 'silverportrait', tonsSomH: 35, tonsSomS: 0.35, tonsRealH: 40, tonsRealS: 0.25 }],
  [/provia|standard|padr/i, { filme: null, saturacao: 0.1 }],
];
const fracao = (t) => { const m = String(t).match(/([+-−]?\d+)\s*\/\s*(\d+)/); if (m) return Number(m[1].replace('−', '-')) / Number(m[2]); const n = num(String(t).match(/[+-−]?\d+([.,]\d+)?/)?.[0]?.replace('−', '-')); return n ?? 0; };
export function pareceFuji(txt) { return /film\s*simulation|simula[çc][ãa]o/i.test(txt) || (/highlight|shadow|grain\s*effect|color\s*chrome/i.test(txt) && /(provia|velvia|astia|classic|eterna|acros|reala|nostalgic|pro\s*neg)/i.test(txt)); }
function deFuji(txt) {
  const linhas = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), o = {}, avisos = [];
  const campo = (re) => { for (const l of linhas) { const m = l.match(re); if (m) return l.slice(l.indexOf(':') + 1).trim() || m[0]; } return null; };
  const sim = campo(/^(film\s*simulation|simula[çc][ãa]o( de filme)?)\s*:/i) || txt;
  const achada = SIMS.find(([re]) => re.test(sim));
  Object.assign(o, achada ? achada[1] : { filme: null });
  const soma = (k, d) => { o[k] = lim((o[k] || 0) + d); };
  const tc = campo(/^tone\s*curve\s*:/i) || '';
  const H = num(campo(/^(highlights?|realces?|tom (dos )?realces?)\s*:/i)?.match(/[+-−]?\d+([.,]\d+)?/)?.[0]?.replace('−', '-')) ?? num(tc.match(/H\s*([+-]?\d+(\.\d+)?)/i)?.[1]);
  const S = num(campo(/^(shadows?|sombras?|tom (das )?sombras?)\s*:/i)?.match(/[+-−]?\d+([.,]\d+)?/)?.[0]?.replace('−', '-')) ?? num(tc.match(/S\s*([+-]?\d+(\.\d+)?)/i)?.[1]);
  if (H) soma('realces', H * 0.13); if (S) soma('sombras', -S * 0.13);   // Fuji: + = mais duro (realces mais claros, sombras mais escuras)
  const C = num(campo(/^(colou?r|cor)\s*:/i)?.match(/[+-−]?\d+/)?.[0]?.replace('−', '-')); if (C) soma('saturacao', C * 0.09);
  const N = num(campo(/^(sharpness|nitidez)\s*:/i)?.match(/[+-−]?\d+/)?.[0]?.replace('−', '-')); if (N) soma('nitidez', N * 0.12);
  const K = num(campo(/^(clarity|claridade)\s*:/i)?.match(/[+-−]?\d+/)?.[0]?.replace('−', '-')); if (K) soma('clareza', K * 0.1);
  const dr = campo(/^(dynamic\s*range|faixa din[âa]mica|d\s*range)\s*:/i) || ''; if (/400/.test(dr)) soma('realces', -0.25); else if (/200/.test(dr)) soma('realces', -0.12);
  const g = campo(/^(grain(\s*effect)?|efeito (de )?gr[ãa]o|granula)\s*:/i) || '';
  if (/strong|forte/i.test(g)) o.grao = 0.5; else if (/weak|fraco/i.test(g)) o.grao = 0.28;
  if (o.grao) o.graoTamanho = /large|grande/i.test(g) ? 1.6 : 1;
  const cc = campo(/^(colou?r\s*chrome(\s*effect)?|efeito colou?r\s*chrome)\s*:/i) || '';   // cor densa nos tons muito saturados
  if (/strong|forte/i.test(cc)) o.hsl = [0, 1, 2, 3].map(() => [0, 0.05, -0.15]).concat([4, 5, 6, 7].map(() => [0, 0.03, -0.1]));
  else if (/weak|fraco/i.test(cc)) o.hsl = [0, 1, 2, 3].map(() => [0, 0.03, -0.08]).concat([4, 5, 6, 7].map(() => [0, 0.02, -0.05]));
  const ccb = campo(/(fx\s*blue|chrome\s*fx\s*blue|blue)\s*:/i) || '';
  if (/strong|forte|weak|fraco/i.test(ccb)) { o.hsl ||= Array.from({ length: 8 }, () => [0, 0, 0]); const k = /strong|forte/i.test(ccb) ? 1 : 0.5; for (const i of [4, 5]) { o.hsl[i][1] = lim(o.hsl[i][1] + 0.1 * k); o.hsl[i][2] = lim(o.hsl[i][2] - 0.2 * k); } }
  // balanço de branco: o tipo (relativo à luz do dia) e o desvio "+2 Red & -4 Blue"
  const wb = campo(/^(white\s*balance|wb|balan[çc]o de branco)\s*:/i) || '';
  const kel = wb.match(/(\d{4,5})\s*k/i); let temp = 0;
  if (kel) temp = (Number(kel[1]) - 5500) / 4000; else if (/shade|sombra/i.test(wb)) temp = 0.15; else if (/incandescent|tungsten|incandesc/i.test(wb)) temp = -0.5; else if (/fluoresc/i.test(wb)) temp = -0.2; else if (/cloud|nublado/i.test(wb)) temp = 0.08;
  const R = fracao(wb.match(/([+-−]?\d+)\s*(red|r\b|vermelho)/i)?.[1] || 0), B = fracao(wb.match(/([+-−]?\d+)\s*(blue|b\b|azul)/i)?.[1] || 0);
  temp += (R - B) * 0.035; if (temp) soma('cenaTemp', temp); if (R + B) soma('cenaMatiz', (R + B) * 0.02);
  if (/auto/i.test(wb) && !kel) avisos.push('balanço de branco automático: fica o da foto');
  const ex = campo(/^(exposure(\s*compensation)?|compensa[çc][ãa]o( de exposi[çc][ãa]o)?|exposi[çc][ãa]o)\s*:/i);
  if (ex) { const vals = [...ex.matchAll(/[+-−]?\d+(\s*\/\s*\d+)?([.,]\d+)?/g)].map((m) => fracao(m[0])); if (vals.length) soma('exposicao', lim((vals.reduce((a, b) => a + b, 0) / vals.length) * 0.5, -1, 1) / 1); o.exposicao = lim(o.exposicao || 0, -3, 3); }
  if (!achada) avisos.push('não reconheci a simulação; usei a foto sem filme');
  const nome = linhas.find((l) => !/:/.test(l) && l.length < 40) || (achada ? (sim.split(/[,(]/)[0].trim() || 'Receita Fuji') : 'Receita Fuji');
  return { nome, s: o, avisos };
}

// ------------------------------------------------------------------ entrada única: descobre o tipo pelo conteúdo
export function importar(texto, nomeArquivo = '') {
  const t = String(texto || '');
  if (/RV1\./.test(t)) return { tipo: 'revela' };
  if (/camera-raw-settings/.test(t)) {
    const x = lerXmp(t); if (!x) return null;
    if (x.s.Stubbed === true || /crs:Stubbed="true"/.test(t)) {
      if (!/crs:(Contrast2012|Exposure2012|ToneCurvePV2012|HueAdjustment)/.test(t)) return { erro: 'Esse arquivo só aponta para um perfil guardado em outro lugar; não traz ajustes para importar.' };
    }
    const r = deLightroom(x.s);
    if (x.s.RGBTable || x.s.LookTable) return { erro: 'Esse perfil guarda o visual numa tabela de cor própria, que o Revela não lê. Só presets de ajustes podem ser importados.' };
    return { tipo: 'lightroom', nome: x.nome || nomeArquivo.replace(/\.[^.]+$/, ''), ...r };
  }
  if (/settings\s*=\s*\{/.test(t) && /ProcessVersion|Exposure|Contrast|Grain|ToneCurve|Saturation/.test(t)) {
    const x = lerLrtemplate(t); if (!x) return null;
    return { tipo: 'lightroom', nome: (x.nome || nomeArquivo.replace(/\.[^.]+$/, '')).replace(/^S - /, ''), ...deLightroom(x.s) };
  }
  if (pareceFuji(t)) return { tipo: 'fuji', ...deFuji(t) };
  return null;
}
