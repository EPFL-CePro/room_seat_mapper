#!/usr/bin/env python3
"""Génère coords/<salle>.csv (x,y,label) et check/<salle>.jpg à partir de map/<salle>.jpg.

Plans à tables orthogonales : une place = le centre d'une table (zone blanche fermée
de la taille modale des tables). Numérotation en serpentin, en partant du côté du
bureau de l'enseignant (sinon : côté droit, de haut en bas).
Surcharges par salle dans rooms.json : {"AAC_014": {"crop":[x0,y0,x1,y1], "start":"right|left|top|bottom"}}
"""
import sys, os, json, glob, csv
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
Image.MAX_IMAGE_PIXELS = None

def blobs(gray, thin=False):
    white = gray > 170
    if thin:  # efface les traits de 1 px (lignes de cote) qui coupent les tables
        white = ~ndi.binary_opening(~white, structure=np.ones((2, 2), bool))
    lab, n = ndi.label(white)
    out = []
    for i, s in enumerate(ndi.find_objects(lab)):
        h = s[0].stop - s[0].start; w = s[1].stop - s[1].start
        if min(w, h) < 20 or max(w, h) > 600: continue
        fill = (lab[s] == i + 1).sum() / (w * h)
        out.append(dict(cx=(s[1].start + s[1].stop) / 2, cy=(s[0].start + s[0].stop) / 2, w=w, h=h, fill=fill))
    return out

def modal_desk(bl):
    c = [b for b in bl if b['fill'] > .35 and 1.5 < max(b['w'], b['h']) / min(b['w'], b['h']) < 2.8]
    if not c: return None
    keys = [(round(max(b['w'], b['h']) / 8), round(min(b['w'], b['h']) / 8)) for b in c]
    best = max(set(keys), key=keys.count)
    return best[0] * 8, best[1] * 8

def cluster(vals, tol):
    idx = np.argsort(vals); groups = []; last = None
    for i in idx:
        if last is None or vals[i] - last > tol: groups.append([])
        groups[-1].append(i); last = vals[i]
    return groups


def fill_grid(desks, S):
    """Rangée coupée par un trait épais : dans une colonne, un écart ≈ 2 × pas reçoit une table au milieu."""
    tol = .35 * S
    gs = cluster(np.array([b['cx'] for b in desks]), tol)
    new = []
    for g in gs:
        col = sorted((desks[i] for i in g), key=lambda b: b['cy'])
        if len(col) < 4: continue
        d = [y['cy'] - x['cy'] for x, y in zip(col, col[1:])]
        pitch = float(np.median(d))
        if pitch < 1.1 * S: continue
        for x, y, dd in zip(col, col[1:], d):
            k = round(dd / pitch)
            if k >= 2 and abs(dd / pitch - k) < .12:
                for j in range(1, k):
                    new.append(dict(x, cy=x['cy'] + dd * j / k, cx=(x['cx'] + y['cx']) / 2))
    desks = desks + new
    # tables posées bord à bord dans une rangée : un écart ≈ k × largeur de table reçoit des tables
    rs = cluster(np.array([b['cy'] for b in desks]), tol)
    add = []
    for g in rs:
        row = sorted((desks[i] for i in g), key=lambda b: b['cx'])
        if len(row) < 3 or np.median([b['w'] for b in row]) < 1.3 * np.median([b['h'] for b in row]): continue
        w = float(np.median([b['w'] for b in row]))
        for x, y in zip(row, row[1:]):
            dd = y['cx'] - x['cx']; k = round(dd / w)
            if k >= 2 and abs(dd / w - k) < .12 and k <= 2:
                for j in range(1, k): add.append(dict(x, cx=x['cx'] + dd * j / k, cy=(x['cy'] + y['cy']) / 2))
    return desks + add

