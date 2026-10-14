import { EditorSession } from "./editor/session";
import {
  deleteOutsideArea, fitCircle, pointsOutsideArea, renumber, rowTolerance, setNumbering, setRadial, setRoomArea, setStatus, setStraight,
} from "./model/edit";
import { checkRoom, newRoom, roomToCsv, type Room, type XY } from "./model/room";
import { renderCheckJpeg } from "./render/check";
import { fsaSupported, openDirectory, pickProjectDirectory } from "./storage/fsa";
import { openFiles, type PickedFile } from "./storage/files";
import type { Project, RoomSummary } from "./storage/types";
import { makeZip, type ZipEntry } from "./storage/zip";
import { RoomList } from "./ui/roomList";
import { Tools, type Tool } from "./ui/tools";
import { Viewer } from "./ui/viewer";
import "./style.css";

const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} introuvable`);
  return e as T;
};

interface Current {
  name: string;
  session: EditorSession;
  bitmap: ImageBitmap;
  off: () => void;
}

const AUTOSAVE_MS = 1500;
const START_FR = { top: "en haut", bottom: "en bas", left: "à gauche", right: "à droite", inner: "côté centre", outer: "côté extérieur" } as const;
const STRAIGHT_STARTS = [["right", "à droite"], ["left", "à gauche"], ["top", "en haut"], ["bottom", "en bas"]] as const;
const RADIAL_STARTS = [["inner", "rangée côté centre"], ["outer", "rangée côté extérieur"]] as const;
const viewer = new Viewer($<HTMLCanvasElement>("canvas"));
let project: Project | null = null;
let summaries: RoomSummary[] = [];
let current: Current | null = null;
const edits = new Map<string, Room>(); // salles modifiées pendant la session (version la plus récente)
const unexported = new Set<string>();   // modifiées mais pas encore écrites (zip) quand le navigateur n'écrit pas
let loadToken = 0;
let autosaveTimer: number | undefined;
let saving: Promise<boolean> = Promise.resolve(true);

const ORDER_HELP = "Cliquez les places dans l'ordre (un clic dans le vide crée une place). Entrée : terminer · Retour arrière : annuler le dernier clic · Échap : abandonner.";
const TOOL_HELP: Partial<Record<Tool, string>> = {
  line: "Tracez une flèche sur la 1re rangée, de la 1re place vers la suivante : le serpentin en découle.",
  bench: "Tracez du centre du 1er siège au centre du dernier siège d'un banc : les places retenues sont posées (réglages à droite).",
  center: "Cliquez le centre des rangées courbes (ou sélectionnez 3 places d'une rangée et « Centre d'après la sélection »).",
  order: ORDER_HELP,
};
const tools = new Tools(viewer, () => current?.session ?? null, {
  onTool(t: Tool) {
    for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-tool]")) b.setAttribute("aria-pressed", String(b.dataset.tool === t));
    $("canvas").dataset.tool = t;
    $("finish-order").classList.toggle("ghost", t !== "order"); // invisible mais présent : la barre d'outils ne change pas de hauteur
    renderPanel();
    if (TOOL_HELP[t]) setMessage(TOOL_HELP[t]!);
  },
  onMessage: (text, error) => setMessage(text, error),
  getBench() {
    const seats = Number($<HTMLInputElement>("bench-seats").value);
    const stride = Number($<HTMLSelectElement>("bench-stride").value);
    if (!Number.isInteger(seats) || seats < 1) throw new Error("Nombre de sièges invalide (entier ≥ 1).");
    return { seats, stride };
  },
  onCenter(x, y) {
    const room = current?.session.room;
    if (!room) return;
    const start = room.numbering.start === "outer" ? "outer" : "inner";
    apply((r) => setRadial(r, [x, y], start));
    tools.setTool("select");
    setMessage("Centre défini : choisissez le départ (intérieur/extérieur) et le sens, puis « Renuméroter ».");
  },
  onOrderChange(count) {
    const b = $<HTMLButtonElement>("finish-order");
    b.disabled = count === 0;
    b.textContent = count > 0 ? `Terminer (${count})` : "Terminer";
  },
});
$("canvas").dataset.tool = "select";
const list = new RoomList($("rooms"), $<HTMLSelectElement>("status-filter"), $<HTMLInputElement>("search"), (name) => void openRoom(name));

// ---------------------------------------------------------------------------------------------- messages / panneau

function setMessage(text: string, error = false): void {
  const m = $("message");
  m.textContent = text;
  m.dataset.kind = error ? "error" : "info";
}

function hasUnsaved(): boolean {
  return (current?.session.dirty ?? false) || unexported.size > 0;
}

function renderPanel(): void {
  const c = current;
  const room = c?.session.room ?? null;
  const dl = $("info");
  dl.replaceChildren();
  const add = (k: string, v: string) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  };
  if (c && room) {
    add("Salle", c.name);
    add("Places", String(room.points.length));
    add("Numérotation", `${room.numbering.mode === "click-order" ? "ordre cliqué" : "serpentin"}, départ ${START_FR[room.numbering.start]}`);
    add("Modèle", room.seatModel.kind === "bench" ? `bancs, une place sur ${room.seatModel.stride}` : "tables");
    const out = pointsOutsideArea(room).length;
    if (out > 0) add("Hors contour", String(out));
    const manual = room.points.filter((p) => p.source === "manual").length;
    if (manual > 0) add("Saisies à la main", String(manual));
    if (room.note) add("Note", room.note);
  }

  const has = !!room;
  const sel = (id: string) => $<HTMLSelectElement>(id);
  const btn = (id: string) => $<HTMLButtonElement>(id);
  sel("status").disabled = !has;
  if (room) sel("status").value = room.status;
  btn("validate").disabled = !has || room?.status === "validated";
  btn("to-review").disabled = !has || room?.status === "review";
  const radial = room?.numbering.rows === "radial";
  const startSel = sel("num-start");
  const wanted = radial ? RADIAL_STARTS : STRAIGHT_STARTS;
  if (startSel.options.length !== wanted.length || startSel.options[0]?.value !== wanted[0][0])
    startSel.replaceChildren(...wanted.map(([v, t]) => new Option(t, v)));
  startSel.disabled = !has;
  sel("num-dir").disabled = !has;
  sel("num-rows").disabled = !has;
  if (room) {
    startSel.value = room.numbering.start;
    sel("num-dir").value = room.numbering.direction;
    sel("num-rows").value = room.numbering.rows;
    const [asc, desc] = radial ? ["sens horaire (↻)", "sens antihoraire (↺)"] : ["sens croissant (↓ ou →)", "sens décroissant (↑ ou ←)"];
    const dirSel = sel("num-dir");
    dirSel.options[0]!.text = asc;
    dirSel.options[1]!.text = desc;
  }
  $("center-row").hidden = !(radial || tools.tool === "center");
  const center = room?.numbering.center;
  $("center-info").textContent = center ? `Centre : (${Math.round(center[0])}, ${Math.round(center[1])})` : "";
  btn("renumber").disabled = !has || room!.points.length === 0;
  btn("area-create").disabled = !has;
  btn("area-create").textContent = room?.roomArea ? "Réinitialiser le contour" : "Créer le contour";
  btn("area-remove").disabled = !has || !room?.roomArea;
  btn("area-prune").disabled = !has || pointsOutsideArea(room!).length === 0;
  btn("area-prune").textContent = `Retirer les places hors contour${room && pointsOutsideArea(room).length ? ` (${pointsOutsideArea(room).length})` : ""}`;
  btn("undo").disabled = !c?.session.canUndo;
  btn("redo").disabled = !c?.session.canRedo;

  const writer = !!project?.writer;
  btn("save").hidden = !writer;
  btn("export-zip").hidden = writer || !project;
  btn("save").disabled = !c?.session.dirty;
  btn("export-zip").disabled = !hasUnsaved();
  const state = $("save-state");
  const dirty = hasUnsaved();
  state.dataset.dirty = String(dirty);
  state.textContent = !project ? "—"
    : writer ? (dirty ? "Modifications non enregistrées (enregistrement automatique)" : "Tout est enregistré dans le dossier")
    : dirty ? `${unexported.size + (current?.session.dirty && !unexported.has(current.name) ? 1 : 0)} salle(s) modifiée(s), à exporter`
    : "Aucune modification à exporter";
}

function refreshSummary(name: string, room: Room): void {
  const s = summaries.find((r) => r.name === name);
  if (!s) return;
  s.status = room.status;
  s.points = room.points.length;
  s.note = room.note ?? "";
  list.refresh(summaries);
}

// ------------------------------------------------------------------------------------------------- enregistrement

async function saveSession(c: Current): Promise<boolean> {
  const writer = project?.writer;
  if (!writer) return false;
  const room = c.session.room; // instantané : une modification pendant l'écriture reste « non enregistrée »
  try {
    checkRoom(room);
    const outputs = room.points.length > 0 ? { csv: roomToCsv(room), jpg: await renderCheckJpeg(c.bitmap, room) } : null;
    await writer.writeRoom(c.name, JSON.stringify(room, null, 2) + "\n");
    if (outputs) await writer.writeOutputs(c.name, outputs.csv, outputs.jpg);
    c.session.markSaved(room);
    setMessage(outputs ? `« ${c.name} » enregistrée (rooms, coords, check).` : `« ${c.name} » enregistrée (aucune place : pas de CSV).`);
    return true;
  } catch (e) {
    setMessage(`Échec de l'enregistrement de « ${c.name} » : ${(e as Error).message}`, true);
    return false;
  }
}

