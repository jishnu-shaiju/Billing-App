#!/usr/bin/env python3
"""Draws the app logo and writes every Android launcher icon size.
Run from apps/android:  python3 resources/make-icons.py   (needs google-chrome and Pillow)

The logo: a printed receipt with the rupee sign on it and a green "paid" tick,
on the app's teal. A bill, money, done: what the app is for.
"""
import os, subprocess, tempfile
from PIL import Image

TEAL, TEAL_DARK, GREEN, LINE = '#0f766e', '#0b5a54', '#22c55e', '#cbd5e1'

# Drawn on a 432 box; everything stays inside the middle 264 (Android's safe zone for adaptive icons).
ART = f'''
<g>
  <path d="M146 96 h140 a12 12 0 0 1 12 12 v216 l-20 -14 -20 14 -21 -14 -21 14 -21 -14 -21 14 -20 -14 -20 14 v-216 a12 12 0 0 1 12 -12z" fill="#ffffff"/>
  <g fill="none" stroke="{TEAL}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round">
    <path d="M182 140 h70"/>
    <path d="M182 170 h70"/>
    <path d="M182 140 h22 a30 30 0 0 1 0 60 h-22 l52 58"/>
  </g>
  <path d="M168 282 h62" stroke="{LINE}" stroke-width="10" stroke-linecap="round"/>
  <circle cx="288" cy="286" r="46" fill="{GREEN}" stroke="{TEAL}" stroke-width="10"/>
  <path d="M266 287 l15 15 l29 -31" fill="none" stroke="#ffffff" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
</g>'''

def svg(kind):
    if kind == 'foreground':
        back, scale = '', 1.0
    elif kind == 'round':
        back, scale = f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{TEAL}"/><stop offset="1" stop-color="{TEAL_DARK}"/></linearGradient></defs><circle cx="216" cy="216" r="216" fill="url(#g)"/>', 1.38
    else:
        back, scale = f'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{TEAL}"/><stop offset="1" stop-color="{TEAL_DARK}"/></linearGradient></defs><rect x="16" y="16" width="400" height="400" rx="88" fill="url(#g)"/>', 1.38
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 432 432" width="432" height="432">{back}<g transform="translate(216 216) scale({scale}) translate(-222 -214)">{ART}</g></svg>'

def render(kind, folder):
    page, shot = os.path.join(folder, f'{kind}.html'), os.path.join(folder, f'{kind}.png')
    with open(page, 'w') as out:
        out.write(f'<body style="margin:0;background:transparent"><div style="width:432px;height:432px;zoom:2">{svg(kind)}</div>')
    subprocess.run(['google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', '--force-device-scale-factor=1', '--window-size=900,1000', f'--screenshot={shot}', f'file://{page}'], check=True, capture_output=True)
    return Image.open(shot).convert('RGBA').crop((0, 0, 864, 864))

RES = os.path.join(os.path.dirname(__file__), '..', 'android', 'app', 'src', 'main', 'res')
SIZES = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}

with tempfile.TemporaryDirectory() as folder:
    pictures = {kind: render(kind, folder) for kind in ('square', 'round', 'foreground')}
    for name, size in SIZES.items():
        target = os.path.join(RES, f'mipmap-{name}')
        pictures['square'].resize((size, size), Image.LANCZOS).save(os.path.join(target, 'ic_launcher.png'))
        pictures['round'].resize((size, size), Image.LANCZOS).save(os.path.join(target, 'ic_launcher_round.png'))
        side = size * 108 // 48
        pictures['foreground'].resize((side, side), Image.LANCZOS).save(os.path.join(target, 'ic_launcher_foreground.png'))
    # The splash screen: the logo in the middle of the app's teal, the same size Android draws it on its own splash (288dp).
    SPLASH = {'drawable': (480, 320, 1), 'drawable-port-mdpi': (320, 480, 1), 'drawable-port-hdpi': (480, 800, 1.5), 'drawable-port-xhdpi': (720, 1280, 2), 'drawable-port-xxhdpi': (960, 1600, 3), 'drawable-port-xxxhdpi': (1280, 1920, 4),
              'drawable-land-mdpi': (480, 320, 1), 'drawable-land-hdpi': (800, 480, 1.5), 'drawable-land-xhdpi': (1280, 720, 2), 'drawable-land-xxhdpi': (1600, 960, 3), 'drawable-land-xxxhdpi': (1920, 1280, 4)}
    for name, (width, height, density) in SPLASH.items():
        side = int(288 * density)
        splash = Image.new('RGBA', (width, height), TEAL)
        splash.alpha_composite(pictures['foreground'].resize((side, side), Image.LANCZOS), ((width - side) // 2, (height - side) // 2))
        splash.convert('RGB').save(os.path.join(RES, name, 'splash.png'))
    pictures['square'].resize((512, 512), Image.LANCZOS).save(os.path.join(os.path.dirname(__file__), 'logo.png'))
    with open(os.path.join(os.path.dirname(__file__), 'logo.svg'), 'w') as out:
        out.write(svg('square'))
print('icons written')