def merge_fragments(bl, L, S, tol=.13):
    """Recolle les morceaux d'une même table coupée par un trait (cote, mur, porte)."""
    def match(w, h):
        return (abs(w - L) < tol * L and abs(h - S) < tol * S) or (abs(h - L) < tol * L and abs(w - S) < tol * S)
    frag = [b for b in bl if b['w'] * b['h'] < .9 * L * S and max(b['w'], b['h']) < 1.1 * L and min(b['w'], b['h']) > 12]
    used = set(); out = []
    for _ in range(3):
        merged = False
        for i, a in enumerate(frag):
            if i in used: continue
            for j, b in enumerate(frag):
                if j <= i or j in used: continue
                x0 = min(a['cx'] - a['w'] / 2, b['cx'] - b['w'] / 2); x1 = max(a['cx'] + a['w'] / 2, b['cx'] + b['w'] / 2)
                y0 = min(a['cy'] - a['h'] / 2, b['cy'] - b['h'] / 2); y1 = max(a['cy'] + a['h'] / 2, b['cy'] + b['h'] / 2)
                gapx = max(a['cx'] - a['w'] / 2, b['cx'] - b['w'] / 2) - min(a['cx'] + a['w'] / 2, b['cx'] + b['w'] / 2)
                gapy = max(a['cy'] - a['h'] / 2, b['cy'] - b['h'] / 2) - min(a['cy'] + a['h'] / 2, b['cy'] + b['h'] / 2)
                horiz = abs(a['cy'] - b['cy']) <= 3 and abs(a['h'] - b['h']) <= 4 and -1 <= gapx <= 8
                vert = abs(a['cx'] - b['cx']) <= 3 and abs(a['w'] - b['w']) <= 4 and -1 <= gapy <= 8
                if (horiz or vert) and match(x1 - x0, y1 - y0):
                    nb = dict(cx=(x0 + x1) / 2, cy=(y0 + y1) / 2, w=x1 - x0, h=y1 - y0, fill=.9)
                    used |= {i, j}; out.append(nb); merged = True; break
        if not merged: break
    return [b for i, b in enumerate(frag) if i not in used] + out if False else out

