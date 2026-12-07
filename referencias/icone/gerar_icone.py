"""Ícone do Revela (07/12/2026): o desenho escolhido pelo usuário (foto no varal sobre a bandeja de revelação),
guardado em referencias/icone/icone-varal-original.png (quadrado, sem a moldura vinho de fora).
Uso: python3 referencias/icone/gerar_icone.py   (escreve na raiz: icone-512/192/180.png, icone-desenho-512.png, icone-marca.png)"""
import os
from PIL import Image, ImageDraw
AQUI = os.path.dirname(os.path.abspath(__file__)); RAIZ = os.path.join(AQUI, '..', '..')
o = Image.open(os.path.join(AQUI, 'icone-varal-original.png')).convert('RGB')
for n, s in (('icone-512.png', 512), ('icone-192.png', 192), ('icone-180.png', 180), ('icone-desenho-512.png', 512)):
    o.resize((s, s), Image.LANCZOS).save(os.path.join(RAIZ, n))
s = 256; r = o.resize((s, s), Image.LANCZOS).convert('RGBA'); m = Image.new('L', (s, s), 0)
ImageDraw.Draw(m).rounded_rectangle((0, 0, s - 1, s - 1), radius=58, fill=255); r.putalpha(m)
r.save(os.path.join(RAIZ, 'icone-marca.png'))   # cabeçalho e tela de abertura
print('ok')
