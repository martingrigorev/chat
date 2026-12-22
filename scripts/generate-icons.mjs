/**
 * Pure Node.js generator for simplified minimalist Chat vector SVGs, PNG icons (PWA + Android + Windows),
 * Android adaptive icon XMLs, notification vector drawable, and multi-resolution .ico files.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}
function encodeICO(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(img.pngBuffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += img.pngBuffer.length;
  }
  return Buffer.concat([header, ...dirEntries, ...images.map((i) => i.pngBuffer)]);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

/**
 * Ultra-minimal geometric Chat mark:
 * Single crisp white speech circle with rounded corner tail on solid azure ground.
 * No dots, no drop shadow, clean at any resolution down to 16px.
 */
function logoGlyphSDF(nx, ny) {
  const circle = sdCircle(nx, ny + 0.03, 0, 0, 0.46);
  // Crisp bottom-left rounded square corner forming a clean speech tail
  const tail = sdRoundedBox(nx + 0.25, ny - 0.28, 0.19, 0.19, 0.055);
  return Math.min(circle, tail);
}

function renderIcon(size, { shape = 'rounded', padding = 0.0, transparentBg = false, glyphOnly = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.6 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 2 - 1;
      const v = ((y + 0.5) / size) * 2 - 1;

      // Solid crisp Telegram-azure #2B9CF0
      const bgR = 43, bgG = 156, bgB = 240;

      let bgAlpha = 1;
      if (transparentBg || glyphOnly) {
        bgAlpha = 0;
      } else if (shape === 'circle') {
        bgAlpha = 1 - smoothstep(-aa, aa, sdCircle(u, v, 0, 0, 0.98));
      } else if (shape === 'rounded') {
        bgAlpha = 1 - smoothstep(-aa, aa, sdRoundedBox(u, v, 0.96, 0.96, 0.46));
      } else {
        bgAlpha = 1;
      }

      const scale = glyphOnly ? 1.48 : (1 - padding) * 1.12;
      const d = logoGlyphSDF(u / scale, v / scale);
      const glyphAlpha = 1 - smoothstep(-aa * 1.2, aa * 1.2, d);

      let outR = 0, outG = 0, outB = 0, outA = 0;
      if (glyphOnly) {
        outR = 255; outG = 255; outB = 255; outA = glyphAlpha;
      } else {
        outR = bgR * (1 - glyphAlpha) + 255 * glyphAlpha;
        outG = bgG * (1 - glyphAlpha) + 255 * glyphAlpha;
        outB = bgB * (1 - glyphAlpha) + 255 * glyphAlpha;
        outA = transparentBg ? glyphAlpha : bgAlpha;
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(clamp(outR, 0, 255));
      buf[idx + 1] = Math.round(clamp(outG, 0, 255));
      buf[idx + 2] = Math.round(clamp(outB, 0, 255));
      buf[idx + 3] = Math.round(clamp(outA * 255, 0, 255));
    }
  }
  return encodePNG(size, size, buf);
}

// Pure flat minimal vector mark (single path!)
const ICON_PATH = 'M256 122c-74 0-134 56.4-134 126 0 28.4 10 54.6 26.8 75.7V370c0 9.9 8.1 18 18 18h46.4c13.6 3.9 28 6 42.8 6 74 0 134-56.4 134-126s-60-146-134-146z';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" rx="116" fill="#2B9CF0"/>
  <path d="M256 120c79.5 0 144 60 144 134s-64.5 134-144 134h-96c-17.7 0-32-14.3-32-32V254c0-74 64.5-134 128-134z" fill="#FFFFFF"/>
</svg>
`;

const ICON_MASKABLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <rect width="512" height="512" fill="#2B9CF0"/>
  <g transform="translate(256 256) scale(0.68) translate(-256 -256)">
    <path d="M256 120c79.5 0 144 60 144 134s-64.5 134-144 134h-96c-17.7 0-32-14.3-32-32V254c0-74 64.5-134 128-134z" fill="#FFFFFF"/>
  </g>
</svg>
`;

const ICON_MONOCHROME_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">
  <path d="M256 120c79.5 0 144 60 144 134s-64.5 134-144 134h-96c-17.7 0-32-14.3-32-32V254c0-74 64.5-134 128-134z" fill="#FFFFFF"/>
</svg>
`;

const ANDROID_ADAPTIVE_BG_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#FF2B9CF0" android:pathData="M0,0h108v108h-108z"/>
</vector>
`;

const ANDROID_ADAPTIVE_FG_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <group android:translateX="102" android:translateY="102" android:scaleX="0.6" android:scaleY="0.6">
        <path
            android:fillColor="#FFFFFF"
            android:pathData="M256,120c79.5,0 144,60 144,134s-64.5,134 -144,134h-96c-17.7,0 -32,-14.3 -32,-32V254c0,-74 64.5,-134 128,-134z"/>
    </group>
