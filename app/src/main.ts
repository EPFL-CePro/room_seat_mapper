import { EditorSession } from "./editor/session";
import { rescaleRoom, sameAspect, setComment, setStatus } from "./model/edit";
import { checkRoom, newRoom, roomToCsv, type Room } from "./model/room";
import { renderCheckJpeg } from "./render/check";
import { fsaSupported, openDirectory, pickProjectDirectory } from "./storage/fsa";
import { compareRoomNames, openFiles, type PickedFile } from "./storage/files";
import { openServerProject, watchServerChanges } from "./storage/http";
import { checkNewName } from "./storage/rename";
import type { Project, RoomSummary } from "./storage/types";
import { makeZip, type ZipEntry } from "./storage/zip";
import { ArrangePanel } from "./ui/arrange";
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
const viewer = new Viewer($<HTMLCanvasElement>("canvas"));
let project: Project | null = null;
let summaries: RoomSummary[] = [];
let current: Current | null = null;
const edits = new Map<string, Room>(); // salles modifiées pendant la session (version la plus récente)
// Dernière version enregistrée de chaque salle pendant la session : le projet ne relit pas les fichiers (en mode serveur,
// les room.json sont lus une fois au chargement), sans cela rouvrir une salle montrerait l'état du chargement.
const savedRooms = new Map<string, Room>();
// Relit le projet ouvert (après un renommage) ; null quand le projet vient de fichiers choisis (lecture seule).
let reopenProject: (() => Promise<Project | null>) | null = null;
const unexported = new Set<string>();   // modifiées mais pas encore écrites (zip) quand le navigateur n'écrit pas
let loadToken = 0;
let autosaveTimer: number | undefined;
let saving: Promise<boolean> = Promise.resolve(true);
let orderInProgress = false;            // clics de l'outil « ordre » pas encore validés : pas de rechargement

const ORDER_HELP = "Cliquez les places dans l'ordre (un clic dans le vide crée une place). Entrée : terminer · Retour arrière : annuler le dernier clic · Échap : abandonner.";
const TOOL_HELP: Partial<Record<Tool, string>> = {
  transform: "Sélectionnez au moins 2 places : coins = redimensionner (Maj : proportions, Alt : depuis le centre), côtés = étirer, " +
    "rond au-dessus = tourner (Maj : pas de 15°), dedans = déplacer.",
  line: "Tracez une flèche sur la 1re rangée, de la 1re place vers la suivante : le serpentin en découle.",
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
  onOrderChange(count) {
    const b = $<HTMLButtonElement>("finish-order");
    b.disabled = count === 0;
    b.textContent = count > 0 ? `Terminer (${count})` : "Terminer";
    orderInProgress = count > 0;
  },
});
$("canvas").dataset.tool = "select";
const arrange = new ArrangePanel({ getSession: () => current?.session ?? null, onMessage: (t, err) => setMessage(t, err) });
const list = new RoomList($("rooms"), $<HTMLSelectElement>("status-filter"), $<HTMLInputElement>("search"), (name) => void openRoom(name));

// ------------------------------------------------------------------------------------------------ adresse (URL)
// La salle ouverte est dans l'adresse (?room=<salle>) : un rechargement ou un lien partagé rouvre la même salle.

function roomFromUrl(): string | null {
  return new URLSearchParams(location.search).get("room");
}

function clearUrlRoom(): void {
  const url = new URL(location.href);
  url.searchParams.delete("room");
  history.replaceState(history.state, "", url);
}

function setUrlRoom(name: string): void {
  const url = new URL(location.href);
  if (url.searchParams.get("room") === name) return;
  url.searchParams.set("room", name);
  history.replaceState(history.state, "", url);
}

// ---------------------------------------------------------------------------------------------- messages / panneau

function setMessage(text: string, error = false): void {
  const m = $("message");
  m.textContent = text;
  m.dataset.kind = error ? "error" : "info";
}

function hasUnsaved(): boolean {
  return (current?.session.dirty ?? false) || unexported.size > 0;
}

// ------------------------------------------------------------------------------------------------ commentaire
// Le texte est reporté dans la salle après une courte pause de frappe (une étape d'annulation par pause), à la
// sortie du champ, et avant tout enregistrement ou changement de salle.
const commentBox = $<HTMLTextAreaElement>("comment");
let commentTimer: number | undefined;
let commentShownFor: string | null = null;

function commitComment(): void {
  window.clearTimeout(commentTimer);
  const c = current;
  if (!c || commentShownFor !== c.name) return;
  const text = commentBox.value;
  if (setComment(c.session.room, text) !== c.session.room) c.session.apply((r) => setComment(r, text));
}

