import qrcode from "qrcode-generator";

export type QrImage = {
  // A small GIF as a data address for the normal Image component. No network is involved.
  uri: string;
  sizePx: number;
};
export type QrResult = { ok: true; image: QrImage } | { ok: false };

const TARGET_PX = 300;

// Draws text as a QR code. The sync code is short (connection data only), so it always fits.
export function createQr(text: string): QrResult {
  try {
    const code = qrcode(0, "M");
    code.addData(text);
    code.make();
    const modules = code.getModuleCount();
    const cell = Math.max(2, Math.floor(TARGET_PX / (modules + 8)));
    const margin = cell * 4;
    return { ok: true, image: { uri: code.createDataURL(cell, margin), sizePx: modules * cell + margin * 2 } };
  } catch {
    return { ok: false };
  }
}
