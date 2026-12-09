#!/usr/bin/env python3
"""The app icon and the other designs considered for it, drawn as 1024×1024 SVGs.

The icon is "Elle + ramo": a clear Liquid Glass book standing on a lit glass
shelf, with the pale branch from the library under the stairs rising from the
shelf and leaning over it, blurred and slightly bent where it passes behind
the glass. Ground: the terracotta of that wall.

    python3 scripts/make_icon.py

writes icons/icon.svg (rounded: the favicon), icons/icon-square.svg (full
square: iOS rounds the corners itself) and icons/icon-maskable.svg (drawing
at 80% for Android's round and squircle masks), plus every other proposal
in icons/proposals/. Then render the PNGs with any SVG renderer (a browser,
Inkscape, rsvg-convert…): icon-square.svg → icon-180.png, icon-192.png,
icon-512.png; icon-maskable.svg → icon-maskable-512.png.

Liquid Glass here means: translucent fills, a bright rim that fades along the
edge, a specular sheen from the top-left, a darker refracted edge, soft
coloured shadows and light that blooms. No text, no photographic detail.

Palette from the photos of the library: terracotta wall, warm LED strips
under oak shelves, the pale branch, the yellow Gialli Mondadori, the dark
blue Dante.
"""
import os

import math

TERRA_HI, TERRA, TERRA_LO, TERRA_NIGHT = '#f6916a', '#e0643c', '#b8461f', '#3a1a10'
LED_CORE, LED_GLOW = '#fff4dc', '#ffc177'
OAK_HI, OAK_LO = '#d7a370', '#9a6436'
BRANCH_HI, BRANCH_LO = '#f4e8d6', '#c9ad8a'
GIALLO_HI, GIALLO_LO = '#f8d75a', '#dcaa1c'
CREAM_HI, CREAM_LO = '#fbf6ee', '#e5d8c5'

COMMON_DEFS = '''
<linearGradient id="sheen" x1="0" y1="0" x2="1" y2="0.45"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset=".3" stop-color="#fff" stop-opacity=".14"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity=".55"/></linearGradient>
<filter id="bloom" x="-30%" y="-300%" width="160%" height="700%"><feGaussianBlur stdDeviation="26"/></filter>
<filter id="bloomS" x="-30%" y="-300%" width="160%" height="700%"><feGaussianBlur stdDeviation="9"/></filter>
<filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="40"/></filter>
<filter id="washB" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="16"/></filter>
<filter id="spec" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>
<linearGradient id="refr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#5a1d0a" stop-opacity=".35"/></linearGradient>
<clipPath id="sq"><rect width="1024" height="1024" rx="230"/></clipPath>
'''


def svg(body, defs='', rounded=True):
    clip = ' clip-path="url(#sq)"' if rounded else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">'
            f'<defs>{COMMON_DEFS}{defs}</defs><g{clip}>{body}</g></svg>')


def glass_rect(x, y, w, h, r, fill, shadow=None, rim_w=3, extra=''):
    """A rounded glass slab: tinted fill, sheen, rim, optional coloured shadow filter id."""
    f = f' filter="url(#{shadow})"' if shadow else ''
    return f'''<g{f}>
<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}"/>
<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="url(#sheen)"/>{extra}
<rect x="{x + rim_w / 2}" y="{y + rim_w / 2}" width="{w - rim_w}" height="{h - rim_w}" rx="{max(0, r - rim_w / 2)}" fill="none" stroke="url(#rim)" stroke-width="{rim_w}"/>
</g>'''