commentBox.addEventListener("input", () => {
  window.clearTimeout(commentTimer);
  commentTimer = window.setTimeout(commitComment, 600);
});
commentBox.addEventListener("change", commitComment);
commentBox.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    commitComment();
    void save();
  }
});

function renderPanel(): void {
  const c = current;
  const room = c?.session.room ?? null;
  const has = !!room;
  commentBox.disabled = !has;
  // pendant la frappe on ne réécrit pas le champ (sauf changement de salle)
  if (commentShownFor !== (c?.name ?? null) || document.activeElement !== commentBox) {
    commentBox.value = room?.comment ?? "";
    commentShownFor = c?.name ?? null;
  }
  const btn = (id: string) => $<HTMLButtonElement>(id);
  btn("validate").disabled = !has || room?.status === "done";
  btn("to-review").disabled = !has || room?.status === "todo";
  btn("fill-between").disabled = c?.session.selection.size !== 2;
  const canRename = !!c && !!project?.writer && !!reopenProject;
  btn("rename-room").disabled = !canRename;
  btn("delete-room").disabled = !canRename;
  btn("delete-room").title = canRename || !c
    ? "Supprimer la salle : ses fichiers vont dans deleted/<salle>-<date>/ (récupérables)"
    : "Supprimer : impossible quand les fichiers ont été choisis un par un (ouvrez le dossier avec enregistrement direct)";
  btn("rename-room").title = canRename || !c
    ? "Renommer la salle : image, room.json, CSV, image de contrôle et plan numéroté"
    : "Renommer : impossible quand les fichiers ont été choisis un par un (ouvrez le dossier avec enregistrement direct)";
  arrange.render();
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
    savedRooms.set(c.name, room);
    setMessage(outputs ? `« ${c.name} » enregistrée (rooms, coords, check).` : `« ${c.name} » enregistrée (aucune place : pas de CSV).`);
    return true;
  } catch (e) {
    setMessage(`Échec de l'enregistrement de « ${c.name} » : ${(e as Error).message}`, true);
    return false;
  }
}

function save(): Promise<boolean> {
  commitComment();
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
  commitComment();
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
  commitComment();
  if (current?.session.dirty) {
    edits.set(current.name, current.session.room);
    unexported.add(current.name);
  }
  const names = [...unexported].sort(compareRoomNames);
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
  viewer.setRoom(c.session.room);
  tools.refreshFrame();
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
  const room = edits.get(name) ?? savedRooms.get(name) ?? stored ?? newRoom(name, (blob as File).name || `${name}.jpg`, bitmap.width, bitmap.height);
  const { width: w0, height: h0 } = room.image;
  const resized = w0 !== bitmap.width || h0 !== bitmap.height;
  const rescale = resized && sameAspect(w0, h0, bitmap.width, bitmap.height);
  if (resized && !rescale)
    setMessage(`Attention : l'image fait ${bitmap.width}×${bitmap.height} px, le fichier de salle annonce ${w0}×${h0} ` +
      "(proportions différentes : plan recadré ou modifié ?). Les places ne sont pas déplacées ; relancez la détection si besoin.", true);
  const session = new EditorSession(room);
  const c: Current = { name, session, bitmap, off: () => {} };
  c.off = session.onChange(() => onSessionChange(c));
  current = c;
  // le viewer prend possession de l'ImageBitmap (il le ferme au changement de contenu) : on lui en donne une copie
  viewer.setContent(await createImageBitmap(bitmap), room);
  tools.refreshFrame();
  if (rescale && current === c) {
    // même plan à une autre résolution : on suit l'image (modification enregistrée comme les autres, annulable)
    session.apply((r) => rescaleRoom(r, bitmap.width, bitmap.height));
    setMessage(`Image redimensionnée (${w0}×${h0} → ${bitmap.width}×${bitmap.height} px) : places mises à l'échelle.`);
  }
  $("canvas").setAttribute("aria-label", `Plan de la salle ${name}, ${room.points.length} places`);
  list.select(name);
  setUrlRoom(name);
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
  savedRooms.clear();
  unexported.clear();
  viewer.setContent(null, null);
  list.setRooms(summaries);
  renderPanel();
  setMessage(summaries.length === 0 ? "Aucune image .jpg/.png/.webp trouvée (attendu : images/<salle>.jpg)." : "");
  const wanted = roomFromUrl();
  const first = summaries.find((s) => s.name === wanted) ?? summaries[0];
  if (first) await openRoom(first.name);
  if (wanted && first?.name !== wanted) setMessage(`Salle « ${wanted} » introuvable dans le dossier.`, true);
}

