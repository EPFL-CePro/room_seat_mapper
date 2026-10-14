// Visionneuse canvas : image + surcouche vectorielle (contour, points, numéros, sélection, poignées).
// Zoom molette / pincement centré sur le curseur, déplacement par glisser (outil Main, Espace, bouton du milieu),
// double-clic = ajuster. Les pastilles gardent une taille constante à l'écran. Les outils d'édition se branchent
// par `interceptor` : s'il capture le clic, la visionneuse ne déplace pas la vue.
import type { Rect } from "../geometry/hit";
import type { Room } from "../model/room";
import { fitView, imageToScreen, panBy, scaleLimits, screenToImage, zoomAt, type View } from "../geometry/view";

export const MARKER_RADIUS = 11; // px CSS
const PICK_COLOR = "#1f9d55";
const KEY_PAN = 60;

export interface PointerInfo {
  sx: number;
  sy: number;
  x: number; // coordonnées image
  y: number;
  shiftKey: boolean;
  altKey: boolean;
  button: number;
  detail: number;
}

export interface Interceptor {
  /** true = le clic est pris en charge (la vue ne bouge pas). */
  down(p: PointerInfo): boolean;
  move(p: PointerInfo): void;
  up(p: PointerInfo): void;
  /** Un second doigt arrive : abandonner le geste en cours. */
  cancel(): void;
}

export class Viewer {
  showLabels = true;
  showArea = true;
  showVertices = false;
  selected: ReadonlySet<string> = new Set();
  marquee: Rect | null = null;
  /** Flèche de la ligne de départ en cours de tracé (pixels écran). */
  guide: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Places d'un banc en cours de tracé (coordonnées image). */
  guideDots: readonly (readonly [number, number])[] = [];
  /** Centre des rangées courbes (coordonnées image). */
  centerMarker: readonly [number, number] | null = null;
  /** Mode « cliquer dans l'ordre » : numéros provisoires des places déjà cliquées (les autres sont estompées). */
  labelOverride: ReadonlyMap<string, number> | null = null;
  /** Places à créer (mode « cliquer dans l'ordre »), en coordonnées image. */
  extraPoints: readonly { x: number; y: number; label: number }[] = [];
  interceptor: Interceptor | null = null;
  forcePan = false; // outil Main
  private ctx: CanvasRenderingContext2D;
  private bitmap: ImageBitmap | null = null;
  private room: Room | null = null;
  private view: View | null = null;
  private fitted = true;
  private dirty = false;
  private spaceDown = false;
  private captured: number | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private css = { w: 1, h: 1, dpr: 1 };
  private theme = { point: "#d62828", text: "#ffffff", area: "#2d6cdf", bg: "#e9e9ee", hint: "#666", select: "#f2b01e" };

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponible");
    this.ctx = ctx;
    canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    for (const t of ["pointerup", "pointercancel"] as const) canvas.addEventListener(t, (e) => this.onUp(e));
    canvas.addEventListener("dblclick", (e) => {
      if (!this.interceptor) this.fit();
      else e.preventDefault();
    });
    canvas.addEventListener("contextmenu", (e) => {
      if (this.interceptor) e.preventDefault();
    });
    canvas.addEventListener("keydown", (e) => this.onKey(e));
    canvas.addEventListener("keyup", (e) => {
      if (e.key === " ") this.spaceDown = false;
    });
    canvas.addEventListener("blur", () => (this.spaceDown = false));
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  /** Remplace l'image et la salle affichées (null = vue vide) et ajuste la vue. */
  setContent(bitmap: ImageBitmap | null, room: Room | null): void {
    this.bitmap?.close();
    this.bitmap = bitmap;
    this.room = room;
    this.fit();
  }

  /** Redessine avec une salle modifiée, sans toucher à la vue. */
  setRoom(room: Room | null): void {
    this.room = room;
    this.invalidate();
  }

  get currentView(): View | null {
    return this.view;
  }
  get scale(): number | null {
    return this.view?.scale ?? null;
  }

  fit(): void {
    this.fitted = true;
    this.view = this.bitmap ? fitView(this.bitmap.width, this.bitmap.height, this.css.w, this.css.h) : null;
    this.invalidate();
  }

