// Projet à partir d'une liste de fichiers (<input webkitdirectory> ou sélection multiple) : fonctionne sur
// Chromium et Firefox. Les images de contrôle (check/) et les CSV (coords/) ne sont jamais prises pour des
// images de base.
import { checkRoom, RoomFileError, type Room } from "../model/room";
import type { Project, RoomSummary } from "./types";

const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

/**
 * Ordre « naturel » des noms de salles : les nombres sont comparés comme des nombres (CM_1_2 avant CM_1_105),
 * sans tenir compte des majuscules ; à égalité, ordre binaire pour rester déterministe.
 */
export function compareRoomNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export interface PickedFile {
  /** Chemin relatif (webkitRelativePath) ou simple nom si la sélection est « à plat ». */
  path: string;
  file: Blob;
}

const IMAGE_RE = /\.(jpe?g|png|webp)$/i;
const ROOM_RE = /\.room\.json$/i;
const IGNORED_DIRS = new Set(["check", "coords"]);

interface Entry {
  image?: Blob;
  room?: Blob;
}

export function indexFiles(items: readonly PickedFile[]): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const { path, file } of items) {
    const parts = path.split("/").filter(Boolean);
    const filename = parts[parts.length - 1];
    if (!filename || filename.startsWith(".")) continue;
    if (parts.slice(0, -1).some((d) => IGNORED_DIRS.has(d.toLowerCase()))) continue;
    let name: string;
    let kind: keyof Entry;
    if (ROOM_RE.test(filename)) {
      name = filename.replace(ROOM_RE, "");
      kind = "room";
    } else if (IMAGE_RE.test(filename)) {
      name = filename.replace(IMAGE_RE, "");
      kind = "image";
    } else continue;
    const entry = out.get(name) ?? {};
    entry[kind] = file;
    out.set(name, entry);
  }
  return out;
}

async function readRoomFile(blob: Blob): Promise<{ room: Room } | { error: string }> {
  try {
    return { room: checkRoom(JSON.parse(await blob.text())) };
  } catch (e) {
    if (e instanceof RoomFileError) return { error: e.errors.slice(0, 3).join(" ; ") };
    return { error: `JSON illisible : ${(e as Error).message}` };
  }
}

export async function openFiles(items: readonly PickedFile[]): Promise<Project> {
  const index = indexFiles(items);
  const rooms = new Map<string, Room>();
  const summaries: RoomSummary[] = [];
  for (const name of [...index.keys()].sort(compareRoomNames)) {
    const e = index.get(name)!;
    const s: RoomSummary = { name, status: "todo", points: 0, note: "", hasImage: !!e.image };
    if (e.room) {
      const r = await readRoomFile(e.room);
      if ("room" in r) {
        rooms.set(name, r.room);
        s.status = r.room.status;
        s.points = r.room.points.length;
        s.note = r.room.note ?? "";
      } else s.error = r.error;
    }
    summaries.push(s);
  }
  return {
    summaries,
    getImage: async (name) => index.get(name)?.image ?? null,
    getRoom: async (name) => rooms.get(name) ?? null,
    writer: null,
  };
}
