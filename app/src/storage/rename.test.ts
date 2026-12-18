import { describe, expect, it } from "vitest";
import { checkNewName, renamedRoomJson } from "./rename";

describe("renommage : règles", () => {
  it("checkNewName", () => {
    expect(checkNewName("A", "CE_1_6", ["A", "B"])).toBeNull();
    expect(checkNewName("A", "A", ["A"])).toMatch(/déjà son nom/);
    expect(checkNewName("A", "b", ["A", "B"])).toMatch(/« B » existe/);
    expect(checkNewName("lab", "LAB", ["lab"])).toBeNull();          // casse seule : permis ici (le dossier tranche)
    for (const bad of ["", "a b", "a.b", "-a", "é", "x".repeat(65)]) expect(checkNewName("A", bad, [])).toMatch(/invalide/);
  });
  it("renamedRoomJson : id et image.file, le reste intact ; texte illisible inchangé", () => {
    const out = JSON.parse(renamedRoomJson(JSON.stringify({ id: "A", image: { file: "A.jpg", width: 1 }, comment: "x" }), "Z", "Z.jpg"));
    expect(out).toEqual({ id: "Z", image: { file: "Z.jpg", width: 1 }, comment: "x" });
    expect(renamedRoomJson("{oops", "Z", "Z.jpg")).toBe("{oops");
  });
});
