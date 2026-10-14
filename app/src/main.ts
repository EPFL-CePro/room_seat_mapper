import { openFiles, type PickedFile } from "./storage/files";
import type { Project } from "./storage/types";
import { RoomList, STATUS_LABELS } from "./ui/roomList";
import { Viewer } from "./ui/viewer";
import "./style.css";

const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} introuvable`);
  return e as T;
};

const viewer = new Viewer($<HTMLCanvasElement>("canvas"));
let project: Project | null = null;
let loadToken = 0;

const list = new RoomList($("rooms"), $<HTMLSelectElement>("status-filter"), $<HTMLInputElement>("search"), (name) => void openRoom(name));

function setInfo(lines: [string, string][]): void {
  const dl = $("info");
  dl.replaceChildren(...lines.flatMap(([k, v]) => {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    return [dt, dd];
  }));
}

function setMessage(text: string): void {
  $("message").textContent = text;
}

async function openRoom(name: string): Promise<void> {
  if (!project) return;
  const token = ++loadToken; // ignore les réponses d'un chargement précédent si l'on clique vite
  setMessage("");
  const [blob, room] = await Promise.all([project.getImage(name), project.getRoom(name)]);
  if (token !== loadToken) return;
  if (!blob) {
    viewer.setContent(null, null);
    setMessage(`Image de « ${name} » introuvable dans le dossier.`);
    setInfo([["Salle", name]]);
    return;
  }
  try {
    const bitmap = await createImageBitmap(blob);
    if (token !== loadToken) return bitmap.close();
    viewer.setContent(bitmap, room);
  } catch {
    if (token === loadToken) {
      viewer.setContent(null, null);
      setMessage(`Impossible de lire l'image de « ${name} ».`);
    }
    return;
  }
  const s = project.summaries.find((r) => r.name === name);
  setInfo([
    ["Salle", name],
    ["Statut", room ? STATUS_LABELS[room.status] : s?.error ? "room.json invalide" : "à faire"],
    ["Places", String(room?.points.length ?? 0)],
    ["Numérotation", room ? `${room.numbering.mode}, départ ${room.numbering.start}` : "—"],
    ...(room?.note ? ([["Note", room.note]] as [string, string][]) : []),
    ...(s?.error ? ([["Erreur", s.error]] as [string, string][]) : []),
  ]);
  $("canvas").setAttribute("aria-label", `Plan de la salle ${name}, ${room?.points.length ?? 0} places`);
}

async function load(files: FileList | null): Promise<void> {
  if (!files || files.length === 0) return;
  const picked: PickedFile[] = [...files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
  setMessage("Lecture du dossier…");
  project = await openFiles(picked);
  loadToken++;
  viewer.setContent(null, null);
  setInfo([]);
  list.setRooms(project.summaries);
  setMessage(project.summaries.length === 0 ? "Aucune image .jpg/.png trouvée (attendu : images/<salle>.jpg)." : "");
  const first = project.summaries[0];
  if (first) {
    list.select(first.name);
    await openRoom(first.name);
  }
}

$<HTMLInputElement>("pick-dir").addEventListener("change", (e) => void load((e.target as HTMLInputElement).files));
$<HTMLInputElement>("pick-files").addEventListener("change", (e) => void load((e.target as HTMLInputElement).files));
$("zoom-in").addEventListener("click", () => viewer.zoomBy(1.25));
$("zoom-out").addEventListener("click", () => viewer.zoomBy(1 / 1.25));
$("zoom-fit").addEventListener("click", () => viewer.fit());
$<HTMLInputElement>("show-labels").addEventListener("change", (e) => {
  viewer.showLabels = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
$<HTMLInputElement>("show-area").addEventListener("change", (e) => {
  viewer.showArea = (e.target as HTMLInputElement).checked;
  viewer.invalidate();
});