</vector>
`;

const ANDROID_STAT_NOTIFY_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="512"
    android:viewportHeight="512">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M256,96c92.8,0 168,69.8 168,156s-75.2,156 -168,156H144c-22.1,0 -40,-17.9 -40,-40V252c0,-86.2 75.2,-156 152,-156z"/>
</vector>
`;

const ANDROID_ANYDPI_XML = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
    <monochrome android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>
`;

function main() {
  const pub = path.join(ROOT, 'public');
  ensureDir(pub);
  fs.writeFileSync(path.join(pub, 'icon.svg'), ICON_SVG);
  fs.writeFileSync(path.join(pub, 'icon-maskable.svg'), ICON_MASKABLE_SVG);
  fs.writeFileSync(path.join(pub, 'icon-monochrome.svg'), ICON_MONOCHROME_SVG);

  const p192 = renderIcon(192, { shape: 'rounded', padding: 0.08 });
  const p512 = renderIcon(512, { shape: 'rounded', padding: 0.08 });
  const m192 = renderIcon(192, { shape: 'square', padding: 0.28 });
  const m512 = renderIcon(512, { shape: 'square', padding: 0.28 });
  const apple180 = renderIcon(180, { shape: 'square', padding: 0.14 });

  fs.writeFileSync(path.join(pub, 'pwa-192x192.png'), p192);
  fs.writeFileSync(path.join(pub, 'pwa-512x512.png'), p512);
  fs.writeFileSync(path.join(pub, 'pwa-maskable-192x192.png'), m192);
  fs.writeFileSync(path.join(pub, 'pwa-maskable-512x512.png'), m512);
  fs.writeFileSync(path.join(pub, 'apple-touch-icon.png'), apple180);

  const favSizes = [16, 32, 48].map((s) => ({
    size: s,
    pngBuffer: renderIcon(s, { shape: 'rounded', padding: 0.06 }),
  }));
  fs.writeFileSync(path.join(pub, 'favicon.ico'), encodeICO(favSizes));

  const resDir = path.join(ROOT, 'android-app', 'resources', 'res');
  const densities = [
    { name: 'mdpi', size: 48, fg: 108 },
    { name: 'hdpi', size: 72, fg: 162 },
    { name: 'xhdpi', size: 96, fg: 216 },
    { name: 'xxhdpi', size: 144, fg: 324 },
    { name: 'xxxhdpi', size: 192, fg: 432 },
  ];
  for (const d of densities) {
    const dir = path.join(resDir, `mipmap-${d.name}`);
    ensureDir(dir);
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), renderIcon(d.size, { shape: 'rounded', padding: 0.1 }));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), renderIcon(d.size, { shape: 'circle', padding: 0.16 }));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), renderIcon(d.fg, { glyphOnly: true, transparentBg: true }));
  }
  const anydpi = path.join(resDir, 'mipmap-anydpi-v26');
  const drawable = path.join(resDir, 'drawable');
  ensureDir(anydpi);
  ensureDir(drawable);
  fs.writeFileSync(path.join(anydpi, 'ic_launcher.xml'), ANDROID_ANYDPI_XML);
  fs.writeFileSync(path.join(anydpi, 'ic_launcher_round.xml'), ANDROID_ANYDPI_XML);
  fs.writeFileSync(path.join(drawable, 'ic_launcher_background.xml'), ANDROID_ADAPTIVE_BG_XML);
  fs.writeFileSync(path.join(drawable, 'ic_launcher_foreground.xml'), ANDROID_ADAPTIVE_FG_XML);
  fs.writeFileSync(path.join(drawable, 'ic_stat_chat.xml'), ANDROID_STAT_NOTIFY_XML);

  fs.writeFileSync(path.join(ROOT, 'android-app', 'resources', 'icon.png'), renderIcon(1024, { shape: 'square', padding: 0.2 }));
  fs.writeFileSync(path.join(ROOT, 'android-app', 'resources', 'splash.png'), renderIcon(1024, { shape: 'square', padding: 0.58 }));

  const winAssets = path.join(ROOT, 'windows-app', 'assets');
  ensureDir(winAssets);
  const icoSizes = [16, 24, 32, 48, 64, 128, 256].map((s) => ({
    size: s,
    pngBuffer: renderIcon(s, { shape: 'rounded', padding: 0.08 }),
  }));
  fs.writeFileSync(path.join(winAssets, 'icon.ico'), encodeICO(icoSizes));
  fs.writeFileSync(path.join(winAssets, 'icon.png'), p512);
  fs.writeFileSync(path.join(winAssets, 'tray-icon.png'), renderIcon(32, { shape: 'rounded', padding: 0.06 }));

  console.log('Simplified Chat icons generated successfully.');
}

void ICON_PATH;
main();
