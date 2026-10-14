// Projet dans un dossier du disque via File System Access (Chromium) : lecture de images/ et rooms/, écriture
// directe de rooms/, coords/ et check/. Écrit contre des interfaces minimales pour pouvoir être testé sans navigateur.
import { openFiles, type PickedFile } from "./files";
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

export function makeWriter(root: DirHandleLike): ProjectWriter {
  return {
    writeRoom: (name, json) => writeFile(root, "rooms", `${name}.room.json`, json),
    async writeOutputs(name, csv, check) {
      await writeFile(root, "coords", `${name}.csv`, csv);
      await writeFile(root, "check", `${name}.jpg`, check);
    },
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