def liquid_rect(x, y, w, h, r, tint, shadow=None, extra=''):
    """Clear Liquid Glass: barely tinted, a bright rim, a darker refracted edge
    at the bottom-right, a specular highlight near the top-left corner."""
    f = f' filter="url(#{shadow})"' if shadow else ''
    return f'''<g{f}>
<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{tint}"/>
<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="url(#sheen)"/>{extra}
<ellipse cx="{x + w * .32:.0f}" cy="{y + min(h, w) * .2:.0f}" rx="{w * .2:.0f}" ry="{min(h, w) * .07:.0f}" fill="#fff" opacity=".55" filter="url(#spec)"/>
<rect x="{x + 3}" y="{y + 3}" width="{w - 6}" height="{h - 6}" rx="{r - 3}" fill="none" stroke="url(#refr)" stroke-width="6"/>
<rect x="{x + 2}" y="{y + 2}" width="{w - 4}" height="{h - 4}" rx="{r - 2}" fill="none" stroke="url(#rim)" stroke-width="4"/>
</g>'''


def grad(id_, a, b, x2=1, y2=1, oa=1, ob=1):
    return f'<linearGradient id="{id_}" x1="0" y1="0" x2="{x2}" y2="{y2}"><stop offset="0" stop-color="{a}" stop-opacity="{oa}"/><stop offset="1" stop-color="{b}" stop-opacity="{ob}"/></linearGradient>'


def shadow(id_, color, dy=16, blur=20, op=.35):
    return f'<filter id="{id_}" x="-40%" y="-40%" width="180%" height="200%"><feDropShadow dx="0" dy="{dy}" stdDeviation="{blur}" flood-color="{color}" flood-opacity="{op}"/></filter>'


def led(x1, x2, y, glow=1.0, wash=True):
    """An LED strip: a wash of light on the wall below, a wide warm bloom, a bright core."""
    w = x2 - x1
    out = ''
    if wash:
        out += f'<rect x="{x1 + 30}" y="{y}" width="{w - 60}" height="130" rx="40" fill="url(#wash)" opacity="{.9 * glow}" filter="url(#washB)"/>'
    out += f'<rect x="{x1}" y="{y - 16}" width="{w}" height="34" rx="17" fill="{LED_GLOW}" opacity="{glow}" filter="url(#bloom)"/>'
    out += f'<rect x="{x1 + 6}" y="{y - 6}" width="{w - 12}" height="14" rx="7" fill="{LED_CORE}" opacity="{.9 * glow}" filter="url(#bloomS)"/>'
    out += f'<rect x="{x1 + 14}" y="{y - 3}" width="{w - 28}" height="7" rx="3.5" fill="#fffaf0"/>'
    return out


WASH = '<linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd7a0" stop-opacity=".55"/><stop offset="1" stop-color="#ffd7a0" stop-opacity="0"/></linearGradient>'


def branch_path(points, width_top, width_bottom, fill_id, shadow_id=None):
    """A tapered branch through the given (x, y) points, bottom to top, as a filled outline."""
    # sample a Catmull-Rom curve through the points
    pts = []
    P = [points[0]] + points + [points[-1]]
    for i in range(1, len(P) - 2):
        for t in [k / 12 for k in range(12)]:
            p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
            t2, t3 = t * t, t * t * t
            x = .5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
            y = .5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
            pts.append((x, y))
    pts.append(points[-1])
    n = len(pts)
    left, right = [], []
    for i, (x, y) in enumerate(pts):
        a = pts[max(0, i - 1)]
        b = pts[min(n - 1, i + 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1
        nx, ny = -dy / L, dx / L
        hw = (width_bottom + (width_top - width_bottom) * i / (n - 1)) / 2
        left.append((x + nx * hw, y + ny * hw))
        right.append((x - nx * hw, y - ny * hw))
    d = 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in left) + ' L' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in reversed(right)) + 'Z'
    f = f' filter="url(#{shadow_id})"' if shadow_id else ''
    hl = 'M' + ' L'.join(f'{x + (l[0] - x) * .45:.1f} {y + (l[1] - y) * .45:.1f}' for (x, y), l in zip(pts[2:-2], left[2:-2]))
    return f'''<g{f}><path d="{d}" fill="url(#{fill_id})"/><path d="{d}" fill="url(#sheen)" opacity=".6"/>
<path d="{d}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2.5"/>
<path d="{hl}" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="5" stroke-linecap="round"/></g>'''


# ═════════════════════════ PROPOSALS (icons/proposals/) ═════════════════════════