  zoomBy(factor: number, sx = this.css.w / 2, sy = this.css.h / 2): void {
    if (!this.view || !this.bitmap) return;
    this.fitted = false;
    this.view = zoomAt(this.view, sx, sy, factor, this.limits(this.bitmap));
    this.invalidate();
  }

  invalidate(): void {
    if (this.dirty) return;
    this.dirty = true;
    requestAnimationFrame(() => {
      this.dirty = false;
      this.draw();
    });
  }

  private limits(b: ImageBitmap) {
    return scaleLimits(b.width, b.height, this.css.w, this.css.h);
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.css = { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr };
    this.canvas.width = Math.round(this.css.w * dpr);
    this.canvas.height = Math.round(this.css.h * dpr);
    const cs = getComputedStyle(this.canvas);
    const v = (n: string, d: string) => cs.getPropertyValue(n).trim() || d;
    this.theme = { point: v("--point", "#d62828"), text: v("--point-text", "#fff"), area: v("--area", "#2d6cdf"),
      bg: v("--canvas-bg", "#e9e9ee"), hint: v("--muted", "#666"), select: v("--select", "#f2b01e") };
    if (this.fitted) this.fit();
    else this.invalidate();
  }

  private pos(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private info(e: PointerEvent, sx: number, sy: number): PointerInfo {
    const [x, y] = this.view ? screenToImage(this.view, sx, sy) : [0, 0];
    return { sx, sy, x, y, shiftKey: e.shiftKey, altKey: e.altKey, button: e.button, detail: e.detail };
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : 1;
    const p = this.pos(e);
    this.zoomBy(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
  }

  private onDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus({ preventScroll: true });
    const p = this.pos(e);
    if (this.pointers.size >= 1 && this.captured !== null) {
      this.interceptor?.cancel(); // second doigt : on bascule en pincement
      this.captured = null;
    }
    this.pointers.set(e.pointerId, p);
    const wantPan = e.button === 1 || this.spaceDown || this.forcePan;
    if (!wantPan && this.interceptor && this.pointers.size === 1 && this.view && this.interceptor.down(this.info(e, p.x, p.y))) {
      this.captured = e.pointerId;
      return;
    }
    this.canvas.classList.add("grabbing");
  }

  private onMove(e: PointerEvent): void {
    const prev = this.pointers.get(e.pointerId);
    if (!prev || !this.view || !this.bitmap) return;
    const cur = this.pos(e);
    if (this.captured === e.pointerId) {
      this.pointers.set(e.pointerId, cur);
      this.interceptor?.move(this.info(e, cur.x, cur.y));
      return;
    }
    this.fitted = false;
    if (this.pointers.size === 1) {
      this.view = panBy(this.view, cur.x - prev.x, cur.y - prev.y);
    } else if (this.pointers.size === 2) {
      const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const mid0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const mid1 = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 };
      this.view = panBy(this.view, mid1.x - mid0.x, mid1.y - mid0.y);
      if (d0 > 0 && d1 > 0) this.view = zoomAt(this.view, mid1.x, mid1.y, d1 / d0, this.limits(this.bitmap));
    }
    this.pointers.set(e.pointerId, cur);
    this.invalidate();
  }

