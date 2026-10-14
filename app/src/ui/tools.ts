// Outils d'édition : sélection/déplacement, ajout, contour, main. Branchés sur la visionneuse (`Interceptor`)
// et sur la session d'édition ; toute la logique de modification est dans model/edit.ts (pur).
import { EditorSession } from "../editor/session";
import { nearestEdge, nearestPoint, nearestVertex, normRect, pointsInRect } from "../geometry/hit";
import {
  addBench, addPoint, applyClickOrder, benchPositions, deletePoints, movePoints, renumber, setNumbering, setRoomArea, startFromLine, type OrderStep,
} from "../model/edit";
import type { Room, XY } from "../model/room";
import { Viewer, type Interceptor, type PointerInfo } from "./viewer";

export type Tool = "select" | "add" | "contour" | "line" | "order" | "bench" | "center" | "pan";

const SIDE_FR = { top: "en haut", bottom: "en bas", left: "à gauche", right: "à droite", inner: "au centre", outer: "au bord" } as const;
const MIN_LINE_PX = 25;

export interface ToolsHooks {
  onTool(t: Tool): void;
  onMessage(text: string, error?: boolean): void;
  /** Nombre de places déjà cliquées en mode « cliquer dans l'ordre » (0 = rien en cours). */
  onOrderChange(count: number): void;
  /** Paramètres du banc à tracer : nombre de sièges dessinés et pas (une place sur N). */
  getBench(): { seats: number; stride: number };
  /** Clic de l'outil « centre des rangées courbes » (coordonnées image). */
  onCenter(x: number, y: number): void;
}
const HIT_RADIUS = 12;
const EDGE_RADIUS = 8;
const CLICK_SLOP = 3; // px écran avant qu'un clic devienne un glisser

type Gesture =
  | { kind: "move"; base: Room; ids: ReadonlySet<string>; start: PointerInfo; moved: boolean }
  | { kind: "marquee"; start: PointerInfo; initial: ReadonlySet<string> }
  | { kind: "vertex"; base: Room; index: number; start: PointerInfo; moved: boolean }
  | { kind: "line"; start: PointerInfo }
  | { kind: "bench"; start: PointerInfo };

export class Tools implements Interceptor {
  private _tool: Tool = "select";
  private gesture: Gesture | null = null;
  private order: OrderStep[] = [];

  constructor(private viewer: Viewer, private getSession: () => EditorSession | null, private hooks: ToolsHooks) {
    viewer.interceptor = this;
  }

  get orderCount(): number {
    return this.order.length;
  }

  get tool(): Tool {
    return this._tool;
  }

  setTool(t: Tool): void {
    this.commitOrder(); // quitter le mode « cliquer dans l'ordre » valide ce qui a été cliqué
    this.cancel();
    this._tool = t;
    this.viewer.forcePan = t === "pan";
    this.viewer.showVertices = t === "contour";
    this.viewer.invalidate();
    this.hooks.onTool(t);
  }

