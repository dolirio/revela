"""Gera a cartela de efeitos do Revela: uma imagem digital (não é para imprimir) para passar pelos apps de filme
(RNI Films, VSCO, Dazz, Huji…) e descobrir o que cada FERRAMENTA faz: grão, halação, brilho, difusão, vinheta,
vazamento de luz, poeira, esmaecer, nitidez, "Analog Feel"…

A Hald (hald_identidade_12.png) só revela a COR. Os efeitos dependem do lugar na foto (um ponto de luz que ganha
halo, uma borda que amolece, um canto que escurece), então precisam de zonas feitas para cada um.

Uso: python3 referencias/gerar_cartela_efeitos.py   (escreve cartela_efeitos.png e cartela_efeitos_mapa.json)
Medição: comparar cada exportação com a exportação do app sem nada ligado (a "original" daquele app).
"""
import colorsys
import json
import math
import os

from PIL import Image, ImageDraw, ImageFont

AQUI = os.path.dirname(os.path.abspath(__file__))
W, H = 3000, 2000            # 3:2, como uma foto de câmera: os apps tratam como foto e não cortam
CINZA = (118, 118, 118)      # ~18 % de reflexão, o "cinza médio"


def fonte(px, negrito=False):
    nome = 'DejaVuSans-Bold.ttf' if negrito else 'DejaVuSans.ttf'
    for pasta in ('/usr/share/fonts/truetype/dejavu/', '/usr/share/fonts/dejavu/'):
        if os.path.exists(pasta + nome):
            return ImageFont.truetype(pasta + nome, px)
    return ImageFont.load_default()


# ColorChecker clássico (valores sRGB aproximados) e 4 tons de pele da escala Monk (CC BY 4.0)
CC24 = [(115, 82, 68), (194, 150, 130), (98, 122, 157), (87, 108, 67), (133, 128, 177), (103, 189, 170),
        (214, 126, 44), (80, 91, 166), (193, 90, 99), (94, 60, 108), (157, 188, 64), (224, 163, 46),
        (56, 61, 150), (70, 148, 73), (175, 54, 60), (231, 199, 31), (187, 86, 149), (8, 133, 161),
        (243, 243, 242), (200, 200, 200), (160, 160, 160), (122, 122, 121), (85, 85, 85), (52, 52, 52)]


