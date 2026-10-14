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
