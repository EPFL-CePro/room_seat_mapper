// Image de contrôle (check/<salle>.jpg) : points et numéros dessinés sur l'image de base, à sa taille d'origine.
// Même rendu que room_seat_mapper/render.py (pastilles rouges numérotées).
import type { Room } from "../model/room";

export function drawCheck(ctx: CanvasRenderingContext2D, bitmap: ImageBitmap, room: Room): void {
  const { width, height } = bitmap;
  ctx.fillStyle = "white"; // fond blanc : une image PNG/WebP transparente donnerait du noir en JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0);
  const fs = Math.max(13, Math.floor(Math.min(width, height) * 0.011));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold ${fs}px system-ui, sans-serif`;
  for (const p of room.points) {
    const r = Math.floor(fs * (p.label >= 100 ? 0.95 : 0.8));
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = "red";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "white";
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.fillText(String(p.label), p.x, p.y + 0.5);
  }
}

export async function renderCheckJpeg(bitmap: ImageBitmap, room: Room, quality = 0.85): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D indisponible");
  drawCheck(ctx, bitmap, room);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Génération de l'image de contrôle impossible"))), "image/jpeg", quality),
  );
}
