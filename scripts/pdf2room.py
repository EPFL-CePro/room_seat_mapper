#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pymupdf>=1.24", "pillow>=10.1", "numpy", "scipy", "opencv-python-headless"]
# ///
"""
pdf2room.py: room plan PDF -> everything, in one go, no AI.

  Lives in scripts/ of the room seat mapper project. From the project root:
      uv run scripts/pdf2room.py path/to/*.pdf
  uv installs the dependencies listed above by itself (isolated, the project's own
  dependencies are not touched).

  Data folder: <project root>/data/ (the project root is the folder above scripts/),
  holding images/, rooms/ and coords/. Use --data DIR to choose another folder.

  For each PDF it writes (folders are created if missing):
    images/<ID>.webp             the plan, cropped to its frame + title, white background
    rooms/<ID>.room.json         room file (same format as the existing rooms)
    coords/<ID>.csv              x,y,label
    numbered/<ID>_numbered.jpg   the plan with seat numbers, for checking
  <ID> is the PDF's file name without .pdf.

  Options (apply to every PDF on the command line):
    --data DIR          data folder (default: <project root>/data/)
    --force             replace an existing rooms/<ID>.room.json with a fresh detection
                        (default: skip rooms that already exist)
    --reuse             for rooms that already exist: keep their points exactly (order,
                        count, settings) and move them onto the new plan, by matching
                        the old plan image to the new one. Use this for re-issued plans.
    --from FILE         take the points from FILE and move them onto this plan (one PDF
                        only). FILE is a seat-map PDF exported by the app (plan image
                        with numbered circles) or a room JSON. Creates or replaces
                        rooms/<ID>.room.json; an existing room keeps its settings.
                        e.g. uv run scripts/pdf2room.py SG_1138.pdf --from seat_maps-5.pdf
    --front SIDE        the front of the room (board/teacher): top, bottom, left or right.
                        Default: detected. Students face away from their chairs, so
                        the front is the side opposite the chairs; if that is
                        unclear, the side of the teacher's desk; otherwise top.
                        Numbering starts at the front, and --every-other-row counts
                        rows from it.
    --start SIDE        start numbering from another side than the front:
                        top/bottom = row by row, left/right = column by column.
    --desc              go right-to-left (or bottom-to-top) along the first row/column
    --every-other-row   keep only the 1st, 3rd, 5th... row counted from the front
                        (exam spacing)
    --around            number around the room, clockwise from the top-left corner
                        (automatic when the seats face the middle from 3-4 sides,
                        e.g. tables along the walls)
    --anticlockwise     go round anticlockwise instead
    --start-corner C    corner to start from: top-left (default), top-right,
                        bottom-left, bottom-right. Seat 1 is the first seat met going
                        round from that corner, e.g. --anticlockwise --start-corner
                        top-right = right end of the top row, then to the left.
  e.g.  uv run scripts/pdf2room.py --start left --every-other-row ~/plans/CM_1_1.pdf

How it works (all read from the PDF's vector drawing):
  1. Frame   = the largest rectangle on the page. The crop is that frame plus the
               title text just above it, so the info panel on the left is left out.
  2. Seats   = a) tables with a size label inside ("1200 x 600 x 740"): the most
                  common size are student tables, one point each at the centre; or
               b) fixed desks (lecture halls): the furniture shape repeated most
                  often, drawn without a label (stacks of desk-width lines). Used
                  only when the plan has (almost) no labelled tables.
               c) otherwise, desks drawn as plain closed boxes: the largest box
                  size repeated at least 10 times on the rendered plan;
               d) otherwise, seat symbols drawn from many small pieces (fixed
                  armchair pairs): touching pieces grouped into one symbol, the most
                  repeated symbol size kept, gaps in the seat grid filled in.
               The labelled table nearest the seats that is not a seat = teacher's desk.
               If the info panel gives a count ("Pupitre fixe : 92", "Table 120 x 60
               x 74 : 36"), the script compares it with what it found.
  3. Numbering: snake order from the front, each row/column snapped to one shared
               coordinate.
  4. The crop is rendered at 300 dpi with a white margin; point coordinates are in
     that image's pixels.
"""
import re, json, math, datetime, collections, argparse
from pathlib import Path
import numpy as np
import pymupdf
from PIL import Image

DPI = 300
MARGIN = 60          # white margin in px around the crop
TITLE_GAP = 60       # pt above the frame searched for the title text
GROUP_TOL = 0.5      # seats within half a seat depth = same row/column
MIN_DESKS = 10       # fewer repeated shapes than this is not a lecture hall
# "1200 x 600 x 740", "1600 x 700 électrique", "Table élec 1600 x 700", "1400 x 700"
LABEL = re.compile(r"^\s*(?:[^\d:]*\s)?(\d{3,4})\s*x\s*(\d{3,4})(?:\s*x\s*\d{3,4})?(?:\s+\D.*)?\s*$")
SCALE = DPI / 72
SUBDIRS = {"image": "images", "room": "rooms", "csv": "coords", "numbered": "numbered"}
PROJECT_ROOT = Path(__file__).resolve().parent.parent      # scripts/.. = project root


DATA_DIR = PROJECT_ROOT / "data"                          # <project root>/data/


def find_data_dir(explicit=None):
    """<project root>/data/, or the folder given with --data."""
    data = Path(explicit).resolve() if explicit else DATA_DIR
    if not data.is_dir():
        raise SystemExit(f"Data folder not found: {data}  (use --data DIR to choose another)")
    return data


# ---------------------------------------------------------------- PDF reading
def shapes_of(drawings):
    """Rectangles in the drawing: rect/quad items, and closed paths of 4 straight
    axis-aligned lines (how rectangles come out of a rotated page)."""
    out = []
    for d in drawings:
        items = d["items"]
        for it in items:
            if it[0] == "qu":
                out.append(it[1])
            elif it[0] == "re":
                out.append(pymupdf.Rect(it[1]).quad)
        if 3 <= len(items) <= 5 and all(it[0] == "l" for it in items):
            r = d["rect"]
            axis = all(abs(it[1].x - it[2].x) < 0.05 or abs(it[1].y - it[2].y) < 0.05 for it in items)
            corners = {(round(pt.x, 1), round(pt.y, 1)) for it in items for pt in (it[1], it[2])}
            if axis and r.width > 1 and r.height > 1 and len(corners) <= 5:
                out.append(r.quad)
    return out


HEADER_WORDS = re.compile(r"Mobilier|dépannage|depannage|Type de salle|Nbr\.? de places|Examens", re.I)


def header_bottom(page, shapes):
    """Bottom edge of the info boxes when they form a header across the top of the page
    (and are not a side panel). None if there is no such header."""
    pg = page.rect
    spans = [pymupdf.Rect(sp["bbox"]) for b in page.get_text("dict")["blocks"]
             for l in b.get("lines", []) for sp in l["spans"] if HEADER_WORDS.search(sp["text"])]
    spans = [r for r in spans if r.y1 < 0.35 * pg.height]
    if not spans:
        return None
    bottom = max(r.y1 for r in spans)
    for q in shapes:                        # include the boxes drawn around that text
        r = q.rect
        if r.y1 < 0.35 * pg.height and r.width < 0.9 * pg.width and any(r.intersects(t) for t in spans):
            bottom = max(bottom, r.y1)
    return bottom