  down(p: PointerInfo): boolean {
    const s = this.getSession();
    const view = this.viewer.currentView;
    if (!s || !view) return false;
    const room = s.room;

    if (this._tool === "add") {
      const hit = nearestPoint(view, room.points, p.sx, p.sy, HIT_RADIUS - 2);
      if (hit) {
        s.setSelection([hit.id]);
      } else {
        const r = addPoint(room, p.x, p.y);
        s.apply(() => r.room);
        s.setSelection([r.id]);
      }
      return true;
    }

    if (this._tool === "contour") {
      const area = room.roomArea;
      if (!area) return false;
      const v = nearestVertex(view, area, p.sx, p.sy, HIT_RADIUS);
      if (v >= 0) {
        if ((p.button === 2 || p.altKey) && area.length > 3) {
          s.apply((r) => setRoomArea(r, area.filter((_, i) => i !== v)));
          return true;
        }
        this.startVertexDrag(s, v, p);
        return true;
      }
      const e = nearestEdge(view, area, p.sx, p.sy, EDGE_RADIUS);
      if (e) {
        const next: XY[] = [...area.slice(0, e.index + 1), e.at, ...area.slice(e.index + 1)];
        s.apply((r) => setRoomArea(r, next));
        this.startVertexDrag(s, e.index + 1, p);
        return true;
      }
      return false; // clic dans le vide : déplace la vue
    }

    if (this._tool === "center") {
      this.hooks.onCenter(p.x, p.y);
      return true;
    }

    if (this._tool === "bench") {
      this.gesture = { kind: "bench", start: p };
      this.viewer.guide = { x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy };
      this.viewer.guideDots = [];
      return true;
    }

    if (this._tool === "line") {
      this.gesture = { kind: "line", start: p };
      this.viewer.guide = { x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy };
      return true;
    }

    if (this._tool === "order") {
      const hit = nearestPoint(view, room.points, p.sx, p.sy, HIT_RADIUS);
      if (hit) {
        if (!this.order.some((o) => "id" in o && o.id === hit.id)) this.order.push({ id: hit.id });
      } else {
        this.order.push({ x: p.x, y: p.y });
      }
      this.syncOrder();
      if (this.order.filter((o) => "id" in o).length === room.points.length && room.points.length > 0) this.commitOrder();
      return true;
    }

    // outil Sélection
    const hit = nearestPoint(view, room.points, p.sx, p.sy, HIT_RADIUS);
    if (hit) {
      if (p.shiftKey) {
        const sel = new Set(s.selection);
        if (!sel.delete(hit.id)) sel.add(hit.id);
        s.setSelection(sel);
        return true;
      }
      if (!s.selection.has(hit.id)) s.setSelection([hit.id]);
      s.beginDrag();
      this.gesture = { kind: "move", base: s.room, ids: new Set(s.selection), start: p, moved: false };
      return true;
    }
    const initial = p.shiftKey ? new Set(s.selection) : new Set<string>();
    if (!p.shiftKey) s.setSelection([]);
    this.gesture = { kind: "marquee", start: p, initial };
    return true;
  }

  private startVertexDrag(s: EditorSession, index: number, start: PointerInfo): void {
    s.beginDrag();
    this.gesture = { kind: "vertex", base: s.room, index, start, moved: false };
  }

  move(p: PointerInfo): void {
    const g = this.gesture;
    const s = this.getSession();
    if (!g || !s) return;
    const slop = Math.hypot(p.sx - g.start.sx, p.sy - g.start.sy) > CLICK_SLOP;
    if (g.kind === "move") {
      if (!g.moved && !slop) return;
      g.moved = true;
      s.dragTo((b) => movePoints(b, g.ids, p.x - g.start.x, p.y - g.start.y), g.base);
    } else if (g.kind === "vertex") {
      if (!g.moved && !slop) return;
      g.moved = true;
      const w = g.base.image.width;
      const h = g.base.image.height;
      s.dragTo((b) => setRoomArea(b, b.roomArea!.map((v, i): XY => (i === g.index ? [Math.min(w, Math.max(0, p.x)), Math.min(h, Math.max(0, p.y))] : v))), g.base);
    } else if (g.kind === "line") {
      this.viewer.guide = { x0: g.start.sx, y0: g.start.sy, x1: p.sx, y1: p.sy };
      this.viewer.invalidate();
    } else if (g.kind === "bench") {
      this.viewer.guide = { x0: g.start.sx, y0: g.start.sy, x1: p.sx, y1: p.sy };
      try {
        const { seats, stride } = this.hooks.getBench();
        this.viewer.guideDots = benchPositions([g.start.x, g.start.y], [p.x, p.y], seats, stride);
      } catch {
        this.viewer.guideDots = [];
      }
      this.viewer.invalidate();
    } else {
      const view = this.viewer.currentView;
      if (!view) return;
      const rect = normRect(g.start.sx, g.start.sy, p.sx, p.sy);
      this.viewer.marquee = rect;
      s.setSelection([...g.initial, ...pointsInRect(view, s.room.points, rect)]);
    }
  }

  up(_p: PointerInfo): void {
    const g = this.gesture;
    const s = this.getSession();
    this.gesture = null;
    this.viewer.marquee = null;
    this.viewer.guide = null;
    this.viewer.guideDots = [];
    if (g && s && g.kind === "line") this.applyLine(s, g.start, _p);
    else if (g && s && g.kind === "bench") this.applyBench(s, g.start, _p);
    else if (g && s && g.kind !== "marquee") s.endDrag(true);
    this.viewer.invalidate();
  }

