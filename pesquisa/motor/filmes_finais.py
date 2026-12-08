"""Os filmes do app (decisão de 17/11/2026; 12 filmes desde 19/11; refinados em 07/12/2026 pelo consenso das referências, pesquisa/consenso_52.md, pesquisa/filmes_finais.md): cada um é um filme do motor espectral
(a física) + uma identidade (curva, cor por faixa, tom nas sombras e nas luzes), assada numa única tabela 3D.
O grão não vai na tabela: é o grão do app, com a quantidade padrão de cada filme.

Uso: python3 pesquisa/motor/filmes_finais.py   (depois de pesquisa/motor/exportar.py, que gera as bases)
"""
import json, os, sys
import numpy as np
AQUI = os.path.dirname(os.path.abspath(__file__)); RAIZ = os.path.join(AQUI, '..', '..')
sys.path.insert(0, os.path.join(RAIZ, 'pesquisa', 'ferramentas')); sys.path.insert(0, os.path.join(RAIZ, 'referencias'))
import conferir_assinatura as CA  # noqa: E402
F = os.path.join(RAIZ, 'filmes')
dec = lambda v: np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
enc = lambda v: np.where(v <= 0.0031308, 12.92 * v, 1.055 * np.clip(v, 0, None) ** (1 / 2.4) - 0.055)
M = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]); Mi = np.linalg.inv(M); W = M.sum(1)


