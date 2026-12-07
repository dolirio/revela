// Renderizador do Revela novo (WebGL2). A foto atravessa o filme como luz:
//   foto (sRGB) -> luz linear -> nitidez do filme por camada -> halação (luz que volta pela base)
//   -> equilíbrio da luz da cena (ANTES do filme) -> exposição do negativo
//   -> tabela do filme (negativo + scanner + laboratório, gerada pelo motor espectral)
//   -> equilíbrio automático do cinza (como o scanner, foto a foto) -> equilíbrio do laboratório (DEPOIS) -> grão -> tela
// A tabela do filme recebe luz da cena em paradas (log2), por isso a exposição empurra a foto pela curva real do filme.

const VS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 vUv; out vec4 o;
uniform sampler2D uImg; uniform sampler3D uLut;
uniform float uLutN, uLutMin, uLutMax, uMix, uExp, uHalo, uGrain, uGrainSize, uSoft, uSeed, uTex, uOut, uHasFilm, uBypass, uAuto;
uniform float uRet, uSep, uPele6, uPele5, uFaceLod; uniform vec4 uFace;
uniform vec3 uPre, uPost, uSoftCh, uG0;
uniform vec2 uRes;
uniform float uDust, uLeak, uDustSeed, uLeakSeed, uLeakType;
uniform vec4 uLeakP;
uniform float uPush, uVenc, uGrainMul; uniform vec3 uVencCor;
// ajustes finos (18/11/2026): agem DEPOIS do filme, na foto como você a vê (como ajustar o scan no laboratório)
uniform float uLenteA, uLeakLado; uniform vec3 uTonsS, uTonsR; uniform float uTonsEq;
uniform float uBri, uCon, uRea, uSom, uBra, uPre2, uSat, uVib, uPele, uFade, uVig, uNit, uClar, uDif, uTemCurva, uTemHsl;
uniform float uHslH[8]; uniform float uHslS[8]; uniform float uHslL[8];
uniform sampler2D uCurva; uniform mat3 uGeo; uniform vec2 uTexel;
// enquadrar: corte (fração do quadro), quadro girado (px), endireitar (cos, sen), perspectiva (vertical, horizontal), lente
uniform vec4 uCorte; uniform vec2 uQ, uRotCS, uPer; uniform float uLen, uEsp;
// assunto marcado (fração do quadro final), ampliação (céu, assunto, entorno, tamanho), horizonte e flash (força, alcance)
uniform vec2 uAlvo, uFlash; uniform vec4 uAmpl; uniform float uHor, uCort;
// estilo do flash: x = assunto (paradas), y = fundo (paradas), z = brilho na pele, w = contraste; cor do flash e do ambiente
uniform vec4 uFlashP; uniform vec3 uFlashCor, uFlashAmb; uniform float uFlashR;
// Seletivo: até 4 pontos. A = (x, y, tamanho, -), B = (luz, contraste, saturação, calor), C = (estrutura, entorno)
uniform vec4 uPtA[4]; uniform vec4 uPtB[4]; uniform vec2 uPtC[4]; uniform int uNPt, uVerMasc;
// distância ao assunto em unidades do lado menor da foto (um círculo é círculo em qualquer formato)
vec2 aoAlvo(vec2 fu){ return (fu - uAlvo) * uRes / min(uRes.x, uRes.y); }
vec2 geoUv(vec2 uv){   // mesma conta de mapeia() no JavaScript
  vec2 P = (uCorte.xy + uv * uCorte.zw) * uQ, d = P - 0.5 * uQ;
  vec2 r = vec2(uRotCS.x * d.x - uRotCS.y * d.y, uRotCS.y * d.x + uRotCS.x * d.y);
  float D = 0.5 * length(uQ);
  vec2 n = r / D;
  n /= 1.0 + uPer.x * n.y + uPer.y * n.x;          // perspectiva: um lado do quadro mais perto que o outro
  n *= 1.0 + uLen * dot(n, n);                      // lente: + estufa (barril), − afunda (almofada)
  P = n * D + 0.5 * uQ;
  if (uEsp > 0.5) P.x = uQ.x - P.x;
  return (uGeo * vec3(P, 1.0)).xy;                  // desfaz o giro de 90° e passa para fração da foto
}

vec3 dec(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 enc(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 rgb2hsv(vec3 c){ vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y); float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0*d + e)), d / (q.x + e), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
const float HC[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 225.0, 270.0, 315.0);   // vermelho, laranja, amarelo, verde, ciano, azul, roxo, magenta

