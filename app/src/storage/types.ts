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

/** Projet ouvert : lecture seule en J2 (l'écriture arrive avec l'édition, J3). */
export interface Project {
  summaries: RoomSummary[];
  getImage(name: string): Promise<Blob | null>;
  /** null si la salle n'a pas (encore) de room.json valide. */
  getRoom(name: string): Promise<Room | null>;
}
