// Modèle `room.json` (SPEC.md §3), validation et export CSV `x,y,label` (contrat room_plans).
// Doit se comporter comme room_seat_mapper/roomfile.py (vecteurs : tests/vectors/csv.json).

export const SCHEMA_VERSION = 1;
export const STATUSES = ["todo", "done"] as const;
/** Anciens statuts (fichiers créés avant la simplification) : « validated » devient « done », tous les autres « todo ». */
const LEGACY_STATUSES = new Map<string, (typeof STATUSES)[number]>([
  ["auto", "todo"], ["review", "todo"], ["manual", "todo"], ["skipped", "todo"], ["validated", "done"],
]);
export const SOURCES = ["auto", "manual"] as const;
export const NUMBERING_MODES = ["snake", "click-order", "manual"] as const;
export const STARTS = ["right", "left", "top", "bottom", "inner", "outer"] as const;
export const AXES = ["columns", "rows"] as const;
export const ROW_KINDS = ["straight", "radial"] as const;
export const DIRECTIONS = ["asc", "desc"] as const;
export const SEAT_KINDS = ["table", "bench"] as const;
export const ZONE_KINDS = ["include", "exclude"] as const;

export type XY = readonly [number, number];

export interface RoomPoint {
  id: string;
  x: number;
  y: number;
  label: number;
  source: (typeof SOURCES)[number];
}

export interface Room {
  version: 1;
  id: string;
  image: { file: string; width: number; height: number };
  status: (typeof STATUSES)[number];
  note?: string;
  /** Commentaire libre saisi dans l'application (jamais modifié par la détection). */
  comment?: string;
  seatModel: { kind: (typeof SEAT_KINDS)[number]; stride: number };
  points: RoomPoint[];
  numbering: {
    mode: (typeof NUMBERING_MODES)[number];
    start: (typeof STARTS)[number];
    axis: (typeof AXES)[number];
    direction: (typeof DIRECTIONS)[number];
    rows: (typeof ROW_KINDS)[number];
    center: XY | null;
  };
  zones?: { kind: (typeof ZONE_KINDS)[number]; polygon: XY[] }[];
  [extra: string]: unknown;
}

export class RoomFileError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join("; "));
    this.name = "RoomFileError";
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);
const isXY = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && v.every(isNum);
const oneOf = (list: readonly string[], v: unknown): boolean => typeof v === "string" && list.includes(v);

export function newRoom(id: string, imageFile: string, width: number, height: number): Room {
  return {
    version: 1,
    id,
    image: { file: imageFile, width, height },
    status: "todo",
    note: "",
    seatModel: { kind: "table", stride: 1 },
    points: [],
    numbering: { mode: "snake", start: "right", axis: "columns", direction: "asc", rows: "straight", center: null },
    zones: [],
  };
}

