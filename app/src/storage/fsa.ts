// Projet dans un dossier du disque via File System Access (Chromium) : lecture de images/ et rooms/, écriture
// directe de rooms/, coords/ et check/. Écrit contre des interfaces minimales pour pouvoir être testé sans navigateur.
import { openFiles, type PickedFile } from "./files";
import { IMAGE_EXT, ROOM_FILES, TRASH, renamedRoomJson, stamp } from "./rename";
import type { Project, ProjectWriter } from "./types";

export interface WritableLike {
  write(data: Blob | string): Promise<void>;
  close(): Promise<void>;
}
export interface FileHandleLike {
  kind: "file";
  getFile(): Promise<File>;
  createWritable(): Promise<WritableLike>;
}
export interface DirHandleLike {
  kind: "directory";
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandleLike>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandleLike>;
  entries(): AsyncIterable<[string, FileHandleLike | DirHandleLike]>;
  removeEntry(name: string): Promise<void>;
}

export function fsaSupported(): boolean {
  return typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

/** Ouvre le sélecteur de dossier (autorisation lecture + écriture). Lève AbortError si l'utilisateur annule. */
export async function pickProjectDirectory(): Promise<DirHandleLike> {
  const picker = (globalThis as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandleLike> }).showDirectoryPicker;
  return picker({ mode: "readwrite" });
}

async function optionalDir(root: DirHandleLike, name: string): Promise<DirHandleLike | null> {
  try {
    return await root.getDirectoryHandle(name);
  } catch (e) {
    if ((e as Error).name === "NotFoundError") return null;
    throw e;
  }
}

async function listFiles(dir: DirHandleLike, prefix: string): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  for await (const [name, h] of dir.entries()) if (h.kind === "file") out.push({ path: `${prefix}/${name}`, file: await h.getFile() });
  return out;
}

async function writeFile(dir: DirHandleLike, sub: string, name: string, data: Blob | string): Promise<void> {
  const d = await dir.getDirectoryHandle(sub, { create: true });
  const fh = await d.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  try {
    await w.write(data);
  } finally {
    await w.close();
  }
}

async function fileNames(dir: DirHandleLike | null): Promise<string[]> {
  const out: string[] = [];
  if (dir) for await (const [name, h] of dir.entries()) if (h.kind === "file") out.push(name);
  return out;
}

/**
 * Renomme une salle dans le dossier : chaque fichier est copié sous le nouveau nom, puis les anciens sont supprimés
 * (pas de « déplacer » portable dans File System Access). Si une copie échoue, les copies faites sont retirées et
 * rien ne change. Un changement de casse seul est refusé : sur un disque insensible à la casse, supprimer l'ancien
 * nom supprimerait aussi le nouveau.
 */
async function renameInDirectory(root: DirHandleLike, from: string, to: string): Promise<void> {
  if (from.toLowerCase() === to.toLowerCase())
    throw new Error("changer seulement les majuscules n'est pas possible dans ce mode : passez par un autre nom");
  const images = await optionalDir(root, "images");
  const imageNames = (await fileNames(images)).filter((n) => {
    const dot = n.lastIndexOf(".");
    return dot > 0 && n.slice(0, dot) === from && IMAGE_EXT.includes(n.slice(dot).toLowerCase());
  });
  if (!images || imageNames.length === 0) throw new Error(`image de « ${from} » introuvable`);
  // plan : [dossier, ancien nom, nouveau nom]
  const plan: [string, string, string][] = imageNames.map((n) => ["images", n, to + n.slice(from.length)]);
  for (const [sub, suffix] of ROOM_FILES) {
    const d = await optionalDir(root, sub);
    if ((await fileNames(d)).includes(from + suffix)) plan.push([sub, from + suffix, to + suffix]);
  }
  // aucun fichier du nouveau nom ne doit exister (y compris une image d'une autre extension)
  for (const [sub, , dst] of plan)
    if ((await fileNames(await optionalDir(root, sub))).includes(dst)) throw new Error(`« ${sub}/${dst} » existe déjà : choisissez un autre nom`);
  if ((await fileNames(images)).some((n) => n.slice(0, n.lastIndexOf(".")) === to)) throw new Error(`une image « ${to}.… » existe déjà`);

  const mainImage = plan[0]![2];
  const written: [string, string][] = [];
  try {
    for (const [sub, src, dst] of plan) {
      const d = await root.getDirectoryHandle(sub);
      let data: Blob | string = await (await d.getFileHandle(src)).getFile();
      if (sub === "rooms") data = renamedRoomJson(await data.text(), to, mainImage);
      await writeFile(root, sub, dst, data);
      written.push([sub, dst]);
    }
  } catch (e) {
    for (const [sub, dst] of written) await (await root.getDirectoryHandle(sub)).removeEntry(dst).catch(() => {});
    throw new Error(`échec du renommage, rien n'a changé : ${(e as Error).message}`);
  }
  for (const [sub, src] of plan) await (await root.getDirectoryHandle(sub)).removeEntry(src);
}