def process(name, cfg):
    img = Image.open(f'{HERE}/map/{name}.jpg').convert('RGB')
    gray = np.array(img.convert('L'))
    bl = blobs(gray, cfg.get('thin', False))
    md = tuple(cfg['desk']) if cfg.get('desk') else modal_desk(bl)
    if not md: return img, [], 'aucune table détectée'
    L, S = md
    ok = lambda b, tolr: abs(max(b['w'], b['h']) - L) < tolr * L and abs(min(b['w'], b['h']) - S) < tolr * S
    desks = [b for b in bl if b['fill'] > .35 and ok(b, .13)]
    if cfg.get('merge', False): desks += [b for b in merge_fragments(bl, L, S) if ok(b, .13)]
    if 'crop' in cfg:
        x0, y0, x1, y1 = cfg['crop']
        desks = [b for b in desks if x0 <= b['cx'] <= x1 and y0 <= b['cy'] <= y1]
    if cfg.get('fill') and desks: desks = fill_grid(desks, S)
    # tables isolées (colonne/ligne quasi vide) = bureau enseignant de taille normale
    stragglers = []
    if len(desks) >= 8:
        for key in ('cx', 'cy'):
            gs = cluster(np.array([b[key] for b in desks]), .35 * S)
            m = float(np.median([len(g) for g in gs]))
            if m >= 3:
                for g in gs:
                    if len(g) <= 0.34 * m: stragglers += [desks[i] for i in g]
    if cfg.get('split') and desks:
        key = 'cx' if cfg['split'] == 'x' else 'cy'
        grid = [b for b in desks if not any(b is t for t in stragglers)] or desks
        gs = cluster(np.array([b[key] for b in grid]), .35 * S)
        cen = sorted(np.mean([grid[i][key] for i in g]) for g in gs)
        diffs = [b - a for a, b in zip(cen, cen[1:]) if b - a > .9 * S]
        pitch = float(np.median(diffs)) if diffs else S
        thr = cfg.get('gap', 2.2) * pitch
        cuts = [(a + b) / 2 for a, b in zip(cen, cen[1:]) if b - a > thr]
        edges = [-1e9] + cuts + [1e9]
        def grp(b): return next(i for i in range(len(edges) - 1) if edges[i] <= b[key] < edges[i + 1])
        st_ids = {id(t) for t in stragglers}
        counts = {}
        for b in desks:
            if id(b) not in st_ids: counts[grp(b)] = counts.get(grp(b), 0) + 1
        keep = max(counts, key=counts.get)
        desks = [b for b in desks if grp(b) == keep]
        stragglers = [t for t in stragglers if t in desks]
    desks = [b for b in desks if not any(b is t for t in stragglers)]
    # bureau enseignant : grosse table hors modèle, proche des tables
    tea = None
    if desks:
        X0 = min(b['cx'] for b in desks) - L; X1 = max(b['cx'] for b in desks) + L
        Y0 = min(b['cy'] for b in desks) - L; Y1 = max(b['cy'] for b in desks) + L
        c = [b for b in bl if b['fill'] > .45 and 1.25 < max(b['w'], b['h']) / min(b['w'], b['h']) < 3
             and 1.3 * L * S < b['w'] * b['h'] < 4 * L * S and X0 < b['cx'] < X1 and Y0 < b['cy'] < Y1]
        if c: tea = max(c, key=lambda b: b['w'] * b['h'])
        if not tea and stragglers: tea = max(stragglers, key=lambda b: abs(b['cx'] - np.mean([d['cx'] for d in desks])) + abs(b['cy'] - np.mean([d['cy'] for d in desks])))
    start = cfg.get('start')
    if not start:
        if tea:
            mx = np.mean([b['cx'] for b in desks]); my = np.mean([b['cy'] for b in desks])
            dx = (tea['cx'] - mx) / max(1, np.ptp([b['cx'] for b in desks]) / 2 + 1)
            dy = (tea['cy'] - my) / max(1, np.ptp([b['cy'] for b in desks]) / 2 + 1)
            start = ('right' if dx > 0 else 'left') if abs(dx) >= abs(dy) else ('bottom' if dy > 0 else 'top')
        else: start = 'right'
    cols = start in ('left', 'right')
    key, other = ('cx', 'cy') if cols else ('cy', 'cx')
    tol = .35 * S
    groups = cluster(np.array([b[key] for b in desks]), tol)
    lines = [sorted([desks[i] for i in g], key=lambda b: b[other]) for g in groups]
    lines.sort(key=lambda l: np.mean([b[key] for b in l]), reverse=start in ('right', 'bottom'))
    pts = []; k = 1
    for j, l in enumerate(lines):
        for b in (l if j % 2 == 0 else l[::-1]):
            pts.append((int(round(b['cx'])), int(round(b['cy'])), k)); k += 1
    info = f'{len(pts)} places, côté {start}{" (bureau détecté)" if tea else ""}, table {int(L)}x{int(S)}px'
    return img, pts, info

def draw(img, pts, name):
    d = ImageDraw.Draw(img)
    fs = max(13, int(min(img.size) * 0.011))
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', fs)
    for x, y, l in pts:
        r = int(fs * (0.95 if l >= 100 else 0.8))
        d.ellipse((x - r, y - r, x + r, y + r), fill='red', outline='white')
        d.text((x, y), str(l), fill='white', font=f, anchor='mm')
    return img

if __name__ == '__main__':
    cfgs = json.load(open(f'{HERE}/rooms.json')) if os.path.exists(f'{HERE}/rooms.json') else {}
    names = sys.argv[1:] or sorted(os.path.basename(p)[:-4] for p in glob.glob(f'{HERE}/map/*.jpg'))
    for n in names:
        cfg = cfgs.get(n, {})
        if cfg.get('skip'): print(f'{n}: ignorée ({cfg["skip"]})'); continue
        img, pts, info = process(n, cfg)
        with open(f'{HERE}/coords/{n}.csv', 'w') as fh:
            fh.write('x,y,label\n' + ''.join(f'{x},{y},{l}\n' for x, y, l in pts))
        draw(img, pts, n).save(f'{HERE}/check/{n}.jpg', quality=85)
        print(f'{n}: {info}')
