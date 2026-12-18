import { describe, expect, it } from "vitest";
import { newRoom } from "../model/room";
import { makeWriter, openDirectory, type DirHandleLike, type FileHandleLike } from "./fsa";

class MemFile implements FileHandleLike {
  kind = "file" as const;
  constructor(public name: string, public content: Blob = new Blob([])) {}
  async getFile() {
    return new File([this.content], this.name);
  }
  async createWritable() {
    return {
      write: async (d: Blob | string) => void (this.content = new Blob([d])),
      close: async () => {},
    };
  }
}
class MemDir implements DirHandleLike {
  kind = "directory" as const;
  children = new Map<string, MemFile | MemDir>();
  async getDirectoryHandle(name: string, o?: { create?: boolean }) {
    let c = this.children.get(name);
    if (!c) {
      if (!o?.create) throw Object.assign(new Error("absent"), { name: "NotFoundError" });
      c = new MemDir();
      this.children.set(name, c);
    }
    return c as MemDir;
  }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    let c = this.children.get(name);
    if (!c) {
      if (!o?.create) throw Object.assign(new Error("absent"), { name: "NotFoundError" });
      c = new MemFile(name);
      this.children.set(name, c);
    }
    return c as MemFile;
  }
  async *entries(): AsyncIterable<[string, MemFile | MemDir]> {
    yield* this.children.entries();
  }
  async removeEntry(name: string) {
    if (!this.children.delete(name)) throw Object.assign(new Error("absent"), { name: "NotFoundError" });
  }
}

const text = async (d: MemDir, sub: string, name: string) => ((d.children.get(sub) as MemDir).children.get(name) as MemFile).content.text();

describe("dossier de projet (File System Access)", () => {
  it("lit images/ et rooms/, ignore check/ et coords/", async () => {
    const root = new MemDir();
    const images = await root.getDirectoryHandle("images", { create: true });
    (await images.getFileHandle("A.jpg", { create: true }));
    const rooms = await root.getDirectoryHandle("rooms", { create: true });
    const w = await (await rooms.getFileHandle("A.room.json", { create: true })).createWritable();
    await w.write(JSON.stringify(newRoom("A", "A.jpg", 100, 100)));
    await w.close();
    const check = await root.getDirectoryHandle("check", { create: true });
    await check.getFileHandle("A.jpg", { create: true });
    const p = await openDirectory(root);
    expect(p.summaries.map((s) => [s.name, s.status, s.hasImage])).toEqual([["A", "todo", true]]);
    expect(p.writer).not.toBeNull();
  });
  it("refuse un dossier sans images/", async () => {
    await expect(openDirectory(new MemDir())).rejects.toThrow(/images/);
  });
  it("écrit rooms/, coords/ et check/ en créant les dossiers", async () => {
    const root = new MemDir();
    const wr = makeWriter(root);
    await wr.writeRoom("A", '{"x":1}');
    await wr.writeOutputs("A", "x,y,label\n", new Blob(["jpeg"]));
    expect(await text(root, "rooms", "A.room.json")).toBe('{"x":1}');
    expect(await text(root, "coords", "A.csv")).toBe("x,y,label\n");
    expect(await text(root, "check", "A.jpg")).toBe("jpeg");
    // réécriture : remplace, ne concatène pas
    await wr.writeRoom("A", "{}");
    expect(await text(root, "rooms", "A.room.json")).toBe("{}");
  });
});