def find_frame(page, shapes):
    """The plan's frame: the big rectangle whose top-left corner sits right under the
    "EPFL / DSE ..." title line. A border around the whole page is never the frame.
    Fallback: the largest rectangle that is not a page border."""
    pg = page.rect
    big = [q.rect for q in shapes
           if q.rect.width * q.rect.height > 0.1 * pg.width * pg.height
           and not (q.rect.width > 0.95 * pg.width and q.rect.height > 0.95 * pg.height)]
    if not big:
        header = header_bottom(page, shapes)
        if header is not None:
            # no frame (e.g. DII templates): the plan is everything below the header
            # boxes (title, furniture count, support numbers)
            return pymupdf.Rect(pg.x0, header + 4, pg.x1, pg.y1)
        return max((q.rect for q in shapes), key=lambda r: r.width * r.height)
    titles = [pymupdf.Rect(sp["bbox"]) for b in page.get_text("dict")["blocks"]
              for l in b.get("lines", []) for sp in l["spans"] if re.match(r"\s*EPFL\s*/", sp["text"])]
    for t in titles:
        under = [r for r in big if abs(r.x0 - t.x0) < 15 and 0 <= r.y0 - t.y1 < 40]
        if under:
            return max(under, key=lambda r: r.width * r.height)
    return max(big, key=lambda r: r.width * r.height)


def find_crop(page, shapes, drawings=()):
    """Plan frame + the title directly above it (as text, or drawn as shapes when the
    PDF has its text converted to outlines)."""
    frame = find_frame(page, shapes)
    clip = pymupdf.Rect(frame)
    if frame.x0 <= page.rect.x0 + 1 and frame.x1 >= page.rect.x1 - 1:
        return frame, clip                  # plan below a header: the title is in the header
    for d in drawings:                                # title drawn as outlines
        r = d["rect"]
        if (r.y1 <= frame.y0 + 1 and r.y0 >= frame.y0 - TITLE_GAP and r.height < TITLE_GAP
                and r.x0 >= frame.x0 - 5 and r.x1 <= frame.x1 + 5 and r.width < frame.width / 2):
            clip |= r
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            for sp in l["spans"]:
                r = pymupdf.Rect(sp["bbox"])
                if (sp["text"].strip() and r.y1 <= frame.y0 + 1
                        and r.y0 >= frame.y0 - TITLE_GAP
                        and r.x0 >= frame.x0 - 5 and r.x1 <= frame.x1 + 5):
                    clip |= r
    return frame, clip


