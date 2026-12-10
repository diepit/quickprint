import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scanFolder } from '../js/folder.js';

/** Giả lập FileSystemDirectoryHandle: object lồng nhau, chuỗi là file, `null` là thư mục không đọc được. */
const fakeDir = (name, tree) => ({
  kind: 'directory',
  name,
  async *entries() {
    if (tree === null) {
      throw new DOMException('denied', 'NotAllowedError');
    }
    for (const [childName, value] of Object.entries(tree)) {
      yield [childName, typeof value === 'string' ? { kind: 'file', name: childName } : fakeDir(childName, value)];
    }
  },
});

test('quét cả thư mục con, bỏ thư mục ẩn/hệ thống, bỏ qua thư mục con không đọc được', async () => {
  const root = fakeDir('Kho', {
    'a.pdf': '',
    'ghi chu.txt': '',
    Thuoc: { 'b.png': '', Siro: { 'c.pdf': '' } },
    Khoa: null,
    '.git': { 'x.pdf': '' },
    $RECYCLE: { 'y.pdf': '' },
  });
  const { entries, skippedDirs } = await scanFolder(root);
  assert.deepEqual(
    entries.map(entry => `${entry.dir}|${entry.fileName}`),
    ['|a.pdf', 'Thuoc|b.png', 'Thuoc/Siro|c.pdf'],
  );
  assert.deepEqual(skippedDirs, ['Khoa']);
});

test('lỗi ở chính thư mục đã chọn thì báo ra ngoài', async () => {
  await assert.rejects(scanFolder(fakeDir('Kho', null)));
});

test('nhiều thư mục hơn số luồng đọc song song: không sót, không trùng', async () => {
  const tree = {};
  for (let i = 0; i < 30; i += 1) {
    tree[`Kho ${i}`] = { [`a${i}.pdf`]: '', Con: { [`b${i}.pdf`]: '', Chau: { [`c${i}.pdf`]: '' } } };
  }
  const { entries, skippedDirs } = await scanFolder(fakeDir('Goc', tree));
  assert.equal(entries.length, 90);
  assert.equal(new Set(entries.map(entry => entry.key)).size, 90);
  assert.deepEqual(skippedDirs, []);
  assert.ok(entries.some(entry => entry.dir === 'Kho 29/Con/Chau'));
});