  private onUp(e: PointerEvent): void {
    if (this.captured === e.pointerId) {
      const p = this.pos(e);
      this.captured = null;
      this.interceptor?.up(this.info(e, p.x, p.y));
    }
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.canvas.classList.remove("grabbing");
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === " ") {
      this.spaceDown = true;
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !this.view) return;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [KEY_PAN, 0], ArrowRight: [-KEY_PAN, 0], ArrowUp: [0, KEY_PAN], ArrowDown: [0, -KEY_PAN],
    };
    if (e.key in pan) {
      const [dx, dy] = pan[e.key]!;
      this.fitted = false;
      this.view = panBy(this.view, dx, dy);
      this.invalidate();
    } else if (e.key === "+" || e.key === "=") this.zoomBy(1.25);
    else if (e.key === "-") this.zoomBy(1 / 1.25);
    else if (e.key === "0") this.fit();
    else return;
    e.preventDefault();
  }

  private drawArrow(x0: number, y0: number, x1: number, y1: number): void {
    const ctx = this.ctx;
    const len = Math.hypot(x1 - x0, y1 - y0);
    ctx.strokeStyle = PICK_COLOR;
    ctx.fillStyle = PICK_COLOR;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x0, y0, 6, 0, Math.PI * 2);
    ctx.fill();
    if (len > 12) {
      const a = Math.atan2(y1 - y0, x1 - x0);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - 16 * Math.cos(a - 0.4), y1 - 16 * Math.sin(a - 0.4));
      ctx.lineTo(x1 - 16 * Math.cos(a + 0.4), y1 - 16 * Math.sin(a + 0.4));
      ctx.closePath();
      ctx.fill();
    }
    ctx.lineCap = "butt";
  }

  private draw(): void {
    const { w, h, dpr } = this.css;
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.theme.bg;
    ctx.fillRect(0, 0, w, h);
    if (!this.bitmap || !this.view) {
      ctx.fillStyle = this.theme.hint;
      ctx.font = "15px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Sélectionnez une salle", w / 2, h / 2);
      return;
    }
    const v = this.view;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.bitmap, v.tx, v.ty, this.bitmap.width * v.scale, this.bitmap.height * v.scale);
    const room = this.room;
    if (!room) return;

    const area = room.roomArea;
    if (this.showArea && area && area.length >= 3) {
      ctx.strokeStyle = this.theme.area;
      ctx.lineWidth = 2;
      ctx.beginPath();
      area.forEach(([x, y], i) => {
        const [sx, sy] = imageToScreen(v, x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.stroke();
      if (this.showVertices) {
        ctx.fillStyle = this.theme.area;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        for (const [x, y] of area) {
          const [sx, sy] = imageToScreen(v, x, y);
          ctx.fillRect(sx - 6, sy - 6, 12, 12);
          ctx.strokeRect(sx - 6, sy - 6, 12, 12);
        }
      }
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const override = this.labelOverride;
    for (const p of room.points) {
      const [sx, sy] = imageToScreen(v, p.x, p.y);
      if (sx < -MARKER_RADIUS * 2 || sy < -MARKER_RADIUS * 2 || sx > w + MARKER_RADIUS * 2 || sy > h + MARKER_RADIUS * 2) continue;
      const shown = override?.get(p.id);
      const label = shown ?? p.label;
      ctx.globalAlpha = override && shown === undefined ? 0.3 : 1;
      const r = label >= 100 ? MARKER_RADIUS + 3 : MARKER_RADIUS;
      if (this.selected.has(p.id)) {
        ctx.beginPath();
        ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = this.theme.select;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = shown !== undefined ? PICK_COLOR : p.source === "manual" ? "#7b3fc4" : this.theme.point;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.text;
      ctx.stroke();
      if (this.showLabels) {
        ctx.fillStyle = this.theme.text;
        ctx.font = `bold ${label >= 100 ? 10 : 12}px system-ui, sans-serif`;
        ctx.fillText(String(label), sx, sy + 0.5);
      }
    }
    ctx.globalAlpha = 1;
    for (const e of this.extraPoints) {
      const [sx, sy] = imageToScreen(v, e.x, e.y);
      ctx.beginPath();
      ctx.arc(sx, sy, MARKER_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = PICK_COLOR;
      ctx.fill();
      ctx.setLineDash([3, 2]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.text;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = this.theme.text;
      ctx.font = "bold 12px system-ui, sans-serif";
      ctx.fillText(String(e.label), sx, sy + 0.5);
    }
    const g = this.guide;
    if (g) this.drawArrow(g.x0, g.y0, g.x1, g.y1);
    for (const [x, y] of this.guideDots) {
      const [sx, sy] = imageToScreen(v, x, y);
      ctx.beginPath();
      ctx.arc(sx, sy, MARKER_RADIUS - 3, 0, Math.PI * 2);
      ctx.fillStyle = PICK_COLOR;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.text;
      ctx.stroke();
    }
    const cm = this.centerMarker;
    if (cm) {
      const [sx, sy] = imageToScreen(v, cm[0], cm[1]);
      ctx.strokeStyle = this.theme.area;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx - 12, sy); ctx.lineTo(sx + 12, sy);
      ctx.moveTo(sx, sy - 12); ctx.lineTo(sx, sy + 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    const m = this.marquee;
    if (m) {
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.select;
      ctx.fillStyle = "rgba(242, 176, 30, 0.12)";
      ctx.fillRect(m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0);
      ctx.strokeRect(m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0);
      ctx.setLineDash([]);
    }
  }
}