def main():
    im = Image.new('RGB', (W, H), CINZA)
    d = ImageDraw.Draw(im)
    zonas = []
    rot = lambda x, y, t: d.text((x, y), t, fill=(232, 232, 232), font=fonte(26))

    def zona(nome, para, caixa):
        zonas.append({'zona': nome, 'serve_para': para, 'caixa': caixa})

    # Moldura fina e marcas nos cantos: mostram vinheta, vazamento de luz, molduras e se o app cortou a imagem
    d.rectangle([0, 0, W - 1, H - 1], outline=(255, 255, 255), width=4)
    for x, y in ((24, 24), (W - 84, 24), (24, H - 84), (W - 84, H - 84)):
        d.rectangle([x, y, x + 60, y + 60], fill=(0, 0, 0)); d.rectangle([x + 18, y + 18, x + 42, y + 42], fill=(255, 255, 255))
    zona('fundo e cantos', 'vinheta, vazamento de luz, moldura, corte', [0, 0, W, H])

    # 1. Escala de cinzas em 21 passos (preto a branco) + degradê contínuo: esmaecer, curva, pretos e brancos
    x0, y0, w, h = 140, 130, 2720, 150
    for i in range(21):
        v = round(255 * (i / 20) ** 1)          # passos iguais em valor de arquivo
        d.rectangle([x0 + i * w // 21, y0, x0 + (i + 1) * w // 21, y0 + h], fill=(v, v, v))
    zona('escala de cinzas', 'esmaecer, contraste, preto e branco do filme', [x0, y0, x0 + w, y0 + h])
    for x in range(w):
        v = round(255 * x / (w - 1)); d.line([x0 + x, y0 + h + 10, x0 + x, y0 + h + 70], fill=(v, v, v))
    zona('degradê', 'faixas (banding), esmaecer suave', [x0, y0 + h + 10, x0 + w, y0 + h + 70])
    rot(x0, y0 - 40, '1 · escala de cinzas e degradê: esmaecer, contraste, pretos e brancos')

    # 2. Cinza liso grande: grão (tamanho, força, cor), poeira, arranhões
    gx, gy, gw, gh = 140, 420, 860, 760
    d.rectangle([gx, gy, gx + gw, gy + gh], fill=CINZA)
    d.rectangle([gx, gy, gx + gw, gy + gh], outline=(200, 200, 200), width=2)
    for k, v in enumerate((40, 118, 200)):    # três faixas: o grão muda com o brilho
        d.rectangle([gx + 20 + k * 280, gy + gh - 190, gx + 20 + k * 280 + 260, gy + gh - 20], fill=(v, v, v))
    zona('cinza liso', 'grão (tamanho, força, cor), poeira, arranhões', [gx + 10, gy + 10, gx + gw - 10, gy + gh - 210])
    zona('grão em 3 brilhos', 'o grão nas sombras, no meio e nas luzes', [gx + 20, gy + gh - 190, gx + 800, gy + gh - 20])
    rot(gx, gy - 40, '2 · cinza liso: grão, poeira, arranhões')

    # 3. Preto com pontos e traços de luz: halação (o halo vermelho), brilho (bloom), difusão
    hx, hy, hw, hh = 1080, 420, 900, 760
    d.rectangle([hx, hy, hx + hw, hy + hh], fill=(0, 0, 0))
    for i, r in enumerate((2, 4, 8, 16, 32)):
        cx = hx + 90 + i * 170; d.ellipse([cx - r, hy + 130 - r, cx + r, hy + 130 + r], fill=(255, 255, 255))
    for i, larg in enumerate((1, 2, 4, 8)):
        x = hx + 90 + i * 110; d.rectangle([x, hy + 260, x + larg, hy + 560], fill=(255, 255, 255))
    d.rectangle([hx + 560, hy + 260, hx + 820, hy + 560], fill=(255, 255, 255))       # uma janela clara
    for i, v in enumerate((255, 200, 150)):                                              # luzes de força diferente
        cx = hx + 160 + i * 260; d.ellipse([cx - 22, hy + 650 - 22, cx + 22, hy + 650 + 22], fill=(v, v, v))
    zona('luzes no escuro', 'halação, brilho (bloom), difusão, "Analog Feel"', [hx, hy, hx + hw, hy + hh])
    rot(hx, hy - 40, '3 · luzes no escuro: halação, brilho, difusão')

    # 4. Nitidez: estrela de Siemens, xadrez fino e texto pequeno
    sx, sy, sw, sh = 2060, 420, 800, 760
    d.rectangle([sx, sy, sx + sw, sy + sh], fill=(235, 235, 235))
    cx, cy, R = sx + 230, sy + 230, 200
    for i in range(36):
        a0, a1 = 2 * math.pi * i / 36, 2 * math.pi * (i + .5) / 36
        d.polygon([(cx, cy), (cx + R * math.cos(a0), cy + R * math.sin(a0)), (cx + R * math.cos(a1), cy + R * math.sin(a1))], fill=(20, 20, 20))
    for i in range(24):
        for j in range(24):
            if (i + j) % 2: d.rectangle([sx + 480 + i * 12, sy + 40 + j * 12, sx + 491 + i * 12, sy + 51 + j * 12], fill=(20, 20, 20))
    for k, px in enumerate((14, 20, 28, 40)):
        d.text((sx + 40, sy + 480 + k * 62), 'Revela 400 · a luz do filme', fill=(20, 20, 20), font=fonte(px))
    zona('nitidez', 'nitidez, desfoque, maciez, "Analog Feel"', [sx, sy, sx + sw, sy + sh])
    rot(sx, sy - 40, '4 · nitidez: estrela, xadrez, texto')

    # 5. Cores: ColorChecker (24) + arco-íris saturado + pele
    cx0, cy0, lado, gap = 140, 1290, 92, 10
    for i, c in enumerate(CC24):
        x = cx0 + (i % 6) * (lado + gap); y = cy0 + (i // 6) * (lado + gap); d.rectangle([x, y, x + lado, y + lado], fill=c)
    zona('ColorChecker', 'cor geral, pele, céu, folhagem (com o efeito ligado)', [cx0, cy0, cx0 + 6 * (lado + gap), cy0 + 4 * (lado + gap)])
    rot(cx0, cy0 - 40, '5 · cores e pele')
    ax, ay, aw, ah = 800, 1290, 1240, 190
    for x in range(aw):
        r, g, b = colorsys.hsv_to_rgb(x / aw, 1, 1); d.line([ax + x, ay, ax + x, ay + ah], fill=(round(r * 255), round(g * 255), round(b * 255)))
    for x in range(aw):
        r, g, b = colorsys.hsv_to_rgb(x / aw, .45, .8); d.line([ax + x, ay + ah + 10, ax + x, ay + 2 * ah + 10], fill=(round(r * 255), round(g * 255), round(b * 255)))
    zona('arco-íris', 'saturação, cores que estouram, sangramento de cor', [ax, ay, ax + aw, ay + 2 * ah + 10])

    # 6. Cena simples: céu, sol e montanha (para ver o efeito "na foto", como no ícone)
    px0, py0, pw, ph = 2120, 1290, 740, 590
    for y in range(ph):
        t = y / ph; c = (round(70 + 120 * t), round(130 + 90 * t), round(200 + 40 * t)); d.line([px0, py0 + y, px0 + pw, py0 + y], fill=c)
    d.ellipse([px0 + 470, py0 + 90, px0 + 560, py0 + 180], fill=(255, 236, 190))
    d.polygon([(px0, py0 + ph), (px0, py0 + 380), (px0 + 200, py0 + 250), (px0 + 380, py0 + 400), (px0 + 560, py0 + 220), (px0 + pw, py0 + 360), (px0 + pw, py0 + ph)], fill=(70, 100, 60))
    d.polygon([(px0, py0 + ph), (px0, py0 + 500), (px0 + 260, py0 + 380), (px0 + 470, py0 + 520), (px0 + pw, py0 + 430), (px0 + pw, py0 + ph)], fill=(40, 60, 35))
    zona('paisagem', 'ver o efeito numa cena (céu, sol, sombra)', [px0, py0, px0 + pw, py0 + ph])
    rot(px0, py0 - 40, '6 · paisagem')

    d.text((140, 1915), 'REVELA · cartela de efeitos v1 · não cortar, não girar · uma ferramenta por vez', fill=(240, 240, 240), font=fonte(30, True))

    im.save(os.path.join(AQUI, 'cartela_efeitos.png'), optimize=True)
    json.dump({'tamanho_px': [W, H], 'zonas': zonas}, open(os.path.join(AQUI, 'cartela_efeitos_mapa.json'), 'w'), ensure_ascii=False, indent=1)
    print('ok', len(zonas), 'zonas')


if __name__ == '__main__':
    main()