def find_tables(page, shapes, frame):
    """Tables with a size label inside them. If one outline holds several labels
    (tables pushed together and drawn as one box), it is split into that many tables."""
    found = collections.defaultdict(list)          # outline -> labels in it
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            for sp in l["spans"]:
                m = LABEL.match(sp["text"])
                if not m:
                    continue
                c = pymupdf.Rect(sp["bbox"])
                mid = pymupdf.Point((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2)
                inside = [q for q in shapes if q.rect.contains(mid)
                          and q.rect.width < 200 and q.rect.height < 200]
                if not inside:
                    continue
                q = min(inside, key=lambda q: q.rect.width * q.rect.height)
                key = tuple(round(v, 1) for v in q.rect)
                if not any(abs(mid.x - o[1].x) < 1 and abs(mid.y - o[1].y) < 1 for o in found[key]):
                    found[key].append((f"{m[1]}x{m[2]}", mid, q))
    tables = []
    for labels in found.values():
        q = labels[0][2]
        corners = [q.ul, q.ur, q.lr, q.ll]
        cx, cy = sum(p.x for p in corners) / 4, sum(p.y for p in corners) / 4
        long_, short = max(abs(q.ul - q.ur), abs(q.ul - q.ll)), min(abs(q.ul - q.ur), abs(q.ul - q.ll))
        k = len(labels)
        r = q.rect
        horiz = r.width >= r.height
        for size, mid, _ in labels:
            if k == 1:
                t_cx, t_cy, t_rect, t_long = cx, cy, r, long_
            else:                                    # split along the long side
                if horiz:
                    w = r.width / k; i = min(k - 1, int((mid.x - r.x0) // w))
                    t_rect = pymupdf.Rect(r.x0 + i * w, r.y0, r.x0 + (i + 1) * w, r.y1)
                else:
                    h = r.height / k; i = min(k - 1, int((mid.y - r.y0) // h))
                    t_rect = pymupdf.Rect(r.x0, r.y0 + i * h, r.x1, r.y0 + (i + 1) * h)
                t_cx, t_cy = (t_rect.x0 + t_rect.x1) / 2, (t_rect.y0 + t_rect.y1) / 2
                t_long = long_ / k
            if frame.contains(pymupdf.Point(t_cx, t_cy)):
                tables.append({"size": size, "rect": t_rect, "cx": t_cx, "cy": t_cy,
                               "long": max(t_long, short), "short": min(t_long, short)})
    return tables


def find_desks(drawings, frame, exclude):
    """Fixed desks: one furniture width repeated many times, drawn without a label.
    A desk is either a tight stack (>= 3) of horizontal lines of that width, or a
    shape/rectangle of that width and a desk-like depth."""
    H, boxes = [], []
    for d in drawings:
        r = d["rect"]
        if r.width > 1 and 3 < r.height and r.width < 80:
            boxes.append(r)                       # whole path objects (open/closed boxes)
        for it in d["items"]:
            if it[0] == "l":
                a, b = it[1], it[2]
                if abs(a.y - b.y) < 0.05 and abs(a.x - b.x) > 1:
                    H.append((min(a.x, b.x), max(a.x, b.x), a.y))
            elif it[0] in ("qu", "re"):
                boxes.append(it[1].rect if it[0] == "qu" else pymupdf.Rect(it[1]))
    H = [h for h in H if frame.contains(pymupdf.Point((h[0] + h[1]) / 2, h[2]))]
    lens = collections.Counter(round(h[1] - h[0], 1) for h in H if 15 < h[1] - h[0] < 60)
    if not lens:
        return [], 0, 0
    width, n = lens.most_common(1)[0]
    if n < 3 * MIN_DESKS:
        return [], 0, 0
    seg = [h for h in H if abs((h[1] - h[0]) - width) < 0.6]
    boxes = [r for r in boxes if abs(r.width - width) < 0.6 and 3 < r.height < 0.6 * width
             and frame.contains(r)]
    depth = float(np.median([r.height for r in boxes])) if boxes else 0.3 * width

    desks = []
    cols = collections.defaultdict(list)
    for h in seg:
        cols[round(h[0])].append(h[2])
    for x0, ys in cols.items():
        ys = sorted(ys)
        cl = [[ys[0]]]
        for a, b in zip(ys, ys[1:]):
            (cl[-1].append(b) if b - a <= 3 else cl.append([b]))
        for c in cl:
            if len(c) >= 3:
                desks.append(pymupdf.Rect(x0, min(c), x0 + width, min(c) + depth))
    for r in boxes:
        if not any(abs(r.x0 - d.x0) < 2 and abs(r.y0 - d.y0) < 0.8 * depth for d in desks):
            desks.append(r)
    desks = [d for d in desks
             if not any(e.contains(pymupdf.Point((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2)) for e in exclude)]
    return desks, width, depth


def find_boxes(img, clip, frame, exclude):
    """Desks drawn as plain closed boxes (made of loose lines, no label): find the
    enclosed white areas on the rendered image, group them by size, and keep the
    largest desk-sized box that is repeated at least MIN_DESKS times.
    Returns PDF-coordinate rectangles."""
    from scipy import ndimage
    g = np.asarray(img.convert("L"))
    bg = g >= 160
    lab, n = ndimage.label(bg)
    if n == 0:
        return []
    areas = ndimage.sum(bg, lab, index=np.arange(1, n + 1))
    to_pt = lambda px, py: pymupdf.Point((px - MARGIN) / SCALE + clip.x0, (py - MARGIN) / SCALE + clip.y0)
    dark = ~bg
    H_, W_ = dark.shape

    def runs_on(x0, x1, y0, y1):
        """Is there a line through this strip (dark over >= 80% of its length)?"""
        x0, x1, y0, y1 = max(0, x0), min(W_, x1), max(0, y0), min(H_, y1)
        if x1 <= x0 or y1 <= y0:
            return False
        win = dark[y0:y1, x0:x1]
        prof = win.any(axis=1) if (y1 - y0) >= (x1 - x0) else win.any(axis=0)
        return prof.mean() >= 0.8

    def grid_cell(sl):
        """Building grid squares: their edges carry on past the corners both
        vertically and horizontally (a table's edges do so at most one way)."""
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        ey, ex = int(1.0 * (y1 - y0)), int(1.0 * (x1 - x0))   # grid lines run far
        vert = all(runs_on(x - 3, x + 3, a, b) for x in (x0 - 2, x1 + 1)
                   for a, b in ((y0 - ey, y0 - 3), (y1 + 3, y1 + ey)))
        horz = all(runs_on(a, b, y - 3, y + 3) for y in (y0 - 2, y1 + 1)
                   for a, b in ((x0 - ex, x0 - 3), (x1 + 3, x1 + ex)))
        return vert and horz

    cands, loose = [], []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if not (5 * SCALE <= min(w, h) and max(w, h) <= 60 * SCALE):
            continue                                   # not desk-sized
        fill = areas[i] / (w * h)
        if fill < 0.55:
            continue                                   # not a box
        if grid_cell(sl):
            continue                                   # building grid, not furniture
        r = pymupdf.Rect(to_pt(sl[1].start, sl[0].start), to_pt(sl[1].stop, sl[0].stop))
        mid = pymupdf.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
        if frame.contains(mid) and not any(e.contains(mid) for e in exclude):
            # clean boxes decide the seat size; boxes crossed by another line (a door
            # swing...) are only taken later if they have that size and a chair
            (cands if fill >= 0.85 else loose).append(r)
    if not cands:
        return []
    # group by size (8% tolerance), whichever way round the box is turned
    dims = lambda r: (max(r.width, r.height), min(r.width, r.height))
    groups = []                                     # [(long, short), [rects]]
    for r in sorted(cands, key=lambda r: -r.width * r.height):
        L, S = dims(r)
        for g in groups:
            if abs(L - g[0][0]) < 0.08 * g[0][0] and abs(S - g[0][1]) < 0.08 * g[0][1]:
                g[1].append(r); break
        else:
            groups.append([(L, S), [r]])
    # seats: repeated box sizes with something (chairs) drawn next to most boxes;
    # among the most numerous of those, the largest (a desk rather than its chairs).
    # Building grid squares have nothing next to them, or are too few.
    ok = [g for g in groups if len(g[1]) >= MIN_DESKS
          and sum(1 for v in chair_ink(img, clip, g[1]) if v >= 0.04) >= 0.6 * len(g[1])]
    if not ok:
        return []
    most = max(len(g[1]) for g in ok)
    ok = [g for g in ok if len(g[1]) >= 0.4 * most]
    (L, S), seats = max(ok, key=lambda g: g[0][0] * g[0][1])
    # boxes crossed by another line (a door swing, an enclosure edge...) come out as a
    # rough box or slightly shallower: take them if they have a chair next to them
    pool = [r for r in loose + cands if r not in seats]
    same = [r for r in pool if abs(dims(r)[0] - L) < 0.08 * L and abs(dims(r)[1] - S) < 0.15 * S]
    for r, ink in zip(same, chair_ink(img, clip, same)):
        mid = pymupdf.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
        if ink >= 0.04 and not any(q.contains(mid) for q in seats):
            seats.append(r)
    return seats


def find_symbols(drawings, frame, exclude, min_count=MIN_DESKS, max_size=60, pad=0.3):
    """Repeated furniture symbols made of many small pieces: group touching pieces
    into clusters, keep the cluster size repeated most often."""
    R = []
    for d in drawings:
        r = d["rect"]
        if max(r.width, r.height) < max_size and frame.contains(r) and max(r.width, r.height) > 0.5:
            R.append(pymupdf.Rect(r.x0 - pad, r.y0 - pad, r.x1 + pad, r.y1 + pad))
    n = len(R)
    if n == 0: return []
    A = np.array([[r.x0, r.y0, r.x1, r.y1] for r in R])
    parent = list(range(n))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]; i = parent[i]
        return i
    order = np.argsort(A[:, 0])
    active = []
    for i in order:                         # sweep along x
        x0 = A[i, 0]
        active = [j for j in active if A[j, 2] >= x0]
        for j in active:
            if A[j, 1] <= A[i, 3] and A[i, 1] <= A[j, 3]:
                ri, rj = find(i), find(j)
                if ri != rj: parent[ri] = rj
        active.append(i)
    groups = collections.defaultdict(list)
    for i in range(n): groups[find(i)].append(i)
    boxes = []
    for g in groups.values():
        if len(g) < 3: continue
        b = A[g]; r = pymupdf.Rect(b[:, 0].min() + pad, b[:, 1].min() + pad, b[:, 2].max() - pad, b[:, 3].max() - pad)
        if 5 <= min(r.width, r.height) and max(r.width, r.height) <= 80:
            mid = pymupdf.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
            if not any(e.contains(mid) for e in exclude): boxes.append(r)
    if not boxes: return []
    key = lambda r: (round(r.width), round(r.height))
    c = collections.Counter(key(r) for r in boxes)
    best, cnt = c.most_common(1)[0]
    if cnt < min_count: return []
    mw, mh = best
    return [r for r in boxes if abs(r.width - mw) <= max(1.5, 0.06 * mw) and abs(r.height - mh) <= max(1.5, 0.06 * mh)]


def fill_grid(drawings, found, frame):
    """Add grid positions (row y x column x of the found symbols) that were missed
    because the symbol touches something else, if they hold a symbol's worth of pieces."""
    if len(found) < 4: return found
    mw = np.median([r.width for r in found]); mh = np.median([r.height for r in found])
    def centers(vals, tol):
        vals = sorted(vals); out = [[vals[0]]]
        for v in vals[1:]:
            (out[-1].append(v) if v - out[-1][-1] <= tol else out.append([v]))
        return [float(np.mean(g)) for g in out]
    cx = [(r.x0 + r.x1) / 2 for r in found]; cy = [(r.y0 + r.y1) / 2 for r in found]
    cols, rows = centers(cx, 0.3 * mw), centers(cy, 0.3 * mh)
    pieces = np.array([[(d["rect"].x0 + d["rect"].x1) / 2, (d["rect"].y0 + d["rect"].y1) / 2]
                       for d in drawings if max(d["rect"].width, d["rect"].height) < max(mw, mh)])
    def count(x, y):
        return int(((abs(pieces[:, 0] - x) < mw / 2) & (abs(pieces[:, 1] - y) < mh / 2)).sum())
    typical = np.median([count((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2) for r in found])
    out = list(found)
    for y in rows:
        for x in cols:
            if any(abs((r.x0 + r.x1) / 2 - x) < 0.5 * mw and abs((r.y0 + r.y1) / 2 - y) < 0.5 * mh for r in out):
                continue
            if frame.contains(pymupdf.Point(x, y)) and count(x, y) >= 0.7 * typical:
                out.append(pymupdf.Rect(x - mw / 2, y - mh / 2, x + mw / 2, y + mh / 2))
    return out


def fill_grid_boxes(img, clip, frame, found):
    """Add boxes missed because another drawing crosses them: at each row x column
    crossing of the found boxes with no box yet, accept a box of the usual size if
    its outline is (mostly) drawn on the rendered plan."""
    if len(found) < 4:
        return found
    g = np.asarray(img.convert("L"))
    dark = g < 160
    mw = float(np.median([r.width for r in found])); mh = float(np.median([r.height for r in found]))
    def centers(vals, tol):
        vals = sorted(vals); out = [[vals[0]]]
        for v in vals[1:]:
            (out[-1].append(v) if v - out[-1][-1] <= tol else out.append([v]))
        return [float(np.mean(gr)) for gr in out]
    cols = centers([(r.x0 + r.x1) / 2 for r in found], 0.3 * mw)
    rows = centers([(r.y0 + r.y1) / 2 for r in found], 0.3 * mh)
    px = lambda x, y: ((x - clip.x0) * SCALE + MARGIN, (y - clip.y0) * SCALE + MARGIN)
    def edge_ok(x0, y0, x1, y1):
        n = 40; hits = 0
        for t in np.linspace(0.1, 0.9, n):
            X, Y = px(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
            X, Y = int(round(X)), int(round(Y))
            win = dark[max(0, Y - 3):Y + 4, max(0, X - 3):X + 4]
            hits += bool(win.any())
        return hits >= 0.85 * n
    # only fill holes: a missing box needs a found box right next to it on both sides,
    # along its column or along its row; repeated so runs of missing boxes fill in
    def step(vals_by_line):
        d = [b - a for v in vals_by_line for a, b in zip(v, v[1:])]
        return float(np.median(d)) if d else 0.0
    out = list(found)
    for _ in range(4):
        cx = lambda r: (r.x0 + r.x1) / 2
        cy = lambda r: (r.y0 + r.y1) / 2
        by_col = [sorted(cy(r) for r in out if abs(cx(r) - x) < 0.5 * mw) for x in cols]
        by_row = [sorted(cx(r) for r in out if abs(cy(r) - y) < 0.5 * mh) for y in rows]
        sy, sx = step(by_col), step(by_row)
        added = []
        for y in rows:
            for x in cols:
                if any(abs(cx(r) - x) < 0.5 * mw and abs(cy(r) - y) < 0.5 * mh for r in out):
                    continue
                def near(px_, py_):
                    m = [r for r in out if abs(cx(r) - px_) < 0.35 * mw and abs(cy(r) - py_) < 0.35 * mh]
                    return m[0] if m else None
                a, b = (near(x, y - sy), near(x, y + sy)) if sy else (None, None)
                c, d = (near(x - sx, y), near(x + sx, y)) if sx else (None, None)
                if a and b:                       # between two boxes of its column
                    gx, gy = (cx(a) + cx(b)) / 2, (cy(a) + cy(b)) / 2
                elif c and d:                     # between two boxes of its row
                    gx, gy = (cx(c) + cx(d)) / 2, (cy(c) + cy(d)) / 2
                else:
                    continue
                hit = None
                for dy in (0, -0.08, 0.08, -0.16, 0.16):           # small search around it
                    for dx in (0, -0.08, 0.08, -0.16, 0.16):
                        r = pymupdf.Rect(gx + dx * mw - mw / 2, gy + dy * mh - mh / 2,
                                         gx + dx * mw + mw / 2, gy + dy * mh + mh / 2)
                        if frame.contains(r) and all(edge_ok(*e) for e in [
                                (r.x0, r.y0, r.x1, r.y0), (r.x0, r.y1, r.x1, r.y1),
                                (r.x0, r.y0, r.x0, r.y1), (r.x1, r.y0, r.x1, r.y1)]):
                            hit = r; break
                    if hit:
                        break
                if hit and not any(abs(cx(hit) - cx(q)) < 0.5 * mw and abs(cy(hit) - cy(q)) < 0.5 * mh
                                   for q in out + added):
                    added.append(hit)
        if not added:
            break
        out += added
    return out


def panel_count(page, seats_kind, seat_size):
    """Count announced in the info panel ("Pupitre fixe : 92", "Table 120 x 60 x 74 : 36").
    The number is the one on the same line, to the right of the label."""
    if seats_kind in ("boxes", "symbols"):
        return None                                     # no matching line in the panel
    if seats_kind == "desks":
        key = re.compile(r"Pupitre fixe", re.I)
    else:
        a, b = (int(v) // 10 for v in seat_size.split("x"))
        key = re.compile(rf"Table\s+{a}\s*x\s*{b}\b", re.I)
    spans = [(sp["text"], pymupdf.Rect(sp["bbox"]))
             for b in page.get_text("dict")["blocks"] for l in b.get("lines", []) for sp in l["spans"]]
    for text, r in spans:
        if key.search(text):
            m = re.search(r":\s*(\d+)\s*$", text)          # number in the same span
            if m:
                return int(m.group(1))
            mid = (r.y0 + r.y1) / 2
            nums = [(r2.x0, int(t2.strip())) for t2, r2 in spans
                    if t2.strip().isdigit() and r2.x0 > r.x1 - 1 and r2.y0 < mid < r2.y1]
            if nums:
                return min(nums)[1]
    return None


# ---------------------------------------------------------------- numbering
def groups(values, tol):
    order = np.argsort(values)
    out = [[order[0]]]
    for a, b in zip(order, order[1:]):
        (out[-1].append(b) if values[b] - values[a] <= tol else out.append([b]))
    return out


OPPOSITE = {"top": "bottom", "bottom": "top", "left": "right", "right": "left"}


def front_from_desk(P, desk):
    v = desk - P.mean(axis=0)
    if abs(v[1]) >= abs(v[0]):
        return "top" if v[1] < 0 else "bottom"
    return "left" if v[0] < 0 else "right"


def plan_image(page):
    """Bounding box of the largest embedded image that is not a full-page background."""
    pg = page.rect
    imgs = [pymupdf.Rect(i["bbox"]) for i in page.get_image_info()]
    imgs = [r for r in imgs if r.width * r.height < 0.9 * pg.width * pg.height
            and r.width * r.height > 0.1 * pg.width * pg.height]
    return max(imgs, key=lambda r: r.width * r.height) if imgs else None


def front_from_pixels(img, clip, seat_rects):
    """Same idea as front_from_chairs, on the rendered image: the chair side of the
    tables has the most ink just outside the table outline."""
    dark = np.asarray(img.convert("L")) < 160
    px = lambda x, y: (int(round((x - clip.x0) * SCALE + MARGIN)), int(round((y - clip.y0) * SCALE + MARGIN)))
    score = dict.fromkeys(OPPOSITE, 0.0)
    for r in seat_rects:
        x0, y0 = px(r.x0, r.y0); x1, y1 = px(r.x1, r.y1)
        b = int(0.6 * min(x1 - x0, y1 - y0)); gap = 4
        bands = {"left": (x0 - gap - b, y0, x0 - gap, y1), "right": (x1 + gap, y0, x1 + gap + b, y1),
                 "top": (x0, y0 - gap - b, x1, y0 - gap), "bottom": (x0, y1 + gap, x1, y1 + gap + b)}
        for side, (a0, b0, a1, b1) in bands.items():
            win = dark[max(0, b0):max(0, b1), max(0, a0):max(0, a1)]
            if win.size:
                score[side] += float(win.mean())
    ranked = sorted(score.items(), key=lambda kv: -kv[1])
    (best, n1), (_, n2) = ranked[0], ranked[1]
    return OPPOSITE[best] if n1 > 1.5 * max(n2, 1e-6) else None


def chair_shapes(img, clip):
    """Chairs drawn as small closed shapes (seat cushions): the most repeated small box
    size on the plan. Returns their centres in PDF points (empty if none stand out)."""
    from scipy import ndimage
    bg = np.asarray(img.convert("L")) >= 160
    lab, n = ndimage.label(bg)
    if n == 0:
        return np.zeros((0, 2))
    areas = ndimage.sum(bg, lab, index=np.arange(1, n + 1))
    small = []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if 3 * SCALE <= max(w, h) <= 12 * SCALE and min(w, h) >= 2 * SCALE and areas[i] / (w * h) >= 0.8:
            small.append(((sl[1].start + sl[1].stop) / 2, (sl[0].start + sl[0].stop) / 2,
                          round(max(w, h) / SCALE), round(min(w, h) / SCALE)))
    if not small:
        return np.zeros((0, 2))
    size, cnt = collections.Counter((a[2], a[3]) for a in small).most_common(1)[0]
    if cnt < MIN_DESKS:
        return np.zeros((0, 2))
    pts = [(a[0], a[1]) for a in small if abs(a[2] - size[0]) <= 1 and abs(a[3] - size[1]) <= 1]
    return np.array([((x - MARGIN) / SCALE + clip.x0, (y - MARGIN) / SCALE + clip.y0) for x, y in pts])


def has_chair(rects, chairs):
    """For each rect: is a chair shape right next to it (within ~half its depth)?"""
    out = []
    for r in rects:
        d = 0.6 * min(r.width, r.height)
        if len(chairs) == 0:
            out.append(False); continue
        near = (chairs[:, 0] > r.x0 - d) & (chairs[:, 0] < r.x1 + d) & \
               (chairs[:, 1] > r.y0 - d) & (chairs[:, 1] < r.y1 + d) & \
               ~((chairs[:, 0] > r.x0) & (chairs[:, 0] < r.x1) & (chairs[:, 1] > r.y0) & (chairs[:, 1] < r.y1))
        out.append(bool(near.any()))
    return out


def chair_sides_from_shapes(rects, chairs):
    """For each rect, the side of the nearest chair shape right next to it, or None."""
    out = []
    for r in rects:
        d = 0.6 * min(r.width, r.height)
        cx, cy = (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2
        best, side = None, None
        for x, y in chairs:
            if not (r.x0 - d < x < r.x1 + d and r.y0 - d < y < r.y1 + d):
                continue
            if r.x0 < x < r.x1 and r.y0 < y < r.y1:
                continue                                    # inside the table
            gap = max(r.x0 - x, x - r.x1, r.y0 - y, y - r.y1)
            if best is None or gap < best:
                best = gap
                if y <= r.y0: side = "top"
                elif y >= r.y1: side = "bottom"
                elif x <= r.x0: side = "left"
                else: side = "right"
        out.append(side)
    return out


def chair_ink(img, clip, rects):
    """For each box, the most ink found in a band just outside one of its sides."""
    dark = np.asarray(img.convert("L")) < 160
    px = lambda x, y: (int(round((x - clip.x0) * SCALE + MARGIN)), int(round((y - clip.y0) * SCALE + MARGIN)))
    out = []
    for r in rects:
        x0, y0 = px(r.x0, r.y0); x1, y1 = px(r.x1, r.y1)
        b = int(0.6 * min(x1 - x0, y1 - y0)); gap = 4
        best = 0.0
        for a0, b0, a1, b1 in ((x0 - gap - b, y0, x0 - gap, y1), (x1 + gap, y0, x1 + gap + b, y1),
                               (x0, y0 - gap - b, x1, y0 - gap), (x0, y1 + gap, x1, y1 + gap + b)):
            win = dark[max(0, b0):max(0, b1), max(0, a0):max(0, a1)]
            if win.size:
                best = max(best, float(win.mean()))
        out.append(best)
    return out


_CHAIRS = {}


def chair_sides_best(img, clip, seat_rects):
    """For each seat, the side its chair is on, or None when unclear. Uses the chair
    shapes when the plan draws chairs as small closed shapes; otherwise the side with
    the most ink just outside the outline. (Used to spot the teacher's desk.)"""
    key = id(img)
    if key not in _CHAIRS:
        _CHAIRS[key] = chair_shapes(img, clip)
    chairs = _CHAIRS[key]
    if len(chairs) >= MIN_DESKS:
        sides = chair_sides_from_shapes(seat_rects, chairs)
        if sum(1 for x in sides if x) >= 0.6 * len(seat_rects):
            return sides
    return chair_sides(img, clip, seat_rects)


def chair_sides(img, clip, seat_rects):
    """For each seat, the side its chair(s) are on (most ink just outside the outline
    on the rendered image), or None when unclear."""
    dark = np.asarray(img.convert("L")) < 160
    px = lambda x, y: (int(round((x - clip.x0) * SCALE + MARGIN)), int(round((y - clip.y0) * SCALE + MARGIN)))
    out = []
    for r in seat_rects:
        x0, y0 = px(r.x0, r.y0); x1, y1 = px(r.x1, r.y1)
        b = int(0.6 * min(x1 - x0, y1 - y0)); gap = 4
        bands = {"left": (x0 - gap - b, y0, x0 - gap, y1), "right": (x1 + gap, y0, x1 + gap + b, y1),
                 "top": (x0, y0 - gap - b, x1, y0 - gap), "bottom": (x0, y1 + gap, x1, y1 + gap + b)}
        score = {}
        for side, (a0, b0, a1, b1) in bands.items():
            win = dark[max(0, b0):max(0, b1), max(0, a0):max(0, a1)]
            score[side] = float(win.mean()) if win.size else 0.0
        ranked = sorted(score.items(), key=lambda kv: -kv[1])
        out.append(ranked[0][0] if ranked[0][1] > 1.5 * max(ranked[1][1], 1e-6) else None)
    return out


def front_from_chairs(drawings, seat_rects):
    """Students sit on the chair side of their table and face the other way, so the
    front is opposite the side where most chair drawings are. None if unclear."""
    small = [d["rect"] for d in drawings]
    centers = np.array([[(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, r.width, r.height] for r in small])
    score = dict.fromkeys(OPPOSITE, 0)
    for r in seat_rects:
        b = 0.6 * min(r.width, r.height)
        bands = {"left": (r.x0 - b, r.y0, r.x0, r.y1), "right": (r.x1, r.y0, r.x1 + b, r.y1),
                 "top": (r.x0, r.y0 - b, r.x1, r.y0), "bottom": (r.x0, r.y1, r.x1, r.y1 + b)}
        ok = (centers[:, 2] < max(r.width, r.height)) & (centers[:, 3] < max(r.width, r.height))
        for side, (x0, y0, x1, y1) in bands.items():
            inside = ok & (centers[:, 0] > x0) & (centers[:, 0] < x1) & \
                     (centers[:, 1] > y0) & (centers[:, 1] < y1)
            score[side] += int(inside.sum())
    ranked = sorted(score.items(), key=lambda kv: -kv[1])
    (best, n1), (_, n2) = ranked[0], ranked[1]
    if n1 >= 2 * len(seat_rects) and n1 >= 2 * max(n2, 1):
        return OPPOSITE[best]
    return None


def keep_every_other_row(P, front, tol):
    """Rows are parallel to the front; keep the 1st, 3rd, 5th... from the front."""
    k = 1 if front in ("top", "bottom") else 0
    rows = groups(P[:, k], tol)
    if front in ("bottom", "right"):
        rows = rows[::-1]
    keep = sorted(j for i, g in enumerate(rows) if i % 2 == 0 for j in g)
    return keep


def number_around(P, corner="top-left", anticlockwise=False):
    """Around the room's centre, starting at a corner of the seating area: seat 1 is
    the first seat met when sweeping from that corner in the chosen direction
    (clockwise from top-left = left end of the top row, then along the top...)."""
    c = P.mean(axis=0)
    ang = np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0])      # image y points down
    lo, hi = P.min(axis=0), P.max(axis=0)
    cx = lo[0] if "left" in corner else hi[0]
    cy = lo[1] if "top" in corner else hi[1]
    start = np.arctan2(cy - c[1], cx - c[0])
    sweep = (start - ang) if anticlockwise else (ang - start)
    return list(np.argsort(sweep % (2 * np.pi)))


def number_seats(P, start, desc, tol):
    """Snake order. start = side of the first row/column."""
    P = P.copy()
    k = 1 if start in ("top", "bottom") else 0     # coordinate that separates the lines
    lines = groups(P[:, k], tol)
    if start in ("bottom", "right"):
        lines = lines[::-1]
    order = []
    for i, g in enumerate(lines):
        P[g, k] = P[g, k].mean()                     # one shared row/column value
        g = sorted(g, key=lambda j: P[j, 1 - k], reverse=desc)
        order += g if i % 2 == 0 else g[::-1]
    axis = "rows" if k == 1 else "columns"
    return order, axis, P


# ---------------------------------------------------------------- outputs
def render(page, clip):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(SCALE, SCALE), clip=clip, alpha=False)
    img = Image.frombytes("RGB", (pix.w, pix.h), pix.samples)
    out = Image.new("RGB", (pix.w + 2 * MARGIN, pix.h + 2 * MARGIN), "white")
    out.paste(img, (MARGIN, MARGIN))
    return out


def draw_numbers(img, points, desk, path):
    from PIL import ImageDraw, ImageFont
    im = img.copy()
    dr = ImageDraw.Draw(im)
    if len(points) > 1:                              # label size follows seat spacing
        Q = np.array([[p["x"], p["y"]] for p in points])
        d = np.linalg.norm(Q[:, None] - Q[None], axis=2); np.fill_diagonal(d, 1e9)
        fs = float(np.clip(np.median(d.min(1)) / 70, 0.5, 1.0))
    else:
        fs = 1.0
    font = ImageFont.load_default(size=int(34 * fs))
    r = max(3, int(6 * fs))
    for p in points:
        x, y, t = p["x"], p["y"], str(p["label"])
        dr.ellipse((x - r, y - r, x + r, y + r), fill=(220, 0, 0))
        dr.text((x, y - r - 2), t, font=font, anchor="mb", fill=(200, 0, 0),
                stroke_width=max(2, int(4 * fs)), stroke_fill="white")
    if desk:
        x, y, s = desk["x"], desk["y"], 20
        dr.line((x - s, y - s, x + s, y + s), fill=(0, 0, 200), width=4)
        dr.line((x - s, y + s, x + s, y - s), fill=(0, 0, 200), width=4)
    im.save(path, quality=90)


def match_images(old_img, new_img):
    """Similarity transform (scale, rotation, shift) from the old plan image to the new
    one, found by matching features. Returns (matrix, matched points) or (None, n)."""
    import cv2
    a = np.asarray(old_img.convert("L")); b = np.asarray(new_img.convert("L"))
    sift = cv2.SIFT_create(nfeatures=30000)
    ka, da = sift.detectAndCompute(a, None); kb, db = sift.detectAndCompute(b, None)
    if da is None or db is None:
        return None, 0
    pairs = cv2.BFMatcher().knnMatch(da, db, k=2)
    good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < 0.75 * n.distance]
    if len(good) < 10:
        return None, len(good)
    pa = np.float32([ka[g.queryIdx].pt for g in good]); pb = np.float32([kb[g.trainIdx].pt for g in good])
    M, inl = cv2.estimateAffinePartial2D(pa, pb, method=cv2.RANSAC, ransacReprojThreshold=3,
                                         maxIters=10000, confidence=0.999)
    if M is None or inl is None:
        return None, 0
    n = int(inl.sum())
    scale = float(np.hypot(*M[:, 0]))
    # reject degenerate or implausible matches (different plan, repeated patterns)
    if not (0.25 <= scale <= 5) or n < 0.08 * len(good):
        return None, n
    return M, n


def reuse_points(pdf, room, old_img, img, paths):
    """--reuse: keep an existing room's points (order, count, labels, settings) and move
    them onto the new plan image."""
    M, n = match_images(old_img, img)
    if M is None or n < 30:
        print(f"{pdf.name}: --reuse: the old and new plans don't match well enough "
              f"({n} consistent matching points), room left unchanged")
        return
    scale = float(np.hypot(*M[:, 0])); rot = float(np.degrees(np.arctan2(M[1, 0], M[0, 0])))
    move = lambda x, y: (M[0, 0] * x + M[0, 1] * y + M[0, 2], M[1, 0] * x + M[1, 1] * y + M[1, 2])
    r05 = lambda v: round(float(v) * 2) / 2
    W, H = img.size
    for p in room["points"]:
        x, y = move(p["x"], p["y"]); p["x"], p["y"] = r05(x), r05(y)
    det = room.get("detection") or {}
    if det.get("teacherDesk"):
        x, y = move(det["teacherDesk"]["x"], det["teacherDesk"]["y"])
        det["teacherDesk"] = {"x": r05(x), "y": r05(y)}
    if det.get("model"):
        det["model"] = {k: round(v * scale) for k, v in det["model"].items()}
    room["image"] = {"file": paths["image"].name, "width": W, "height": H}
    room["updatedAt"] = datetime.datetime.now(datetime.timezone.utc) \
        .isoformat(timespec="milliseconds").replace("+00:00", "Z")
    outside = sum(1 for p in room["points"] if not (0 <= p["x"] < W and 0 <= p["y"] < H))
    if outside:
        print(f"{pdf.name}: --reuse: {outside} points would fall outside the new plan, room left unchanged")
        return
    img.save(paths["image"], lossless=True)
    paths["room"].write_text(json.dumps(room, indent=2, ensure_ascii=False))
    pts = sorted(room["points"], key=lambda p: p["label"])
    rr = lambda v: int(math.floor(v + 0.5))
    paths["csv"].write_text("x,y,label\n" + "".join(f"{rr(p['x'])},{rr(p['y'])},{p['label']}\n" for p in pts))
    draw_numbers(img, pts, det.get("teacherDesk"), paths["numbered"])
    print(f"{pdf.name}: {len(pts)} existing points moved onto the new plan "
          f"({n} matching points, scale {scale:.3f}, rotation {rot:+.1f}deg), image {W}x{H}")


def new_room(room_id):
    """Empty room in the usual format (used when --from creates a room)."""
    return {"version": 1, "id": room_id, "image": {}, "status": "todo", "note": "",
            "seatModel": {"kind": "table", "stride": 1}, "points": [],
            "numbering": {"mode": "snake", "start": "top", "axis": "rows", "direction": "asc",
                          "rows": "straight", "center": None},
            "zones": [], "updatedAt": ""}


def load_source(path, data):
    """--from: points + the plan image they were placed on.
    - a seat-map PDF exported by the app: plan image + numbered circles
    - a room JSON: its points + its image (in data/images/ or next to the JSON)
    Returns (PIL image, [{"label", "x", "y"}], room dict or None)."""
    path = Path(path)
    if path.suffix.lower() == ".json":
        room = json.loads(path.read_text())
        name = room.get("image", {}).get("file", "")
        for cand in (data / SUBDIRS["image"] / name, path.parent / name):
            if name and cand.is_file():
                img = Image.open(cand).convert("RGB")
                break
        else:
            raise SystemExit(f"--from {path.name}: its image {name!r} was not found")
        pts = [{"label": p["label"], "x": p["x"], "y": p["y"]} for p in room.get("points", [])]
        return img, pts, room
    doc = pymupdf.open(path); page = doc[0]
    infos = page.get_image_info(xrefs=True)
    if not infos:
        raise SystemExit(f"--from {path.name}: no plan image in this PDF")
    info = max(infos, key=lambda i: (i["bbox"][2] - i["bbox"][0]) * (i["bbox"][3] - i["bbox"][1]))
    pix = pymupdf.Pixmap(doc, info["xref"])
    if pix.alpha:
        pix = pymupdf.Pixmap(pix, 0)                     # drop transparency
    if pix.n != 3:
        pix = pymupdf.Pixmap(pymupdf.csRGB, pix)         # grey/CMYK -> RGB
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    box = pymupdf.Rect(info["bbox"])
    to_img = lambda x, y: ((x - box.x0) * img.width / box.width, (y - box.y0) * img.height / box.height)
    circles = [d["rect"] for d in page.get_drawings() if d["rect"].width > 2
               and abs(d["rect"].width - d["rect"].height) < 0.5]
    pts = []
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            for sp in l["spans"]:
                t = sp["text"].strip()
                if not t.isdigit():
                    continue
                r = pymupdf.Rect(sp["bbox"]); mid = pymupdf.Point((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
                ring = [c for c in circles if c.contains(mid)]
                c = min(ring, key=lambda c: c.width) if ring else r
                x, y = to_img((c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2)
                pts.append({"label": int(t), "x": x, "y": y})
    if not pts:
        raise SystemExit(f"--from {path.name}: no numbered seats found")
    return img, pts, None


def convert(pdf, opt, data):
    pdf = Path(pdf)
    room_id = pdf.stem
    dirs = {k: data / v for k, v in SUBDIRS.items()}
    paths = {"image": dirs["image"] / f"{room_id}.webp",
             "room": dirs["room"] / f"{room_id}.room.json",
             "csv": dirs["csv"] / f"{room_id}.csv",
             "numbered": dirs["numbered"] / f"{room_id}_numbered.jpg"}
    existing = None
    if opt.source:
        src_img, src_pts, src_room = load_source(opt.source, data)
        if paths["room"].exists():                       # keep that room's settings
            existing = json.loads(paths["room"].read_text())
        elif src_room is not None:
            existing = dict(src_room, id=room_id)
        else:
            existing = new_room(room_id)
        existing["points"] = [{"id": f"p{p['label']}", "x": p["x"], "y": p["y"],
                               "label": p["label"], "source": "auto"}
                              for p in sorted(src_pts, key=lambda p: p["label"])]
        old_img = src_img
    elif paths["room"].exists():
        if opt.reuse:
            existing = json.loads(paths["room"].read_text())
            old_img_path = dirs["image"] / existing.get("image", {}).get("file", "")
            if not existing.get("points") or not old_img_path.is_file():
                print(f"{pdf.name}: --reuse needs points and the old image "
                      f"({old_img_path.name}) in the data folder, skipped")
                return
            old_img = Image.open(old_img_path).convert("RGB")   # read before it may be overwritten
        elif not opt.force:
            print(f"{pdf.name}: rooms/{paths['room'].name} already exists, skipped "
                  f"(use --reuse to move its points onto the new plan, --force to detect again)")
            return
    for d in dirs.values():
        d.mkdir(exist_ok=True)

    page = pymupdf.open(pdf)[0]
    if page.rotation:
        # rotated page: bake the rotation into the content so the drawing, the text and
        # the rendered image all use the orientation you see
        page.remove_rotation()
    drawings = page.get_drawings()
    shapes = shapes_of(drawings)
    raster = False
    if len(shapes) < 5:
        # scanned / picture plan: the plan is the largest embedded image that is not
        # a full-page background; it becomes the frame (no vector drawing to read)
        frame = plan_image(page)
        if frame is None:
            print(f"{pdf.name}: no drawing and no plan image found, skipped")
            return
        clip, raster, drawings, shapes = frame, True, [], []
    else:
        frame, clip = find_crop(page, shapes, drawings)
    img = render(page, clip)
    if existing is not None:
        reuse_points(pdf, existing, old_img, img, paths)
        return
    img.save(paths["image"], lossless=True)
    with Image.open(paths["image"]) as saved:
        W, H = saved.size
    sx, sy = W / img.width, H / img.height               # 1.0 unless the WebP changed size
    to_px = lambda x, y: (((x - clip.x0) * SCALE + MARGIN) * sx, ((y - clip.y0) * SCALE + MARGIN) * sy)

    # ---- seats: labelled tables or fixed desks
    tables = find_tables(page, shapes, frame)
    seat_size, seats, others = None, [], tables
    dropped = []                    # tables dropped for having no student chair
    if tables:
        seat_size, n_tab = collections.Counter(t["size"] for t in tables).most_common(1)[0]
    else:
        n_tab = 0
    desks, dw, dd = find_desks(drawings, frame, [t["rect"] for t in tables])
    # fixed desks only in rooms with (almost) no labelled tables, i.e. lecture halls;
    # elsewhere the repeated shapes are just chairs
    if n_tab < MIN_DESKS and len(desks) >= MIN_DESKS:
        # real desks have a chair (seat) clearly on one side; repeated wall hatching does not
        sides = chair_sides(img, clip, desks)
        if sum(1 for x in sides if x) < 0.5 * len(desks):
            desks = []
    if n_tab < MIN_DESKS and len(desks) >= MIN_DESKS:
        # boxes may describe the room better (e.g. wall hatching looks like desk rows)
        boxes_alt = fill_grid_boxes(img, clip, frame, find_boxes(img, clip, frame, [t["rect"] for t in tables]))
        if len(boxes_alt) > len(desks):
            desks = []
    if n_tab < MIN_DESKS and len(desks) >= MIN_DESKS:
        kind = "desks"
        seats = [{"cx": (r.x0 + r.x1) / 2, "cy": (r.y0 + r.y1) / 2, "long": dw, "short": dd,
                  "rect": r} for r in desks]
        others = tables
    elif n_tab >= MIN_DESKS:
        kind = "tables"
        seats = [t for t in tables if t["size"] == seat_size]
        others = [t for t in tables if t["size"] != seat_size]
    else:
        # last resort: desks drawn as plain boxes, found on the rendered image
        boxes = find_boxes(img, clip, frame, [t["rect"] for t in tables])
        boxes = fill_grid_boxes(img, clip, frame, boxes)
        # a table with no chair next to it (equipment table, spare table) is not a seat
        chairs = chair_shapes(img, clip)
        flags = has_chair(boxes, chairs)
        if len(chairs) and sum(flags) >= 0.8 * len(boxes):
            dropped = [r for r, f in zip(boxes, flags) if not f]
            boxes = [r for r, f in zip(boxes, flags) if f]      # chairs drawn as shapes
        else:
            inks = chair_ink(img, clip, boxes)                   # otherwise: ink next to it
            typical = float(np.median(inks)) if inks else 0.0
            boxes = [r for r, ink in zip(boxes, inks) if ink >= max(0.04, 0.5 * typical)]
        if len(boxes) >= MIN_DESKS:
            kind = "boxes"
            seats = [{"cx": (r.x0 + r.x1) / 2, "cy": (r.y0 + r.y1) / 2,
                      "long": max(r.width, r.height), "short": min(r.width, r.height), "rect": r}
                     for r in boxes]
            others = tables
        else:
            # seat symbols drawn from many small pieces (e.g. fixed armchair pairs)
            syms = fill_grid(drawings, find_symbols(drawings, frame, [t["rect"] for t in tables]), frame)
            if len(syms) >= MIN_DESKS:
                kind = "symbols"
                seats = [{"cx": (r.x0 + r.x1) / 2, "cy": (r.y0 + r.y1) / 2,
                          "long": max(r.width, r.height), "short": min(r.width, r.height), "rect": r}
                         for r in syms]
                others = tables
            elif n_tab:
                kind = "tables"
                seats = [t for t in tables if t["size"] == seat_size]
                others = [t for t in tables if t["size"] != seat_size]
            else:
                print(f"{pdf.name}: image written, but no tables or desks found: no JSON/CSV")
                return

    # chairs on the image: most seats have their chair on one side (students face
    # the other way = the front); a seat or two with the chair on the opposite side
    # is the teacher's desk, not a seat
    labelled_desk = bool(others)               # teacher's desk known from a size label
    front_px = None
    if kind in ("tables", "boxes", "desks"):
        sides = chair_sides_best(img, clip, [t["rect"] for t in seats])
        known = [x for x in sides if x]
        if len(known) >= 3:
            side, n = collections.Counter(known).most_common(1)[0]
            if n >= 0.6 * len(seats):
                front_px = OPPOSITE[side]
                facing = [i for i, x in enumerate(sides) if x == OPPOSITE[side]]
                if 0 < len(facing) <= 2 and not [t for t in others if t.get("size") != seat_size]:
                    others = [seats[i] for i in facing]
                    seats = [t for i, t in enumerate(seats) if i not in facing]
                elif not facing and dropped and not others:
                    # the teacher's chair may be drawn differently from the students'
                    # (so its table was dropped as chairless): a dropped table with a
                    # chair on the opposite side is the teacher's desk
                    dsides = chair_sides(img, clip, dropped)
                    tdesk = [r for r, x in zip(dropped, dsides) if x == OPPOSITE[side]]
                    if 0 < len(tdesk) <= 2:
                        others = [{"cx": (r.x0 + r.x1) / 2, "cy": (r.y0 + r.y1) / 2, "rect": r,
                                   "long": max(r.width, r.height), "short": min(r.width, r.height)}
                                  for r in tdesk]

    P = np.array([to_px(t["cx"], t["cy"]) for t in seats])
    desk = None
    if others:
        O = np.array([to_px(t["cx"], t["cy"]) for t in others])
        desk = O[np.argmin(np.linalg.norm(O - P.mean(axis=0), axis=1))]

    expected = panel_count(page, kind, seat_size)
    depth_px = float(np.median([t["short"] for t in seats])) * SCALE * sy
    tol = 0.8 * depth_px if kind == "desks" else GROUP_TOL * depth_px
    # front of the room: --front, else the chairs, else the teacher's desk, else top
    if opt.front:
        front, front_src = opt.front, "--front"
    else:
        front, front_src = None, "chairs"
        if not raster and kind in ("tables", "boxes"):
            front = front_from_chairs(drawings, [t["rect"] for t in seats])
        # lecture-hall desks: their seats are part of the desk rows, which confuses the
        # chair check, so a labelled teacher's desk comes first there
        if front is None and kind == "desks" and desk is not None and labelled_desk:
            front, front_src = front_from_desk(P, desk), "teacher desk"
        if front is None:
            front = front_px
        if front is None and desk is not None:
            front, front_src = front_from_desk(P, desk), "teacher desk"
        if front is None:
            front, front_src = "top", "default"
    found = len(P)
    # seats facing the middle from three or four sides (tables along the walls):
    # number around the room instead of row by row
    around = opt.around
    if not around and not opt.start and not opt.front and kind in ("tables", "boxes", "desks"):
        sides = [x for x in chair_sides(img, clip, [t["rect"] for t in seats]) if x]
        if sides:
            share = collections.Counter(sides)
            around = (sum(1 for v in share.values() if v >= 0.15 * len(sides)) >= 3
                      and max(share.values()) < 0.5 * len(sides))
    if opt.every_other_row and around:
        print(f"  note: --every-other-row ignored for a room numbered around its walls")
    elif opt.every_other_row:
        P = P[keep_every_other_row(P, front, tol)]
    start = opt.start or front
    if around:
        order, axis = number_around(P, opt.start_corner, opt.anticlockwise), "around"
        front_src += ", seats along the walls"
    else:
        order, axis, P = number_seats(P, start, opt.desc, tol)

    r05 = lambda v: round(float(v) * 2) / 2
    points = [{"id": f"p{n}", "x": r05(P[k, 0]), "y": r05(P[k, 1]), "label": n, "source": "auto"}
              for n, k in enumerate(order, 1)]
    desk_xy = {"x": r05(desk[0]), "y": r05(desk[1])} if desk is not None else None

    room = {
        "version": 1, "id": room_id,
        "image": {"file": f"{room_id}.webp", "width": W, "height": H},
        "status": "todo", "note": "",
        "seatModel": {"kind": "table", "stride": 1},
        "points": points,
        "numbering": {"mode": "snake", "start": start, "axis": "rows" if axis == "around" else axis,
                      "direction": "desc" if opt.desc else "asc",
                      "rows": "straight", "center": None},
        "zones": [],
        "detection": {
            "tool": "pdf2room",
            "model": {"long": round(float(np.median([t["long"] for t in seats])) * SCALE),
                      "short": round(depth_px)},
            "teacherDesk": desk_xy,
            "options": {"seats": kind, "everyOtherRow": bool(opt.every_other_row)},
        },
        "updatedAt": datetime.datetime.now(datetime.timezone.utc)
                     .isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    }
    paths["room"].write_text(json.dumps(room, indent=2, ensure_ascii=False))
    rr = lambda v: int(math.floor(v + 0.5))
    paths["csv"].write_text("x,y,label\n" + "".join(
        f"{rr(p['x'])},{rr(p['y'])},{p['label']}\n" for p in points))
    draw_numbers(img.resize((W, H)) if (W, H) != img.size else img, points, desk_xy, paths["numbered"])

    what = {"desks": f"{found} fixed desks", "boxes": f"{found} desks (unlabelled boxes)",
            "symbols": f"{found} seat symbols",
            "tables": f"{found} tables ({seat_size})"}[kind]
    check = ""
    if expected is not None:
        check = " (matches the PDF)" if expected == found else f"  WARNING: the PDF lists {expected}"
    kept = f", {len(points)} kept (every other row)" if opt.every_other_row else ""
    outside = sum(1 for p in points if not (0 <= p["x"] < W and 0 <= p["y"] < H))
    print(f"{pdf.name}: {what}{check}{kept}, teacher desk {'found' if desk_xy else 'not found'}, "
          f"front {front} ({front_src}), numbered "
          + (f"around the room, {'anticlockwise' if opt.anticlockwise else 'clockwise'} from "
             f"{opt.start_corner.replace('-', ' ')}" if axis == "around" else f"{axis} from {start}")
          + f", image {W}x{H}"
          + (f"  WARNING: {outside} points outside the image" if outside else ""))


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdfs", nargs="+")
    ap.add_argument("--data", metavar="DIR")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--reuse", action="store_true")
    ap.add_argument("--from", dest="source", metavar="FILE")
    ap.add_argument("--front", choices=["top", "bottom", "left", "right"])
    ap.add_argument("--start", choices=["top", "bottom", "left", "right"])
    ap.add_argument("--desc", action="store_true")
    ap.add_argument("--every-other-row", action="store_true")
    ap.add_argument("--around", action="store_true")
    ap.add_argument("--anticlockwise", action="store_true")
    ap.add_argument("--start-corner", default="top-left",
                    choices=["top-left", "top-right", "bottom-left", "bottom-right"])
    opt = ap.parse_intermixed_args()
    if opt.source and len(opt.pdfs) != 1:
        ap.error("--from works with exactly one plan PDF")
    data = find_data_dir(opt.data)
    print(f"data folder: {data}")
    for f in opt.pdfs:
        try:
            convert(f, opt, data)
        except Exception:                            # keep going on a batch
            import traceback
            print(f"{Path(f).name}: ERROR")
            traceback.print_exc()