# ───────────────────────── Luce ─────────────────────────
# The wall in the first photo: terracotta, three oak shelves with light
# beneath, the yellow Gialli on top, the branch crossing everything.
def luce(rounded=True):
    defs = (grad('bgL', TERRA_HI, TERRA_LO, .3, 1) + WASH + grad('oak', OAK_HI, OAK_LO, 0, 1) +
            grad('gia', GIALLO_HI, GIALLO_LO, 1, 1, .94, .9) + grad('cre', CREAM_HI, CREAM_LO, 1, 1, .92, .88) +
            grad('dk', '#5b4636', '#2f231b', 1, 1, .92, .9) + grad('br', BRANCH_HI, BRANCH_LO, 1, 0) +
            shadow('shB', '#6e2410', 10, 12, .35) + shadow('shBr', '#5a1d0a', 18, 18, .4) +
            '<radialGradient id="vig" cx=".5" cy=".42" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#5a1d0a" stop-opacity=".35"/></radialGradient>')
    shelves = [(176, 848, 372), (176, 848, 612), (176, 848, 852)]
    body = '<rect width="1024" height="1024" fill="url(#bgL)"/>'
    for x1, x2, y in shelves:
        body += led(x1 + 10, x2 - 10, y + 22)
    # books on the top shelf: the yellow row, then two cream
    x = 212
    for i, (w, h, g) in enumerate([(44, 168, 'gia'), (44, 168, 'gia'), (44, 168, 'gia'), (44, 168, 'gia'), (44, 168, 'gia'), (62, 196, 'cre'), (50, 182, 'cre')]):
        body += glass_rect(x, 372 - h, w, h, 9, f'url(#{g})', 'shB', 2.5,
                           extra=f'<rect x="{x + 8}" y="{372 - h * .72:.0f}" width="{w - 16}" height="9" rx="4.5" fill="#b8461f" opacity=".55"/>' if g == 'gia' else '')
        x += w + 6
    # second shelf: a few books, the dark Dante trio and cream paperbacks
    x = 520
    for w, h, g in [(58, 196, 'dk'), (58, 196, 'dk'), (40, 160, 'cre'), (40, 160, 'cre'), (40, 152, 'cre'), (46, 172, 'cre')]:
        body += glass_rect(x, 612 - h, w, h, 9, f'url(#{g})', 'shB', 2.5)
        x += w + 6
    for x1, x2, y in shelves:
        body += glass_rect(x1, y, x2 - x1, 26, 13, 'url(#oak)', 'shB', 2.5)
    body += branch_path([(486, 1080), (492, 760), (460, 470), (436, 190), (440, -60)], 32, 50, 'br', 'shBr')
    body += '<rect width="1024" height="1024" fill="url(#vig)"/>'
    return svg(body, defs, rounded)


# ───────────────────────── Ramo ─────────────────────────
# The second photo at night: only the light and the branch.
def ramo(rounded=True):
    defs = (WASH + grad('br2', '#fbf3e6', '#d9c3a2', 1, 0) + shadow('shR', '#1a0904', 20, 22, .55) +
            '<radialGradient id="bgR" cx=".55" cy=".45" r=".78"><stop offset="0" stop-color="#ec7a4e"/><stop offset=".5" stop-color="#b9461f"/><stop offset="1" stop-color="#3a1a10"/></radialGradient>')
    body = '<rect width="1024" height="1024" fill="url(#bgR)"/>'
    for y, x1, x2 in [(250, 214, 820), (410, 214, 820), (570, 214, 820), (730, 214, 700)]:
        body += led(x1, x2, y, 1.0)
        body += f'<rect x="{x1}" y="{y - 20}" width="{x2 - x1}" height="12" rx="6" fill="#2a140b" opacity=".55"/>'  # the shelf edge, a dark line above the light
    body += branch_path([(488, 1080), (500, 800), (468, 560), (512, 300), (540, -60)], 40, 66, 'br2', 'shR')
    body += '<ellipse cx="480" cy="662" rx="8" ry="12" fill="#c9ad8a"/><ellipse cx="503" cy="402" rx="7" ry="11" fill="#c9ad8a"/>'
    return svg(body, defs, rounded)