// ---- grão: grãos de prata sorteados em células; mais grãos onde o negativo é mais denso
vec4 hash4(vec3 p){
  vec4 q = fract(vec4(p.xyzx) * vec4(0.1031, 0.103, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
uniform vec4 uGrainT;   // tipo de grão: x = aspereza, y = raio do grão, z = escala da célula, w = força
uniform float uGrainCor, uGrainCrom;   // crom: um pouco de cor no grão dos filmes coloridos (pontinhos no céu, como no RNI)   // 1 = grão colorido (nuvens de corante de cada camada, como no negativo em cores)
float grainLayer(vec2 p, float D, float sd){
  const float N = 2.0; float RM = uGrainT.y, rough = uGrainT.x;
  float a0 = 1.0 - 0.45 * rough, a1 = 0.9 * rough;
  float area = 3.14159 * RM * RM * (a0 * a0 + a0 * a1 + a1 * a1 / 3.0);
  float q = clamp(-log(max(1.0 - D, 0.001)) / (N * area), 0.0, 1.0);
  vec2 ip = floor(p); float keep = 1.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 cell = ip + vec2(i, j);
    for (int k = 0; k < 2; k++) {
      vec4 h = hash4(vec3(cell, float(k) * 7.31 + sd));
      if (h.w >= q) continue;
      float r = RM * (a0 + a1 * h.z), d = length(p - cell - h.xy);
      keep *= 1.0 - (1.0 - smoothstep(r - 0.15, r + 0.15, d));
    }
  }
  return (1.0 - exp(-N * q * area)) - (1.0 - keep);
}

vec3 filme(vec3 x){
  vec3 t = (log2(max(x, vec3(1e-7)) / 0.18) - uLutMin) / (uLutMax - uLutMin);
  t = clamp(t, 0.0, 1.0);
  return texture(uLut, t * ((uLutN - 1.0) / uLutN) + 0.5 / uLutN).rgb;
}


// ================== tempo e textura (trazido do app publicado, renderer.js; mesma física, controles simplificados)
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
vec2 grad2(vec2 i){ float a = hash(i) * 6.2832; return vec2(cos(a), sin(a)); }
float gnoise(vec2 p){
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = mix(mix(dot(grad2(i), f), dot(grad2(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
                mix(dot(grad2(i + vec2(0, 1)), f - vec2(0, 1)), dot(grad2(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
  return clamp(0.5 + 0.75 * n, 0.0, 1.0);
}
float fbm2(vec2 p){ return 0.55 * gnoise(p) + 0.3 * gnoise(p * 2.03 + 7.1) + 0.15 * gnoise(p * 4.1 + 3.7); }
// pontinhos: sempre redondos e pequenos (1 a 3 px na foto), sem contorno irregular, na mesma quantidade a cada sorteio
float dots(vec2 q, float sc, float p, float rpx, float off){
  vec2 gp = q * sc; vec2 cell = floor(gp) + off + uDustSeed * 13.7;
  if (hash(cell) >= p) return 0.0;
  vec2 dv = (fract(gp) - (0.2 + 0.6 * vec2(hash(cell + 1.7), hash(cell + 3.1)))) / sc * uRes.y;   // em pixels da foto
  float r = rpx * (0.5 + hash(cell + 5.3)) * (uRes.y / 2000.0);   // tamanho relativo à foto: a prévia reduzida mostra o mesmo que a exportação
  float px = max(fwidth(gp.y) / sc * uRes.y, 0.5);
  return (1.0 - smoothstep(r - px * 0.5, r + px * 0.5, length(dv))) * min(1.0, r / px) * mix(0.55, 1.0, hash(cell + 9.1));
}
// traços: curtinhos e finíssimos (pelinhos e marcas de papel)
float traco(vec2 q, float sc, float p, float off){
  vec2 gp = q * sc; vec2 cell = floor(gp) + off + uDustSeed * 13.7;
  if (hash(cell) >= p) return 0.0;
  vec2 dv = fract(gp) - (0.3 + 0.4 * vec2(hash(cell + 1.3), hash(cell + 2.9)));
  float ang = hash(cell + 6.1) * 6.283;
  dv = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * dv * uRes.y / sc;              // em pixels da foto
  float esc = uRes.y / 2000.0, len = mix(6.0, 22.0, hash(cell + 8.2)) * esc, bend = (hash(cell + 3.7) - 0.5) * 0.08 / esc;
  float px = max(fwidth(gp.y) / sc * uRes.y, 0.5), w = 0.6 * esc;
  float d = abs(dv.y - bend * dv.x * dv.x);
  return (1.0 - smoothstep(w, w + px, d)) * (1.0 - smoothstep(len * 0.6, len, abs(dv.x))) * min(1.0, w * 2.0 / px) * 0.8;
}
// fio (pelo, fibra de papel): curvo, de comprimento e curvatura sorteados, mais fino nas pontas (19/11/2026, estudo do RNI)
float fio(vec2 q, float sc, float p, float off){
  vec2 gp = q * sc; vec2 cell = floor(gp) + off + uDustSeed * 13.7;
  if (hash(cell) >= p) return 0.0;
  float esc = uRes.y / 2000.0, cpx = uRes.y / sc;                                       // pixels da foto por célula
  vec2 dv = (fract(gp) - (0.35 + 0.3 * vec2(hash(cell + 1.3), hash(cell + 2.9)))) * cpx;
  float ang = hash(cell + 6.1) * 6.283; dv = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * dv;
  float len = mix(14.0, 70.0, pow(hash(cell + 8.2), 1.6)) * esc;                        // a maioria curta, alguns longos
  float t = clamp(dv.x / len, -0.5, 0.5);
  float c1 = (hash(cell + 3.7) - 0.5) * 1.1, c2 = (hash(cell + 4.4) - 0.5) * 1.4;          // curva e "S"
  float y = (c1 * t * t + c2 * t * t * t) * len, dy = (2.0 * c1 * t + 3.0 * c2 * t * t);
  float d = abs(dv.y - y) / sqrt(1.0 + dy * dy);
  float px = max(fwidth(gp.y) / sc * uRes.y, 0.5), w = mix(0.45, 0.9, hash(cell + 5.5)) * esc * (1.0 - 0.6 * abs(t) * 2.0);
  float dentro = 1.0 - smoothstep(len * 0.5 - px, len * 0.5, abs(dv.x));
  return (1.0 - smoothstep(w, w + px, d)) * dentro * min(1.0, w * 2.0 / px) * mix(0.55, 0.95, hash(cell + 9.4));
}
// grão de poeira maior e irregular (raro): contorno torto, não um círculo perfeito
float grumo(vec2 q, float sc, float p, float off){
  vec2 gp = q * sc; vec2 cell = floor(gp) + off + uDustSeed * 13.7;
  if (hash(cell) >= p) return 0.0;
  vec2 dv = (fract(gp) - (0.3 + 0.4 * vec2(hash(cell + 1.7), hash(cell + 3.1)))) / sc * uRes.y;
  float r = mix(1.8, 4.5, hash(cell + 5.3)) * (uRes.y / 2000.0), a = atan(dv.y, dv.x);
  r *= 0.75 + 0.5 * vnoise(vec2(a * 1.6 + hash(cell) * 9.0, hash(cell + 2.0) * 7.0));
  float px = max(fwidth(gp.y) / sc * uRes.y, 0.5);
  return (1.0 - smoothstep(r - px * 0.5, r + px * 0.5, length(dv))) * mix(0.6, 1.0, hash(cell + 9.1));
}
float dustOf(vec2 q){   // como no RNI: poucos e espalhados, de tamanhos bem diferentes; pontinhos, grumos e fios curvos
  float a = dots(q, 60.0, 0.1, 1.3, 41.0);
  a = max(a, dots(q, 140.0, 0.035, 0.8, 7.0));
  a = max(a, grumo(q, 14.0, 0.12, 23.0));
  a = max(a, fio(q, 6.0, 0.34, 3.0));
  a = max(a, fio(q, 11.0, 0.14, 17.0));
  return a;
}
// luz vazada: fraca = vermelha, média = laranja, forte = amarela, queimada = quase branca
vec3 leakRamp(float x, float warm, float cool){
  vec3 r = mix(vec3(0.72, 0.05, 0.04), vec3(0.92, 0.22, 0.05), warm), o = mix(vec3(1.0, 0.36, 0.07), vec3(1.0, 0.56, 0.12), warm);
  vec3 y = vec3(1.0, 0.86, 0.52), w = vec3(1.0, 0.97, 0.9);
  if (cool > 1.5) { r = vec3(0.5, 0.26, 0.16); o = vec3(0.96, 0.68, 0.46); y = vec3(1.0, 0.88, 0.72); w = vec3(1.0, 0.97, 0.92); }   // névoa quente: pastel
  else if (cool > 0.5) { r = vec3(0.2, 0.08, 0.42); o = vec3(0.3, 0.42, 0.95); y = vec3(0.78, 0.72, 1.0); w = vec3(0.95, 0.95, 1.0); }
  vec3 col = r * smoothstep(0.0, 0.45, x);
  col = mix(col, o, smoothstep(0.25, 0.75, x));
  col = mix(col, y, smoothstep(0.55, 1.05, x));
  return mix(col, w, smoothstep(0.9, 1.35, x));
}
// de onde a luz entrou: 0 tampa, 1 dobradiça, 2 ponta do rolo, 3 entre fotos, 4 frontal, 5 raios
float leakField(vec2 iu, out float cool){
  cool = 0.0;
  int t = int(uLeakType + 0.5); float sd = uLeakSeed, bit = uLeakP.x; bool land = uRes.x >= uRes.y;
  bool longEdge = t == 0 || t == 7 || (t == 4 && hash(vec2(sd, 4.0)) > 0.5);
  int side = longEdge ? (land ? (bit > 0.5 ? 2 : 3) : (bit > 0.5 ? 0 : 1)) : (land ? (bit > 0.5 ? 0 : 1) : (bit > 0.5 ? 2 : 3));
  if (uLeakLado >= 0.0) side = int(uLeakLado + 0.5);   // direção escolhida (esquerda, direita, cima, baixo)
  float d, s;
  if (side == 0) { d = iu.x; s = iu.y; } else if (side == 1) { d = 1.0 - iu.x; s = iu.y; } else if (side == 2) { d = iu.y; s = iu.x; } else { d = 1.0 - iu.y; s = iu.x; }
  float sh = min(uRes.x, uRes.y), lenD = side < 2 ? uRes.x : uRes.y, lenS = side < 2 ? uRes.y : uRes.x;
  float dn = d * lenD / sh, sn = s * lenS / sh, tp = uLeakP.y * lenS / sh, w = uLeakP.z, v = uLeakP.w;
  if (t == 0) {
    float along = exp(-pow((sn - tp) / (0.5 + 0.9 * w), 2.0)), plume = 0.5 + 0.5 * fbm2(vec2(sn * 7.0 + sd, dn * 1.3));
    float depth = (0.1 + 0.22 * w) * (0.55 + 0.9 * fbm2(vec2(sn * 2.2 + sd * 3.0, 0.5)));
    return 1.75 * along * exp(-dn / depth) * plume;
  } else if (t == 1) {
    vec2 q = vec2(dn / (0.22 + 0.28 * w), (sn - tp) / (0.3 + 0.35 * w)); float n = fbm2(vec2(sn, dn) * 3.5 + sd);
    return 1.65 * exp(-dot(q, q) * 1.3) * (0.7 + 0.45 * n) + 0.25 * exp(-dn / 0.05) * n;
  } else if (t == 2) {
    float bnd = 0.2 + 0.35 * w + (fbm2(vec2(sn * 1.8 + sd, 1.0)) - 0.5) * 0.3;
    return 1.4 * (1.0 - smoothstep(bnd - 0.4, bnd + 0.06, dn)) * (0.8 + 0.3 * fbm2(vec2(sn * 3.0, dn * 3.0) + sd));
  } else if (t == 3) {
    float d0 = 0.03 + 0.12 * v, bw = 0.025 + 0.06 * w, wob = (gnoise(vec2(sn * 1.5 + sd, 0.5)) - 0.5) * 0.04;
    float band = exp(-pow((dn - d0 - wob) / bw, 2.0)) * (0.45 + 0.75 * fbm2(vec2(sn * 2.5 + sd, 2.0)));
    return 1.25 * band + 0.4 * exp(-dn / 0.06) * fbm2(vec2(sn * 4.0, sd));
  } else if (t == 4) {
    cool = 1.0;
    vec2 q = vec2(dn - (0.1 + 0.35 * v), sn - tp) / (0.45 + 0.45 * w);
    return 0.55 * exp(-dot(q, q)) * (0.8 + 0.3 * fbm2(vec2(sn, dn) * 2.0 + sd));
  }
  if (t == 6) {   // rolo aberto: a tampa abriu e quase o quadro inteiro velou, com um canto quente
    float lim = 0.55 + 0.55 * w + (fbm2(vec2(sn * 1.4 + sd, 3.0)) - 0.5) * 0.7;
    float vela = 1.0 - smoothstep(lim - 0.6, lim + 0.15, dn);
    vec2 c = vec2(dn, sn - tp); float quente = exp(-dot(c, c) / (0.06 + 0.08 * v));
    return 1.0 * vela * (0.7 + 0.4 * fbm2(vec2(sn, dn) * 2.2 + sd)) + 1.0 * quente;
  } else if (t == 7) {   // fresta: um risco de luz atravessando a foto (vão na porta traseira da câmera)
    // largo e macio, de borda irregular, mais forte perto da borda do filme por onde a luz entra e sumindo para dentro
    float bw = (0.045 + 0.07 * w) * (0.7 + 0.6 * gnoise(vec2(dn * 2.2 + sd, 5.0)));
    float off = sn - tp - (gnoise(vec2(dn * 1.1 + sd, 1.0)) - 0.5) * 0.12;
    float nucleo = exp(-pow(off / bw, 2.0)), brilho = exp(-abs(off) / (0.12 + 0.12 * w));
    float entra = exp(-dn / (0.45 + 0.5 * v)) * 0.8 + 0.2;
    return (0.85 * nucleo + 0.5 * brilho) * entra * (0.45 + 0.7 * fbm2(vec2(dn * 3.0 + sd, sn * 0.7)));
  } else if (t == 8) {   // névoa quente: véu macio e quente entrando por um canto, que tira o contraste
    cool = 2.0;
    vec2 c = vec2(dn, (bit > 0.5 ? sn : lenS / sh - sn)); float dist = length(c);
    return 1.5 * exp(-dist / (0.55 + 0.6 * w)) * (0.8 + 0.3 * fbm2(c * 1.8 + sd));
  }
  return 0.0;
}
// semelhança com o ponto tocado, no estilo dos "U Points" (Nik/Snapseed): compara a cor e o brilho da foto levemente
// desfocada (o pelo, o grão e as texturas não fazem a máscara piscar) com os do lugar tocado. 1 = igual, 0 = bem diferente.
float semelhancaEm(vec2 uv, vec2 alvo){
  float lod = max(0.0, log2(uTex * 0.011));   // compara regiões, não pixels: a máscara não se parte em manchas
  vec3 a = textureLod(uImg, uv, lod).rgb, b = textureLod(uImg, geoUv(alvo), lod + 0.5).rgb;
  float ya = luma(a), yb = luma(b);
  vec2 ca = vec2(a.b - ya, a.r - ya), cb = vec2(b.b - yb, b.r - yb);
  float dy = (ya - yb) / 0.2, dc = length(ca - cb) / 0.1;      // tolerância: brilho e cor
  return exp(-0.5 * (dy * dy + dc * dc));
}
float semelhanca(vec2 uv){ return semelhancaEm(uv, uAlvo); }
void main(){
  vec2 uv = vUv;
  vec2 fu = uv;                                   // posição no quadro final (vinheta, luz vazada, poeira)
  uv = geoUv(uv);                                 // corte, giro, endireitar, perspectiva e lente -> posição na foto
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { o = vec4(0.07, 0.066, 0.06, 1.0); return; }   // fora da foto (só aparece enquanto corta)
  vec3 c = texture(uImg, uv).rgb;
  if (uLenteA > 0.0 && uBypass < 0.5) {   // lente antiga (estudo do RNI "Vintage Lens"): borda macia e franja de cor
    vec2 q = (fu - 0.5) * 2.0; float e = smoothstep(0.3, 1.25, length(q));
    float lod = uLenteA * e * max(0.0, log2(uTex * 0.0035));
    vec2 d = (uv - 0.5) * 0.009 * uLenteA * e;
    c = vec3(textureLod(uImg, uv + d, lod).r, textureLod(uImg, uv, lod).g, textureLod(uImg, uv - d, lod).b);
  }
  if (uBypass > 0.5 || (uCort >= 0.0 && fu.x < uCort)) { o = vec4(c, 1.0); return; }   // cortina: à esquerda da linha, a original
  vec3 lin = dec(c);
  // nitidez do filme: cada camada perde detalhe fino de um jeito (o vermelho, mais funda, é a mais macia)
  if (uSoft > 0.0) {
    float lod = clamp(log2(uTex / 1500.0) + 0.6, 0.0, 4.0);   // uTex: lado da textura (o desfoque segue a foto)
    vec3 b = dec(textureLod(uImg, uv, lod).rgb);
    lin = mix(lin, b, clamp(uSoft * uSoftCh, 0.0, 1.0));
  }
  // halação: a luz forte atravessa o filme, reflete na base e volta expondo de novo a camada vermelha
  if (uHalo > 0.0) {
    // pontos de luz forte (abajur, janela, neon, sol) em três raios: perto, médio e longe. Cada nível já é a média
    // da vizinhança, então a luz que "vaza" forma um brilho vermelho-alaranjado em volta, como no filme sem anti-halo.
    float b = log2(uTex / 1500.0);
    float hs = 0.0;
    for (int i = 0; i < 3; i++) {
      float lod = clamp(b + 2.0 + 1.6 * float(i), 0.0, 10.0);
      float y = luma(dec(textureLod(uImg, uv, lod).rgb));
      hs += max(y - 0.28, 0.0) * (i == 0 ? 0.5 : i == 1 ? 0.35 : 0.25);
    }
    lin += uHalo * 2.6 * hs * vec3(1.0, 0.28, 0.06);
  }
  vec3 x = lin * uPre * exp2(uExp);                 // luz que chega ao filme
  // retrato (receita Lindbergh): rosto marcado -> contraste centrado no rosto, pele exposta para o alvo e o
  // entorno escurecido por máscara suave, como na ampliação com máscara (referencias/lindbergh/README.md, v3/v6/v5)
  if (uRet > 0.5) {
    float fx = max(luma(dec(textureLod(uImg, uFace.xy, uFaceLod).rgb)) * exp2(uExp), 1e-5);
    float t = uSep, a = clamp(t * 2.0, 0.0, 1.0), b = clamp(t * 2.0 - 1.0, 0.0, 1.0);
    float c = mix(mix(1.0, 1.12, a), 1.25, b);
    float burn = mix(mix(0.0, 0.55, a), 1.5, b);
    float ef = clamp(log2(mix(uPele6, uPele5, b) / fx), -3.0, 3.0) * a;
    vec2 d = (uv - uFace.xy) / uFace.zw;
    float mask = exp(-0.5 * dot(d, d));
    x *= exp2((c - 1.0) * log2(max(luma(x), 1e-7) / fx) + ef - burn * (1.0 - mask));
  }
  // ---------- flash direto (câmera compacta dos anos 90): a luz do flash entra NA CENA, antes do filme. O ambiente
  // fica mais escuro e quente; a luz do flash, fria e forte, cai com a distância (como 1/d²) a partir do assunto.
  // A pele perto "estoura" e é o ombro da curva do próprio filme que segura, como numa foto de verdade.
  if (uFlash.x > 0.0) {
    // a câmera expõe para o assunto: perto do flash a luz sobe até +0,7 parada (a pele quase estoura), e o que está
    // longe (o fundo) cai até −2,2 paradas, porque a luz do flash some rápido com a distância
    // sem saber a distância de cada coisa, usa a composição típica da foto de flash: o que está ao lado e abaixo do
    // assunto (as pessoas do lado, a mesa, o corpo) costuma estar perto; o que está acima costuma ser o fundo
    float k = uFlash.x, R = mix(0.2, 0.75, uFlash.y) * uFlashR;
    vec2 q = aoAlvo(fu); q.y *= q.y < 0.0 ? 1.5 : 0.75; q.x *= 0.85;
    float F = 1.0 / (1.0 + 3.0 * dot(q, q) / (R * R));
    F *= max(exp(-6.0 * dot(q, q) / (R * R)), mix(0.65, 1.0, semelhanca(uv)));   // perto do assunto, luz cheia; o fundo diferente recebe menos
    float gS = exp2(uFlashP.x * k), gB = exp2(uFlashP.y * k), l0 = luma(x);
    vec3 cor = mix(uFlashAmb, uFlashCor, F);                                          // cor do ambiente e do flash (pelo estilo)
    x *= mix(gB, gS, F) * mix(vec3(1.0), cor, k);
    x += x * F * k * smoothstep(0.3, 1.5, l0) * uFlashP.z;                            // brilho duro na pele e no que é claro
    x = 0.18 * pow(max(x, vec3(1e-7)) / 0.18, vec3(1.0 + uFlashP.w * k * F));         // luz dura: mais contraste no assunto
  }
  // ---------- revelação: puxar/segurar e filme vencido agem na LUZ que chega ao filme, e a curva do próprio filme
  // faz o resto (o pé esmaga as sombras, o ombro segura as luzes)
  if (uPush != 0.0) x = 0.18 * pow(max(x, vec3(1e-7)) / 0.18, vec3(1.0 + 0.18 * uPush));   // puxado: mais contraste no meio-tom
  if (uVenc > 0.0) {
    // vencido (pesquisa/vencido.md): perde sensibilidade, cada camada envelhece num ritmo (tom do rolo, do dado),
    // a radiação vela o filme (luz extra igual em tudo, levanta o pé) e o contraste cai
    x *= exp2(-0.6 * uVenc) * (1.0 + 0.35 * uVenc * uVencCor);
    x = 0.18 * pow(max(x, vec3(1e-7)) / 0.18, vec3(1.0 - 0.18 * uVenc)) + 0.18 * exp2(-4.2) * uVenc;
  }
  // a foto sem filme (intensidade 0) vem DEPOIS da revelação: puxar e vencido valem também no Digital
  // (antes ficavam sem efeito quando nenhum filme estava escolhido)
  vec3 dig = enc(clamp(x * uPost, 0.0, 1.0));
  vec3 f = dig;
  if (uHasFilm > 0.5) {
    vec3 fl = dec(filme(x));
    // equilíbrio automático do laboratório: como o scanner faz foto a foto, o cinza médio desta exposição volta a
    // ser neutro (o brilho fica). Usa o cinza SEM a luz da cena, para a temperatura "na câmera" continuar valendo.
    if (uAuto > 0.0) {
      vec3 g = max(dec(filme(vec3(0.18) * exp2(uExp))), vec3(1e-5));
      fl *= mix(vec3(1.0), (uG0 / luma(uG0)) * luma(g) / g, uAuto);   // volta ao cinza do PRÓPRIO filme (mantém o tom dele)
    }
    if (uVenc > 0.0) fl = mix(fl, vec3(luma(fl)), 0.28 * uVenc);   // vencido: a cor desbota
    f = enc(fl * uPost);
    // acabamento, como os filmes do RNI (medidos em 07/12/2026): o preto nunca é preto puro, o branco não estoura e
    // a cor fica um pouco mais contida (o filme tira cor em vez de pôr). Dosado pela intensidade, como o resto do filme.
    f = mix(vec3(luma(f)), f, 0.9);
    f = 0.03 + f * 0.945;
  }
  vec3 col = mix(dig, f, uMix);
  // ================== ajustes finos (portados do app publicado, renderer.js, e afinados para depois do filme)
  // detalhe: o contraste local vem da foto original e entra na luminância do resultado (sem franjas de cor)
  if (uNit > 0.0) {
    float r = max(uTex / max(uOut, 1.0), 1.0) * 1.2, lod = max(0.0, log2(r) - 1.0), b = 0.0;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.39; b += luma(textureLod(uImg, uv + vec2(cos(a), sin(a)) * r * uTexel, lod).rgb); }
    float d = luma(textureLod(uImg, uv, max(0.0, lod - 1.0)).rgb) - b / 8.0;
    d = sign(d) * max(abs(d) - 0.004, 0.0); d = d / (1.0 + abs(d) * 4.0);   // ignora o ruído fino; contorno forte não ganha halo
    col = clamp(col + d * uNit * 1.4, 0.0, 1.0);   // contida, como no RNI (+100 = uns 15–20 % mais nítido)
  }
  if (uNit < 0.0) {
    // cópia em papel fotográfico (modelo do app publicado, renderer.js, uPrint): o ampliador e o papel apagam o detalhe
    // microscópico (maciez), mas o contraste das formas fica (acutância: "macia, mas nítida"), e a luz que entra no papel
    // anda um pouco por baixo da imagem e acende de leve as sombras vizinhas das luzes (luz no papel)
    float sn = -uNit, R = (0.0009 * sn + 0.0014 * sn * sn) * uTex;   // −100: ~5,5 px numa foto de 2400 px (macia, não borrada)
    vec3 s0 = texture(uImg, uv).rgb;
    if (R > 0.4) {
      float lod = max(0.0, log2(R) - 1.2); vec3 b = textureLod(uImg, uv, lod).rgb * 0.2;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 0.5236 + 0.13, rr = (i % 2 == 0) ? R : R * 0.5;
        b += textureLod(uImg, uv + vec2(cos(a), sin(a)) * rr * uTexel, lod).rgb * (0.8 / 12.0);
      }
      col = clamp(col + (b - s0) * min(1.0, 0.6 + 0.6 * sn), 0.0, 1.0);   // tira o detalhe fino (da foto original) do resultado
    }
    float Ra = 0.006 * uTex, la = max(0.0, log2(Ra) - 1.5), lb = 0.0;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.2; lb += luma(textureLod(uImg, uv + vec2(cos(a), sin(a)) * Ra * uTexel, la).rgb); }
    float l = luma(col), d = luma(textureLod(uImg, uv, la).rgb) - lb / 8.0;
    d *= 1.0 / (1.0 + (d / 0.18) * (d / 0.18));
    col = clamp(col + d * 0.42 * sn * (1.0 - pow(abs(l * 2.0 - 1.0), 2.0)), 0.0, 1.0);
    float Rp = 0.012 * uTex, lp = max(0.0, log2(Rp) - 1.0), w = luma(textureLod(uImg, uv, lp).rgb) * 0.2;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.4; w += luma(textureLod(uImg, uv + vec2(cos(a), sin(a)) * Rp * uTexel, lp).rgb) * 0.1; }
    col += max(w - luma(s0), 0.0) * 0.07 * sn * vec3(1.0, 0.99, 0.97);
  }
  if (uClar != 0.0) {   // claridade: volume nos meios-tons, sem mexer no brilho geral nem nos contornos fortes
    float R = uTex * 0.022, lod = max(0.0, log2(R) - 1.5);
    float lb = luma(textureLod(uImg, uv, lod).rgb) * 0.2;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854 + 0.2, rr = (i % 2 == 0) ? R : R * 0.55; lb += luma(textureLod(uImg, uv + vec2(cos(a), sin(a)) * rr * uTexel, lod).rgb) * 0.1; }
    float d = luma(texture(uImg, uv).rgb) - lb; d *= 1.0 / (1.0 + (d / 0.14) * (d / 0.14));
    float l = luma(col), m = 1.0 - pow(abs(l * 2.0 - 1.0), 2.0);
    col = clamp(col + d * uClar * (uClar > 0.0 ? 0.85 : 1.0) * m, 0.0, 1.0);
  }
  // tom
  if (uBri != 0.0) {   // brilho: só o meio-tom, preto e branco no lugar. Calibrado no RNI (07/12/2026): curva de potência de
    // ~2,5 a 0,4; ao escurecer, as sombras profundas descem menos (o detalhe no escuro não some): delicado, não brusco
    float G = exp(-uBri * 0.91);
    vec3 g = G > 1.0 ? 1.0 + (G - 1.0) * min(vec3(1.0), pow(max(col, vec3(0.0)) / 0.455, vec3(0.8))) : vec3(G);
    col = pow(max(col, vec3(0.0)), g);
  }
  if (uBra != 0.0 || uPre2 != 0.0) col = clamp(col + uBra * 0.14 * smoothstep(0.4, 1.0, col) + uPre2 * 0.11 * (1.0 - smoothstep(0.0, 0.6, col)), 0.0, 1.0);
  if (uRea != 0.0 || uSom != 0.0) {
    // realces e sombras: a máscara olha a vizinhança (como Sombras/Realces do Photoshop): a área escura clareia
    // inteira e o detalhe dentro dela não achata
    float l = luma(col), ls = luma(texture(uImg, uv).rgb), lb = luma(textureLod(uImg, uv, max(0.0, log2(uTex * 0.012))).rgb);
    float m = clamp(l + clamp(lb - ls, -0.18, 0.18), 0.0, 1.0);
    float hw = smoothstep(0.42, 0.92, m), sw = 1.0 - smoothstep(0.08, 0.58, m);
    float dh = uRea > 0.0 ? uRea * 0.30 * hw * (1.0 - l) * 2.0 : uRea * 0.2 * hw * (1.0 - 0.7 * smoothstep(0.85, 1.0, l));
    float ds = uSom * 0.30 * sw * min(l * 2.0, 1.0);
    float nl = clamp(l + dh + ds, 0.0, 1.0);
    col = clamp(col * (nl / max(l, 1e-4)), 0.0, 1.0);
  }
  // contraste delicado, como o do RNI (medido em 07/12/2026): reto em volta do cinza médio, no máximo 20 % a mais
  // ou a menos; no negativo o preto vira cinza-escuro e o branco cinza-claro, sem curva brusca
  if (uCon != 0.0) col = clamp(0.455 + (col - 0.455) * (1.0 + 0.2 * uCon), 0.0, 1.0);
  // cor
  if (uSat != 0.0 || uVib != 0.0) {
    float l = luma(col), sa = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
    float vb = uVib * (1.0 - sa) * (uVib > 0.0 ? 0.7 : 0.6);                   // vibração: mais nas cores apagadas (contida)
    col = clamp(mix(vec3(l), col, 1.0 + (uSat > 0.0 ? 0.5 * uSat : uSat) + vb), 0.0, 1.0);   // saturação: até 1,5× (como no RNI) ou até o P&B
  }
  if (uTonsS != vec3(0.0) || uTonsR != vec3(0.0)) {   // divisão de tons: uma cor nas sombras e outra nos realces (o brilho fica)
    float l = luma(col), b = uTonsEq * 0.25;
    float ws = 1.0 - smoothstep(0.08, 0.62 + b, l), wr = smoothstep(0.38 + b, 0.95, l);
    vec3 c = col + (uTonsS - vec3(luma(uTonsS))) * ws * 0.42 + (uTonsR - vec3(luma(uTonsR))) * wr * 0.42;
    col = clamp(c * (l / max(luma(c), 1e-4)), 0.0, 1.0);
  }
  if (uPele != 0.0 || uTemHsl > 0.5) {
    vec3 h = rgb2hsv(col); float hd = h.x * 360.0, dh = 0.0, ds = 0.0, dl = 0.0;
    if (uTemHsl > 0.5) {
      float wsum = 0.0;
      for (int i = 0; i < 8; i++) {
        float d = abs(hd - HC[i]); d = min(d, 360.0 - d);
        float w = max(0.0, 1.0 - d / 45.0); w = w * w * (3.0 - 2.0 * w);
        dh += w * uHslH[i]; ds += w * uHslS[i]; dl += w * uHslL[i]; wsum += w;
      }
      if (wsum > 0.0) { dh /= wsum; ds /= wsum; dl /= wsum; }
      dh *= 30.0;                                                                // matiz: até 30° para cada lado
    }
    if (uPele != 0.0) {   // tom de pele: a faixa laranja pouco saturada (pele de todos os tons) vai para o rosado (−) ou o dourado (+)
      float d = abs(hd - 25.0); d = min(d, 360.0 - d);
      float w = (1.0 - smoothstep(10.0, 32.0, d)) * smoothstep(0.08, 0.2, h.y) * (1.0 - smoothstep(0.55, 0.85, h.y)) * smoothstep(0.12, 0.3, h.z);
      dh += uPele * 9.0 * w; ds += uPele * 0.08 * w;
    }
    h.x = fract(h.x + dh / 360.0);
    h.y = clamp(h.y * (1.0 + ds), 0.0, 1.0);
    h.z = clamp(h.z * (1.0 + dl * 0.6 * smoothstep(0.03, 0.3, h.y)), 0.0, 1.0);
    col = hsv2rgb(h);
  }
  if (uTemCurva > 0.5) col = vec3(texture(uCurva, vec2(col.r * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).r,
                                  texture(uCurva, vec2(col.g * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).g,
                                  texture(uCurva, vec2(col.b * 255.0 / 256.0 + 0.5 / 256.0, 0.5)).b);
  // ---------- Seletivo (como no Snapseed, com a máscara que abraça o assunto): cada ponto ajusta só a sua área
  float mascara = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= uNPt) break;
    vec4 A = uPtA[i], B = uPtB[i]; vec2 C = uPtC[i];
    vec2 q = (fu - A.xy) * uRes / min(uRes.x, uRes.y); float r = mix(0.06, 0.5, A.z), d2 = dot(q, q) / (r * r);
    float pega = max(exp(-3.5 * d2), mix(0.2, 1.0, semelhancaEm(uv, A.xy)));   // miolo menor: o fundo diferente, mesmo perto, não ganha halo
    float m = exp(-0.5 * d2) * pega;
    if (i == uVerMasc) mascara = m;
    if (m < 0.003 && C.y <= 0.0) continue;
    vec3 L = dec(col);
    if (B.x != 0.0) { float g = exp2(1.1 * B.x * m); L = B.x > 0.0 ? L * g / (1.0 + (g - 1.0) * min(L, vec3(1.0))) : L * g; }   // luz: clareia sem estourar
    if (B.w != 0.0) L *= mix(vec3(1.0), vec3(1.0 + 0.16 * B.w, 1.0, 1.0 - 0.16 * B.w), m);                                       // calor
    if (C.y > 0.0) L *= exp2(-1.3 * C.y * (1.0 - exp(-0.5 * d2 / 2.4) * pega));                                                    // entorno: queima em volta
    col = enc(L);
    if (B.y != 0.0) col = clamp(0.45 + (col - 0.45) * (1.0 + B.y * 0.7 * m), 0.0, 1.0);                                          // contraste
    if (B.z != 0.0) col = clamp(mix(vec3(luma(col)), col, 1.0 + B.z * m), 0.0, 1.0);                                              // saturação
    if (C.x != 0.0) {                                                                                                              // estrutura: detalhe médio
      float R = uTex * 0.012, lod = max(0.0, log2(R) - 1.5), lb = luma(textureLod(uImg, uv, lod).rgb);
      float d = luma(textureLod(uImg, uv, max(0.0, lod - 3.0)).rgb) - lb; d *= 1.0 / (1.0 + (d / 0.14) * (d / 0.14));
      col = clamp(col + d * C.x * 1.1 * m, 0.0, 1.0);
    }
  }
  if (uVerMasc >= 0) col = mix(col, vec3(0.95, 0.22, 0.18), mascara * 0.55);   // enquanto mexe: a área do ponto em vermelho
  if (uDif > 0.0) {   // difusão (bloom, "vintage glow"): as luzes se espalham num brilho levemente quente, como filtro de difusão
    float lod = log2(uTex * 0.022), bl = 0.0; vec3 acc = vec3(0.0), avg = vec3(0.0);   // borrão largo: sem fantasma (cópias deslocadas)
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5236 + 0.26;
      for (int j = 1; j <= 2; j++) {
        vec3 s = textureLod(uImg, uv + vec2(cos(a), sin(a)) * 0.011 * float(j) * vec2(uTexel.x / uTexel.y, 1.0), max(lod, 0.0)).rgb;
        acc += s * smoothstep(0.42, 1.0, luma(s)); avg += s;
      }
    }
    vec3 gl = acc / 24.0 * uDif * vec3(1.0, 0.95, 0.86);
    col = 1.0 - (1.0 - col) * (1.0 - gl * 2.2);
    col = mix(col, max(col, avg / 24.0), uDif * 0.4);
    col = col * (1.0 - uDif * 0.05) + uDif * vec3(0.035, 0.03, 0.024);
  }
  // ---------- tempo: luz vazada (exposta no filme) e poeira (na hora de escanear)
  if (uLeak > 0.0) {
    float cool, x = leakField(fu, cool) * uLeak * 1.15;
    vec3 lk = leakRamp(min(x, 1.25), hash(vec2(uLeakSeed, 7.0)), cool);
    col = mix(col, col * 0.88 + 0.1, clamp(x, 0.0, 1.0) * (cool > 1.5 ? 0.6 : 0.25));   // a névoa vela mais (tira o contraste)
    col = 1.0 - (1.0 - col) * (1.0 - lk);
  }
  // ---------- ampliação (o trabalho do fotógrafo no laboratório, na cópia): queimar o céu, segurar a luz em cima do
  // assunto (ele acende) e queimar o entorno (o olhar vai para o assunto). Em paradas de luz no papel; o grão do
  // negativo, que vem depois, é ampliado junto, como na cópia de verdade.
  if (uAmpl.x > 0.0) {
    vec3 L = dec(col); float l = luma(col);
    // céu: gradual a partir do horizonte, mais forte lá em cima e mais nas áreas claras; e só no que SE PARECE com céu
    // (a cor do céu é lida no alto e perto do horizonte): o que fura o horizonte (pessoa, árvore, prédio) fica protegido
    float m = (1.0 - smoothstep(uHor - 0.24, uHor + 0.04, fu.y)) * mix(1.0, 1.3, 1.0 - smoothstep(0.0, uHor, fu.y));
    m *= mix(0.4, 1.0, smoothstep(0.2, 0.7, l));
    if (m > 0.0) {
      float sc = max(max(semelhancaEm(uv, vec2(0.25, uHor * 0.3)), semelhancaEm(uv, vec2(0.75, uHor * 0.3))), semelhancaEm(uv, vec2(0.5, max(uHor * 0.85, 0.02))));
      m *= mix(0.12, 1.0, sc);
    }
    // queimado com filtro duro (como no laboratório, "split grade"): o céu escurece E as nuvens ganham contraste
    L *= exp2(-1.1 * uAmpl.x * m);
    L = pow(max(L, vec3(1e-6)), vec3(1.0 + 0.55 * uAmpl.x * m));
    col = enc(L);
  }
  if (uDust != 0.0) {   // direita (+) = poeira branca, como no negativo escaneado; esquerda (−) = preta, como na cópia em papel
    float d = dustOf(fu * vec2(uRes.x / uRes.y, 1.0));
    if (d > 0.0) col = mix(col, uDust > 0.0 ? 1.0 - (1.0 - col) * 0.06 : col * 0.06, d * min(1.0, abs(uDust)) * 0.95);   // clareia o que está embaixo
  }
  if (uFade != 0.0) col = col + 0.19 * uFade * pow(1.0 - clamp(col, 0.0, 1.0), vec3(5.0));   // esmaecer: o preto vira cinza escuro (até ~48/255), o meio quase não mexe (como o Fade do RNI)
  if (uVig != 0.0) {   // vinheta: bordas mais escuras (+) ou mais claras (−), no formato da foto
    vec2 q = (fu - 0.5) * 2.0; float rr = length(q) / 1.25;
    float v = smoothstep(0.35, 1.05, rr);
    col = uVig > 0.0 ? col * (1.0 - uVig * 0.7 * v) : 1.0 - (1.0 - col) * (1.0 + uVig * 0.6 * v);
  }
  if (uLenteA > 0.0) {   // lente antiga: um pouco de vinheta e o preto levemente aberto (a luz que espalha dentro da lente)
    vec2 q = (fu - 0.5) * 2.0; float v = smoothstep(0.35, 1.3, length(q));
    col = col * (1.0 - 0.28 * uLenteA * v) + 0.035 * uLenteA * (1.0 - col);
  }
  // grão: o tamanho segue a foto inteira (igual na prévia e na exportação)
  if (uGrain > 0.0) {
    // célula do grão em pixels DA SAÍDA: o mesmo tamanho relativo à foto na prévia e na exportação
    // (antes usava o lado da foto original e a prévia mostrava o grão ~5× maior que o exportado)
    float cellPx = uGrainSize * 1.6 * uGrainT.z * (uOut / 4000.0);
    float vis = smoothstep(0.35, 1.2, cellPx);          // células menores que um pixel viram ruído fino
    vec2 p = gl_FragCoord.xy / max(cellPx, 0.6);
    float l = luma(col);
    // manchinhas: os grãos se juntam em nuvens maiores (a "textura" do Analog Feel do RNI): mais densos aqui, menos ali
    float mot = gnoise(p * 0.13 + uSeed * 17.0);
    float D = clamp((1.0 - l) * (0.72 + 0.56 * mot), 0.02, 0.98);
    float amp = uGrain * (1.0 + 1.1 * uGrain) * uGrainMul * 0.16 * uGrainT.w * (0.35 + 0.65 * vis) * (0.4 + 2.4 * l * (1.0 - l));
    col += (mot - 0.5) * amp * 0.5 * uGrain;   // a nuvem também aparece no tom, de leve
    if (uGrainCrom > 0.0 && uGrainCor < 0.5) {   // grão dos coloridos: a maior parte cinza, um pouco de cor
      float n0 = grainLayer(p, D, uSeed), n1 = grainLayer(p * 1.07 + 17.3, D, uSeed + 3.1);
      col += vec3(n0, mix(n0, n1, uGrainCrom), mix(n0, -n1, uGrainCrom * 0.8)) * amp;
    } else if (uGrainCor > 0.5) {   // cada camada (ciano, magenta, amarelo) tem as suas nuvens: o grão ganha cor nos meios-tons
      vec3 nc = vec3(grainLayer(p, D, uSeed), grainLayer(p * 1.07 + 17.3, D, uSeed + 3.1), grainLayer(p * 0.93 + 31.7, D, uSeed + 6.7));
      col += mix(vec3(dot(nc, vec3(0.3333))), nc, 0.9) * amp * 1.5;
    } else col += grainLayer(p, D, uSeed) * amp;
    float gg = uGrain * uGrain;   // grão forte (RNI no máximo: o branco vai a ~205/255 e a cor perde força): o filme granulado nunca é limpo
    col = mix(col, vec3(luma(col)), 0.22 * gg);
    col *= 1.0 - 0.16 * gg * smoothstep(0.45, 1.0, luma(col));
  }
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export class Render {
  constructor(canvas, opt = {}) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: !!opt.preserve, antialias: false });
    if (!gl) throw new Error('Este navegador não tem WebGL2.');
    this.gl = gl; this.canvas = canvas;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.p = p; gl.useProgram(p);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uImg', 'uLut', 'uLutN', 'uLutMin', 'uLutMax', 'uMix', 'uExp', 'uHalo', 'uGrain', 'uGrainSize', 'uSoft', 'uSeed', 'uTex', 'uOut', 'uHasFilm', 'uBypass', 'uAuto', 'uPre', 'uPost', 'uSoftCh', 'uRes', 'uRet', 'uSep', 'uPele6', 'uPele5', 'uFaceLod', 'uFace', 'uG0', 'uDust', 'uLeak', 'uDustSeed', 'uLeakSeed', 'uLeakType', 'uLeakP', 'uPush', 'uVenc', 'uGrainMul', 'uVencCor', 'uBri', 'uCon', 'uRea', 'uSom', 'uBra', 'uPre2', 'uSat', 'uVib', 'uPele', 'uFade', 'uVig', 'uNit', 'uClar', 'uDif', 'uTemCurva', 'uTemHsl', 'uHslH', 'uHslS', 'uHslL', 'uCurva', 'uGeo', 'uTexel', 'uCorte', 'uQ', 'uRotCS', 'uPer', 'uLen', 'uEsp', 'uGrainT', 'uGrainCor', 'uGrainCrom', 'uAlvo', 'uFlash', 'uAmpl', 'uHor', 'uCort', 'uFlashP', 'uFlashCor', 'uFlashAmb', 'uFlashR', 'uPtA', 'uPtB', 'uPtC', 'uNPt', 'uVerMasc', 'uLenteA', 'uLeakLado', 'uTonsS', 'uTonsR', 'uTonsEq'])
      this.u[n] = gl.getUniformLocation(p, n);
    gl.uniform1i(this.u.uImg, 0); gl.uniform1i(this.u.uLut, 1); gl.uniform1i(this.u.uCurva, 2);
    this.img = gl.createTexture(); this.lut = gl.createTexture(); this.curva = gl.createTexture(); this.curvaChave = '';
    this.film = null; this.w = 0; this.h = 0;
  }

  setImage(src) {   // ImageBitmap ou canvas, já no tamanho de trabalho
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.w = src.width; this.h = src.height;
  }

  setFilm(pkg) {   // pkg: { meta, data: Uint16Array } ou null (digital)
    this.film = pkg;
    if (!pkg) return;
    const gl = this.gl, n = pkg.meta.tabela.n, src = pkg.data;
    const f = new Float32Array(n * n * n * 4);
    for (let i = 0, j = 0; i < src.length; i += 3, j += 4) { f[j] = src[i] / 65535; f[j + 1] = src[i + 1] / 65535; f[j + 2] = src[i + 2] / 65535; f[j + 3] = 1; }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.lut);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, f);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_3D, k, v);
  }

  // s: estado da edição; longSide: lado maior da foto ORIGINAL (o grão e a halação seguem a foto, não a tela)
  // outW×outH = tamanho da imagem final (o corte, na resolução pedida). longSide: lado maior da foto original (não usado hoje)
  draw(s, outW, outH, longSide, bypass = false) {
    const gl = this.gl, u = this.u;
    s = comVariacao(s);
    if (this.canvas.width !== outW || this.canvas.height !== outH) { this.canvas.width = outW; this.canvas.height = outH; }
    gl.viewport(0, 0, outW, outH);
    this.janela = [0, 0, 1, 1];
    const sorte = s.sorte ?? 7, sl = s.sorteLuz ?? 3, lp = leakParams(sl);
    gl.uniform1f(u.uDust, bypass ? 0 : s.poeira || 0); gl.uniform1f(u.uLeak, bypass ? 0 : s.luzVazada || 0);
    gl.uniform1f(u.uDustSeed, sorte % 97); gl.uniform1f(u.uLeakSeed, (sl * 2.3) % 83);
    gl.uniform1f(u.uLeakType, +(s.luzTipo ?? 0)); gl.uniform1f(u.uLeakLado, s.luzLado ?? -1);
    // revelação: puxar (−1 a +3 pontos) e vencido (0 a 1, tom do rolo sorteado)
    const pu = bypass ? 0 : s.puxar || 0, ve = bypass ? 0 : s.vencido || 0, rv = rnd((s.sorteVenc ?? 5) + 0.5);
    gl.uniform1f(u.uPush, pu); gl.uniform1f(u.uVenc, ve);
    gl.uniform3f(u.uVencCor, rv() * 2 - 1, rv() * 2 - 1, rv() * 2 - 1);
    gl.uniform1f(u.uGrainMul, Math.pow(1.45, pu) * (1 + 0.7 * ve));   // puxado e vencido: mais grão; segurado: menos
    gl.uniform4f(u.uLeakP, lp[0], lp[1], lp[2], lp[3]);   // (antes ficava dentro do comentário acima e a posição da luz vazada não era sorteada)
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.img);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, this.lut);
    const m = this.film?.meta, a = m?.analogico || {};
    gl.uniform1f(u.uLutN, m ? m.tabela.n : 2); gl.uniform1f(u.uLutMin, m ? m.tabela.min : -9); gl.uniform1f(u.uLutMax, m ? m.tabela.max : 7);
    const g0 = (m?.cinza_medio_saida || [0.47, 0.47, 0.47]).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    gl.uniform3fv(u.uG0, g0);
    gl.uniform1f(u.uHasFilm, m ? 1 : 0); gl.uniform1f(u.uAuto, s.labAuto ?? 1); gl.uniform1f(u.uBypass, bypass ? 1 : 0);
    gl.uniform1f(u.uMix, s.intensidade); gl.uniform1f(u.uExp, s.exposicao);
    gl.uniform3fv(u.uPre, wb(s.cenaTemp, s.cenaMatiz)); gl.uniform3fv(u.uPost, [1, 1, 1]);   // P&B: o scan é cinza, não há o que equilibrar
    gl.uniform1f(u.uHalo, s.halacao); gl.uniform1f(u.uGrain, s.grao); gl.uniform1f(u.uGrainSize, s.graoTamanho);
    const gt = TIPOS_GRAO[s.graoTipo] || TIPOS_GRAO.classico; gl.uniform4fv(u.uGrainT, gt); gl.uniform1f(u.uGrainCor, s.graoTipo === 'colorido' ? 1 : 0); gl.uniform1f(u.uGrainCrom, m?.cat === 'pb' ? 0 : 0.3);
    gl.uniform1f(u.uSoft, m ? s.caraterFilme : 0); gl.uniform3fv(u.uSoftCh, a.nitidez_canal ? a.nitidez_canal.map((v) => 1 - v) : [0, 0, 0]);
    // retrato: só com filme de retrato e rosto marcado (posição em fração da foto)
    const ret = m?.retrato && s.rosto;
    gl.uniform1f(u.uRet, ret ? 1 : 0);
    if (ret) {
      // oval desenhado (a, b em fração da foto) ou o padrão de um toque; × "Tamanho do rosto"
      const k = s.rostoTam ?? 1, mm = Math.min(this.w, this.h);
      const fa = (s.rosto.a ?? 0.16 * mm / this.w) * k, fb = (s.rosto.b ?? 0.2 * mm / this.h) * k;
      gl.uniform4f(u.uFace, s.rosto.x, s.rosto.y, fa * 1.1, fb * 1.1);
      gl.uniform1f(u.uFaceLod, Math.max(0, Math.log2(Math.min(fa * this.w, fb * this.h) * 0.7)));
      gl.uniform1f(u.uSep, s.separacao ?? 0.5); gl.uniform1f(u.uPele6, m.retrato.pele_v6); gl.uniform1f(u.uPele5, m.retrato.pele_v5);
    }
    // ajustes finos
    const z = (k) => (bypass ? 0 : s[k] || 0);
    for (const [n, k] of [['uBri', 'brilho'], ['uCon', 'contraste'], ['uRea', 'realces'], ['uSom', 'sombras'], ['uBra', 'brancos'], ['uPre2', 'pretos'], ['uSat', 'saturacao'], ['uVib', 'vibracao'],
      ['uPele', 'pele'], ['uVig', 'vinheta'], ['uClar', 'clareza'], ['uLenteA', 'lenteAntiga']]) gl.uniform1f(u[n], z(k));
    // "Analógico" (estudo do Analog Feel do RNI): uma barra que junta maciez, brilho nas luzes e preto aberto;
    // Difusão e Esmaecer continuam como ajuste fino e somam com ela
    const corDe = (h, f) => { if (!f) return [0, 0, 0]; const k = (n) => (n + h / 60) % 6, c = (n) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1)); return [c(5) * f, c(3) * f, c(1) * f]; };
    gl.uniform3fv(u.uTonsS, corDe(s.tonsSomH ?? 0, bypass ? 0 : s.tonsSomS || 0)); gl.uniform3fv(u.uTonsR, corDe(s.tonsRealH ?? 0, bypass ? 0 : s.tonsRealS || 0)); gl.uniform1f(u.uTonsEq, s.tonsEquil || 0);
    const an = z('analogico');
    gl.uniform1f(u.uDif, Math.min(1, z('difusao') + 0.4 * an));
    gl.uniform1f(u.uFade, Math.min(1, z('esmaecer') + 0.35 * an));
    gl.uniform1f(u.uNit, Math.max(-1, Math.min(1, z('nitidez') - 0.6 * an)));
    const hs = s.hsl || HSL0, temHsl = !bypass && hs.some((c) => c[0] || c[1] || c[2]);
    gl.uniform1f(u.uTemHsl, temHsl ? 1 : 0);
    if (temHsl) { gl.uniform1fv(u.uHslH, hs.map((c) => c[0])); gl.uniform1fv(u.uHslS, hs.map((c) => c[1])); gl.uniform1fv(u.uHslL, hs.map((c) => c[2])); }
    const temCurva = !bypass && curvaMexida(s.curvas);
    gl.uniform1f(u.uTemCurva, temCurva ? 1 : 0);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.curva);
    if (temCurva) {
      const ch = JSON.stringify(s.curvas);
      if (ch !== this.curvaChave) {
        this.curvaChave = ch;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, tabelaCurva(s.curvas));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
    }
    // assunto marcado, ampliação e flash
    const al = s.assunto || { x: 0.5, y: 0.5 };
    gl.uniform1f(u.uCort, bypass ? -1 : (s.cortina ?? -1));
    gl.uniform2f(u.uAlvo, al.x, al.y); gl.uniform1f(u.uHor, s.horizonte ?? 0.42);
    gl.uniform4f(u.uAmpl, z('amplCeu'), 0, 0, 0);
    gl.uniform2f(u.uFlash, z('flash'), s.flashAlcance ?? 0.5);
    const fe = FLASHES[s.flashEstilo] || FLASHES.anos90;
    gl.uniform4fv(u.uFlashP, fe.p); gl.uniform3fv(u.uFlashCor, fe.cor); gl.uniform3fv(u.uFlashAmb, fe.amb); gl.uniform1f(u.uFlashR, fe.r);
    // Seletivo
    const pts = bypass ? [] : (s.pontos || []).slice(0, 4), A = new Float32Array(16), B = new Float32Array(16), C = new Float32Array(8);
    pts.forEach((pt, i) => {
      A.set([pt.x, pt.y, pt.tam ?? 0.4, 0], i * 4);
      B.set([pt.luz || 0, pt.contraste || 0, pt.sat || 0, pt.calor || 0], i * 4);
      C.set([pt.estrutura || 0, pt.entorno || 0], i * 2);
    });
    gl.uniform4fv(u.uPtA, A); gl.uniform4fv(u.uPtB, B); gl.uniform2fv(u.uPtC, C); gl.uniform1i(u.uNPt, pts.length);
    gl.uniform1i(u.uVerMasc, bypass ? -1 : (s.verMasc ?? -1));
    // geometria (corte, giro, espelho, endireitar): da saída para a foto; a comparação com a original mantém o corte
    const G = geometria(s, this.w, this.h, !!s.semCorte);
    gl.uniformMatrix3fv(u.uGeo, false, G.m); gl.uniform2f(u.uTexel, 1 / this.w, 1 / this.h);
    gl.uniform4f(u.uCorte, G.corte.x, G.corte.y, G.corte.w, G.corte.h); gl.uniform2f(u.uQ, G.QW, G.QH);
    gl.uniform2f(u.uRotCS, G.p.co, G.p.si); gl.uniform2f(u.uPer, G.p.pv, G.p.ph); gl.uniform1f(u.uLen, G.p.k); gl.uniform1f(u.uEsp, s.espelho ? 1 : 0);
    this.geo = G;
    gl.uniform1f(u.uSeed, s.semente); gl.uniform1f(u.uTex, Math.max(this.w, this.h)); gl.uniform1f(u.uOut, Math.max(outW, outH)); gl.uniform2f(u.uRes, outW, outH);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

