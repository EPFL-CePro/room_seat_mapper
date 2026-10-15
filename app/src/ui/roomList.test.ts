import { describe, expect, it } from "vitest";
import type { RoomSummary } from "../storage/types";
import { countByStatus, filterRooms } from "./roomList";

const mk = (name: string, status: RoomSummary["status"]): RoomSummary => ({ name, status, points: 0, note: "", hasImage: true });
const rooms = [mk("AAC_014", "todo"), mk("AAC_020", "done"), mk("CE_1_1", "todo"), mk("BC_01", "todo")];

describe("liste des salles", () => {
  it("filtre par statut", () => expect(filterRooms(rooms, "todo", "").map((r) => r.name)).toEqual(["AAC_014", "CE_1_1", "BC_01"]));
  it("recherche insensible à la casse", () => expect(filterRooms(rooms, "all", "aac").map((r) => r.name)).toEqual(["AAC_014", "AAC_020"]));
  it("statut + recherche", () => expect(filterRooms(rooms, "todo", "bc").map((r) => r.name)).toEqual(["BC_01"]));
  it("comptage", () => expect(countByStatus(rooms)).toEqual({ all: 4, todo: 3, done: 1 }));
});
