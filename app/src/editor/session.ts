// Session d'édition d'une salle : état courant, sélection, historique, indicateur de modifications non enregistrées.
import { History } from "../history/history";
import type { Room } from "../model/room";

export type Listener = () => void;

const stamp = (prev: Room, next: Room): Room => (next === prev ? prev : { ...next, updatedAt: new Date().toISOString() });

export class EditorSession {
  private history: History<Room>;
  private saved: Room;
  private listeners = new Set<Listener>();
  private sel: ReadonlySet<string> = new Set();

  constructor(room: Room) {
    this.history = new History(room);
    this.saved = room;
  }

  get room(): Room {
    return this.history.present;
  }
  get selection(): ReadonlySet<string> {
    return this.sel;
  }
  get dirty(): boolean {
    return this.history.present !== this.saved;
  }
  get canUndo(): boolean {
    return this.history.canUndo;
  }
  get canRedo(): boolean {
    return this.history.canRedo;
  }

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** Applique une modification pure (une entrée d'historique). */
  apply(fn: (room: Room) => Room): void {
    this.history.push(stamp(this.room, fn(this.room)));
    this.pruneSelection();
    this.emit();
  }

  setSelection(ids: Iterable<string>): void {
    this.sel = new Set(ids);
    this.emit();
  }

  // Glisser : plusieurs mises à jour pour une seule entrée d'historique.
  beginDrag(): void {
    this.history.begin();
  }
  dragTo(fn: (base: Room) => Room, base: Room): void {
    this.history.transient(stamp(base, fn(base)));
    this.emit();
  }
  endDrag(commit = true): void {
    if (commit) this.history.commit();
    else this.history.cancel();
    this.pruneSelection();
    this.emit();
  }

  undo(): void {
    if (this.history.undo()) {
      this.pruneSelection();
      this.emit();
    }
  }
  redo(): void {
    if (this.history.redo()) {
      this.pruneSelection();
      this.emit();
    }
  }

  /** Marque comme enregistré l'état `room` (par défaut l'état courant). Passer l'instantané réellement écrit :
   *  si l'utilisateur a modifié la salle pendant l'écriture, elle reste « modifiée ». */
  markSaved(room: Room = this.room): void {
    this.saved = room;
    this.emit();
  }

  private pruneSelection(): void {
    const ids = new Set(this.room.points.map((p) => p.id));
    if ([...this.sel].some((id) => !ids.has(id))) this.sel = new Set([...this.sel].filter((id) => ids.has(id)));
  }
}