def lab(lin):
    t = (lin @ M.T) / W; f = np.where(t > 0.008856, np.cbrt(np.maximum(t, 0)), 7.787 * t + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def lab2lin(L):
    fy = (L[..., 0] + 16) / 116; f = np.stack([fy + L[..., 1] / 500, fy, fy - L[..., 2] / 200], -1)
    return (np.where(f > 0.2069, f ** 3, (f - 16 / 116) / 7.787) * W) @ Mi.T


def base(lin, arq):
    meta = json.load(open(os.path.join(F, arq.split('.')[0] + '.json'))); t = meta['tabela']; n = t['n']
    lut = np.fromfile(os.path.join(F, arq + '.bin'), '<u2').astype(float).reshape(n, n, n, 3) / 65535
    g = CA.filme(np.full(3, 0.18), lut, t)
    return CA.filme(lin, lut, t) * ((g @ [0.2126, 0.7152, 0.0722]) / g), meta


def curva(v, A):
    piv, k = A.get('piv', 0.45), A.get('contraste', 1.0); x = np.clip(v, 0, 1)
    s = np.where(x < piv, piv * (x / piv) ** k, 1 - (1 - piv) * ((1 - x) / (1 - piv)) ** k)
    return A.get('preto', 0.0) + (A.get('branco', 1.0) - A.get('preto', 0.0)) * s


def identidade(x, A):
    if A.get('expo'):   # o jeito de expor de cada filme (52, 07/12/2026): RNI e Labbet dão o cinza médio entre 48 e 68
        x = x * 2.0 ** A['expo']
    if A.get('pb'):
        x = np.repeat((x @ [0.2126, 0.7152, 0.0722])[..., None], 3, -1)
    x = x * np.array(A.get('calor', [1, 1, 1]))
    # (57) curva por canal (revelação cruzada, instantâneo): 'canais' = [ajustes do R, do G, do B] por cima da curva comum
    can = A.get('canais') or [{}, {}, {}]
    v = enc(np.clip(x, 0, 1)); v = np.stack([curva(v[..., i], {**A, **can[i]}) for i in range(3)], -1)
    # luzes: clareia só a parte de cima da curva (os médios e as sombras ficam). Comparação com as curvas do VSCO
    # (pesquisa/vsco_curvas.md): os brancos do Revela saíam acinzentados.
    hl = A.get('luzes', 0.0)
    if hl:
        t = np.clip((v - 0.5) / 0.5, 0, 1); v = v + hl * t * t * (3 - 2 * t) * (1 - v)
    L = lab(dec(v)); C = np.hypot(L[..., 1], L[..., 2]); h = np.degrees(np.arctan2(L[..., 2], L[..., 1])) % 360
    sat = A.get('sat', 1.0) * np.ones_like(C)
    for hc, dh, ds, w in A.get('faixas', []):      # (matiz central, giro em graus, ganho de croma, largura); luzes altas protegidas
        d = (h - hc + 180) % 360 - 180; g = np.exp(-0.5 * (d / w) ** 2) * np.clip(1 - (L[..., 0] / 100) ** 3, 0, 1)
        h = h + dh * g; sat = sat * (1 + (ds - 1) * g)
    C = C * sat; Ln = np.clip(L[..., 0] / 100, 0, 1)
    a = C * np.cos(np.radians(h)); b = C * np.sin(np.radians(h))
    sa, sb = A.get('sombra', (0, 0)); la, lb = A.get('luz', (0, 0))
    a = a + sa * (1 - Ln) ** 2 + la * Ln ** 2; b = b + sb * (1 - Ln) ** 2 + lb * Ln ** 2
    return enc(np.clip(lab2lin(np.stack([L[..., 0], a, b], -1)), 0, 1))


FILMES = [
    dict(id='portrait400', nome='Portrait 400', inspirado='Kodak Portra 400', base='kp400', grao=0.22,
         nota='luz dourada, pele que brilha, verdes frescos', luzes=0.4, calor=[1.08, 1.0, 0.88], contraste=1.16, preto=0.02, branco=0.985, sat=0.98, expo=0.45,
         faixas=[(55, 3, 1.15, 22), (120, 17, 0.95, 28), (250, -6, 0.95, 30)], sombra=(1, -1), luz=(3, 14)),
    dict(id='portrait160', nome='Portrait 160', inspirado='Kodak Portra 160', base='kp160', grao=0.18,
         nota='retrato íntimo: cor macia, pele natural, luzes cremosas', luzes=0.2, calor=[1.03, 1.0, 0.96], contraste=0.92, preto=0.035, branco=0.97, sat=1.12, expo=0.35,
         faixas=[(45, 13, 1.08, 22), (125, 18, 0.9, 28), (250, -4, 0.85, 30)], sombra=(1, 0), luz=(2, 6)),
    # 19/11/2026: três filmes novos, cada um com uma situação que não tinha dono (pesquisa/filmes_finais.md)
    dict(id='portrait800', nome='Portrait 800', inspirado='Kodak Portra 800', base='kp800', grao=0.36,
         nota='noite e interiores: cor quente e densa, sombras profundas, grão aparente', luzes=0.12, calor=[1.06, 1.0, 0.9], contraste=1.28, preto=0.012, branco=0.965, sat=1.2,
         expo=0.1, faixas=[(22, 2, 1.3, 14), (50, 4, 1.1, 20), (125, 14, 0.8, 28), (250, -8, 1.05, 30)], sombra=(4, 1), luz=(5, 12)),
    dict(id='gold200', nome='Gold 200', inspirado='Kodak Gold 200', base='kg200', grao=0.26,
         nota='álbum de família: sol amarelo, pretos lavados, verdes amarelados', luzes=0.32, calor=[1.06, 1.04, 0.8], contraste=0.98, preto=0.07, branco=0.97, sat=0.92, expo=0.4,
         faixas=[(70, -8, 1.35, 22), (45, 4, 1.06, 18), (120, -10, 0.88, 30), (240, -12, 0.72, 32)], sombra=(2, 9), luz=(-2, 18)),
    dict(id='editorial100', nome='Editorial 100', inspirado='Kodak Ektachrome E100', base='ka100', grao=0.12,
         nota='retrato de revista: pele luminosa, pretos profundos, cor controlada', luzes=0.4, calor=[1.0, 1.0, 1.0], contraste=1.34, preto=0.0, branco=0.99, sat=1.05, expo=0.1,
         faixas=[(45, 3, 0.92, 20), (15, -3, 1.2, 18), (250, -6, 1.15, 30), (130, -4, 0.9, 30)], sombra=(0, -3), luz=(2, 6)),
    # (57) o Ektar é negativo, não cromo: o nome mudou para Deep 100; o id continua chrome100 (receitas guardadas)
    dict(id='chrome100', nome='Deep 100', inspirado='Kodak Ektar 100', base='ke100', grao=0.12,
         nota='cor densa, azul profundo, contraste firme', luzes=0.3, calor=[0.98, 1.0, 1.03], contraste=1.35, preto=0.0, branco=1.0, sat=1.15, expo=-0.05,
         faixas=[(270, -8, 1.35, 30), (35, 0, 0.82, 18), (60, 0, 0.9, 20)], sombra=(-1, -5), luz=(0, 1)),
    dict(id='vivid50', nome='Vivid 50', inspirado='Fujichrome Velvia 50 (sobre a base do cromo E100)', base='ka100', grao=0.1,
         nota='paisagem: verdes esmeralda, azuis profundos, cor intensa', luzes=0.2, calor=[1.03, 1.0, 0.97], contraste=1.5, preto=0.0, branco=1.0, sat=1.48,
         faixas=[(135, -14, 1.5, 32), (230, 8, 1.35, 30), (20, 2, 1.25, 14), (60, -6, 1.2, 20), (320, 8, 1.3, 30)], sombra=(7, -6), luz=(2, 2)),
    dict(id='chrome64', nome='Chrome 64', inspirado='Kodak Kodachrome 64', base='kp400', grao=0.2,
         nota='rua em cor: vermelhos quentes, sombras densas, luz que conta história', luzes=0.35, calor=[1.06, 1.0, 0.9], contraste=1.38, preto=0.0, branco=0.985, sat=0.98,
         faixas=[(22, 0, 1.15, 10), (50, 4, 0.82, 16), (65, -4, 0.9, 18), (130, -14, 0.75, 30), (250, 6, 1.05, 30)], sombra=(1, -3), luz=(3, 11)),
    dict(id='pro400', nome='Pro 400', inspirado='Fuji Pro 400H', base='kp160', grao=0.18,
         nota='verdes para o ciano, ar leve, brancos limpos', luzes=0.45, calor=[0.97, 1.0, 1.03], contraste=0.6, preto=0.025, branco=1.0, sat=1.0, expo=0.4,
         faixas=[(135, 30, 1.2, 26), (230, -10, 1.15, 30), (45, 16, 0.95, 20)], sombra=(-6, -2), luz=(-2, 1)),
    dict(id='tungsten800', nome='Tungsten 800', inspirado='CineStill 800T', base='cs800t', grao=0.32,
         nota='noite de cinema: sombras azul-petróleo, luzes laranja com halo', luzes=0.3, contraste=1.3, preto=0.015, branco=0.99, sat=1.12,
         faixas=[(60, -10, 1.2, 25), (250, -14, 1.2, 35), (130, 25, 0.8, 35)], sombra=(-13, -15), luz=(9, 15)),
    dict(id='silver400', nome='Silver 400', inspirado='Kodak Tri-X 400 com filtro laranja', base='kx400.laranja', grao=0.40,
         nota='preto e branco épico: pretos profundos, céus dramáticos', pb=True, contraste=1.45, preto=0.0, branco=1.0, piv=0.42),
    dict(id='silverportrait', nome='Silver Portrait', inspirado='Fujifilm Acros com filtro verde', base='lb', grao=0.25,
         nota='preto e branco íntimo: pele luminosa, contraste macio', pb=True),
    # ---- 57 (09/12/2026): seis filmes, cada um com uma situação que nenhum outro cobre (pesquisa/filmes_finais.md)
    dict(id='daily400', nome='Daily 400', inspirado='Fujicolor Superia 400', base='ku400', grao=0.34,
         nota='o dia a dia dos anos 2000: verdes puxando para o ciano, contraste firme, cor contida',
         luzes=0.25, calor=[0.99, 1.0, 1.0], contraste=1.22, preto=0.02, branco=0.98, sat=0.9, expo=0.25,
         faixas=[(125, 20, 0.92, 28), (230, -6, 0.95, 30), (20, -4, 1.05, 16), (60, -4, 0.9, 20)], sombra=(-3, -1), luz=(0, 3)),
    dict(id='night1600', nome='Night 1600', inspirado='Fujicolor Natura 1600', base='kp800', grao=0.44, grao_tam=1.25,
         nota='noite fria: luz da rua esverdeada, pele neutra no flash, grão aparente',
         luzes=0.18, calor=[0.95, 1.0, 1.04], contraste=1.12, preto=0.03, branco=0.97, sat=0.88, expo=0.2,
         faixas=[(130, 22, 0.9, 30), (230, -8, 1.05, 30), (55, 6, 0.9, 20), (25, -2, 0.95, 16)], sombra=(-6, -5), luz=(1, 4)),
    dict(id='cinema250', nome='Cinema 250', inspirado='Kodak Vision3 250D', base='kp160', grao=0.2,
         nota='cena de cinema à luz do dia: luzes macias, cor contida, sombras levemente frias',
         luzes=0.12, calor=[1.02, 1.0, 0.98], contraste=1.08, preto=0.015, branco=0.955, sat=0.88, expo=0.15,
         faixas=[(120, -10, 0.82, 30), (235, -10, 0.9, 32), (45, 3, 1.06, 20), (60, -4, 0.92, 18)], sombra=(-4, -6), luz=(3, 9)),
    dict(id='silver3200', nome='Silver 3200', inspirado='Ilford Delta 3200 puxado', base='kx400', grao=0.62, grao_tam=1.7,
         nota='preto e branco da noite e do show: grão grande, pretos fundos, luzes que estouram',
         pb=True, contraste=1.32, preto=0.012, branco=1.0, piv=0.4, expo=0.25),
    dict(id='instant600', nome='Instant 600', inspirado='Polaroid 600', base='kg200', grao=0.08,
         nota='instantâneo: cor desbotada e quente, sombras esverdeadas, pouco contraste',
         luzes=0.15, calor=[1.04, 1.0, 0.9], contraste=0.78, preto=0.1, branco=0.93, sat=0.8, expo=0.3,
         canais=[{'preto': 0.09, 'branco': 0.95}, {'preto': 0.11, 'branco': 0.93}, {'preto': 0.13, 'branco': 0.86}],
         faixas=[(25, 8, 0.95, 16), (130, 18, 0.8, 30), (235, -12, 0.75, 32), (60, -4, 1.1, 20)], sombra=(-6, 2), luz=(2, 14)),
    dict(id='cross100', nome='Cross 100', inspirado='cromo revelado como negativo (revelação cruzada)', base='ka100', grao=0.2,
         nota='revelação cruzada: amarelos e cianos fortes, contraste alto, pele dourada',
         luzes=0.2, calor=[1.0, 1.02, 0.97], contraste=1.35, preto=0.0, branco=1.0, sat=1.18, expo=0.05,
         canais=[{'contraste': 1.45}, {'contraste': 1.38}, {'contraste': 1.0, 'preto': 0.07, 'branco': 0.92}],
         faixas=[(130, -18, 1.2, 30), (235, -14, 1.15, 32), (20, 8, 1.05, 16)], sombra=(-10, -8), luz=(-3, 12)),
]
# famílias da faixa de filmes (57): a ordem do índice segue esta lista
FAMILIA = {'portrait400': 'cor', 'portrait160': 'cor', 'portrait800': 'cor', 'gold200': 'cor', 'daily400': 'cor', 'night1600': 'cor', 'chrome100': 'cor', 'pro400': 'cor',
           'editorial100': 'cromo', 'vivid50': 'cromo', 'chrome64': 'cromo',
           'cinema250': 'cinema', 'tungsten800': 'cinema',
           'silver400': 'pb', 'silverportrait': 'pb', 'silver3200': 'pb',
           'instant600': 'especial', 'cross100': 'especial'}

if __name__ == '__main__':
    N, MIN, MAX = 33, -9.0, 7.0
    g = np.linspace(0, 1, N); b, gg, r = np.meshgrid(g, g, g, indexing='ij')
    x = 0.18 * 2.0 ** (MIN + np.stack([r, gg, b], -1).reshape(-1, 3) * (MAX - MIN))
    so = sys.argv[1:]   # (57) ids para gerar só alguns; sem nada, todos
    for A in FILMES:
        if so and A['id'] not in so: continue
        y, mb = base(x, A['base'])
        out = identidade(y, A)
        np.round(np.clip(out, 0, 1) * 65535).astype('<u2').tofile(os.path.join(F, A['id'] + '.bin'))
        mid = identidade(base(np.full((1, 3), 0.18), A['base'])[0], A)[0]
        an = dict(mb['analogico']); an['grao'] = A['grao']
        if A.get('grao_tam'): an['grao_tamanho'] = A['grao_tam']
        meta = {'id': A['id'], 'nome': A['nome'], 'inspirado': A['inspirado'], 'cat': 'pb' if A.get('pb') else 'cor', 'nota': A['nota'], 'familia': FAMILIA[A['id']],
                'analogico': an, 'labs': ['neutro'], 'tabela': mb['tabela'], 'cinza_medio_saida': [round(float(v), 4) for v in mid]}
        if 'retrato' in mb:
            meta['retrato'] = mb['retrato']
        else:   # separação do rosto em qualquer filme: luz da cena que sai com a pele no alvo (v6 155, v5 135, como no Lindbergh)
            t = np.linspace(-6, 4, 2001); xs = 0.18 * 2.0 ** t
            v = identidade(base(np.repeat(xs[:, None], 3, 1), A['base'])[0], A) @ [0.2126, 0.7152, 0.0722]
            meta['retrato'] = {'pele_v6': round(float(np.interp(155 / 255, v, xs)), 5), 'pele_v5': round(float(np.interp(135 / 255, v, xs)), 5)}
        json.dump(meta, open(os.path.join(F, A['id'] + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(A['id'], 'cinza médio', meta['cinza_medio_saida'])
    json.dump(list(FAMILIA), open(os.path.join(F, 'indice.json'), 'w'))
