// Outils d'édition : sélection/déplacement, ajout, main. Branchés sur la visionneuse (`Interceptor`)
// et sur la session d'édition ; toute la logique de modification est dans model/edit.ts (pur).
import { EditorSession } from "../editor/session";
import { cursorFor, frameOf, hitHandle, moveBy, rotateBy, scaleBy, type Frame, type Handle, type Map2 } from "../geometry/frame";
import { nearestPoint, normRect, pointsInRect } from "../geometry/hit";
import { imageToScreen } from "../geometry/view";
import { transformSelection } from "../model/arrange";
import {
  addPoint, applyClickOrder, deletePoints, fillBetween, gapAt, insertPoints, movePoints, renumber, setNumbering,
  startFromLine, typicalSpacing, type OrderStep,
} from "../model/edit";
import type { Room } from "../model/room";
import { Viewer, type Interceptor, type PointerInfo } from "./viewer";

export type Tool = "select" | "add" | "line" | "order" | "pan" | "transform";

const SIDE_FR = { top: "en haut", bottom: "en bas", left: "à gauche", right: "à droite", inner: "au centre", outer: "au bord" } as const;
const MIN_LINE_PX = 25;

export interface ToolsHooks {
  onTool(t: Tool): void;
  onMessage(text: string, error?: boolean): void;
  /** Nombre de places déjà cliquées en mode « cliquer dans l'ordre » (0 = rien en cours). */
  onOrderChange(count: number): void;
}
const HIT_RADIUS = 12;
const CLICK_SLOP = 3; // px écran avant qu'un clic devienne un glisser

type Gesture =
  | { kind: "move"; base: Room; ids: ReadonlySet<string>; start: PointerInfo; moved: boolean }
  | { kind: "marquee"; start: PointerInfo; initial: ReadonlySet<string> }
  | { kind: "line"; start: PointerInfo }
  | { kind: "xform"; handle: Handle; base: Room; ids: ReadonlySet<string>; frame0: Frame; frame: Frame; key: string; start: PointerInfo; moved: boolean };