async function loadFiles(files: FileList | null): Promise<void> {
  if (!files || files.length === 0) return;
  if (hasUnsaved() && !confirm("Des modifications ne sont pas exportées. Ouvrir un autre dossier les perdra. Continuer ?")) return;
  const picked: PickedFile[] = [...files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
  setMessage("Lecture du dossier…");
  reopenProject = null;
  await load(await openFiles(picked));
}

async function openWithFsa(): Promise<void> {
  try {
    if (hasUnsaved() && !project?.writer && !confirm("Des modifications ne sont pas exportées. Continuer ?")) return;
    const dir = await pickProjectDirectory();
    setMessage("Lecture du dossier…");
    reopenProject = () => openDirectory(dir);
    await load(await openDirectory(dir));
  } catch (e) {
    if ((e as Error).name !== "AbortError") setMessage((e as Error).message, true);
  }
}

// ------------------------------------------------------------------------------------------------------ renommer

/** Renomme la salle ouverte (tous ses fichiers), puis relit le dossier sur la salle renommée. */
async function renameCurrent(): Promise<void> {
  const c = current;
  if (!c || !project?.writer || !reopenProject) return;
  const from = c.name;
  const answer = prompt(`Nouveau nom pour « ${from} »\n(image, room.json, CSV, image de contrôle et plan numéroté seront renommés) :`, from);
  const to = answer?.trim();
  if (!to || to === from) return;
  const err = checkNewName(from, to, summaries.map((s) => s.name));
  if (err) return setMessage(err, true);
  // enregistrer d'abord : le renommage porte sur les fichiers
  await save();
  if (c.session.dirty) return setMessage("Renommage annulé : la salle n'a pas pu être enregistrée avant.", true);
  setMessage(`Renommage de « ${from} »…`);
  try {
    await project.writer.renameRoom(from, to);
  } catch (e) {
    return setMessage(`Renommage impossible : ${(e as Error).message}`, true);
  }
  setUrlRoom(to);
  const p = await reopenProject();
  if (p) await load(p);
  setMessage(`« ${from} » renommée en « ${to} » (image, room.json et, s'ils existaient, CSV, image de contrôle, plan numéroté).`);
}

/** Met la salle ouverte à la corbeille (deleted/<salle>-<date>/), puis ouvre sa voisine. */
async function deleteCurrent(): Promise<void> {
  const c = current;
  if (!c || !project?.writer || !reopenProject) return;
  const name = c.name;
  const ok = confirm(
    `Supprimer la salle « ${name} » ?\n\n` +
    "Ses fichiers (image, room.json, CSV, image de contrôle, plan numéroté) seront déplacés dans " +
    `deleted/${name}-<date>/ du dossier de projet : rien n'est effacé, on peut les remettre à leur place.`);
  if (!ok) return;
  await save(); // la dernière version part à la corbeille
  if (c.session.dirty) return setMessage("Suppression annulée : la salle n'a pas pu être enregistrée avant.", true);
  const i = summaries.findIndex((s) => s.name === name);
  const next = summaries[i + 1] ?? summaries[i - 1];
  let trash: string;
  try {
    trash = await project.writer.deleteRoom(name);
  } catch (e) {
    return setMessage(`Suppression impossible : ${(e as Error).message}`, true);
  }
  if (next) setUrlRoom(next.name);
  else clearUrlRoom();
  const p = await reopenProject();
  if (p) await load(p);
  setMessage(`« ${name} » supprimée : ses fichiers sont dans ${trash}/ (pour la récupérer, remettez-les dans leurs dossiers).`);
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
$("zoom-in").addEventListener("click", () => viewer.zoomStep(1));
$("zoom-out").addEventListener("click", () => viewer.zoomStep(-1));
$("zoom-fit").addEventListener("click", () => viewer.fitPage());
viewer.onZoom = (scale) => {
  $("zoom-level").textContent = scale === null ? "" : `${Math.round(scale * 100)} %`;
};

/** Zoom sur un ensemble de places (touche 3 : la sélection ; 4 : toutes). */
function zoomToPoints(onlySelected: boolean): void {
  const s = current?.session;
  if (!s) return;
  const pts = s.room.points.filter((p) => !onlySelected || s.selection.has(p.id));
  if (pts.length === 0) {
    if (onlySelected) setMessage("Rien de sélectionné : la touche 3 cadre la sélection.");
    else viewer.fitPage();
    return;
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  viewer.zoomToRect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
}
$("undo").addEventListener("click", () => current?.session.undo());
$("redo").addEventListener("click", () => current?.session.redo());
$("prev-room").addEventListener("click", () => void gotoNeighbor(-1));
$("next-room").addEventListener("click", () => void gotoNeighbor(1));
$<HTMLInputElement>("show-order").addEventListener("change", (e) => {
  viewer.showOrder = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
$<HTMLInputElement>("show-labels").addEventListener("change", (e) => {
  viewer.showLabels = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
$("validate").addEventListener("click", () => apply((r) => setStatus(r, "done")));
$("to-review").addEventListener("click", () => apply((r) => setStatus(r, "todo")));
$("finish-order").addEventListener("click", () => tools.commitOrder());
$("fill-between").addEventListener("click", () => tools.fillSelection());
$("rename-room").addEventListener("click", () => void renameCurrent());
$("delete-room").addEventListener("click", () => void deleteCurrent());
$("save").addEventListener("click", () => void save());
$("export-zip").addEventListener("click", () => void exportZip());

for (const type of ["keydown", "keyup"] as const)
  document.addEventListener(type, (e) => { if (e.key === "Shift") tools.setShift(type === "keydown"); });
document.addEventListener("keydown", (e) => {
  const t = e.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type !== "checkbox" || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (!mod && !e.altKey && tools.handleKey(e)) { e.preventDefault(); return; }
  if (arrange.handleKey(e)) { e.preventDefault(); return; }
  // vue, comme Inkscape : flèches sans sélection / Ctrl+flèches = défiler ; + − = zoom ; 1 = 1:1, 2 = 1:2,
  // 3 = sélection, 4 = toutes les places, 5 (ou 0) = page entière, ` = zoom précédent
  if (!e.altKey && (mod || !current?.session.selection.size) && viewer.scrollKey(e.key)) { e.preventDefault(); return; }
  if (mod && k === "z") { e.shiftKey ? current?.session.redo() : current?.session.undo(); }
  else if (mod && k === "y") current?.session.redo();
  else if (mod && k === "a") tools.selectAll();
  else if (mod && k === "s") void save();
  else if (mod || e.altKey) return;
  else if (k === "delete" || k === "backspace") tools.deleteSelection();
  else if (k === "escape") current?.session.setSelection([]);
  else if (k === "v") tools.setTool("select");
  else if (k === "a") tools.setTool("add");
  else if (k === "l") tools.setTool("line");
  else if (k === "o") tools.setTool("order");
  else if (k === "h") tools.setTool("pan");
  else if (k === "t") tools.setTool("transform");
  else if (k === "i") tools.fillSelection();
  else if (k === "+" || k === "=") viewer.zoomStep(1);
  else if (k === "-") viewer.zoomStep(-1);
  else if (k === "1") viewer.zoomTo(1);
  else if (k === "2") viewer.zoomTo(0.5);
  else if (k === "3") zoomToPoints(true);
  else if (k === "4") zoomToPoints(false);
  else if (k === "5" || k === "0") viewer.fitPage();
  else if (k === "`") viewer.previousZoom();
  else if (k === "pageup") void gotoNeighbor(-1);
  else if (k === "pagedown") void gotoNeighbor(1);
  else return;
  e.preventDefault();
});

window.addEventListener("beforeunload", (e) => {
  commitComment();
  if (hasUnsaved()) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// Lancée par start.sh, la page est servie par le serveur local, qui donne accès à data/ sans fenêtre de choix de dossier
// (lecture et enregistrement directs). Autrement (serveur de développement, fichier statique) : boutons « Ouvrir ».
/** Fichiers modifiés sur le disque : enregistre la salle en cours puis recharge (la salle est rouverte grâce à l'URL). */
async function reloadAfterExternalChange(): Promise<boolean> {
  if (orderInProgress) return false; // on attend que la saisie de l'ordre soit terminée
  commitComment();
  window.clearTimeout(autosaveTimer);
  await save();
  if (hasUnsaved()) {
    setMessage("Des fichiers ont changé sur le disque, mais la salle en cours n'a pas pu être enregistrée : rechargement suspendu.", true);
    return false;
  }
  location.reload();
  return true;
}

if (document.querySelector('meta[name="room-seat-mapper-server"]'))
  void openServerProject()
    .then(async (p) => {
      if (!p) return;
      reopenProject = () => openServerProject();
      await load(p);
      watchServerChanges(reloadAfterExternalChange);
    })
    .catch((e) => setMessage((e as Error).message, true));
