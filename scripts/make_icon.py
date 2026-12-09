#!/usr/bin/env python3
"""Draws the app icon: a warm paper background with three books in Liquid
Glass (translucent colour, a bright rim, a specular sheen, a soft coloured
shadow) leaning on a glass shelf.

    python3 scripts/make_icon.py        # writes icons/icon*.svg

Then render the PNGs from the SVGs at 180, 192 and 512 px (any SVG renderer:
a browser, Inkscape, rsvg-convert…): icon-square.svg → icon-180/192/512.png,
icon-maskable.svg → icon-maskable-512.png. iOS rounds the corners itself, so
the PNGs are full squares; icon.svg (already rounded) is the favicon.
"""
import os
def icon(rounded=True, scale=1.0, bg=True):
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

if __name__ == '__main__':
    out = os.path.join(os.path.dirname(__file__), '..', 'icons')
    for name, svg in (('icon.svg', icon(rounded=True)),
                      ('icon-square.svg', icon(rounded=False)),
                      ('icon-maskable.svg', icon(rounded=False, scale=0.8))):  # Android safe zone
        with open(os.path.join(out, name), 'w') as f:
            f.write(svg)
    print('wrote icons/icon.svg, icon-square.svg, icon-maskable.svg')
