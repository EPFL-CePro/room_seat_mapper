import { describe, expect, it } from "vitest";
import type { RoomSummary } from "../storage/types";
import { countByStatus, filterRooms } from "./roomList";

const mk = (name: string, status: RoomSummary["status"]): RoomSummary => ({ name, status, points: 0, note: "", hasImage: true });
const rooms = [mk("AAC_014", "auto"), mk("AAC_020", "validated"), mk("CE_1_1", "skipped"), mk("BC_01", "auto")];

describe("liste des salles", () => {
  it("filtre par statut", () => expect(filterRooms(rooms, "auto", "").map((r) => r.name)).toEqual(["AAC_014", "BC_01"]));
  it("recherche insensible à la casse", () => expect(filterRooms(rooms, "all", "aac").map((r) => r.name)).toEqual(["AAC_014", "AAC_020"]));
  it("statut + recherche", () => expect(filterRooms(rooms, "auto", "bc").map((r) => r.name)).toEqual(["BC_01"]));
  it("comptage", () => expect(countByStatus(rooms)).toMatchObject({ all: 4, auto: 2, validated: 1, skipped: 1, todo: 0 }));
});
