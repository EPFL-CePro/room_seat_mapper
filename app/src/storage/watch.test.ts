import { afterEach, describe, expect, it, vi } from "vitest";
import { watchServerChanges } from "./http";

const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Laisse s'exécuter les promesses en attente puis avance d'un intervalle. */
const step = async (ms = 1000) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe("surveillance des changements (serveur local)", () => {
  it("appelle onChange quand la génération change, pas au premier relevé", async () => {
    vi.useFakeTimers();
    let generation = 0;
    vi.stubGlobal("fetch", async () => json({ generation }));
    const onChange = vi.fn(async () => true);
    const stop = watchServerChanges(onChange, { intervalMs: 1000 });
    await step(0);
    await step();
    expect(onChange).not.toHaveBeenCalled();
    generation = 1;
    await step();
    expect(onChange).toHaveBeenCalledTimes(1);
    await step();
    expect(onChange).toHaveBeenCalledTimes(1); // même génération : pas de nouvel appel
    stop();
  });

  it("rappelle onChange tant qu'il renvoie false", async () => {
    vi.useFakeTimers();
    let generation = 0;
    vi.stubGlobal("fetch", async () => json({ generation }));
    let ready = false;
    const onChange = vi.fn(async () => ready);
    const stop = watchServerChanges(onChange, { intervalMs: 1000 });
    await step(0);
    generation = 1;
    await step();
    await step();
    expect(onChange).toHaveBeenCalledTimes(2);
    ready = true;
    await step();
    await step();
    expect(onChange).toHaveBeenCalledTimes(3);
    stop();
  });

  it("ignore les erreurs réseau et s'arrête sur demande", async () => {
    vi.useFakeTimers();
    let up = false;
    const fetchMock = vi.fn(async () => {
      if (!up) throw new TypeError("Failed to fetch");
      return json({ generation: 5 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn(async () => true);
    const stop = watchServerChanges(onChange, { intervalMs: 1000 });
    await step(0);
    await step();
    up = true;
    await step();
    expect(onChange).not.toHaveBeenCalled(); // premier relevé réussi = référence
    stop();
    const calls = fetchMock.mock.calls.length;
    await step();
    await step();
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});
