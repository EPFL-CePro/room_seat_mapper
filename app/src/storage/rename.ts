// Renommage d'une salle : règle du nouveau nom (identique au serveur, room_seat_mapper/server.py ROOM_RE) et liste
// des fichiers concernés.

export const ROOM_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const IMAGE_EXT = [".jpg", ".jpeg", ".png", ".webp"];

/** Fichiers d'une salle hors image : [sous-dossier, suffixe]. */
export const ROOM_FILES: readonly [string, string][] = [
  ["rooms", ".room.json"], ["coords", ".csv"], ["check", ".jpg"], ["numbered", "_numbered.jpg"],
];

export const TRASH = "deleted";

/** Horodatage local AAAAMMJJ-HHMMSS (nom du dossier de corbeille, comme le serveur). */
export function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Message d'erreur, ou null si `to` est un nouveau nom acceptable pour `from`. */
export function checkNewName(from: string, to: string, existing: readonly string[]): string | null {
  if (to === from) return "C'est déjà son nom.";
  if (!ROOM_NAME_RE.test(to)) return "Nom invalide : lettres, chiffres, « _ » et « - » seulement (64 au plus), sans espace ni point.";
  const clash = existing.find((n) => n !== from && n.toLowerCase() === to.toLowerCase());
  if (clash) return `La salle « ${clash} » existe déjà.`;
  return null;
}

/** room.json renommé : `id` et `image.file` mis à jour, le reste intact. Texte illisible : renvoyé tel quel. */
export function renamedRoomJson(text: string, to: string, imageFile: string): string {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (!data || typeof data !== "object" || Array.isArray(data)) return text;
    data.id = to;
    if (data.image && typeof data.image === "object") (data.image as Record<string, unknown>).file = imageFile;
    return JSON.stringify(data, null, 2) + "\n";
  } catch {
    return text;
  }
}
