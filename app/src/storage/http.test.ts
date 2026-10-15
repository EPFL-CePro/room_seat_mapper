import { afterEach, describe, expect, it, vi } from "vitest";
import { newRoom } from "../model/room";
import { makeHttpWriter, openServerProject } from "./http";

const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("projet servi par le serveur local", () => {
  it("liste les salles, lit les room.json et charge les plans à la demande", async () => {
    const a = newRoom("A", "A.jpg", 100, 100);
    a.status = "done";
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      if (url === "/api/project") return json({ rooms: [{ name: "A", image: "A.jpg", room: JSON.stringify(a) }, { name: "B", image: "B.png", room: null }] });
      if (url === "/data/images/A.jpg") return new Response("PIXELS");
      return new Response("", { status: 404 });
    });
    const p = await openServerProject();
    expect(p!.summaries).toEqual([
      { name: "A", status: "done", points: 0, note: "", hasImage: true },
      { name: "B", status: "todo", points: 0, note: "", hasImage: true },
    ]);
    expect(calls).toEqual(["/api/project"]); // aucun plan chargé d'avance
    expect(await (await p!.getImage("A"))!.text()).toBe("PIXELS");
    expect(await p!.getImage("B")).toBeNull();
    expect((await p!.getRoom("A"))?.status).toBe("done");
    expect(p!.writer).not.toBeNull();
  });

  it("room.json invalide : signalé, la page reste utilisable", async () => {
    vi.stubGlobal("fetch", async () => json({ rooms: [{ name: "A", image: "A.jpg", room: "{oops" }] }));
    const p = await openServerProject();
    expect(p!.summaries[0]!.error).toMatch(/illisible/);
  });

  it("pas de serveur de projet : null (réponse HTML, 404 ou réseau)", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect(await openServerProject()).toBeNull();
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    expect(await openServerProject()).toBeNull();
    vi.stubGlobal("fetch", async () => { throw new TypeError("réseau"); });
    expect(await openServerProject()).toBeNull();
  });

  it("l'écriture envoie rooms/, coords/ et check/ en PUT", async () => {
    const sent: { url: string; method?: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, method: init.method, body: init.body });
      return new Response(null, { status: 204 });
    });
    const w = makeHttpWriter();
    const check = new Blob(["jpeg"]);
    await w.writeRoom("A 1", "{}");
    await w.writeOutputs("A", "x,y,label\n", check);
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ["PUT", "/data/rooms/A%201.room.json"], ["PUT", "/data/coords/A.csv"], ["PUT", "/data/check/A.jpg"],
    ]);
    expect(sent[2]!.body).toBe(check);
  });

  it("refus du serveur : erreur lisible", async () => {
    vi.stubGlobal("fetch", async () => new Response("room.json invalide : x", { status: 400 }));
    await expect(makeHttpWriter().writeRoom("A", "{}")).rejects.toThrow(/400.*invalide/);
  });
});