/** Liste des problèmes (vide si valide). Ne modifie pas `data`. */
export function validateRoom(data: unknown): string[] {
  if (!isObj(data)) return ["la racine doit être un objet"];
  if (data.version !== SCHEMA_VERSION) return [`version ${JSON.stringify(data.version)} non gérée (attendu ${SCHEMA_VERSION})`];
  const err: string[] = [];
  if (typeof data.id !== "string" || data.id === "") err.push("id : chaîne non vide requise");

  let w: number | null = null;
  let h: number | null = null;
  const img = data.image;
  if (!isObj(img)) err.push("image : objet requis");
  else {
    if (typeof img.file !== "string" || img.file === "") err.push("image.file : chaîne non vide requise");
    if (isInt(img.width) && img.width > 0 && isInt(img.height) && img.height > 0) {
      w = img.width;
      h = img.height;
    } else err.push("image.width/height : entiers > 0 requis");
  }
  if (!oneOf(STATUSES, data.status) && !(typeof data.status === "string" && LEGACY_STATUSES.has(data.status))) err.push(`status : ${JSON.stringify(data.status)} inconnu`);
  if ("note" in data && typeof data.note !== "string") err.push("note : chaîne requise");
  if ("comment" in data && typeof data.comment !== "string") err.push("comment : chaîne requise");

  const sm = data.seatModel;
  if (!isObj(sm) || !oneOf(SEAT_KINDS, sm.kind)) err.push("seatModel.kind : table ou bench");
  else if (!(isInt(sm.stride) && sm.stride >= 1)) err.push("seatModel.stride : entier >= 1");

  const num = data.numbering;
  if (!isObj(num)) err.push("numbering : objet requis");
  else {
    for (const [field, allowed] of [
      ["mode", NUMBERING_MODES], ["start", STARTS], ["axis", AXES], ["direction", DIRECTIONS], ["rows", ROW_KINDS],
    ] as const)
      if (!oneOf(allowed, num[field])) err.push(`numbering.${field} : ${JSON.stringify(num[field])} inconnu`);
    const center = num.center;
    if (center !== null && center !== undefined && !isXY(center)) err.push("numbering.center : null ou [x, y]");
    if (num.rows === "radial") {
      if (center === null || center === undefined) err.push("numbering.center : requis pour des rangées courbes");
      if (num.start !== "inner" && num.start !== "outer") err.push("numbering.start : inner/outer pour des rangées courbes");
    } else if (num.rows === "straight" && (num.start === "inner" || num.start === "outer"))
      err.push("numbering.start : right/left/top/bottom pour des rangées droites");
  }

  const pts = data.points;
  if (!Array.isArray(pts)) err.push("points : liste requise");
  else {
    const ids = new Set<string>();
    const labels = new Set<number>();
    pts.forEach((p: unknown, k) => {
      const tag = `points[${k}]`;
      if (!isObj(p)) return void err.push(`${tag} : objet requis`);
      if (typeof p.id !== "string" || p.id === "") err.push(`${tag}.id : chaîne non vide requise`);
      else if (ids.has(p.id)) err.push(`${tag}.id : ${JSON.stringify(p.id)} en double`);
      else ids.add(p.id);
      for (const [c, lim] of [["x", w], ["y", h]] as const) {
        const v = p[c];
        if (!isNum(v)) err.push(`${tag}.${c} : nombre requis`);
        else if (lim !== null && !(v >= 0 && v <= lim)) err.push(`${tag}.${c} : ${v} hors de l'image (0..${lim})`);
      }
      const lab = p.label;
      if (!(isInt(lab) && lab >= 1)) err.push(`${tag}.label : entier >= 1 requis`);
      else if (labels.has(lab)) err.push(`${tag}.label : ${lab} en double`);
      else labels.add(lab);
      if (!oneOf(SOURCES, p.source)) err.push(`${tag}.source : ${JSON.stringify(p.source)} inconnu`);
    });
  }

  const zones = data.zones ?? [];
  if (!Array.isArray(zones)) err.push("zones : liste requise");
  else
    zones.forEach((z: unknown, k) => {
      const ok = isObj(z) && oneOf(ZONE_KINDS, z.kind) && Array.isArray(z.polygon) && z.polygon.length >= 3 && z.polygon.every(isXY);
      if (!ok) err.push(`zones[${k}] : {kind: include|exclude, polygon: >= 3 points} requis`);
    });
  return err;
}

export function checkRoom(data: unknown): Room {
  const errors = validateRoom(data);
  if (errors.length > 0) throw new RoomFileError(errors);
  const room = data as Room;
  const status = LEGACY_STATUSES.get(room.status as string);
  return status ? { ...room, status } : room;
}

/** Arrondi « demi vers le haut » (identique à roomfile.js_round côté Python). */
export function jsRound(v: number): number {
  return Math.floor(v + 0.5);
}

/** CSV `x,y,label` : x,y entiers (pixels image), labels exactement 1..N, trié par label. */
export function roomToCsv(data: unknown): string {
  const room = checkRoom(data);
  const pts = [...room.points].sort((a, b) => a.label - b.label);
  if (!pts.every((p, i) => p.label === i + 1))
    throw new RoomFileError(["export impossible : les labels doivent être 1..N sans trou ni doublon"]);
  return "x,y,label\n" + pts.map((p) => `${jsRound(p.x)},${jsRound(p.y)},${p.label}\n`).join("");
}
