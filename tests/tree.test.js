import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeEntry } from '../js/catalog.js';
import { filesInDir, treeRows } from '../js/tree.js';

const entries = [
  makeEntry('a.pdf', null, 'Kho'),
  makeEntry('b.pdf', null, 'Kho', 'Thuoc'),
  makeEntry('c.pdf', null, 'Kho', 'Thuoc/Siro'),
  makeEntry('d.pdf', null, 'Kho', 'Lo10'),
  makeEntry('e.pdf', null, 'Kho', 'Lo2'),
];
const show = rows => rows.map(row => (row.type === 'dir' ? `${row.depth}+${row.name}(${row.count})` : `${row.depth}-${row.entry.fileName}`));

test('cây gập hết: chỉ thấy thư mục cấp 1 (sắp tự nhiên, đứng trước) và file ở gốc', () => {
  assert.deepEqual(show(treeRows(entries, () => false)), ['0+Lo2(1)', '0+Lo10(1)', '0+Thuoc(2)', '0-a.pdf']);
});

test('mở một thư mục: hiện thư mục con và file bên trong, thụt một bậc', () => {
  const rows = treeRows(entries, path => path === 'Thuoc');
  assert.deepEqual(show(rows), ['0+Lo2(1)', '0+Lo10(1)', '0+Thuoc(2)', '1+Siro(1)', '1-b.pdf', '0-a.pdf']);
  assert.equal(rows.find(row => row.path === 'Thuoc/Siro').open, false);
});

test('filesInDir lấy cả thư mục con, không lấy thư mục trùng tiền tố', () => {
  const more = [...entries, makeEntry('f.pdf', null, 'Kho', 'Thuoc2')];
  assert.deepEqual(filesInDir(more, 'Thuoc').map(entry => entry.fileName), ['b.pdf', 'c.pdf']);
});
