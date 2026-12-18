// Projet servi par le serveur local (`python -m room_seat_mapper serve`, lancé par start.sh) : pas de fenêtre de choix de
// dossier, lecture et écriture directes dans tous les navigateurs. Renvoie null si aucun serveur de projet ne répond
// (page ouverte autrement : serveur de développement, fichier statique…).
import { openFiles, type PickedFile } from "./files";
import type { Project, ProjectWriter } from "./types";

interface Listing {
  rooms: { name: string; image: string; room: string | null }[];
}

async function put(url: string, body: Blob | string): Promise<void> {
  const res = await fetch(url, { method: "PUT", body });
  if (!res.ok) throw new Error(`Enregistrement refusé par le serveur (${res.status}) : ${(await res.text()).slice(0, 200)}`);
}

export function makeHttpWriter(base = ""): ProjectWriter {
  const url = (dir: string, file: string) => `${base}/data/${dir}/${encodeURIComponent(file)}`;
  return {
    writeRoom: (name, json) => put(url("rooms", `${name}.room.json`), json),
    async writeOutputs(name, csv, check) {
      await put(url("coords", `${name}.csv`), csv);
      await put(url("check", `${name}.jpg`), check);
    },
    async renameRoom(from, to) {
      const res = await fetch(`${base}/api/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
      });
      if (!res.ok) throw new Error((await res.text()).slice(0, 300) || `renommage refusé (${res.status})`);
    },
    async deleteRoom(name) {
      const res = await fetch(`${base}/api/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) throw new Error((await res.text()).slice(0, 300) || `suppression refusée (${res.status})`);
      return ((await res.json()) as { trash: string }).trash;
    },
  };
}

export async function openServerProject(base = ""): Promise<Project | null> {
  let listing: Listing;
  try {
    const res = await fetch(`${base}/api/project`, { headers: { Accept: "application/json" } });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return null;
    listing = (await res.json()) as Listing;
  } catch {
    return null;
  }
  const images = new Map<string, string>();
  const picked: PickedFile[] = [];
  for (const r of listing.rooms) {
    images.set(r.name, r.image);
    picked.push({ path: `images/${r.image}`, file: new Blob([]) }); // les plans sont chargés à la demande (getImage)
    if (r.room !== null) picked.push({ path: `rooms/${r.name}.room.json`, file: new Blob([r.room]) });
  }
  const project = await openFiles(picked);
  return {
    ...project,
    async getImage(name) {
      const file = images.get(name);
      if (!file) return null;
      const res = await fetch(`${base}/data/images/${encodeURIComponent(file)}`);
      return res.ok ? res.blob() : null;
    },
    writer: makeHttpWriter(base),
  };
}

/**
 * Surveille les changements de fichiers signalés par le serveur (`/api/changes`). `onChange` est appelé à chaque nouveau
 * changement ; s'il renvoie false (rechargement impossible pour l'instant), il sera rappelé au prochain tour.
 * Les erreurs réseau (serveur arrêté, redémarré) sont ignorées. Renvoie une fonction qui arrête la surveillance.
 */
export function watchServerChanges(onChange: () => Promise<boolean>, { base = "", intervalMs = 2000 } = {}): () => void {
  let known: number | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    try {
      const res = await fetch(`${base}/api/changes`, { headers: { Accept: "application/json" } });
      if (res.ok) {
        const { generation } = (await res.json()) as { generation: number };
        if (known === null) known = generation;
        else if (generation !== known && !stopped && (await onChange())) known = generation;
      }
    } catch {
      // serveur momentanément injoignable : on réessaie au prochain tour
    }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
