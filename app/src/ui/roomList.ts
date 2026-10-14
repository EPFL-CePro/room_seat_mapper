// Liste des salles : statut, nombre de places, filtre par statut et recherche.
import type { RoomStatus, RoomSummary } from "../storage/types";

export const STATUS_LABELS: Record<RoomStatus, string> = {
  todo: "à faire",
  auto: "auto",
  review: "à vérifier",
  validated: "validé",
  manual: "manuel",
  skipped: "ignoré",
};

export function filterRooms(rooms: readonly RoomSummary[], status: RoomStatus | "all", query: string): RoomSummary[] {
  const q = query.trim().toLowerCase();
  return rooms.filter((r) => (status === "all" || r.status === status) && (q === "" || r.name.toLowerCase().includes(q)));
}

export function countByStatus(rooms: readonly RoomSummary[]): Record<RoomStatus | "all", number> {
  const c = { all: rooms.length, todo: 0, auto: 0, review: 0, validated: 0, manual: 0, skipped: 0 };
  for (const r of rooms) c[r.status]++;
  return c;
}

export class RoomList {
  private rooms: RoomSummary[] = [];
  private status: RoomStatus | "all" = "all";
  private query = "";
  private selected: string | null = null;

  constructor(
    private root: HTMLElement,
    private filter: HTMLSelectElement,
    private search: HTMLInputElement,
    private onSelect: (name: string) => void,
  ) {
    filter.addEventListener("change", () => {
      this.status = filter.value as RoomStatus | "all";
      this.render();
    });
    search.addEventListener("input", () => {
      this.query = search.value;
      this.render();
    });
  }

  setRooms(rooms: RoomSummary[]): void {
    this.rooms = rooms;
    this.selected = null;
    const counts = countByStatus(rooms);
    this.filter.replaceChildren(
      new Option(`Tous (${counts.all})`, "all"),
      ...(Object.keys(STATUS_LABELS) as RoomStatus[]).map((s) => new Option(`${STATUS_LABELS[s]} (${counts[s]})`, s)),
    );
    this.filter.value = this.status;
    this.render();
  }

  /** Met à jour les résumés (nombre de places, statut…) en gardant filtre et sélection. */
  refresh(rooms: RoomSummary[]): void {
    this.rooms = rooms;
    const counts = countByStatus(rooms);
    [...this.filter.options].forEach((o) => {
      const key = o.value as RoomStatus | "all";
      o.textContent = `${key === "all" ? "Tous" : STATUS_LABELS[key]} (${counts[key]})`;
    });
    this.render();
  }

  /** Salle voisine dans la liste affichée (filtres appliqués), ou null en bout de liste. */
  neighbor(name: string, delta: 1 | -1): string | null {
    const shown = filterRooms(this.rooms, this.status, this.query);
    const i = shown.findIndex((r) => r.name === name);
    return shown[i + delta]?.name ?? null;
  }

  select(name: string): void {
    this.selected = name;
    this.render();
    this.root.querySelector<HTMLElement>(`[data-name="${CSS.escape(name)}"]`)?.scrollIntoView({ block: "nearest" });
  }

  private render(): void {
    const shown = filterRooms(this.rooms, this.status, this.query);
    if (this.rooms.length === 0) {
      this.root.replaceChildren(el("p", "empty", "Aucun dossier ouvert."));
      return;
    }
    if (shown.length === 0) {
      this.root.replaceChildren(el("p", "empty", "Aucune salle ne correspond."));
      return;
    }
    this.root.replaceChildren(
      ...shown.map((r) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "room" + (r.name === this.selected ? " selected" : "");
        b.dataset.name = r.name;
        if (r.name === this.selected) b.setAttribute("aria-current", "true");
        b.append(
          el("span", "room-name", r.name),
          el("span", `badge s-${r.status}`, STATUS_LABELS[r.status]),
          el("span", "room-count", r.points > 0 ? `${r.points} pl.` : ""),
        );
        if (r.error) b.append(el("span", "room-warn", `room.json invalide : ${r.error}`));
        else if (!r.hasImage) b.append(el("span", "room-warn", "image manquante"));
        b.addEventListener("click", () => {
          this.selected = r.name;
          this.render();
          this.onSelect(r.name);
        });
        return b;
      }),
    );
  }
}

function el(tag: string, cls: string, text: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}
