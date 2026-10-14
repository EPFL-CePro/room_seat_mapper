// Vue 2D (zoom/déplacement) : écran = image × scale + t. Fonctions pures ; seul module qui convertit
// entre pixels écran et pixels image (SPEC.md §5.3).

export interface View {
  scale: number;
  tx: number;
  ty: number;
}

export interface ScaleLimits {
  min: number;
  max: number;
}

export function fitView(imgW: number, imgH: number, viewW: number, viewH: number, margin = 16): View {
  const scale = Math.max(1e-6, Math.min((viewW - 2 * margin) / imgW, (viewH - 2 * margin) / imgH));
  return { scale, tx: (viewW - imgW * scale) / 2, ty: (viewH - imgH * scale) / 2 };
}

/** Échelle minimale : la moitié de l'ajustement ; maximale : 16 px écran par pixel image. */
export function scaleLimits(imgW: number, imgH: number, viewW: number, viewH: number): ScaleLimits {
  const fit = fitView(imgW, imgH, viewW, viewH).scale;
  return { min: fit / 2, max: Math.max(16, fit * 2) };
}

/** Zoom d'un facteur `factor` en gardant fixe le point image sous (sx, sy). */
export function zoomAt(view: View, sx: number, sy: number, factor: number, limits: ScaleLimits): View {
  const scale = Math.min(limits.max, Math.max(limits.min, view.scale * factor));
  const k = scale / view.scale;
  return { scale, tx: sx - (sx - view.tx) * k, ty: sy - (sy - view.ty) * k };
}

export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, tx: view.tx + dx, ty: view.ty + dy };
}

export function screenToImage(view: View, sx: number, sy: number): [number, number] {
  return [(sx - view.tx) / view.scale, (sy - view.ty) / view.scale];
}

export function imageToScreen(view: View, x: number, y: number): [number, number] {
  return [x * view.scale + view.tx, y * view.scale + view.ty];
}