function save(): Promise<boolean> {
  const c = current;
  if (!c || !project?.writer || !c.session.dirty) return saving;
  saving = saving.then(() => saveSession(c));
  return saving;
}

function scheduleAutosave(): void {
  window.clearTimeout(autosaveTimer);
  if (project?.writer && current?.session.dirty) autosaveTimer = window.setTimeout(() => void save(), AUTOSAVE_MS);
}

/** Met la salle courante en lieu sûr avant d'en changer : écriture directe, ou mémoire + zip à exporter. */
async function flushCurrent(): Promise<void> {
  const c = current;
  if (!c) return;
  tools.commitOrder();
  window.clearTimeout(autosaveTimer);
  if (c.session.dirty) {
    if (project?.writer) {
      if (!(await save()) && c.session.dirty) edits.set(c.name, c.session.room);
    } else {
      edits.set(c.name, c.session.room);
      unexported.add(c.name);
    }
  } else if (edits.has(c.name)) edits.set(c.name, c.session.room);
  c.off();
  current = null;
}

function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function exportZip(): Promise<void> {
  if (!project) return;
  if (current?.session.dirty) {
    edits.set(current.name, current.session.room);
    unexported.add(current.name);
  }
  const names = [...unexported].sort();
  if (names.length === 0) return;
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];
  const problems: string[] = [];
  for (const name of names) {
    const room = edits.get(name);
    if (!room) continue;
    try {
      checkRoom(room);
      entries.push({ path: `rooms/${name}.room.json`, data: enc.encode(JSON.stringify(room, null, 2) + "\n") });
      if (room.points.length > 0) {
        const csv = roomToCsv(room);
        const blob = name === current?.name ? current.bitmap : await project.getImage(name).then((b) => (b ? createImageBitmap(b) : null));
        if (!blob) throw new Error("image introuvable pour l'image de contrôle");
        const jpg = await renderCheckJpeg(blob, room);
        if (blob !== current?.bitmap) blob.close();
        entries.push({ path: `coords/${name}.csv`, data: enc.encode(csv) }, { path: `check/${name}.jpg`, data: new Uint8Array(await jpg.arrayBuffer()) });
      }
    } catch (e) {
      problems.push(`${name} : ${(e as Error).message}`);
    }
  }
  if (entries.length > 0) {
    download("room_seat_mapper_export.zip", new Blob([makeZip(entries)], { type: "application/zip" }));
    for (const name of names) if (!problems.some((p) => p.startsWith(`${name} :`))) unexported.delete(name);
  }
  setMessage(problems.length ? `Export partiel — ${problems.join(" ; ")}` : `${names.length} salle(s) exportée(s) dans le zip : à copier dans les dossiers du projet.`, problems.length > 0);
  renderPanel();
}

