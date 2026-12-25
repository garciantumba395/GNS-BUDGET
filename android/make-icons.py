#!/usr/bin/env python3
"""Génère les icônes Android (mipmap, icône adaptative, écrans de démarrage) à partir de ../icon-512.png.
Fond de la marque : vert-bleu #0F6B4F (theme_color du manifeste). Le logo est posé sur une plaque blanche
pour rester lisible (le logo lui-même est un dégradé bleu-vert sur fond blanc). Usage : python3 make-icons.py"""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, 'android/app/src/main/res')
BRAND = (0x0F, 0x6B, 0x4F, 255)
logo = Image.open(os.path.join(HERE, '..', 'icon-512.png')).convert('RGB')

def plate(size, frac, radius_frac):
    """Plaque blanche arrondie portant le logo, taille size*frac, sur fond transparent de côté size."""
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    p = int(size * frac)
    box = Image.new('RGBA', (p, p), (0, 0, 0, 0))
    ImageDraw.Draw(box).rounded_rectangle((0, 0, p - 1, p - 1), radius=int(p * radius_frac), fill=(255, 255, 255, 255))
    inner = int(p * 0.84)
    box.paste(logo.resize((inner, inner), Image.LANCZOS), ((p - inner) // 2, (p - inner) // 2))
    # on garde les coins arrondis : le logo est carré mais strictement à l'intérieur de la plaque
    img.paste(box, ((size - p) // 2, (size - p) // 2), box)
    return img

DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, k in DENS.items():
    out = os.path.join(RES, 'mipmap-' + d)
    # icône adaptative : calque avant 108dp, contenu dans la zone sûre (66 %)
    fg = plate(int(108 * k), 0.58, 0.22)
    fg.save(os.path.join(out, 'ic_launcher_foreground.png'))
    # icônes classiques 48dp : carré arrondi vert / rond vert
    s = int(48 * k) * 4
    base = Image.new('RGBA', (s, s), BRAND)
    base.alpha_composite(plate(s, 0.72, 0.22))
    for name, mask_fn in (('ic_launcher.png', lambda dr, n: dr.rounded_rectangle((0, 0, n - 1, n - 1), radius=int(n * 0.18), fill=255)),
                          ('ic_launcher_round.png', lambda dr, n: dr.ellipse((0, 0, n - 1, n - 1), fill=255))):
        m = Image.new('L', (s, s), 0); mask_fn(ImageDraw.Draw(m), s)
        ic = Image.new('RGBA', (s, s), (0, 0, 0, 0)); ic.paste(base, (0, 0), m)
        ic.resize((int(48 * k), int(48 * k)), Image.LANCZOS).save(os.path.join(out, name))

# écrans de démarrage : on conserve les dimensions des fichiers existants
for root, _, files in os.walk(RES):
    for f in files:
        if f == 'splash.png':
            path = os.path.join(root, f)
            w, h = Image.open(path).size
            img = Image.new('RGBA', (w, h), BRAND)
            side = int(min(w, h) * 0.30)
            logo_p = plate(side, 1.0, 0.22)
            img.alpha_composite(logo_p, ((w - side) // 2, (h - side) // 2))
            img.convert('RGB').save(path)
print('icônes générées')
