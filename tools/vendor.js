// Chép thư viện từ node_modules vào vendor/: trang web được đưa lên GitHub Pages nguyên thư mục,
// không có bước build, nên mọi file trình duyệt cần phải nằm sẵn trong web/.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'vendor');

const files = [
  ['pdfjs-dist/build/pdf.min.mjs', 'pdfjs/pdf.min.mjs'],
  ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs/pdf.worker.min.mjs'],
  ['pdfjs-dist/LICENSE', 'pdfjs/LICENSE'],
  // Font chuẩn và bảng mã: PDF không nhúng font (thường gặp ở file xuất từ phần mềm cũ) vẫn hiện đúng chữ.
  ['pdfjs-dist/cmaps', 'pdfjs/cmaps'],
  ['pdfjs-dist/standard_fonts', 'pdfjs/standard_fonts'],
  ['pdfjs-dist/iccs', 'pdfjs/iccs'],
  // Bộ giải mã JBIG2/JPEG2000: PDF từ máy scan văn phòng hay nén ảnh bằng hai chuẩn này.
  ['pdfjs-dist/wasm/jbig2.wasm', 'pdfjs/wasm/jbig2.wasm'],
  ['pdfjs-dist/wasm/jbig2_nowasm_fallback.js', 'pdfjs/wasm/jbig2_nowasm_fallback.js'],
  ['pdfjs-dist/wasm/openjpeg.wasm', 'pdfjs/wasm/openjpeg.wasm'],
  ['pdfjs-dist/wasm/openjpeg_nowasm_fallback.js', 'pdfjs/wasm/openjpeg_nowasm_fallback.js'],
  ['pdfjs-dist/wasm/qcms_bg.wasm', 'pdfjs/wasm/qcms_bg.wasm'],
  ['pdf-lib/dist/pdf-lib.esm.min.js', 'pdf-lib/pdf-lib.esm.min.js'],
  ['pdf-lib/LICENSE.md', 'pdf-lib/LICENSE.md'],
  ['utif/UTIF.js', 'utif/UTIF.js'],
  ['utif/LICENSE', 'utif/LICENSE'],
  // UTIF cần pako để giải nén TIFF nén Deflate.
  ['pako/dist/pako_inflate.min.js', 'utif/pako_inflate.min.js'],
  ['pako/LICENSE', 'utif/pako-LICENSE'],
];

rmSync(out, { recursive: true, force: true });
for (const [from, to] of files) {
  mkdirSync(dirname(join(out, to)), { recursive: true });
  cpSync(join(nm, from), join(out, to), { recursive: true });
}

// Icon Phosphor (bản regular) gom vào một sprite: trang chỉ tải một file, nút dùng <use href="…#tên">.
const icons = [
  'folder-open',
  'folder',
  'arrow-clockwise',
  'x',
  'lock-open',
  'magnifying-glass',
  'plus',
  'minus',
  'arrow-right',
  'arrow-left',
  'arrow-up',
  'arrow-down',
  'trash',
  'caret-left',
  'caret-right',
  'caret-double-left',
  'caret-double-right',
  'arrow-square-out',
  'printer',
  'eye',
  'files',
  'tray',
  'file-magnifying-glass',
  'info',
  'download-simple',
  'warning',
  'shield-check',
  'question',
  'list-bullets',
  'text-aa',
  'tree-view',
  'file-pdf',
  'file-image',
];
const symbols = icons.map(name => {
  const svg = readFileSync(join(nm, '@phosphor-icons/core/assets/regular', `${name}.svg`), 'utf8');
  const body = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

  return `<symbol id="${name}" viewBox="0 0 256 256">${body}</symbol>`;
});

mkdirSync(join(out, 'phosphor'), { recursive: true });
writeFileSync(
  join(out, 'phosphor/sprite.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" fill="currentColor">${symbols.join('')}</svg>\n`,
);
cpSync(join(nm, '@phosphor-icons/core/LICENSE'), join(out, 'phosphor/LICENSE'));

console.warn(`Đã chép ${files.length} mục và ${icons.length} icon vào vendor/`);
