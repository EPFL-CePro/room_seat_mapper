// Tests de bout en bout (navigateur réel) : ouverture, affichage, zoom, édition (ajout, déplacement, suppression,
// annuler/rétablir, statut, numérotation), export zip (Firefox) et enregistrement direct (Chromium, via OPFS).
// Usage : E2E_PROJECT=<dossier avec images/ et rooms/> [E2E_CHROME=/chemin/chromium] [E2E_OUT=<dossier>] npm run e2e
import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { preview } from "vite";
import puppeteer from "puppeteer-core";

const project = process.env.E2E_PROJECT;
if (!project) throw new Error("E2E_PROJECT requis");
const out = process.env.E2E_OUT ?? ".";
await mkdir(out, { recursive: true });
const chrome = process.env.E2E_CHROME ?? "/usr/bin/chromium";

let failures = 0;
const fail = (m) => { console.error("ÉCHEC :", m); failures++; };
const ok = (m) => console.log("ok :", m);
const check = (cond, good, bad) => (cond ? ok(good) : fail(bad ?? good));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const roomFiles = (await readdir(join(project, "rooms"))).filter((f) => f.endsWith(".room.json")).slice(0, 3);
const names = roomFiles.map((f) => f.replace(".room.json", ""));
const files = [];
for (const n of names) {
  files.push({ path: `proj/rooms/${n}.room.json`, type: "application/json", data: (await readFile(join(project, "rooms", `${n}.room.json`))).toString("base64") });
  files.push({ path: `proj/images/${n}.jpg`, type: "image/jpeg", data: (await readFile(join(project, "images", `${n}.jpg`))).toString("base64") });
}
files.push({ path: `proj/check/${names[0]}.jpg`, type: "image/jpeg", data: "" }); // piège : ne doit pas être prise pour une image de base

const server = await preview({ preview: { port: 4999, strictPort: true } });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });

async function newPage(init) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("dialog", (d) => d.accept());
  if (init) await page.evaluateOnNewDocument(init);
  await page.goto("http://localhost:4999/");
  return { page, errors };
}

// nombre de places de la salle ouverte : lu dans la liste de gauche (« N pl. », vide si 0)
const placesOf = (page) => page.$eval("#rooms .room.selected .room-count", (el) => parseInt(el.textContent) || 0);
const waitRoomLoaded = (page) => page.waitForFunction(
  () => !!document.querySelector("#rooms .room.selected") && (!document.getElementById("validate").disabled || !document.getElementById("to-review").disabled),
  { timeout: 30000 });
const canvasBox = async (page) => (await page.$("#canvas")).boundingBox();
const click = async (page, x, y, opts) => { await page.mouse.click(x, y, opts); await sleep(80); };
const drag = async (page, x0, y0, x1, y1) => {
  await page.mouse.move(x0, y0); await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 }); await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up(); await sleep(120);
};
const ctrl = async (page, key, shift = false) => {
  await page.keyboard.down("Control"); if (shift) await page.keyboard.down("Shift");
  await page.keyboard.press(key);
  if (shift) await page.keyboard.up("Shift"); await page.keyboard.up("Control"); await sleep(120);
};
const redPixels = (page) => page.evaluate(() => {
  const c = document.getElementById("canvas");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let red = 0, dark = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] > 190 && d[i + 1] < 70 && d[i + 2] < 70) red++;
    if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
  }
  return { red, dark };
});
const waitDrawn = async (page) => { for (let i = 0; i < 50; i++) { const p = await redPixels(page); if (p.dark > 500) return p; await sleep(100); } return redPixels(page); };

