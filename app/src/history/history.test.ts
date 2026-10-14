import { describe, expect, it } from "vitest";
import { History } from "./history";

describe("History", () => {
  it("annuler / rétablir", () => {
    const h = new History(1);
    h.push(2);
    h.push(3);
    expect([h.present, h.canUndo, h.canRedo]).toEqual([3, true, false]);
    h.undo();
    h.undo();
    expect([h.present, h.canUndo, h.canRedo]).toEqual([1, false, true]);
    expect(h.undo()).toBe(false);
    h.redo();
    expect(h.present).toBe(2);
  });
  it("un nouveau changement efface l'avenir", () => {
    const h = new History(1);
    h.push(2);
    h.undo();
    h.push(9);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBe(false);
  });
  it("ignore un push identique", () => {
    const h = new History(1);
    h.push(1);
    expect(h.canUndo).toBe(false);
  });
  it("un glisser = une seule entrée", () => {
    const h = new History(0);
    h.begin();
    for (const v of [1, 2, 3, 4]) h.transient(v);
    h.commit();
    expect(h.present).toBe(4);
    h.undo();
    expect(h.present).toBe(0);
    expect(h.canUndo).toBe(false);
  });
  it("un glisser sans changement ne crée pas d'entrée", () => {
    const h = new History(5);
    h.begin();
    h.commit();
    expect(h.canUndo).toBe(false);
  });
  it("annuler un glisser", () => {
    const h = new History(0);
    h.begin();
    h.transient(7);
    h.cancel();
    expect(h.present).toBe(0);
    expect(h.canUndo).toBe(false);
  });
  it("undo pendant un glisser abandonne le glisser puis recule", () => {
    const h = new History(0);
    h.push(1);
    h.begin();
    h.transient(2);
    h.undo();
    expect(h.present).toBe(0);
    expect(h.inTransient).toBe(false);
  });
  it("limite la profondeur", () => {
    const h = new History(0, 3);
    for (let i = 1; i <= 10; i++) h.push(i);
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(3);
  });
  it("transient sans begin est une erreur", () => {
    expect(() => new History(0).transient(1)).toThrow();
  });
});
