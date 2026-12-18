// Panneau « Places » : sélection par numéros, réorganisation de l'ordre et de la disposition de la sélection.
// Chaque bouton = une opération pure de model/arrange.ts, appliquée comme une étape d'annulation.
import type { EditorSession } from "../editor/session";
import {
  alignGrid, alignSelection, distributeSelection, gridShape, duplicateSelection, idsForLabels, mirrorSelection, moveOrderAfter, parseLabels,
  reverseOrder, rotateNumbering, rotateOrderTo, shiftOrder, snakeSelection,
} from "../model/arrange";
import { movePoints, typicalSpacing } from "../model/edit";
import type { Room } from "../model/room";

export interface ArrangeDeps {
  getSession(): EditorSession | null;
  onMessage(text: string, error?: boolean): void;
}

type Result = Room | { room: Room; ids: string[] };
type Op = (room: Room, sel: ReadonlySet<string>) => Result;
type WithIds = { room: Room; ids: string[] };
const hasIds = (o: Result): o is WithIds => "room" in o && Array.isArray((o as WithIds).ids) && !("points" in o);

/** Nombre minimal de places sélectionnées par bouton (le bouton est grisé en dessous). */
const MIN: Record<string, number> = {
  "ord-reverse": 2, "ord-up": 1, "ord-down": 1, "ord-first": 1, "ord-last": 1, "ord-after-go": 1, "ord-start-here": 1,
  "ord-snake": 2, "pos-align-h": 2, "pos-align-v": 2, "pos-grid": 2, "pos-dist-h": 3, "pos-dist-v": 3, "pos-dist-line": 3,
  "pos-mirror-h": 2, "pos-mirror-v": 2, "pos-rot-ccw": 2, "pos-rot-cw": 2, "pos-duplicate": 1,
};

