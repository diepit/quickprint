import assert from 'node:assert/strict';
import { openAsBlob, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeEntry } from '../js/catalog.js';
import { JobError, buildJob, jpegOrientation, splitIntoChunks } from '../js/print-job.js';

const MOCK = fileURLToPath(new URL('../../mock_data/', import.meta.url));
const files = readdirSync(MOCK).sort();
const pick = ext => files.find(name => name.toLowerCase().endsWith(ext));
const item = (path, copies = 1) => ({
  entry: makeEntry(path.split(/[\\/]/).at(-1), { getFile: () => openAsBlob(path) }),
  copies,
  checked: true,
});
const mockItem = (name, copies) => item(join(MOCK, name), copies);

const pageSizes = async bytes => {
  const doc = await PDFDocument.load(bytes);

  return doc.getPages().map(page => page.getSize());
};

test('PDF: lặp trang theo số bản, đúng thứ tự hàng đợi', async () => {
  const pdf = pick('.pdf');
  const single = await pageSizes(await buildJob([mockItem(pdf, 1)]));
  const sizes = await pageSizes(await buildJob([mockItem(pdf, 3), mockItem(pick('.png'), 2)]));
  assert.equal(sizes.length, single.length * 3 + 2);
});

test('ảnh: đặt lên A4, ảnh ngang dùng A4 ngang; nhiều bản không nhúng ảnh lặp lại', async () => {
  const png = pick('.png');
  const one = await buildJob([mockItem(png, 1)]);
  const five = await buildJob([mockItem(png, 5)]);
  const [size] = await pageSizes(five);
  assert.deepEqual([Math.round(Math.min(size.width, size.height)), Math.round(Math.max(size.width, size.height))], [595, 842]);
  // 4 trang thêm chỉ tốn vài trăm byte mỗi trang, không phải thêm 4 bản ảnh.
  assert.ok(five.length - one.length < 4 * 1000, `${one.length} → ${five.length}`);
  const jpg = await buildJob([mockItem(pick('.jpg'), 1)]);
  assert.equal((await pageSizes(jpg)).length, 1);
});

test('file hỏng, có mật khẩu, đã bị xoá: báo đủ theo tên, không dừng ở file đầu', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qp-'));
  writeFileSync(join(dir, 'hong.pdf'), 'not a pdf');
  const missing = {
    entry: makeEntry('mat.pdf', {
      getFile: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotFoundError' })),
    }),
    copies: 1,
  };
  await assert.rejects(buildJob([item(join(dir, 'hong.pdf')), mockItem(pick('.pdf')), missing]), error => {
    assert.ok(error instanceof JobError);
    assert.equal(error.failures.length, 2);
    assert.match(error.message, /hong\.pdf/);
    assert.match(error.message, /mat\.pdf: file không còn trong thư mục/);

    return true;
  });
});

test('PDF bị khoá: không có bộ vẽ lại thì báo theo tên; có thì in ảnh từng trang theo số bản', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qp-'));
  const locked = await PDFDocument.create();
  locked.addPage();
  // pdf-lib không tự tạo được PDF mã hoá; trailer có /Encrypt là đủ để nó coi là file bị khoá.
  locked.context.trailerInfo.Encrypt = locked.context.obj({ Filter: 'Standard' });
  writeFileSync(join(dir, 'khoa.pdf'), await locked.save());
  await assert.rejects(buildJob([item(join(dir, 'khoa.pdf'))]), /khoa\.pdf: file PDF bị khoá/);

  // Bộ vẽ lại giả: 2 trang ảnh JPG lấy từ mock_data.
  const jpg = new Uint8Array(await (await openAsBlob(join(MOCK, pick('.jpg')))).arrayBuffer());
  const rasterizePdf = async () => [
    { jpg, width: 595, height: 842 },
    { jpg, width: 842, height: 595 },
  ];
  const bytes = await buildJob([item(join(dir, 'khoa.pdf'), 3)], { rasterizePdf });
  assert.equal((await pageSizes(bytes)).length, 6);
  const failing = async () => {
    throw new Error('file có mật khẩu');
  };
  await assert.rejects(buildJob([item(join(dir, 'khoa.pdf'))], { rasterizePdf: failing }), /khoa\.pdf: file có mật khẩu/);
});

test('BMP/TIFF cần bộ chuyển ảnh của trình duyệt: trong Node báo lỗi theo tên thay vì sập', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qp-'));
  writeFileSync(join(dir, 'scan.tif'), 'II*\0');
  await assert.rejects(buildJob([item(join(dir, 'scan.tif'))]), /scan\.tif: không đọc được loại ảnh này/);
});

test('chia đợt 100 file', () => {
  const chunks = splitIntoChunks(Array.from({ length: 250 }, (_, index) => index));
  assert.deepEqual(
    chunks.map(chunk => chunk.length),
    [100, 100, 50],
  );
});

test('đọc hướng xoay EXIF của JPG', () => {
  // SOI + APP1 Exif (big-endian) với 1 thẻ Orientation = 6.
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif, 0xff, 0xda]);
  assert.equal(jpegOrientation(bytes), 6);
  assert.equal(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2])), 1);
  assert.equal(jpegOrientation(new Uint8Array([1, 2, 3])), 1);
});

test('in 2 mặt: chèn trang trắng sau mỗi bản có số trang lẻ để file/bản kế tiếp sang tờ mới', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qp-duplex-'));
  const makePdf = async (name, count) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < count; i += 1) {
      doc.addPage([300, 400]);
    }
    writeFileSync(join(dir, name), await doc.save());

    return join(dir, name);
  };
  const three = await makePdf('ba.pdf', 3);
  const two = await makePdf('hai.pdf', 2);
  const png = join(MOCK, pick('.png'));
  const items = () => [item(three, 2), item(two, 1), item(png, 1), item(three, 1)];

  // 1 mặt: không thêm gì. 2 mặt: (3+1)×2 + 2 + (1+1) + (3+1).
  assert.equal((await pageSizes(await buildJob(items()))).length, 3 * 2 + 2 + 1 + 3);
  const sizes = await pageSizes(await buildJob(items(), { duplex: true }));
  assert.equal(sizes.length, 4 * 2 + 2 + 2 + 4);
  // Trang trắng cùng khổ với trang cuối của bản trước nó.
  assert.deepEqual(sizes[3], { width: 300, height: 400 });
});
