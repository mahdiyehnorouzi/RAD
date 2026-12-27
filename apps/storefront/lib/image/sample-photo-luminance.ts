/** Relative region where the pencilled RĀD number sits on product/hero photos. */
function markSampleRegion() {
  const rtl =
    typeof document !== "undefined" &&
    document.documentElement.getAttribute("dir") === "rtl";
  return rtl
    ? { x: 0.04, y: 0.04, w: 0.34, h: 0.24 }
    : { x: 0.62, y: 0.04, w: 0.34, h: 0.24 };
}

/**
 * Average linear luminance (0–1) under the mark corner. Same-origin photos only;
 * returns null when the canvas is tainted or dimensions are missing.
 */
export function samplePhotoMarkLuminance(
  img: HTMLImageElement,
): number | null {
  const { naturalWidth: nw, naturalHeight: nh } = img;
  if (!nw || !nh) return null;

  const region = markSampleRegion();
  const canvas = document.createElement("canvas");
  const size = 24;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const sx = nw * region.x;
  const sy = nh * region.y;
  const sw = nw * region.w;
  const sh = nh * region.h;

  try {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    let sum = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]! / 255;
      const g = data[i + 1]! / 255;
      const b = data[i + 2]! / 255;
      sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return sum / pixels;
  } catch {
    return null;
  }
}