export class Tools implements Interceptor {
  private _tool: Tool = "select";
  private gesture: Gesture | null = null;
  /** Dernière position pendant un glisser de places (pour réappliquer quand Maj change sans bouger la souris). */
  private lastMove: PointerInfo | null = null;
  private order: OrderStep[] = [];
  /** Cadre de l'outil « Transformer » : gardé tant que la sélection et la salle n'ont pas changé (garde l'angle). */
  private frame: { f: Frame; room: Room; key: string } | null = null;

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
    this.viewer.setCursor("");
    this.refreshFrame();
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
        // un clic entre deux places consécutives (k, k+1) insère la place à son rang ; ailleurs : numéro suivant
        const k = gapAt(room, p.x, p.y);
        if (k !== null) {
          const r = insertPoints(room, [[p.x, p.y]], k);
          s.apply(() => r.room);
          s.setSelection(r.ids);
          this.hooks.onMessage(`Place n° ${k + 1} insérée entre ${k} et ${k + 1} ; les suivantes sont renumérotées.`);
        } else {
          const r = addPoint(room, p.x, p.y);
          s.apply(() => r.room);
          s.setSelection([r.id]);
        }
      }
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

    // outil Transformer : poignées du cadre ; ailleurs, il sélectionne comme l'outil Sélection
    if (this._tool === "transform") {
      const f = this.currentFrame(s);
      const handle = f ? hitHandle(f, p.sx, p.sy, (x, y) => imageToScreen(view, x, y)) : null;
      if (f && handle) {
        s.beginDrag();
        this.gesture = { kind: "xform", handle, base: s.room, ids: new Set(s.selection), frame0: f, frame: f, key: this.frame!.key, start: p, moved: false };
        return true;
      }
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

  move(p: PointerInfo): void {
    const g = this.gesture;
    const s = this.getSession();
    if (!g || !s) return;
    const slop = Math.hypot(p.sx - g.start.sx, p.sy - g.start.sy) > CLICK_SLOP;
    if (g.kind === "xform") {
      if (!g.moved && !slop) return;
      g.moved = true;
      this.lastMove = p;
      let r: { map: Map2; frame: Frame };
      let msg: string;
      const f0 = g.frame0;
      if (g.handle === "inside") {
        let dx = p.x - g.start.x;
        let dy = p.y - g.start.y;
        if (p.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
        r = moveBy(f0, dx, dy);
        msg = `Déplacement : ${Math.round(dx)} × ${Math.round(dy)} px.`;
      } else if (g.handle === "rotate") {
        const q = rotateBy(f0, [g.start.x, g.start.y], [p.x, p.y], p.shiftKey ? 15 : 0);
        r = q;
        msg = `Rotation : ${q.deg.toFixed(1).replace(".", ",")}°${p.shiftKey ? " (pas de 15°)" : " — Maj : pas de 15°"}.`;
      } else {
        const q = scaleBy(f0, g.handle, p.x, p.y, { uniform: p.shiftKey, fromCenter: p.altKey });
        r = q;
        const pct = (v: number) => `${Math.round(v * 100)} %`;
        const both = /^(nw|ne|se|sw)$/.test(g.handle);
        msg = `Taille : ${both ? `${pct(q.sx)} × ${pct(q.sy)}` : pct(g.handle === "n" || g.handle === "s" ? q.sy : q.sx)}` +
          (both ? " — Maj : proportions" : "") + " — Alt : depuis le centre.";
      }
      g.frame = r.frame;
      s.dragTo((b) => transformSelection(b, g.ids, r.map), g.base);
      this.frame = { f: r.frame, room: s.room, key: g.key };
      this.viewer.transformFrame = r.frame;
      this.viewer.invalidate();
      this.hooks.onMessage(msg);
      return;
    }
    if (g.kind === "move") {
      if (!g.moved && !slop) return;
      g.moved = true;
      this.lastMove = p;
      let dx = p.x - g.start.x;
      let dy = p.y - g.start.y;
      // Maj : déplacement bloqué sur l'axe dominant (horizontal ou vertical)
      if (p.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      s.dragTo((b) => movePoints(b, g.ids, dx, dy), g.base);
    } else if (g.kind === "line") {
      this.viewer.guide = { x0: g.start.sx, y0: g.start.sy, x1: p.sx, y1: p.sy };
      this.viewer.invalidate();
    } else {
      const view = this.viewer.currentView;
      if (!view) return;
      const rect = normRect(g.start.sx, g.start.sy, p.sx, p.sy);
      this.viewer.marquee = rect;
      s.setSelection([...g.initial, ...pointsInRect(view, s.room.points, rect)]);
    }
  }

  /** Maj enfoncée ou relâchée pendant un glisser : bloque / débloque l'axe tout de suite. */
  setShift(shift: boolean): void {
    if ((this.gesture?.kind === "move" || this.gesture?.kind === "xform") && this.gesture.moved && this.lastMove && this.lastMove.shiftKey !== shift)
      this.move({ ...this.lastMove, shiftKey: shift });
  }

  up(_p: PointerInfo): void {
    this.lastMove = null;
    const g = this.gesture;
    const s = this.getSession();
    this.gesture = null;
    this.viewer.marquee = null;
    this.viewer.guide = null;
    if (g && s && g.kind === "line") this.applyLine(s, g.start, _p);
    else if (g && s && g.kind !== "marquee") s.endDrag(true);
    // le cadre garde sa forme (et son angle) après le geste
    if (g && s && g.kind === "xform") this.frame = { f: g.frame, room: s.room, key: g.key };
    this.refreshFrame();
  }

  /** Cadre de la sélection (≥ 2 places) ; recalculé droit quand la sélection ou la salle a changé autrement. */
  private currentFrame(s: EditorSession): Frame | null {
    if (this._tool !== "transform" || s.selection.size < 2) {
      this.frame = null;
      return null;
    }
    if (this.gesture?.kind === "xform") return this.gesture.frame;
    const key = [...s.selection].sort().join(",");
    if (!this.frame || this.frame.key !== key || this.frame.room !== s.room) {
      const pts = s.room.points.filter((p) => s.selection.has(p.id));
      if (pts.length < 2) return (this.frame = null);
      const pad = Math.max(8, (typicalSpacing(s.room) ?? 40) * 0.35);
      this.frame = { f: frameOf(pts, pad), room: s.room, key };
    }
    return this.frame.f;
  }

  /** Met à jour le cadre affiché (à appeler quand la salle ou la sélection change). */
  refreshFrame(): void {
    const s = this.getSession();
    this.viewer.transformFrame = s ? this.currentFrame(s) : null;
    this.viewer.invalidate();
  }

  hover(p: PointerInfo): void {
    if (this._tool !== "transform") return;
    const s = this.getSession();
    const view = this.viewer.currentView;
    const f = s ? this.currentFrame(s) : null;
    if (!f || !view) return this.viewer.setCursor("");
    const toS = (x: number, y: number) => imageToScreen(view, x, y);
    const h = hitHandle(f, p.sx, p.sy, toS);
    this.viewer.setCursor(h ? cursorFor(f, h, toS) : "");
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
    this.lastMove = null;
    const g = this.gesture;
    this.gesture = null;
    this.viewer.marquee = null;
    this.viewer.guide = null;
    if (g && g.kind !== "marquee" && g.kind !== "line") this.getSession()?.endDrag(false);
    if (g?.kind === "xform") this.frame = null;
    this.refreshFrame();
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

  /** Comble l'espace entre les deux places sélectionnées (places régulièrement espacées, numérotées entre elles). */
  fillSelection(): void {
    const s = this.getSession();
    if (!s) return;
    if (s.selection.size !== 2) {
      this.hooks.onMessage("Sélectionnez exactement deux places (Maj+clic) pour ajouter les places manquantes entre elles.", true);
      return;
    }
    const [a, b] = [...s.selection] as [string, string];
    try {
      const r = fillBetween(s.room, a, b);
      s.apply(() => r.room);
      s.setSelection(r.ids);
      const labels = r.ids.map((id) => s.room.points.find((p) => p.id === id)!.label);
      this.hooks.onMessage(`${r.ids.length} place(s) ajoutée(s) : n° ${labels.length > 1 ? `${labels[0]} à ${labels[labels.length - 1]}` : labels[0]} ; les suivantes sont renumérotées. Annuler : Ctrl+Z.`);
    } catch (e) {
      this.hooks.onMessage((e as Error).message, true);
    }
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
