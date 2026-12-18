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
  /** Renomme tous les fichiers de la salle (image, room.json, coords, check, numbered). Tout ou rien. */
  renameRoom(from: string, to: string): Promise<void>;
  /** Met la salle à la corbeille : ses fichiers vont dans deleted/<salle>-<date>/ (rien n'est effacé). Renvoie ce dossier. */
  deleteRoom(name: string): Promise<string>;
}

/** Projet ouvert. `writer` est null quand le navigateur n'écrit pas dans le dossier (Firefox) : export en zip. */
export interface Project {
  summaries: RoomSummary[];
  getImage(name: string): Promise<Blob | null>;
  /** null si la salle n'a pas (encore) de room.json valide. */
  getRoom(name: string): Promise<Room | null>;
  writer: ProjectWriter | null;
}
