import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const iconsDir = path.join(dist, "icons");

fs.mkdirSync(iconsDir, { recursive: true });

// Minimal valid RGBA PNG generator for crisp warm crimson Marginalia extension icons
function createSolidRoundedIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const bg = [184, 68, 48, 255]; // #B84430
  const fg = [255, 253, 248, 255]; // #FFFDF8
  const r = Math.max(2, Math.round(size * 0.2));

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded corner alpha check
      const cx = x < r ? r - x : x >= size - r ? x - (size - r - 1) : 0;
      const cy = y < r ? r - y : y >= size - r ? y - (size - r - 1) : 0;
      const inside = cx * cx + cy * cy <= r * r;
      if (!inside) {
        raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
        continue;
      }

      // Simple crisp geometric "M" monogram centered inside the rounded square
      const nx = x / size;
      const ny = y / size;
      const inMBox = nx >= 0.22 && nx <= 0.78 && ny >= 0.24 && ny <= 0.76;
      const leftStem = nx >= 0.22 && nx <= 0.34;
      const rightStem = nx >= 0.66 && nx <= 0.78;
      const leftDiag = Math.abs((nx - 0.28) - (ny - 0.24) * 0.65) <= 0.065 && nx <= 0.52 && ny <= 0.62;
      const rightDiag = Math.abs((0.72 - nx) - (ny - 0.24) * 0.65) <= 0.065 && nx >= 0.48 && ny <= 0.62;
      const isLetter = inMBox && (leftStem || rightStem || leftDiag || rightDiag);

      const c = isLetter ? fg : bg;
      raw[px] = c[0]; raw[px + 1] = c[1]; raw[px + 2] = c[2]; raw[px + 3] = c[3];
    }
  }

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), createSolidRoundedIconPng(size));
}

fs.copyFileSync(path.join(root, "manifest.json"), path.join(dist, "manifest.json"));
fs.copyFileSync(path.join(root, "src", "popup.html"), path.join(dist, "popup.html"));
fs.copyFileSync(path.join(root, "src", "popup.css"), path.join(dist, "popup.css"));

await esbuild.build({
  entryPoints: [
    path.join(root, "src", "background.ts"),
    path.join(root, "src", "popup.ts"),
  ],
  outdir: dist,
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: false,
});

await esbuild.build({
  entryPoints: [path.join(root, "src", "content.ts")],
  outfile: path.join(dist, "content.js"),
  bundle: true,
  format: "iife",
  target: "chrome120",
  minify: false,
});

console.log("Built Marginalia Chrome Extension to", dist);
