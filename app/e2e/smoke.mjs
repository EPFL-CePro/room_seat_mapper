// Test de bout en bout (navigateur réel) : ouvre un projet, affiche une salle, zoome, vérifie le rendu.
// Usage : E2E_PROJECT=<dossier avec images/ et rooms/> [E2E_CHROME=/chemin/chromium] [E2E_OUT=<dossier>] npm run e2e
import { readFile, readdir, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { preview } from "vite";
import puppeteer from "puppeteer-core";

const project = process.env.E2E_PROJECT;
if (!project) throw new Error("E2E_PROJECT requis");
const out = process.env.E2E_OUT ?? ".";
await mkdir(out, { recursive: true });
const chrome = process.env.E2E_CHROME ?? "/usr/bin/chromium";

const fail = (m) => { console.error("ÉCHEC :", m); process.exitCode = 1; };
const ok = (m) => console.log("ok :", m);

const rooms = (await readdir(join(project, "rooms"))).filter((f) => f.endsWith(".room.json")).slice(0, 4);
const files = [];
for (const r of rooms) {
  const name = r.replace(".room.json", "");
  files.push({ path: `proj/rooms/${r}`, type: "application/json", data: (await readFile(join(project, "rooms", r))).toString("base64") });
  try { files.push({ path: `proj/images/${name}.jpg`, type: "image/jpeg", data: (await readFile(join(project, "images", `${name}.jpg`))).toString("base64") }); } catch {}
}
// pièges : l'image de contrôle du même nom ne doit pas être prise pour une image de base
files.push({ path: `proj/check/${rooms[0].replace(".room.json", "")}.jpg`, type: "image/jpeg", data: "" });

const server = await preview({ preview: { port: 4999, strictPort: true } });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("http://localhost:4999/");

  await page.evaluate((files) => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      const file = new File([bytes], f.path.split("/").pop(), { type: f.type });
      Object.defineProperty(file, "webkitRelativePath", { value: f.path });
      dt.items.add(file);
    }
    const input = document.getElementById("pick-dir");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, files);

  await page.waitForSelector("button.room");
  const names = await page.$$eval("button.room .room-name", (e) => e.map((x) => x.textContent));
  names.length === rooms.length ? ok(`${names.length} salles listées : ${names.join(", ")}`) : fail(`salles listées : ${names}`);

  const redPixels = () => page.evaluate(() => {
    const c = document.getElementById("canvas");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let red = 0, dark = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 190 && d[i + 1] < 70 && d[i + 2] < 70) red++;
      if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
    }
    return { red, dark };
  });
  const waitDrawn = async () => {
    for (let i = 0; i < 40; i++) { const p = await redPixels(); if (p.dark > 500) return p; await new Promise((r) => setTimeout(r, 100)); }
    return redPixels();
  };

  let p = await waitDrawn();
  p.red > 200 && p.dark > 500 ? ok(`image et points dessinés (rouge=${p.red}, trait=${p.dark})`) : fail(`rendu vide ? ${JSON.stringify(p)}`);
  await page.screenshot({ path: join(out, "e2e-1-ouvert.png") });

  const box = await (await page.$("#canvas")).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const before = p.red;
  await page.mouse.wheel({ deltaY: -600 });
  await new Promise((r) => setTimeout(r, 300));
  const zoomed = await redPixels();
  zoomed.red !== before ? ok("la molette change le rendu (zoom)") : fail("pas de changement au zoom");
  await page.screenshot({ path: join(out, "e2e-2-zoom.png") });

  await page.mouse.move(box.x + 300, box.y + 300);
  await page.mouse.down(); await page.mouse.move(box.x + 450, box.y + 380, { steps: 5 }); await page.mouse.up();
  await page.click("#zoom-fit");
  await new Promise((r) => setTimeout(r, 300));
  const refit = await redPixels();
  Math.abs(refit.red - before) / before < 0.05 ? ok("« Ajuster » revient à la vue initiale") : fail(`ajuster : ${before} → ${refit.red}`);

  await page.click("#show-labels");
  await new Promise((r) => setTimeout(r, 200));
  const nolabels = await redPixels();
  nolabels.red > refit.red ? ok("masquer les numéros libère les pastilles") : fail("masquage des numéros sans effet visible");

  if (names.length > 1) {
    await page.click(`button.room:nth-child(2)`);
    await new Promise((r) => setTimeout(r, 600));
    const info = await page.$eval("#info", (e) => e.textContent);
    info.includes(names[1]) ? ok(`changement de salle : ${names[1]}`) : fail(`panneau d'infos : ${info}`);
    await page.screenshot({ path: join(out, "e2e-3-salle2.png") });
  }
  errors.length === 0 ? ok("aucune erreur console") : fail(`erreurs : ${errors.join(" | ")}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