describe("renommage dans le dossier", () => {
  async function put(root: MemDir, sub: string, name: string, data: string) {
    const d = await root.getDirectoryHandle(sub, { create: true });
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(data);
    await w.close();
  }
  const names = (root: MemDir, sub: string) => [...((root.children.get(sub) as MemDir | undefined)?.children.keys() ?? [])].sort();
  async function project() {
    const root = new MemDir();
    await put(root, "images", "A.webp", "IMG");
    await put(root, "images", "B.jpg", "IMG-B");
    await put(root, "rooms", "A.room.json", JSON.stringify({ ...newRoom("A", "A.webp", 10, 10), comment: "garder" }));
    await put(root, "coords", "A.csv", "x,y,label\n");
    await put(root, "check", "A.jpg", "CHK");
    await put(root, "numbered", "A_numbered.jpg", "NUM");
    return root;
  }

  it("tous les fichiers changent de nom ; room.json mis à jour", async () => {
    const root = await project();
    await makeWriter(root).renameRoom("A", "CE_1_6");
    expect(names(root, "images")).toEqual(["B.jpg", "CE_1_6.webp"]);
    expect(names(root, "rooms")).toEqual(["CE_1_6.room.json"]);
    expect(names(root, "coords")).toEqual(["CE_1_6.csv"]);
    expect(names(root, "check")).toEqual(["CE_1_6.jpg"]);
    expect(names(root, "numbered")).toEqual(["CE_1_6_numbered.jpg"]);
    const room = JSON.parse(await text(root, "rooms", "CE_1_6.room.json"));
    expect([room.id, room.image.file, room.comment]).toEqual(["CE_1_6", "CE_1_6.webp", "garder"]);
    expect(await text(root, "images", "CE_1_6.webp")).toBe("IMG");
  });

  it("refus sans rien toucher : nom pris (même d'une autre extension), casse seule, salle absente", async () => {
    const root = await project();
    const before = JSON.stringify(["images", "rooms", "coords", "check", "numbered"].map((s) => names(root, s)));
    await expect(makeWriter(root).renameRoom("A", "B")).rejects.toThrow(/existe déjà/);
    await expect(makeWriter(root).renameRoom("A", "a")).rejects.toThrow(/majuscules/);
    await expect(makeWriter(root).renameRoom("NOPE", "Z")).rejects.toThrow(/introuvable/);
    await put(root, "check", "Z.jpg", "occupé");
    await expect(makeWriter(root).renameRoom("A", "Z")).rejects.toThrow(/check\/Z.jpg/);
    (root.children.get("check") as MemDir).children.delete("Z.jpg");
    expect(JSON.stringify(["images", "rooms", "coords", "check", "numbered"].map((s) => names(root, s)))).toBe(before);
  });

  it("échec d'une copie : les copies sont retirées, les originaux restent", async () => {
    const root = await project();
    const coords = root.children.get("coords") as MemDir;
    const real = coords.getFileHandle.bind(coords);
    coords.getFileHandle = async (name, o) => {
      if (name === "Z.csv" && o?.create) throw new Error("disque plein");
      return real(name, o);
    };
    await expect(makeWriter(root).renameRoom("A", "Z")).rejects.toThrow(/rien n'a changé/);
    expect(names(root, "images")).toEqual(["A.webp", "B.jpg"]);
    expect(names(root, "rooms")).toEqual(["A.room.json"]);
    expect(names(root, "coords")).toEqual(["A.csv"]);
  });
});

describe("suppression (corbeille) dans le dossier", () => {
  async function put(root: MemDir, sub: string, name: string, data: string) {
    const d = await root.getDirectoryHandle(sub, { create: true });
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(data);
    await w.close();
  }
  const names = (d: MemDir | undefined) => [...(d?.children.keys() ?? [])].sort();
  it("les fichiers vont dans deleted/<salle>-<date>/, avec leurs sous-dossiers ; les autres salles restent", async () => {
    const root = new MemDir();
    await put(root, "images", "A.jpg", "IMG");
    await put(root, "images", "B.jpg", "IMG-B");
    await put(root, "rooms", "A.room.json", "{}");
    await put(root, "coords", "A.csv", "x,y,label\n");
    await put(root, "check", "A.jpg", "CHK");
    const trash = await makeWriter(root).deleteRoom("A");
    expect(trash).toMatch(/^deleted\/A-\d{8}-\d{6}$/);
    expect(names(root.children.get("images") as MemDir)).toEqual(["B.jpg"]);
    expect(names(root.children.get("rooms") as MemDir)).toEqual([]);
    const folder = (root.children.get("deleted") as MemDir).children.get(trash.split("/")[1]!) as MemDir;
    expect(names(folder)).toEqual(["check", "coords", "images", "rooms"]);
    expect(await text(folder, "images", "A.jpg")).toBe("IMG");
    await expect(makeWriter(root).deleteRoom("A")).rejects.toThrow(/introuvable/);
  });
});
