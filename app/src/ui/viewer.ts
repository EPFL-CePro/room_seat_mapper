// Visionneuse canvas : image + surcouche vectorielle (contour, points, numéros).
// Zoom molette / pincement centré sur le curseur, déplacement par glisser, double-clic = ajuster.
// Les pastilles gardent une taille constante à l'écran quelle que soit l'échelle.
import type { Room } from "../model/room";
import { fitView, imageToScreen, panBy, scaleLimits, zoomAt, type View } from "../geometry/view";

const MARKER_RADIUS = 11; // px CSS
const KEY_PAN = 60;

export class Viewer {
  showLabels = true;
  showArea = true;
  private ctx: CanvasRenderingContext2D;
  private bitmap: ImageBitmap | null = null;
  private room: Room | null = null;
  private view: View | null = null;
  private fitted = true;
  private dirty = false;
  private pointers = new Map<number, { x: number; y: number }>();
  private css = { w: 1, h: 1, dpr: 1 };
  private theme = { point: "#d62828", text: "#ffffff", area: "#2d6cdf", bg: "#e9e9ee", hint: "#666" };

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponible");
    this.ctx = ctx;
    canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    for (const t of ["pointerup", "pointercancel"] as const) canvas.addEventListener(t, (e) => this.onUp(e));
    canvas.addEventListener("dblclick", () => this.fit());
    canvas.addEventListener("keydown", (e) => this.onKey(e));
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

  setRoom(room: Room | null): void {
    this.room = room;
    this.invalidate();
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
      bg: v("--canvas-bg", "#e9e9ee"), hint: v("--muted", "#666") };
    if (this.fitted) this.fit();
    else this.invalidate();
  }

  private pos(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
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
    this.pointers.set(e.pointerId, this.pos(e));
    this.canvas.classList.add("grabbing");
  }

  private onMove(e: PointerEvent): void {
    const prev = this.pointers.get(e.pointerId);
    if (!prev || !this.view || !this.bitmap) return;
    const cur = this.pos(e);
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
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.canvas.classList.remove("grabbing");
  }

  private onKey(e: KeyboardEvent): void {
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

    if (this.showArea && room.roomArea && room.roomArea.length >= 3) {
      ctx.strokeStyle = this.theme.area;
      ctx.lineWidth = 2;
      ctx.beginPath();
      room.roomArea.forEach(([x, y], i) => {
        const [sx, sy] = imageToScreen(v, x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.stroke();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const p of room.points) {
      const [sx, sy] = imageToScreen(v, p.x, p.y);
      if (sx < -MARKER_RADIUS || sy < -MARKER_RADIUS || sx > w + MARKER_RADIUS || sy > h + MARKER_RADIUS) continue;
      const r = p.label >= 100 ? MARKER_RADIUS + 3 : MARKER_RADIUS;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = this.theme.point;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.theme.text;
      ctx.stroke();
      if (this.showLabels) {
        ctx.fillStyle = this.theme.text;
        ctx.font = `bold ${p.label >= 100 ? 10 : 12}px system-ui, sans-serif`;
        ctx.fillText(String(p.label), sx, sy + 0.5);
      }
    }
  }
}