# ───────────────────────── Pila ─────────────────────────
# Not the wall but its colours: a pile of glass books on a lit shelf, on warm white.
def pila(rounded=True):
    defs = (grad('bgP', '#fffaf3', '#f3e3cf', .2, 1) + WASH +
            grad('p1', '#f48a62', '#cf5129', 1, 1, .94, .9) + grad('p2', GIALLO_HI, GIALLO_LO, 1, 1, .94, .9) +
            grad('p3', OAK_HI, OAK_LO, 1, 1, .94, .9) + grad('p4', '#4a5676', '#26304a', 1, 1, .95, .92) +
            grad('pg', '#ffffff', '#efe6d8', 0, 1) +
            shadow('shP', '#a5532a', 14, 16, .3) +
            '<radialGradient id="glowP" cx=".3" cy=".15" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>')
    body = '<rect width="1024" height="1024" fill="url(#bgP)"/><rect width="1024" height="1024" fill="url(#glowP)"/>'
    body += f'<ellipse cx="512" cy="830" rx="360" ry="46" fill="{LED_GLOW}" opacity=".6" filter="url(#soft)"/>'
    # books bottom to top, spines facing us: (x, y, w, h, fill, rotation)
    books = [(190, 620, 650, 140, 'p1', 0), (232, 490, 590, 126, 'p3', 0), (176, 376, 670, 112, 'p4', 0), (250, 238, 560, 128, 'p2', -3)]
    for x, y, w, h, g, rot in books:
        bands = (f'<rect x="{x + 40}" y="{y + 18}" width="14" height="{h - 36}" rx="7" fill="#fff" opacity=".5"/>'
                 f'<rect x="{x + w - 54}" y="{y + 18}" width="14" height="{h - 36}" rx="7" fill="#fff" opacity=".5"/>'
                 f'<rect x="{x + w * .3:.0f}" y="{y + h / 2 - 7:.0f}" width="{w * .4:.0f}" height="14" rx="7" fill="#fff" opacity=".6"/>')
        tr = f' transform="rotate({rot} {x + w / 2} {y + h / 2})"' if rot else ''
        body += f'<g{tr}>' + glass_rect(x, y, w, h, 30, f'url(#{g})', 'shP', 3.5, extra=bands) + '</g>'
    # the shelf with its light
    body += led(150, 874, 820, .8, wash=False)
    body += glass_rect(150, 776, 724, 40, 20, '#ffffff', 'shP', 3)
    return svg(body, defs, rounded)


# ───────────────────────── Elle ─────────────────────────
# One glass book standing on one lit shelf: an L for Libreria, on the wall's terracotta.
def elle(rounded=True):
    defs = (grad('bgE', '#f8956a', '#c63f22', .35, 1) + WASH +
            grad('gl', '#ffffff', '#ffe9dc', 1, 1, .42, .16) +
            shadow('shE', '#7a2a10', 22, 26, .45) +
            '<radialGradient id="hiE" cx=".26" cy=".14" r=".65"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>')
    body = '<rect width="1024" height="1024" fill="url(#bgE)"/><rect width="1024" height="1024" fill="url(#hiE)"/>'
    body += led(270, 770, 776, 1.0)
    bx, by, bw, bh = 330, 150, 176, 562
    book = (f'<rect x="{bx + 30}" y="{by + 70}" width="{bw - 60}" height="16" rx="8" fill="#fff" opacity=".85"/>'
            f'<rect x="{bx + 30}" y="{by + 98}" width="{bw - 60}" height="8" rx="4" fill="#fff" opacity=".6"/>'
            f'<rect x="{bx + 30}" y="{by + bh - 120}" width="{bw - 60}" height="8" rx="4" fill="#fff" opacity=".6"/>'
            f'<rect x="{bx + 30}" y="{by + bh - 100}" width="{bw - 60}" height="16" rx="8" fill="#fff" opacity=".85"/>')
    body += liquid_rect(bx, by, bw, bh, 38, 'url(#gl)', 'shE', extra=book)
    body += liquid_rect(250, by + bh, 540, 62, 31, 'url(#gl)', 'shE')
    return svg(body, defs, rounded)



