import { describe, expect, it } from "vitest";
import { newRoom } from "../model/room";
import { indexFiles, openFiles, type PickedFile } from "./files";

const f = (path: string, content = ""): PickedFile => ({ path, file: new Blob([content]) });
const roomJson = (id: string, status = "auto", n = 0) => {
  const r = newRoom(id, `${id}.jpg`, 1000, 1000);
  r.status = status as never;
  r.points = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, x: 1, y: 1, label: i + 1, source: "auto" as const }));
  return JSON.stringify(r);
};

describe("indexFiles", () => {
  it("projet complet : ignore check/ et coords/", () => {
    const m = indexFiles([
      f("proj/images/A.jpg"), f("proj/check/A.jpg"), f("proj/coords/A.csv"), f("proj/rooms/A.room.json"),
      f("proj/images/B.JPEG"), f("proj/rooms.json"), f("proj/.DS_Store"),
    ]);
    expect([...m.keys()].sort()).toEqual(["A", "B"]);
    expect(m.get("A")?.image).toBeDefined();
    expect(m.get("A")?.room).toBeDefined();
    expect(m.get("B")?.room).toBeUndefined();
  });
  it("sélection à plat", () => {
    const m = indexFiles([f("X.png"), f("X.room.json"), f("notes.txt")]);
    expect([...m.keys()]).toEqual(["X"]);
  });
  it("accepte les images WebP", () => {
    const m = indexFiles([f("images/W.webp"), f("rooms/W.room.json"), f("images/V.WEBP")]);
    expect([...m.keys()].sort()).toEqual(["V", "W"]);
    expect(m.get("W")?.image).toBeDefined();
  });
  it("une image de check/ seule n'est pas une salle", () => {
    expect(indexFiles([f("check/Z.jpg")]).size).toBe(0);
  });
});

describe("openFiles", () => {
  it("résume les salles, sans room.json = todo", async () => {
    const p = await openFiles([
      f("images/A.jpg"), f("rooms/A.room.json", roomJson("A", "validated", 3)), f("images/B.jpg"),
    ]);
    expect(p.summaries).toEqual([
      { name: "A", status: "done", points: 3, note: "", hasImage: true },
      { name: "B", status: "todo", points: 0, note: "", hasImage: true },
    ]);
    expect((await p.getRoom("A"))?.points).toHaveLength(3);
    expect(await p.getRoom("B")).toBeNull();
    expect(await p.getImage("B")).toBeInstanceOf(Blob);
    expect(await p.getImage("nope")).toBeNull();
  });
  it("room.json invalide ou illisible : signalé, pas de plantage", async () => {
    const p = await openFiles([
      f("images/A.jpg"), f("rooms/A.room.json", '{"version": 9}'),
      f("images/B.jpg"), f("rooms/B.room.json", "{oops"),
    ]);
    expect(p.summaries[0]?.error).toContain("version");
    expect(p.summaries[1]?.error).toContain("JSON illisible");
    expect(await p.getRoom("A")).toBeNull();
  });
  it("salle avec room.json mais sans image", async () => {
    const p = await openFiles([f("rooms/A.room.json", roomJson("A"))]);
    expect(p.summaries[0]?.hasImage).toBe(false);
  });
});
