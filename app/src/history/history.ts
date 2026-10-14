// Historique annuler/rétablir par instantanés immuables. Un déplacement en cours (glisser) est « transitoire » :
// il ne crée une entrée d'historique qu'à la validation, pour qu'un glisser = un seul Ctrl+Z.

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private base: T | null = null; // état d'avant un changement transitoire

  constructor(private current: T, private readonly limit = 200) {}

  get present(): T {
    return this.current;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get inTransient(): boolean {
    return this.base !== null;
  }

  push(next: T): void {
    if (next === this.current) return;
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.current = next;
  }

  undo(): boolean {
    if (this.base !== null) this.cancel();
    const prev = this.past.pop();
    if (prev === undefined) return false;
    this.future.push(this.current);
    this.current = prev;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.current);
    this.current = next;
    return true;
  }

  /** Démarre un changement transitoire (glisser). */
  begin(): void {
    if (this.base === null) this.base = this.current;
  }

  /** Remplace l'état courant sans historique, tant que le changement transitoire dure. */
  transient(next: T): void {
    if (this.base === null) throw new Error("transient() sans begin()");
    this.current = next;
  }

  /** Valide le changement transitoire : une seule entrée d'historique (rien si l'état n'a pas changé). */
  commit(): void {
    if (this.base === null) return;
    const base = this.base;
    this.base = null;
    if (this.current === base) return;
    this.past.push(base);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /** Abandonne le changement transitoire et revient à l'état de départ. */
  cancel(): void {
    if (this.base === null) return;
    this.current = this.base;
    this.base = null;
  }
}