BG = (grad('bgE', '#f8956a', '#c63f22', .35, 1) + WASH +
      grad('gl', '#ffffff', '#ffe9dc', 1, 1, .42, .16) +
      grad('br', '#f6ecdd', '#cfb593', 1, 0) +
      shadow('shE', '#7a2a10', 22, 26, .45) + shadow('shBr', '#6a230c', 16, 18, .4) +
      '<radialGradient id="hiE" cx=".26" cy=".14" r=".65"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
      '<filter id="frost" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>')
GROUND = '<rect width="1024" height="1024" fill="url(#bgE)"/><rect width="1024" height="1024" fill="url(#hiE)"/>'


def book_marks(bx, by, bw, bh):
    return (f'<rect x="{bx + 30}" y="{by + 70}" width="{bw - 60}" height="16" rx="8" fill="#fff" opacity=".85"/>'
            f'<rect x="{bx + 30}" y="{by + 98}" width="{bw - 60}" height="8" rx="4" fill="#fff" opacity=".6"/>'
            f'<rect x="{bx + 30}" y="{by + bh - 120}" width="{bw - 60}" height="8" rx="4" fill="#fff" opacity=".6"/>'
            f'<rect x="{bx + 30}" y="{by + bh - 100}" width="{bw - 60}" height="16" rx="8" fill="#fff" opacity=".85"/>')


def behind_glass(item, glass_shapes, key, bend=(10, 0)):
    """Draws `item` so that where the glass shapes cover it, it shows frosted
    and bent a little (Liquid Glass refraction); elsewhere it is sharp."""
    holes = ''.join(glass_shapes)
    defs = (f'<mask id="out-{key}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/><g fill="#000">{holes}</g></mask>'
            f'<clipPath id="in-{key}">{holes}</clipPath>')
    body = (f'<g mask="url(#out-{key})">{item}</g>'
            f'<g clip-path="url(#in-{key})"><g transform="translate({bend[0]} {bend[1]})" filter="url(#frost)" opacity=".8">{item}</g></g>')
    return defs, body


# ═════════════════════════ THE APP ICON: Elle + ramo ═════════════════════════
def elle_ramo(rounded=True, scale=1.0):
    """THE APP ICON. `scale` < 1 shrinks the drawing inside the full-bleed
    ground, for Android's maskable icon (content within the central circle)."""
    bx, by, bw, bh = 330, 150, 176, 562
    sx, sy, sw, sh = 250, by + bh, 540, 62
    branch = (branch_path([(598, 520), (650, 430), (700, 392)], 10, 22, 'br', 'shBr') +   # a twig, drawn first so the joint hides
              branch_path([(606, sy + 20), (604, 560), (560, 360), (470, 170), (420, 64)], 9, 58, 'br', 'shBr') +
              '<ellipse cx="596" cy="612" rx="7" ry="11" fill="#bfa27d"/><ellipse cx="528" cy="296" rx="6" ry="9" fill="#bfa27d" transform="rotate(-28 528 296)"/>')
    shapes = [f'<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="38"/>', f'<rect x="{sx}" y="{sy}" width="{sw}" height="{sh}" rx="31"/>']
    d, behind = behind_glass(branch, shapes, 'er')
    fg = led(270, 770, 776, 1.0) + behind
    fg += liquid_rect(bx, by, bw, bh, 38, 'url(#gl)', 'shE', extra=book_marks(bx, by, bw, bh))
    fg += liquid_rect(sx, sy, sw, sh, 31, 'url(#gl)', 'shE')
    if scale != 1:
        fg = f'<g transform="translate({512 * (1 - scale):.1f} {512 * (1 - scale):.1f}) scale({scale})">{fg}</g>'
    return svg(GROUND + fg, BG + d, rounded)