/**
 * Met une salle à la corbeille : chaque fichier est copié dans deleted/<salle>-<date>/<sous-dossier>/, puis les
 * originaux sont supprimés. Si une copie échoue, aucun original n'est supprimé.
 */
async function deleteInDirectory(root: DirHandleLike, name: string, now = new Date()): Promise<string> {
  const files: [string, string][] = [];
  for (const n of await fileNames(await optionalDir(root, "images"))) {
    const dot = n.lastIndexOf(".");
    if (dot > 0 && n.slice(0, dot) === name && IMAGE_EXT.includes(n.slice(dot).toLowerCase())) files.push(["images", n]);
  }
  if (files.length === 0) throw new Error(`image de « ${name} » introuvable`);
  for (const [sub, suffix] of ROOM_FILES)
    if ((await fileNames(await optionalDir(root, sub))).includes(name + suffix)) files.push([sub, name + suffix]);
  const trashRoot = await root.getDirectoryHandle(TRASH, { create: true });
  const taken = new Set((await (async () => { const o: string[] = []; for await (const [n] of trashRoot.entries()) o.push(n); return o; })()));
  let folder = `${name}-${stamp(now)}`;
  for (let k = 2; taken.has(folder); k++) folder = `${name}-${stamp(now)}-${k}`;
  const dest = await trashRoot.getDirectoryHandle(folder, { create: true });
  try {
    for (const [sub, n] of files) {
      const data = await (await (await root.getDirectoryHandle(sub)).getFileHandle(n)).getFile();
      await writeFile(dest, sub, n, data);
    }
  } catch (e) {
    throw new Error(`échec de la suppression, rien n'a été supprimé : ${(e as Error).message}`);
  }
  for (const [sub, n] of files) await (await root.getDirectoryHandle(sub)).removeEntry(n);
  return `${TRASH}/${folder}`;
}

export function makeWriter(root: DirHandleLike): ProjectWriter {
  return {
    writeRoom: (name, json) => writeFile(root, "rooms", `${name}.room.json`, json),
    async writeOutputs(name, csv, check) {
      await writeFile(root, "coords", `${name}.csv`, csv);
      await writeFile(root, "check", `${name}.jpg`, check);
    },
    renameRoom: (from, to) => renameInDirectory(root, from, to),
    deleteRoom: (name) => deleteInDirectory(root, name),
  };
}

export async function openDirectory(root: DirHandleLike): Promise<Project> {
  const images = await optionalDir(root, "images");
  if (!images) throw new Error("Le dossier choisi ne contient pas de sous-dossier « images/ ».");
  const rooms = await optionalDir(root, "rooms");
  const picked = [...(await listFiles(images, "images")), ...(rooms ? await listFiles(rooms, "rooms") : [])];
  const project = await openFiles(picked);
  return { ...project, writer: makeWriter(root) };
}