// ------------------------------------------------------------------------------------------------ salles / projet

function onSessionChange(c: Current): void {
  viewer.selected = c.session.selection;
  const n = c.session.room.numbering;
  viewer.centerMarker = n.rows === "radial" ? n.center : null;
  viewer.setRoom(c.session.room);
  refreshSummary(c.name, c.session.room);
  renderPanel();
  scheduleAutosave();
}

async function openRoom(name: string): Promise<void> {
  if (!project) return;
  if (current?.name === name) return;
  const token = ++loadToken;
  await flushCurrent();
  if (token !== loadToken) return;
  setMessage("");
  const [blob, stored] = await Promise.all([project.getImage(name), project.getRoom(name)]);
  if (token !== loadToken) return;
  viewer.selected = new Set();
  renderPanel();
  if (!blob) {
    viewer.setContent(null, null);
    setMessage(`Image de « ${name} » introuvable dans le dossier.`, true);
    return;
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    if (token === loadToken) {
      viewer.setContent(null, null);
      setMessage(`Impossible de lire l'image de « ${name} ».`, true);
    }
    return;
  }
  if (token !== loadToken) return void bitmap.close();
  const room = edits.get(name) ?? stored ?? newRoom(name, (blob as File).name || `${name}.jpg`, bitmap.width, bitmap.height);
  if (room.image.width !== bitmap.width || room.image.height !== bitmap.height)
    setMessage(`Attention : l'image fait ${bitmap.width}×${bitmap.height} px, le fichier de salle annonce ${room.image.width}×${room.image.height}.`, true);
  const session = new EditorSession(room);
  const c: Current = { name, session, bitmap, off: () => {} };
  c.off = session.onChange(() => onSessionChange(c));
  current = c;
  // le viewer prend possession de l'ImageBitmap (il le ferme au changement de contenu) : on lui en donne une copie
  viewer.setContent(await createImageBitmap(bitmap), room);
  $("canvas").setAttribute("aria-label", `Plan de la salle ${name}, ${room.points.length} places`);
  list.select(name);
  const s = summaries.find((r) => r.name === name);
  if (s?.error) setMessage(`room.json invalide pour « ${name} » : ${s.error}`, true);
  renderPanel();
}

