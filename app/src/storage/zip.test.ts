import { describe, expect, it } from "vitest";
import { crc32, makeZip } from "./zip";

const enc = new TextEncoder();

describe("zip", () => {
  it("CRC-32 de référence", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
  it("structure : en-têtes, répertoire central, fin d'archive", () => {
    const zip = makeZip([
      { path: "coords/é.csv", data: enc.encode("x,y,label\n1,2,1\n") },
      { path: "rooms/A.room.json", data: new Uint8Array([1, 2, 3]) },
    ]);
    const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const eocd = zip.length - 22;
    expect(v.getUint32(eocd, true)).toBe(0x06054b50);
    expect(v.getUint16(eocd + 10, true)).toBe(2);
    const cdOffset = v.getUint32(eocd + 16, true);
    expect(v.getUint32(cdOffset, true)).toBe(0x02014b50);
    // le répertoire central pointe sur les bons en-têtes locaux
    const nameLen0 = v.getUint16(cdOffset + 28, true);
    const second = cdOffset + 46 + nameLen0;
    expect(v.getUint32(second, true)).toBe(0x02014b50);
    expect(v.getUint32(v.getUint32(second + 42, true), true)).toBe(0x04034b50);
    expect(v.getUint32(cdOffset + 16, true)).toBe(crc32(enc.encode("x,y,label\n1,2,1\n")));
  });
  it("archive vide", () => {
    const zip = makeZip([]);
    expect(zip.length).toBe(22);
  });
});
