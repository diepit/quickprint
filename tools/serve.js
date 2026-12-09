// Máy chủ tĩnh để thử trên máy này: trình duyệt chỉ cho đọc thư mục trên https hoặc localhost,
// mở thẳng index.html (file://) thì không được.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 8765);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.bcmap': 'application/octet-stream',
  '.icc': 'application/octet-stream',
};

createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  // normalize + kiểm tra tiền tố: không cho đọc file ngoài thư mục web/ bằng đường dẫn kiểu /../
  let path = normalize(join(root, url));
  if (!path.startsWith(root)) {
    res.writeHead(403).end();

    return;
  }
  try {
    if (statSync(path).isDirectory()) {
      path = join(path, 'index.html');
    }
    statSync(path);
  } catch {
    res.writeHead(404).end('Không tìm thấy');

    return;
  }
  res.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(path).pipe(res);
}).listen(port, '127.0.0.1', () => console.warn(`QuickPrint Web: http://localhost:${port}/`));