# ───────────────────────── Vetro ─────────────────────────
def vetro(rounded=True):
    shelves = [(214, 810, 300), (214, 760, 520), (214, 690, 740)]  # right ends step down like the stairs
    shapes = [f'<rect x="{x1}" y="{y}" width="{x2 - x1}" height="44" rx="22"/>' for x1, x2, y in shelves]
    branch = (branch_path([(474, 372), (418, 296), (392, 282)], 10, 20, 'br', 'shBr') +
              branch_path([(478, 1090), (492, 790), (462, 530), (500, 270), (528, 64)], 9, 62, 'br', 'shBr') +
              '<ellipse cx="490" cy="660" rx="7" ry="11" fill="#bfa27d"/><ellipse cx="478" cy="420" rx="6" ry="10" fill="#bfa27d"/>')
    d, behind = behind_glass(branch, shapes, 'vt', bend=(9, 0))
    body = GROUND
    for x1, x2, y in shelves:
        body += led(x1 + 16, x2 - 16, y + 46, .95)
    body += behind
    for x1, x2, y in shelves:
        body += liquid_rect(x1, y, x2 - x1, 44, 22, 'url(#gl)', 'shE')
    return svg(body, BG + d, rounded)


# ───────────────────────── Appoggio ─────────────────────────
def appoggio(rounded=True):
    sx, sy, sw, sh = 236, 744, 560, 62
    # the branch stands on the shelf, right of centre; the book leans on it
    branch = (branch_path([(628, 300), (682, 236), (712, 222)], 10, 20, 'br', 'shBr') +
              branch_path([(616, sy + 14), (628, 520), (608, 300), (632, 80)], 10, 56, 'br', 'shBr') +
              '<ellipse cx="624" cy="600" rx="7" ry="11" fill="#bfa27d"/><ellipse cx="612" cy="404" rx="6" ry="10" fill="#bfa27d"/>')
    bx, by, bw, bh = 392, 200, 176, 548
    rot = 9  # leaning right, its top against the branch
    shapes = [f'<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="38" transform="rotate({rot} {bx} {by + bh})"/>']
    d, behind = behind_glass(branch, shapes, 'ap', bend=(8, 0))
    body = GROUND + led(256, 776, sy + 32, 1.0) + behind
    body += f'<g transform="rotate({rot} {bx} {by + bh})">' + liquid_rect(bx, by, bw, bh, 38, 'url(#gl)', 'shE', extra=book_marks(bx, by, bw, bh)) + '</g>'
    body += liquid_rect(sx, sy, sw, sh, 31, 'url(#gl)', 'shE')
    return svg(body, BG + d, rounded)