// luz vazada sorteada: [lado, posição ao longo da borda, largura, variação, tipo]
function rnd(seed) { let x = Math.sin(seed * 9301 + 49297) * 233280; return () => { x = Math.sin(x) * 10000; return x - Math.floor(x); }; }
export function leakParams(seed) {
  const r = rnd(seed + 1);
  return [r() > 0.5 ? 1 : 0, 0.15 + 0.7 * r(), r(), r()];
}

// temperatura (−1 frio .. +1 quente) e matiz (−1 verde .. +1 magenta) -> multiplicadores RGB em luz linear
export function wb(temp, matiz) {
  const t = temp * 0.35, m = matiz * 0.25;
  const r = Math.exp(t + m * 0.5), g = Math.exp(-m), b = Math.exp(-t + m * 0.5);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;   // mantém o brilho
  return [r / y, g / y, b / y];
}

// ------------------------------------------------------------ cor por faixa (HSL) e curvas
export const HSL0 = Array.from({ length: 8 }, () => [0, 0, 0]);
export const CURVA0 = { l: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
export function curvaMexida(c) {
  if (!c) return false;
  return Object.values(c).some((p) => p.length !== 2 || p[0][0] !== 0 || p[0][1] !== 0 || p[1][0] !== 1 || p[1][1] !== 1);
}
// curva suave que passa pelos pontos e nunca volta para trás (cúbica monótona de Fritsch–Carlson)
export function amostraCurva(pts, n = 256) {
  const p = [...pts].sort((a, b) => a[0] - b[0]), N = p.length, out = new Float32Array(n);
  const d = [], m = new Array(N).fill(0);
  for (let i = 0; i < N - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(p[i + 1][0] - p[i][0], 1e-6));
  m[0] = d[0]; m[N - 1] = d[N - 2];
  for (let i = 1; i < N - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < N - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  for (let j = 0; j < n; j++) {
    const x = j / (n - 1);
    let y;
    if (x <= p[0][0]) y = p[0][1]; else if (x >= p[N - 1][0]) y = p[N - 1][1];
    else {
      let i = 0; while (x > p[i + 1][0]) i++;
      const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
      y = (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
    }
    out[j] = Math.min(1, Math.max(0, y));
  }
  return out;
}
// tabela 256×1: cada canal passa primeiro pela curva de luz (as três cores juntas) e depois pela sua
function tabelaCurva(c) {
  const L = amostraCurva(c.l), ch = ['r', 'g', 'b'].map((k) => amostraCurva(c[k])), t = new Uint8Array(256 * 4);
  const at = (a, x) => { const f = x * 255, i = Math.min(254, Math.floor(f)), k = f - i; return a[i] * (1 - k) + a[i + 1] * k; };
  for (let i = 0; i < 256; i++) { for (let j = 0; j < 3; j++) t[i * 4 + j] = Math.round(at(ch[j], L[i]) * 255); t[i * 4 + 3] = 255; }
  return t;
}

// ------------------------------------------------------------ geometria: corte, giro (90°), espelho e endireitar
// s.giro: 0..3 (×90° no sentido do relógio); s.espelho: 0/1; s.endireitar: graus (−45..45);
// s.corte: {x, y, w, h} em fração do quadro já girado (null = a foto inteira, encaixada se estiver endireitada)
// Devolve a matriz saída(0..1) -> foto(0..1), o tamanho do corte em pixels da foto e o quadro girado (QW×QH).
export function quadroGirado(s, W, H) { return (s.giro || 0) % 2 ? [H, W] : [W, H]; }
// parâmetros do enquadramento (a mesma conta do shader, geoUv)
function params(s, W, H) {
  const [QW, QH] = quadroGirado(s, W, H), th = -(s.endireitar || 0) * Math.PI / 180;
  const G = [[1, 0, 0, 0, 1, 0], [0, 1, 0, -1, 0, H], [-1, 0, W, 0, -1, H], [0, -1, W, 1, 0, 0]][(s.giro || 0) % 4];   // quadro -> foto (px)
  return { QW, QH, co: Math.cos(th), si: Math.sin(th), pv: (s.perspV || 0) * 0.45, ph: (s.perspH || 0) * 0.45, k: (s.lente || 0) * 0.32,
    D: 0.5 * Math.hypot(QW, QH), esp: !!s.espelho, G, W, H };
}
// ponto (u, v) do corte c -> fração da foto original
export function mapeia(p, c, u, v) {
  let x = (c.x + u * c.w) * p.QW, y = (c.y + v * c.h) * p.QH;
  const dx = x - p.QW / 2, dy = y - p.QH / 2;
  let nx = (p.co * dx - p.si * dy) / p.D, ny = (p.si * dx + p.co * dy) / p.D;
  const z = 1 + p.pv * ny + p.ph * nx; nx /= z; ny /= z;
  const f = 1 + p.k * (nx * nx + ny * ny); nx *= f; ny *= f;
  x = nx * p.D + p.QW / 2; y = ny * p.D + p.QH / 2;
  if (p.esp) x = p.QW - x;
  const G = p.G;
  return [(G[0] * x + G[1] * y + G[2]) / p.W, (G[3] * x + G[4] * y + G[5]) / p.H];
}
export function dentro(s, W, H, c) {   // o corte inteiro cai dentro da foto (bordas conferidas em vários pontos: a lente curva as bordas)
  const p = params(s, W, H), N = 8, e = 1e-3;
  for (let i = 0; i <= N; i++) for (const [u, v] of [[i / N, 0], [i / N, 1], [0, i / N], [1, i / N]]) {
    const [a, b] = mapeia(p, c, u, v);
    if (a < -e || b < -e || a > 1 + e || b > 1 + e) return false;
  }
  return true;
}
export function encaixa(s, W, H, c) {   // diminui o corte em volta do centro até caber (endireitar dá zoom, como no iPhone)
  if (dentro(s, W, H, c)) return c;
  let lo = 0, hi = 1;
  const em = (k) => ({ x: c.x + c.w * (1 - k) / 2, y: c.y + c.h * (1 - k) / 2, w: c.w * k, h: c.h * k });
  for (let i = 0; i < 30; i++) { const k = (lo + hi) / 2; if (dentro(s, W, H, em(k))) lo = k; else hi = k; }
  const r = em(lo); if (lo > 0.02 || (Math.abs(c.x + c.w / 2 - 0.5) < 1e-3 && Math.abs(c.y + c.h / 2 - 0.5) < 1e-3)) return r;
  return encaixa(s, W, H, { x: 0.5 - c.w / 2, y: 0.5 - c.h / 2, w: c.w, h: c.h });   // o centro saiu da foto: volta ao meio
}
export function geometria(s, W, H, semCorte = false) {
  const p = params(s, W, H);
  const c = semCorte ? { x: 0, y: 0, w: 1, h: 1 } : encaixa(s, W, H, s.corte || { x: 0, y: 0, w: 1, h: 1 });
  const G = p.G, m = new Float32Array([G[0] / W, G[3] / H, 0, G[1] / W, G[4] / H, 0, G[2] / W, G[5] / H, 1]);
  // aproximação afim (sem perspectiva e lente) para o oval do rosto, que está guardado
  const P = (u, v) => mapeia({ ...p, pv: 0, ph: 0, k: 0 }, c, u, v), o = P(0, 0), ex = P(1, 0), ey = P(0, 1);
  const a = [ex[0] - o[0], ey[0] - o[0], o[0], ex[1] - o[1], ey[1] - o[1], o[1]];
  return { m, w: c.w * p.QW, h: c.h * p.QH, QW: p.QW, QH: p.QH, corte: c, a, p };
}

// tipos de grão: [aspereza, raio do grão, escala da célula, força]
export const TIPOS_GRAO = {
  fino: [0.18, 0.38, 0.8, 1.0],       // grão chato (T-grain, Portra e T-Max): liso e redondo
  classico: [0.45, 0.42, 1, 1],        // grão cúbico (Tri-X, HP5)
  aspero: [0.85, 0.46, 1.35, 1.25],    // puxado ou de alta sensibilidade: grãos aglomerados, irregulares
  colorido: [0.4, 0.42, 1.1, 1.15],      // nuvens de corante do negativo em cores
};

// estilos de flash: p = [assunto (paradas), fundo (paradas), brilho na pele, contraste], cor do flash, cor do ambiente, alcance
// variações do filme (estudo do RNI: Warm, Faded, HC, v.2…): somam por cima da edição, sem apagar o que foi mexido
export const VARIACOES = {
  padrao: {}, quente: { cenaTemp: 0.22 }, frio: { cenaTemp: -0.22 }, lavado: { esmaecer: 0.45, contraste: -0.45, saturacao: -0.15 },
  forte: { contraste: 0.7, saturacao: 0.12 }, puxado: { puxar: 1.5 }, vencido: { vencido: 0.6 },
};
const LIM = { cenaTemp: [-1, 1], esmaecer: [0, 1], contraste: [-1, 1], saturacao: [-1, 1], puxar: [-1, 3], vencido: [0, 1] };
function comVariacao(s) {
  const v = VARIACOES[s.variacao]; if (!v || s.variacao === 'padrao') return s;
  const o = { ...s }; for (const [k, d] of Object.entries(v)) o[k] = Math.min(LIM[k][1], Math.max(LIM[k][0], (o[k] || 0) + d));
  return o;
}
export const FLASHES = {
  anos90: { p: [0.7, -2.2, 1.1, 0.2], cor: [0.96, 1.0, 1.06], amb: [1.05, 1.0, 0.88], r: 1.0 },    // compacta de filme: fundo bem escuro, ambiente quente
  digital: { p: [1.0, -1.25, 2.2, 0.08], cor: [0.91, 1.0, 1.13], amb: [0.93, 1.0, 1.08], r: 1.25 },  // compacta digital (anos 2010): equilíbrio automático (o ambiente não fica laranja), luz fria e limpa, pele brilhante
  festa: { p: [1.0, -3.0, 1.3, 0.35], cor: [0.97, 1.0, 1.04], amb: [1.08, 0.97, 0.84], r: 0.85 },  // flash forte e perto: fundo some, contraste alto
};
