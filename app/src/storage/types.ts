import type { Room } from "../model/room";

export type RoomStatus = Room["status"];

export interface RoomSummary {
  name: string;
  status: RoomStatus;
  points: number;
  note: string;
  hasImage: boolean;
  /** Message si le `room.json` existe mais est invalide. */
  error?: string;
}

/** Écriture directe dans le dossier du projet (Chromium, File System Access). */
export interface ProjectWriter {
  /** rooms/<name>.room.json */
  writeRoom(name: string, json: string): Promise<void>;
  /** coords/<name>.csv et check/<name>.jpg, toujours écrits ensemble. */
  writeOutputs(name: string, csv: string, check: Blob): Promise<void>;
}

/** Projet ouvert. `writer` est null quand le navigateur n'écrit pas dans le dossier (Firefox) : export en zip. */
export interface Project {
  summaries: RoomSummary[];
  getImage(name: string): Promise<Blob | null>;
  /** null si la salle n'a pas (encore) de room.json valide. */
  getRoom(name: string): Promise<Room | null>;
  writer: ProjectWriter | null;
}
