"""Gera o ícone do Revela: a cópia recém-revelada, presa por um prendedor vermelho no varal do laboratório
(07/12/2026; ideia do varal vinda do usuário, redesenhada chapada e simples). Céu petróleo, sol âmbar, montanhas verde-oliva.
Uso: python3 referencias/icone/gerar_icone.py   (escreve na raiz: icone.svg, icone-desenho.svg, icone-desenho-claro.svg)
Os PNG saem de testes/icones_png.js (o Chromium desenha o SVG)."""
import os
RAIZ = os.path.join(os.path.dirname(__file__), '..', '..')
FUNDO, VERMELHO = '#111111', '#C8102E'
CEU, SOL, MONT1, MONT2 = '#2B6E8C', '#E2A257', '#7A8A3E', '#3F5226'


def desenho(papel, fio, pid, contorno=None):
    x, y, w, h, b, giro = 337, 352, 350, 400, 24, -6     # a cópia (borda mais larga embaixo, como papel fotográfico)
    ix, iy, iw, ih = x + b, y + b, w - 2 * b, h - b * 3.6
    p = lambda pts: 'M' + ' L'.join(f'{ix + iw * a:.1f} {iy + ih * c:.1f}' for a, c in pts) + 'Z'
    fundo = p([(-.1, 1.2), (-.1, .78), (.24, .52), (.5, .72), (.76, .42), (1.1, .7), (1.1, 1.2)])
    frente = p([(-.1, 1.2), (-.1, .96), (.34, .64), (.6, .86), (.82, .7), (1.1, .92), (1.1, 1.2)])
    macio = lambda c: f' stroke="{c}" stroke-width="18" stroke-linejoin="round"'
    return (f'<defs><clipPath id="{pid}"><rect x="{ix}" y="{iy}" width="{iw}" height="{ih:.1f}" rx="8"/></clipPath></defs>'
            f'<path d="M190 306 Q512 372 834 306" fill="none" stroke="{fio}" stroke-width="14" stroke-linecap="round"/>'
            f'<g transform="rotate({giro} 512 352)">'
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="{papel}"' + (f' stroke="{contorno}" stroke-width="10"' if contorno else '') + '/>'
            f'<g clip-path="url(#{pid})"><rect x="{ix}" y="{iy}" width="{iw}" height="{ih:.1f}" fill="{CEU}"/>'
            f'<circle cx="{ix + iw * .7:.1f}" cy="{iy + ih * .32:.1f}" r="{iw * .12:.1f}" fill="{SOL}"/>'
            f'<path d="{fundo}" fill="{MONT1}"{macio(MONT1)}/><path d="{frente}" fill="{MONT2}"{macio(MONT2)}/></g>'
            f'<rect x="486" y="268" width="52" height="150" rx="12" fill="{VERMELHO}"/>'
            f'<rect x="482" y="322" width="60" height="10" rx="3" fill="#7A0A1C"/></g>')


cab = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">'
recorte = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="170 240 684 560">'   # sem fundo, só o desenho
esc = lambda n, s: open(os.path.join(RAIZ, n), 'w').write(s + '\n')
esc('icone.svg', f'{cab}<rect width="1024" height="1024" fill="{FUNDO}"/>{desenho("#F4F4F2", "#F4F4F2", "j1")}</svg>')
esc('icone-desenho.svg', f'{recorte}{desenho("#F4F4F2", "#F4F4F2", "j2")}</svg>')          # modo escuro
esc('icone-desenho-claro.svg', f'{recorte}{desenho("#FFFFFF", "#1C1C1E", "j3", "#1C1C1E")}</svg>')    # modo claro: fio escuro
print('ok')