  private applyBench(s: EditorSession, a: PointerInfo, b: PointerInfo): void {
    if (Math.hypot(b.sx - a.sx, b.sy - a.sy) < MIN_LINE_PX) {
      this.hooks.onMessage("Banc trop court : tracez du centre du 1er siège au centre du dernier.", true);
      return;
    }
    try {
      const { seats, stride } = this.hooks.getBench();
      const res = addBench(s.room, [a.x, a.y], [b.x, b.y], seats, stride);
      s.apply(() => res.room);
      s.setSelection(res.ids);
      this.hooks.onMessage(`${res.ids.length} place(s) ajoutée(s) : ${seats} sièges, une place sur ${stride}. Renumérotez quand tous les bancs sont tracés.`);
    } catch (e) {
      this.hooks.onMessage((e as Error).message, true);
    }
  }

  private applyLine(s: EditorSession, a: PointerInfo, b: PointerInfo): void {
    if (Math.hypot(b.sx - a.sx, b.sy - a.sy) < MIN_LINE_PX) {
      this.hooks.onMessage("Ligne trop courte : tracez-la sur la 1re rangée, de la 1re place vers la suivante.", true);
      return;
    }
    try {
      const patch = startFromLine(s.room, [a.x, a.y], [b.x, b.y]);
      s.apply((r) => renumber(setNumbering(r, patch)));
      const rows = patch.start === "top" || patch.start === "bottom";
      const dir = rows ? (patch.direction === "asc" ? "vers la droite" : "vers la gauche") : (patch.direction === "asc" ? "vers le bas" : "vers le haut");
      this.hooks.onMessage(`Départ ${SIDE_FR[patch.start!]}, 1re rangée ${dir} : ${s.room.points.length} places numérotées en serpentin.`);
    } catch (e) {
      this.hooks.onMessage((e as Error).message, true);
    }
  }

  cancel(): void {
    const g = this.gesture;
    this.gesture = null;
    this.viewer.marquee = null;
    this.viewer.guide = null;
    this.viewer.guideDots = [];
    if (g && g.kind !== "marquee" && g.kind !== "line" && g.kind !== "bench") this.getSession()?.endDrag(false);
    this.viewer.invalidate();
  }

  // --- mode « cliquer dans l'ordre » ---
  private syncOrder(): void {
    const s = this.getSession();
    const ids = new Map<string, number>();
    const extra: { x: number; y: number; label: number }[] = [];
    this.order.forEach((o, i) => {
      if ("id" in o) ids.set(o.id, i + 1);
      else extra.push({ x: o.x, y: o.y, label: i + 1 });
    });
    this.viewer.labelOverride = this.order.length > 0 && s ? ids : null;
    this.viewer.extraPoints = extra;
    this.viewer.invalidate();
    this.hooks.onOrderChange(this.order.length);
  }

  /** Valide l'ordre cliqué (places cliquées en tête, les autres à la suite). */
  commitOrder(): void {
    const s = this.getSession();
    const steps = this.order;
    this.order = [];
    this.syncOrder();
    if (!s || steps.length === 0) return;
    try {
      s.apply((r) => applyClickOrder(r, steps));
      this.hooks.onMessage(`${steps.length} place(s) numérotée(s) dans l'ordre cliqué ; les autres suivent.`);
    } catch (e) {
      this.hooks.onMessage((e as Error).message, true);
    }
  }

  /** Abandonne l'ordre en cours sans rien modifier. */
  abortOrder(): void {
    this.order = [];
    this.syncOrder();
  }

  /** Annule le dernier clic du mode « cliquer dans l'ordre ». */
  undoOrderStep(): void {
    this.order.pop();
    this.syncOrder();
  }

  /** Touches propres aux modes en cours ; renvoie true si la touche a été utilisée. */
  handleKey(e: KeyboardEvent): boolean {
    if (this._tool !== "order") return false;
    if (e.key === "Enter") this.commitOrder();
    else if (e.key === "Escape") this.abortOrder();
    else if (e.key === "Backspace" || e.key === "Delete") this.undoOrderStep();
    else return false;
    return true;
  }

  /** Supprime la sélection (points). */
  deleteSelection(): void {
    const s = this.getSession();
    if (!s || s.selection.size === 0) return;
    const ids = new Set(s.selection);
    s.apply((r) => deletePoints(r, ids));
  }

  selectAll(): void {
    const s = this.getSession();
    if (s) s.setSelection(s.room.points.map((p) => p.id));
  }
}