async function load(project_: Project): Promise<void> {
  await flushCurrent();
  loadToken++;
  project = project_;
  summaries = project.summaries.map((s) => ({ ...s }));
  edits.clear();
  unexported.clear();
  viewer.setContent(null, null);
  list.setRooms(summaries);
  renderPanel();
  setMessage(summaries.length === 0 ? "Aucune image .jpg/.png trouvée (attendu : images/<salle>.jpg)." : "");
  const first = summaries[0];
  if (first) await openRoom(first.name);
}

async function loadFiles(files: FileList | null): Promise<void> {
  if (!files || files.length === 0) return;
  if (hasUnsaved() && !confirm("Des modifications ne sont pas exportées. Ouvrir un autre dossier les perdra. Continuer ?")) return;
  const picked: PickedFile[] = [...files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
  setMessage("Lecture du dossier…");
  await load(await openFiles(picked));
}

async function openWithFsa(): Promise<void> {
  try {
    if (hasUnsaved() && !project?.writer && !confirm("Des modifications ne sont pas exportées. Continuer ?")) return;
    const dir = await pickProjectDirectory();
    setMessage("Lecture du dossier…");
    await load(await openDirectory(dir));
  } catch (e) {
    if ((e as Error).name !== "AbortError") setMessage((e as Error).message, true);
  }
}

// ------------------------------------------------------------------------------------------------------ commandes

function apply(fn: (r: Room) => Room): void {
  const s = current?.session;
  if (!s) return;
  try {
    s.apply(fn);
    setMessage("");
  } catch (e) {
    setMessage((e as Error).message, true);
  }
}

function proposeArea(room: Room): XY[] {
  const { width: w, height: h } = room.image;
  const pad = Math.max(30, 0.04 * Math.min(w, h));
  if (room.points.length === 0) return [[0.05 * w, 0.05 * h], [0.95 * w, 0.05 * h], [0.95 * w, 0.95 * h], [0.05 * w, 0.95 * h]];
  const xs = room.points.map((p) => p.x);
  const ys = room.points.map((p) => p.y);
  const p = pad + rowTolerance(room);
  const x0 = Math.max(0, Math.min(...xs) - p), x1 = Math.min(w, Math.max(...xs) + p);
  const y0 = Math.max(0, Math.min(...ys) - p), y1 = Math.min(h, Math.max(...ys) + p);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

async function gotoNeighbor(delta: 1 | -1): Promise<void> {
  if (!current) return;
  const next = list.neighbor(current.name, delta);
  if (next) await openRoom(next);
}

for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-tool]")) b.addEventListener("click", () => tools.setTool(b.dataset.tool as Tool));
$("open-fsa").addEventListener("click", () => void openWithFsa());
if (fsaSupported()) $("open-fsa").hidden = false;
$<HTMLInputElement>("pick-dir").addEventListener("change", (e) => void loadFiles((e.target as HTMLInputElement).files));
$<HTMLInputElement>("pick-files").addEventListener("change", (e) => void loadFiles((e.target as HTMLInputElement).files));
$("zoom-in").addEventListener("click", () => viewer.zoomBy(1.25));
$("zoom-out").addEventListener("click", () => viewer.zoomBy(1 / 1.25));
$("zoom-fit").addEventListener("click", () => viewer.fit());
$("undo").addEventListener("click", () => current?.session.undo());
$("redo").addEventListener("click", () => current?.session.redo());
$("prev-room").addEventListener("click", () => void gotoNeighbor(-1));
$("next-room").addEventListener("click", () => void gotoNeighbor(1));
$<HTMLInputElement>("show-labels").addEventListener("change", (e) => {
  viewer.showLabels = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
$<HTMLInputElement>("show-area").addEventListener("change", (e) => {
  viewer.showArea = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
$<HTMLSelectElement>("status").addEventListener("change", (e) => apply((r) => setStatus(r, (e.target as HTMLSelectElement).value as Room["status"])));
$("validate").addEventListener("click", () => apply((r) => setStatus(r, "validated")));
$("to-review").addEventListener("click", () => apply((r) => setStatus(r, "review")));
$<HTMLSelectElement>("num-start").addEventListener("change", (e) => apply((r) => setNumbering(r, { start: (e.target as HTMLSelectElement).value as Room["numbering"]["start"] })));
$<HTMLSelectElement>("num-dir").addEventListener("change", (e) => apply((r) => setNumbering(r, { direction: (e.target as HTMLSelectElement).value as "asc" | "desc" })));
$<HTMLSelectElement>("num-rows").addEventListener("change", (e) => {
  const want = (e.target as HTMLSelectElement).value;
  const room = current?.session.room;
  if (!room) return;
  if (want === "straight") apply(setStraight);
  else if (room.numbering.center) apply((r) => setRadial(r, r.numbering.center!, "inner"));
  else tools.setTool("center");
  renderPanel();
});
$("center-pick").addEventListener("click", () => tools.setTool("center"));
$("center-fit").addEventListener("click", () => {
  const c = current;
  if (!c) return;
  const sel = c.session.room.points.filter((p) => c.session.selection.has(p.id));
  const fit = fitCircle(sel.map((p) => [p.x, p.y] as const));
  if (!fit) return setMessage("Sélectionnez au moins 3 places non alignées, prises sur une même rangée courbe.", true);
  apply((r) => setRadial(r, fit.center, r.numbering.start === "outer" ? "outer" : "inner"));
  tools.setTool("select");
  setMessage(`Centre estimé en (${Math.round(fit.center[0])}, ${Math.round(fit.center[1])}), rayon de la rangée ≈ ${Math.round(fit.radius)} px.`);
});
$("renumber").addEventListener("click", () => apply(renumber));
$("area-create").addEventListener("click", () => apply((r) => setRoomArea(r, proposeArea(r))));
$("area-remove").addEventListener("click", () => apply((r) => setRoomArea(r, null)));
$("area-prune").addEventListener("click", () => apply(deleteOutsideArea));
$("finish-order").addEventListener("click", () => tools.commitOrder());
$("save").addEventListener("click", () => void save());
$("export-zip").addEventListener("click", () => void exportZip());

document.addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type !== "checkbox" || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (!mod && !e.altKey && tools.handleKey(e)) { e.preventDefault(); return; }
  if (mod && k === "z") { e.shiftKey ? current?.session.redo() : current?.session.undo(); }
  else if (mod && k === "y") current?.session.redo();
  else if (mod && k === "a") tools.selectAll();
  else if (mod && k === "s") void save();
  else if (mod || e.altKey) return;
  else if (k === "delete" || k === "backspace") tools.deleteSelection();
  else if (k === "escape") current?.session.setSelection([]);
  else if (k === "v") tools.setTool("select");
  else if (k === "a") tools.setTool("add");
  else if (k === "c") tools.setTool("contour");
  else if (k === "l") tools.setTool("line");
  else if (k === "b") tools.setTool("bench");
  else if (k === "o") tools.setTool("order");
  else if (k === "h") tools.setTool("pan");
  else if (k === "pageup") void gotoNeighbor(-1);
  else if (k === "pagedown") void gotoNeighbor(1);
  else return;
  e.preventDefault();
});

window.addEventListener("beforeunload", (e) => {
  if (hasUnsaved()) {
    e.preventDefault();
    e.returnValue = "";
  }
});