try {
  // =============================================================== A. ouverture, affichage, édition, export zip
  const { page, errors } = await newPage(() => {
    window.__blobs = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { window.__blobs.push(b); return orig(b); };
  });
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
  const listed = await page.$$eval("button.room .room-name", (e) => e.map((x) => x.textContent));
  check(listed.length === names.length, `${listed.length} salles listées : ${listed.join(", ")}`, `salles listées : ${listed}`);

  await waitRoomLoaded(page);
  let p = await waitDrawn(page);
  check(p.red > 200 && p.dark > 500, `image et points dessinés (rouge=${p.red})`, `rendu vide ? ${JSON.stringify(p)}`);
  await page.screenshot({ path: join(out, "e2e-1-ouvert.png") });

  const box = await canvasBox(page);
  const cx = box.x + box.width / 2, top = box.y + 120;
  const N0 = await placesOf(page);
  check(N0 > 0, `${N0} places au départ`);

  // zoom molette et « Ajuster »
  await page.mouse.move(cx, box.y + box.height / 2);
  const before = p.red;
  await page.mouse.wheel({ deltaY: -600 }); await sleep(300);
  check((await redPixels(page)).red !== before, "la molette change le rendu (zoom)");
  await page.click("#zoom-fit"); await sleep(300);
  check(Math.abs((await redPixels(page)).red - before) / before < 0.05, "« Ajuster » revient à la vue initiale");

  // ajout de deux places A et B (outil Ajouter)
  const A = [cx - 150, top], B = [cx - 50, top];
  await page.focus("#canvas");
  await page.keyboard.press("a");
  await click(page, ...A); await click(page, ...B);
  check((await placesOf(page)) === N0 + 2, `ajout de 2 places → ${N0 + 2}`, `ajout : ${await placesOf(page)}`);
  check(!(await page.$eval("#undo", (b) => b.disabled)), "Annuler devient disponible");
  await ctrl(page, "z");
  check((await placesOf(page)) === N0 + 1, "Ctrl+Z retire la dernière place");
  await ctrl(page, "z", true);
  check((await placesOf(page)) === N0 + 2, "Ctrl+Maj+Z la rétablit");

  // déplacement de A (outil Sélection) : -50 px ; un glisser = une seule entrée d'historique
  await page.keyboard.press("v");
  await drag(page, ...A, A[0] - 50, A[1]);
  await ctrl(page, "z");
  await ctrl(page, "z", true);

  // suppression de B : encadrement puis Suppr., puis annulation
  await drag(page, B[0] - 30, B[1] - 30, B[0] + 30, B[1] + 30);
  await page.keyboard.press("Delete"); await sleep(120);
  check((await placesOf(page)) === N0 + 1, "encadrer + Suppr. supprime la place");
  await ctrl(page, "z");
  check((await placesOf(page)) === N0 + 2, "Ctrl+Z restaure la place supprimée");

  // statut : valider (fait), puis toute modification repasse « à faire »
  await page.click("#validate");
  check(await page.$eval("#validate", (b) => b.disabled), "Valider → statut fait (bouton Valider désactivé)");
  await page.keyboard.press("a"); await click(page, cx + 120, top);
  check(!(await page.$eval("#validate", (b) => b.disabled)), "modifier une salle faite → à faire (bouton Valider réactivé)");
  await page.keyboard.press("v");

  await page.screenshot({ path: join(out, "e2e-2-edite.png") });

  // salle suivante : la salle éditée est mise de côté ; on en modifie une seconde
  await page.click("#next-room"); await sleep(700);
  const N1 = await placesOf(page);
  await page.focus("#canvas"); await page.keyboard.press("a");
  await click(page, cx - 150, top);
  check((await placesOf(page)) === N1 + 1, "édition d'une seconde salle");
  await page.screenshot({ path: join(out, "e2e-3-salle2.png") });

  await page.click("#export-zip");
  await page.waitForFunction(() => window.__blobs.length > 0, { timeout: 30000 });
  const b64 = await page.evaluate(async () => {
    const blob = window.__blobs.at(-1);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  const zipPath = join(out, "e2e-export.zip");
  await writeFile(zipPath, Buffer.from(b64, "base64"));
  const z = JSON.parse(execFileSync("python3", ["-I", join(import.meta.dirname, "verify_zip.py"), zipPath]).toString());
  check(z.jpeg_ok, "zip : CRC valides et images de contrôle JPEG");
  check(JSON.stringify(z.files) === JSON.stringify([
    `check/${names[0]}.jpg`, `check/${names[1]}.jpg`, `coords/${names[0]}.csv`, `coords/${names[1]}.csv`,
    `rooms/${names[0]}.room.json`, `rooms/${names[1]}.room.json`]), "zip : rooms/, coords/ et check/ des 2 salles éditées", `zip : ${z.files}`);
  const r0 = z.rooms[names[0]];
  check(r0.points.length === N0 + 3, `room.json : ${N0 + 3} places (${r0.points.length})`);
  check(r0.status === "todo", "room.json : statut à faire");
  check(r0.points.filter((q) => q.source === "manual").length === 3, "room.json : 3 places « manual »");
  const labels = r0.points.map((q) => q.label).sort((a, b) => a - b);
  check(labels.every((l, i) => l === i + 1), "room.json : labels 1..N après renumérotation");
  const csvLines = z.csv[names[0]].trim().split("\n");
  check(csvLines[0] === "x,y,label" && csvLines.length === N0 + 4 && csvLines.every((l) => /^(x,y,label|\d+,\d+,\d+)$/.test(l)), "CSV : en-tête, entiers, une ligne par place");
  const [ma, mb] = ["p" + (N0 + 1), "p" + (N0 + 2)].map((id) => r0.points.find((q) => q.id === id));
  // A était à −100 px de B ; après −50 px de glisser : −150 px → rapport 1,5 (indépendant de l'échelle)
  check(Math.abs(ma.y - mb.y) < 1, "A et B restent à la même hauteur");
  check(ma.x < mb.x, "A à gauche de B après le déplacement");
  const spacing = mb.x - ma.x; // 150 px écran en coordonnées image
  const c3 = r0.points.find((q) => q.id === "p" + (N0 + 3));
  check(Math.abs((c3.x - mb.x) / spacing - 170 / 150) < 0.03, `échelle écran→image cohérente (C à +170 px de B : ${(c3.x - mb.x) / spacing})`);
  check(r0.numbering.start, "room.json : règle de numérotation");
  check(errors.length === 0, "aucune erreur console (zip)", `erreurs : ${errors.join(" | ")}`);
  await page.close();

  // =============================================================== B. enregistrement direct (File System Access via OPFS)
  const fsa = await newPage(() => { window.showDirectoryPicker = async () => window.__root; });
  const { page: pg, errors: errs2 } = fsa;
  await pg.evaluate(async (files) => {
    const root = await navigator.storage.getDirectory();
    for await (const [n] of root.entries()) await root.removeEntry(n, { recursive: true });
    for (const f of files.filter((f) => f.data)) {
      const [, sub, name] = f.path.split("/");
      const dir = await root.getDirectoryHandle(sub, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)));
      await w.close();
    }
    window.__root = root;
  }, files);
  await pg.waitForSelector("#open-fsa:not([hidden])");
  await pg.click("#open-fsa");
  await pg.waitForSelector("button.room");
  await waitRoomLoaded(pg);
  await waitDrawn(pg);
  const N = await placesOf(pg);
  const bx = await canvasBox(pg);
  await pg.focus("#canvas"); await pg.keyboard.press("a");
  await click(pg, bx.x + bx.width / 2 - 150, bx.y + 120);
  check((await placesOf(pg)) === N + 1, "FSA : ajout d'une place");
  check((await pg.$eval("#save-state", (e) => e.dataset.dirty)) === "true", "FSA : modifications signalées");
  await sleep(2600); // enregistrement automatique (1,5 s)
  const readOpfs = (path) => pg.evaluate(async (path) => {
    let d = await navigator.storage.getDirectory();
    const parts = path.split("/");
    for (const s of parts.slice(0, -1)) d = await d.getDirectoryHandle(s);
    const f = await (await d.getFileHandle(parts.at(-1))).getFile();
    const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    return { size: f.size, text: path.endsWith(".jpg") ? "" : await f.text(), jpeg: head[0] === 0xff && head[1] === 0xd8 };
  }, path);
  check((await pg.$eval("#save-state", (e) => e.dataset.dirty)) === "false", "FSA : enregistrement automatique effectué");
  const room = JSON.parse((await readOpfs(`rooms/${names[0]}.room.json`)).text);
  check(room.points.length === N + 1, `FSA : rooms/${names[0]}.room.json à jour (${room.points.length} places)`);
  const csv = (await readOpfs(`coords/${names[0]}.csv`)).text.trim().split("\n");
  check(csv.length === N + 2 && csv[0] === "x,y,label", `FSA : coords/${names[0]}.csv (${csv.length - 1} lignes)`);
  const jpg = await readOpfs(`check/${names[0]}.jpg`);
  check(jpg.jpeg && jpg.size > 1000, `FSA : check/${names[0]}.jpg (${jpg.size} octets)`);

  // changer de salle enregistre tout de suite (sans attendre l'enregistrement automatique)
  await pg.keyboard.press("a"); await click(pg, bx.x + bx.width / 2 - 100, bx.y + 120);
  await pg.click("#next-room");
  await pg.waitForFunction((n) => document.querySelector("#rooms .room.selected .room-name")?.textContent === n, { timeout: 30000 }, names[1]); // le changement de salle attend l'enregistrement
  await sleep(200);
  const again = JSON.parse((await readOpfs(`rooms/${names[0]}.room.json`)).text);
  check(again.points.length === N + 2, "FSA : changer de salle enregistre immédiatement");
  const coordsList = await pg.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("coords"); const o = []; for await (const [n] of d.entries()) o.push(n); return o; });
  check(JSON.stringify(coordsList) === JSON.stringify([`${names[0]}.csv`]), "FSA : coords/ ne contient que des CSV des salles éditées", `coords/ : ${coordsList}`);
  check(errs2.length === 0, "aucune erreur console (FSA)", `erreurs : ${errs2.join(" | ")}`);

  // =============================================================== C. numérotation guidée (ligne de départ, cliquer dans l'ordre)
  const g = await newPage(() => { window.showDirectoryPicker = async () => window.__root; });
  const gp = g.page;
  await gp.evaluate(async (files) => {
    const root = await navigator.storage.getDirectory();
    for await (const [n] of root.entries()) await root.removeEntry(n, { recursive: true });
    for (const f of files.filter((f) => f.data)) {
      const [, sub, name] = f.path.split("/");
      const dir = await root.getDirectoryHandle(sub, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)));
      await w.close();
    }
    window.__root = root;
  }, files);
  await gp.click("#open-fsa");
  await gp.waitForSelector("button.room");
  await waitRoomLoaded(gp);
  await waitDrawn(gp);
  const readRoom = async () => {
    await sleep(2700); // enregistrement automatique
    return JSON.parse(await gp.evaluate(async (n) => {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle("rooms");
      return (await (await d.getFileHandle(`${n}.room.json`)).getFile()).text();
    }, names[0]));
  };
  const room0 = await readRoom().catch(() => null) ?? JSON.parse(roomFileText(names[0]));
  function roomFileText(n) { return Buffer.from(files.find((f) => f.path.endsWith(`${n}.room.json`)).data, "base64").toString(); }
  const cb = await canvasBox(gp);
  const iw = room0.image.width, ih = room0.image.height;
  const sc = Math.min((cb.width - 32) / iw, (cb.height - 32) / ih);
  const toScreen = (x, y) => [cb.x + (cb.width - iw * sc) / 2 + x * sc, cb.y + (cb.height - ih * sc) / 2 + y * sc];
  const base = JSON.parse(roomFileText(names[0]));
  const xmax = Math.max(...base.points.map((q) => q.x));
  const col = base.points.filter((q) => Math.abs(q.x - xmax) < 15).sort((a, b) => a.y - b.y);
  const bottom = col.at(-1), topP = col[0];

  // ligne de départ : sur la colonne de droite, de bas en haut → départ à droite, sens décroissant
  await gp.focus("#canvas"); await gp.keyboard.press("l");
  const [lx0, ly0] = toScreen(bottom.x, bottom.y + 40), [lx1, ly1] = toScreen(topP.x, topP.y - 40);
  await gp.mouse.move(lx0, ly0); await gp.mouse.down(); await gp.mouse.move(lx1, (ly0 + ly1) / 2, { steps: 4 });
  await gp.screenshot({ path: join(out, "e2e-4-ligne.png") });
  await gp.mouse.move(lx1, ly1, { steps: 4 }); await gp.mouse.up(); await sleep(150);
  const afterLine = await readRoom();
  check(afterLine.numbering.start === "right" && afterLine.numbering.direction === "desc", `ligne de départ : départ ${afterLine.numbering.start}, sens ${afterLine.numbering.direction}`);
  const byId = Object.fromEntries(afterLine.points.map((q) => [q.id, q]));
  check(byId[bottom.id].label === 1 && byId[topP.id].label === col.length, `ligne de départ : la place du bas de la colonne reçoit 1, celle du haut ${col.length}`, `labels ${byId[bottom.id].label}/${byId[topP.id].label}`);
  check(afterLine.points.map((q) => q.label).sort((a, b) => a - b).every((l, i) => l === i + 1), "ligne de départ : labels 1..N");

  // ligne trop courte : refusée avec un message, sans modification
  await gp.keyboard.press("l");
  const [sx, sy] = toScreen(base.points[0].x, base.points[0].y);
  await gp.mouse.move(sx, sy); await gp.mouse.down(); await gp.mouse.move(sx + 5, sy); await gp.mouse.up(); await sleep(100);
  check((await gp.$eval("#message", (m) => m.dataset.kind)) === "error", "ligne trop courte : message d'erreur");

  // cliquer dans l'ordre : 3 places dans l'ordre inverse + une création dans le vide, Entrée
  const pick = [col[0], col[1], base.points.find((q) => q.x < xmax - 100)];
  await gp.keyboard.press("o");
  for (const q of pick) await click(gp, ...toScreen(q.x, q.y));
  await gp.screenshot({ path: join(out, "e2e-5-ordre.png") });
  await click(gp, cb.x + cb.width / 2 - 150, cb.y + 120); // vide : crée une place
  check((await gp.$eval("#finish-order", (b) => b.textContent)) === "Terminer (4)", "ordre : 4 clics comptés");
  await gp.keyboard.press("Enter"); await sleep(150);
  const afterOrder = await readRoom();
  const lab = Object.fromEntries(afterOrder.points.map((q) => [q.id, q.label]));
  check(pick.every((q, i) => lab[q.id] === i + 1), "ordre : les 3 places cliquées reçoivent 1, 2, 3 dans l'ordre", JSON.stringify(pick.map((q) => lab[q.id])));
  const created = afterOrder.points.find((q) => !base.points.some((b) => b.id === q.id));
  check(created && created.label === 4 && created.source === "manual", "ordre : la place créée dans le vide reçoit 4 (manual)");
  check(afterOrder.numbering.mode === "click-order", "ordre : mode « click-order » enregistré");
  check(afterOrder.points.map((q) => q.label).sort((a, b) => a - b).every((l, i) => l === i + 1), "ordre : labels 1..N");

  // Retour arrière annule le dernier clic ; Échap abandonne
  await gp.keyboard.press("o");
  await click(gp, ...toScreen(base.points[5].x, base.points[5].y)); await click(gp, ...toScreen(base.points[6].x, base.points[6].y));
  await gp.keyboard.press("Backspace");
  check((await gp.$eval("#finish-order", (b) => b.textContent)) === "Terminer (1)", "ordre : Retour arrière retire le dernier clic");
  await gp.keyboard.press("Escape"); await sleep(100);
  check((await gp.$eval("#save-state", (e) => e.dataset.dirty)) === "false", "ordre : Échap n'a rien modifié");

  // changer d'outil valide l'ordre en cours
  await gp.keyboard.press("o");
  await click(gp, ...toScreen(base.points[3].x, base.points[3].y));
  await gp.keyboard.press("v"); await sleep(150);
  const afterSwitch = await readRoom();
  check(afterSwitch.points.find((q) => q.id === base.points[3].id).label === 1, "ordre : changer d'outil valide les clics en cours");
  check(g.errors.length === 0, "aucune erreur console (numérotation guidée)", `erreurs : ${g.errors.join(" | ")}`);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
if (failures > 0) { console.error(`\n${failures} échec(s)`); process.exitCode = 1; } else console.log("\ntous les tests e2e passent");