const SIDE_FR: Record<string, string> = { top: "en haut", bottom: "en bas", left: "à gauche", right: "à droite" };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class ArrangePanel {
  private lastRule: { start: string; direction: string } | null = null;

  constructor(private deps: ArrangeDeps) {
    const on = (id: string, fn: () => void) => $(id).addEventListener("click", fn);
    on("ord-reverse", () => this.reverse());
    on("ord-up", () => this.shift(-1));
    on("ord-down", () => this.shift(1));
    on("ord-first", () => this.moveTo(0));
    on("ord-last", () => this.moveTo(Infinity));
    on("ord-after-go", () => this.moveAfterInput());
    on("ord-start-here", () => this.startHere());
    on("ord-snake", () => this.snake());
    on("pos-align-h", () => this.run((r, s) => alignSelection(r, s, "h"), (n) => `${n} places alignées sur une ligne.`));
    on("pos-align-v", () => this.run((r, s) => alignSelection(r, s, "v"), (n) => `${n} places alignées sur une colonne.`));
    on("pos-grid", () => this.grid());
    on("pos-dist-h", () => this.run((r, s) => distributeSelection(r, s, "h"), (n) => `${n} places réparties horizontalement.`));
    on("pos-dist-v", () => this.run((r, s) => distributeSelection(r, s, "v"), (n) => `${n} places réparties verticalement.`));
    on("pos-dist-line", () => this.run((r, s) => distributeSelection(r, s, "line"),
      (n) => `${n} places réparties sur la ligne de la plus petite à la plus grande (ordre des numéros).`));
    on("pos-mirror-h", () => this.run((r, s) => mirrorSelection(r, s, "h"), (n) => `${n} places retournées gauche ↔ droite.`));
    on("pos-mirror-v", () => this.run((r, s) => mirrorSelection(r, s, "v"), (n) => `${n} places retournées haut ↔ bas.`));
    on("pos-duplicate", () => this.duplicate());
    on("pos-rot-ccw", () => this.rotate(-1));
    on("pos-rot-cw", () => this.rotate(1));
    on("select-labels-go", () => this.selectLabels());
    on("select-invert", () => this.invertSelection());
    $("select-labels").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); this.selectLabels(); }
    });
    $("ord-after").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); this.moveAfterInput(); }
    });
  }

  /** Met à jour compteur et boutons selon la sélection. */
  render(): void {
    const s = this.deps.getSession();
    const n = s?.selection.size ?? 0;
    for (const [id, min] of Object.entries(MIN)) $<HTMLButtonElement>(id).disabled = !s || n < min;
    $<HTMLButtonElement>("ord-start-here").disabled = n !== 1;
    $<HTMLButtonElement>("select-labels-go").disabled = !s;
    $<HTMLButtonElement>("select-invert").disabled = !s;
    $("sel-count").textContent = s ? `${n} / ${s.room.points.length} sélectionnée${n > 1 ? "s" : ""}` : "";
  }

  /** Raccourcis (hors champs de saisie). Renvoie true si la touche est prise. */
  handleKey(e: KeyboardEvent): boolean {
    const s = this.deps.getSession();
    if (!s) return false;
    const mod = e.ctrlKey || e.metaKey;
    const n = s.selection.size;
    if (mod && !e.altKey && e.key.toLowerCase() === "d") return n > 0 && (this.duplicate(), true);
    if (mod && !e.altKey && e.key.toLowerCase() === "i") return this.invertSelection(), true;
    if (mod || e.altKey || n === 0) return false;
    const step = e.shiftKey ? 10 : 1;
    switch (e.key) {
      case "ArrowLeft": return this.nudge(-step, 0), true;
      case "ArrowRight": return this.nudge(step, 0), true;
      case "ArrowUp": return this.nudge(0, -step), true;
      case "ArrowDown": return this.nudge(0, step), true;
      case "[": return this.shift(-1), true;
      case "]": return this.shift(1), true;
      case "Home": return this.moveTo(0), true;
      case "End": return this.moveTo(Infinity), true;
    }
    switch (e.key.toLowerCase()) {
      case "r": return n >= 2 && (this.reverse(), true);
      case "n": return n >= 2 && (this.snake(), true);
      case "g": return n >= 2 && (this.grid(), true);
    }
    return false;
  }

  // ------------------------------------------------------------------------------------------- opérations

  /** Applique `op` à la sélection ; message de succès, d'erreur, ou « rien à changer ». */
  private run(op: Op, ok: (n: number, room: Room) => string): void {
    const s = this.deps.getSession();
    if (!s) return;
    try {
      const out = op(s.room, s.selection);
      const room = hasIds(out) ? out.room : out;
      if (room === s.room) return this.deps.onMessage("Rien à changer.");
      const n = s.selection.size;
      s.apply(() => room);
      if (hasIds(out)) s.setSelection(out.ids);
      this.deps.onMessage(`${ok(n, room)} Annuler : Ctrl+Z.`);
    } catch (e) {
      this.deps.onMessage((e as Error).message.replace(/^./, (c) => c.toUpperCase()) + ".", true);
    }
  }

  private labelsOf(room: Room, ids: ReadonlySet<string>): string {
    const l = room.points.filter((p) => ids.has(p.id)).map((p) => p.label).sort((a, b) => a - b);
    if (l.length <= 6) return l.join(", ");
    return `${l.slice(0, 3).join(", ")} … ${l.slice(-2).join(", ")}`;
  }

  reverse(): void {
    const s = this.deps.getSession();
    const two = s?.selection.size === 2;
    this.run((r, sel) => reverseOrder(r, sel), (n, r) =>
      two ? `Numéros échangés (n° ${this.labelsOf(r, s!.selection)}).` : `Ordre inversé pour ${n} places.`);
  }

  /** Tourne la numérotation de la sélection d'un quart de tour ; les places ne bougent pas. */
  rotate(turn: 1 | -1): void {
    this.run((r, sel) => {
      const out = rotateNumbering(r, sel, turn);
      this.lastRule = out.rule;
      return out.room;
    }, (n) => {
      const { start, direction } = this.lastRule!;
      const cols = start === "left" || start === "right";
      const dir = cols ? (direction === "asc" ? "vers le bas" : "vers le haut") : (direction === "asc" ? "vers la droite" : "vers la gauche");
      return `Numérotation tournée d'un quart de tour ${turn > 0 ? "(sens horaire)" : "(sens antihoraire)"} pour ${n} places : ` +
        `départ ${SIDE_FR[start]}, ${dir}, en serpentin.`;
    });
  }

  grid(): void {
    const s = this.deps.getSession();
    if (!s) return;
    const { rows, cols } = gridShape(s.room, s.selection);
    this.run((r, sel) => alignGrid(r, sel), (n) =>
      `${n} places alignées en grille : ${rows} rangée${rows > 1 ? "s" : ""} × ${cols} colonne${cols > 1 ? "s" : ""}.`);
  }

  shift(delta: -1 | 1): void {
    this.run((r, s) => shiftOrder(r, s, delta), (n, r) =>
      `${n > 1 ? `${n} places` : "Place"} ${delta < 0 ? "avancée" : "reculée"}${n > 1 ? "s" : ""} d'un rang : n° ${this.labelsOf(r, this.deps.getSession()!.selection)}.`);
  }

  moveTo(after: number): void {
    this.run((r, s) => moveOrderAfter(r, s, after), (n, r) =>
      `${n > 1 ? `${n} places mises` : "Place mise"} ${after <= 0 ? "en tête" : "à la fin"} : n° ${this.labelsOf(r, this.deps.getSession()!.selection)}.`);
  }

  private moveAfterInput(): void {
    const input = $<HTMLInputElement>("ord-after");
    const after = Number(input.value);
    if (input.value.trim() === "" || !Number.isInteger(after) || after < 0)
      return this.deps.onMessage("Indiquez un numéro (0 = en tête).", true);
    this.run((r, s) => moveOrderAfter(r, s, after), (n, r) =>
      `${n > 1 ? `${n} places placées` : "Place placée"} ${after === 0 ? "en tête" : `après l'ancienne n° ${after}`} : n° ${this.labelsOf(r, this.deps.getSession()!.selection)}.`);
  }

  startHere(): void {
    const s = this.deps.getSession();
    if (!s || s.selection.size !== 1) return this.deps.onMessage("Sélectionnez une seule place.", true);
    const [id] = [...s.selection] as [string];
    this.run((r) => rotateOrderTo(r, id), () => "Cette place est maintenant n° 1 ; l'ordre a tourné (les suivantes gardent leur enchaînement).");
  }

  snake(): void {
    this.run((r, s) => snakeSelection(r, s), (n, r) => {
      const k = r.numbering;
      return `${n} places renumérotées en serpentin avec leurs numéros (départ ${k.start}, ${k.rows === "radial" ? "rangées courbes" : "rangées droites"}).`;
    });
  }

  private nudge(dx: number, dy: number): void {
    const s = this.deps.getSession();
    if (!s || s.selection.size === 0) return;
    s.apply((r) => movePoints(r, s.selection, dx, dy));
  }

  duplicate(): void {
    const s = this.deps.getSession();
    if (!s) return;
    const d = Math.round((typicalSpacing(s.room) ?? 40) / 2);
    this.run((r, sel) => duplicateSelection(r, sel, d, d), (n) =>
      `${n} place${n > 1 ? "s" : ""} dupliquée${n > 1 ? "s" : ""} (numérotées à la suite, sélectionnées : faites-les glisser ou utilisez les flèches).`);
  }

  selectLabels(): void {
    const s = this.deps.getSession();
    if (!s) return;
    try {
      const labels = parseLabels($<HTMLInputElement>("select-labels").value, s.room.points.length);
      s.setSelection(idsForLabels(s.room, labels));
      this.deps.onMessage(`${labels.length} place${labels.length > 1 ? "s" : ""} sélectionnée${labels.length > 1 ? "s" : ""}.`);
    } catch (e) {
      this.deps.onMessage((e as Error).message, true);
    }
  }

  invertSelection(): void {
    const s = this.deps.getSession();
    if (!s) return;
    s.setSelection(s.room.points.filter((p) => !s.selection.has(p.id)).map((p) => p.id));
  }
}