def scaffale(rounded=True, scale=1.0, bg=True):
    """The first redesign's icon: three glass books leaning on a glass shelf, on warm paper."""
    def spine(x, y, w, h, c1, c2, rot=0, bands=((0.16, 0.035), (0.78, 0.03)), gid='a'):
        tr = f' transform="rotate({rot} {x} {y+h})"' if rot else ''  # pivots on the bottom-left corner
        b = ''.join(f'<rect x="{x+w*0.12:.1f}" y="{y+h*p:.1f}" width="{w*0.76:.1f}" height="{h*t:.1f}" rx="{h*t/2:.1f}" fill="#fff" opacity=".55"/>' for p, t in bands)
        return f'''<g{tr} filter="url(#sh-{gid})">
  <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{w*0.16:.1f}" fill="url(#g-{gid})"/>
  <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{w*0.16:.1f}" fill="url(#sheen)"/>
  {b}
  <rect x="{x+1.5}" y="{y+1.5}" width="{w-3}" height="{h-3}" rx="{w*0.16-1.5:.1f}" fill="none" stroke="url(#rim)" stroke-width="3"/>
</g>'''
    defs_books = [('a', '#ffc65c', '#f08a1c', '#c96a00'), ('b', '#4fb3b8', '#1f6f78', '#0f4d55'), ('c', '#f07a5c', '#c2412b', '#8f2a1a')]
    grads = ''.join(f'''<linearGradient id="g-{i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{a}" stop-opacity=".93"/><stop offset="1" stop-color="{b}" stop-opacity=".86"/></linearGradient>
<filter id="sh-{i}" x="-40%" y="-20%" width="180%" height="150%"><feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="{s}" flood-opacity=".38"/></filter>''' for i, a, b, s in defs_books)
    clip = '<clipPath id="sq"><rect width="1024" height="1024" rx="230"/></clipPath>' if rounded else ''
    k = scale
    fg = f'''<g transform="translate({512*(1-k):.1f} {512*(1-k):.1f}) scale({k})">
  <ellipse cx="512" cy="792" rx="330" ry="34" fill="#7a4a1c" opacity=".16"/>
  {spine(236, 250, 136, 506, '', '', gid='a')}
  {spine(388, 196, 132, 560, '', '', bands=((0.12, 0.03), (0.2, 0.03), (0.82, 0.028)), gid='b')}
  {spine(614, 312, 128, 444, '', '', rot=-12, bands=((0.18, 0.04), (0.74, 0.03)), gid='c')}
  <g filter="url(#sh-shelf)">
    <rect x="196" y="744" width="632" height="56" rx="28" fill="#fff" fill-opacity=".62"/>
    <rect x="196" y="744" width="632" height="56" rx="28" fill="url(#sheen)"/>
    <rect x="197.5" y="745.5" width="629" height="53" rx="26.5" fill="none" stroke="#fff" stroke-opacity=".95" stroke-width="3"/>
  </g>
</g>'''
    background = '''<rect width="1024" height="1024" fill="url(#paper)"/>
  <rect width="1024" height="1024" fill="url(#glow)"/>''' if bg else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
<linearGradient id="paper" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#fffaf1"/><stop offset=".55" stop-color="#fbead2"/><stop offset="1" stop-color="#f1cfa3"/></linearGradient>
<radialGradient id="glow" cx=".28" cy=".18" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="sheen" x1="0" y1="0" x2="1" y2="0.35"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".28" stop-color="#fff" stop-opacity=".12"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#fff" stop-opacity=".6"/></linearGradient>
<filter id="sh-shelf" x="-10%" y="-60%" width="120%" height="260%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#8a5a2b" flood-opacity=".28"/></filter>
{grads}
{clip}
</defs>
<g{' clip-path="url(#sq)"' if rounded else ''}>
  {background}
  {fg}
</g>
</svg>'''



PROPOSALS = {
    'luce': (luce, 'The wall itself: terracotta, three lit oak shelves, the Gialli on top, the branch running through.'),
    'ramo': (ramo, 'The stairs at night: four strips of light and the pale branch.'),
    'pila': (pila, 'A pile of glass books in the house\'s colours on a lit shelf, on warm white.'),
    'elle': (elle, 'One clear glass book standing on one glowing shelf, an L for Libreria.'),
    'vetro': (vetro, 'The stair wall in glass: three lit shelves stepping down, the branch seen through them.'),
    'appoggio': (appoggio, 'The glass book leaning on the branch, which stands on the shelf like a bookend.'),
    'scaffale': (scaffale, 'The first redesign\'s icon: three glass books leaning on a glass shelf, on warm paper.'),
}

if __name__ == '__main__':
    icons = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'icons')
    os.makedirs(os.path.join(icons, 'proposals'), exist_ok=True)
    for name, svg_text in (('icon.svg', elle_ramo(rounded=True)),
                           ('icon-square.svg', elle_ramo(rounded=False)),
                           ('icon-maskable.svg', elle_ramo(rounded=False, scale=0.8))):
        with open(os.path.join(icons, name), 'w') as f:
            f.write(svg_text)
    for name, (fn, _) in PROPOSALS.items():
        with open(os.path.join(icons, 'proposals', name + '.svg'), 'w') as f:
            f.write(fn(True))
    print('wrote icons/icon*.svg and icons/proposals/*.svg')
