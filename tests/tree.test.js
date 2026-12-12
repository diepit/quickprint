import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeEntry } from '../js/catalog.js';
import { autoOpenDirs, breadcrumbs, browseRows, filesInDir, isInside, parentOf, treeRows } from '../js/tree.js';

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

test('Thư mục: chỉ thấy thư mục con trực tiếp (kèm số file mọi tầng) và file nằm ngay trong đó', () => {
  const show2 = rows => rows.map(row => (row.type === 'dir' ? `+${row.path}(${row.count})` : `-${row.entry.fileName}`));
  assert.deepEqual(show2(browseRows(entries, entries, '')), ['+Lo2(1)', '+Lo10(1)', '+Thuoc(2)', '-a.pdf']);
  assert.deepEqual(show2(browseRows(entries, entries, 'Thuoc')), ['+Thuoc/Siro(1)', '-b.pdf']);
});

test('Thư mục khi tìm: thư mục khớp tên ở mọi tầng + file khớp được truyền vào', () => {
  const hits = [entries[2]];
  const rows = browseRows(entries, hits, '', name => name.toLowerCase().includes('siro'));
  assert.deepEqual(
    rows.map(row => (row.type === 'dir' ? row.path : row.entry.fileName)),
    ['Thuoc/Siro', 'c.pdf'],
  );
});

test('đường dẫn và thư mục cha', () => {
  assert.deepEqual(breadcrumbs('Kho', 'Thuoc/Siro'), [
    { name: 'Kho', path: '' },
    { name: 'Thuoc', path: 'Thuoc' },
    { name: 'Siro', path: 'Thuoc/Siro' },
  ]);
  assert.equal(parentOf('Thuoc/Siro'), 'Thuoc');
  assert.equal(parentOf('Thuoc'), '');
  assert.ok(isInside('Thuoc/Siro', 'Thuoc') && !isInside('Thuoc2', 'Thuoc') && isInside('x', ''));
});

test('autoOpenDirs: mở đường tới file có tên khớp; thư mục khớp tên thì mở thư mục cha, chính nó để gập', () => {
  const hits = [
    makeEntry('Thuoc bo.pdf', null, 'K', 'Kho/Thuốc bổ'),
    makeEntry('Siro.pdf', null, 'K', 'Thuốc/Siro ho'),
    makeEntry('Phieu.pdf', null, 'K', 'Hồ sơ/Thuốc lẻ/Lô 2'),
  ];
  const nameMatches = entry => entry.name.toLowerCase().includes('thuoc');
  const dirMatches = name => name.startsWith('Thuốc');
  const open = autoOpenDirs(hits, nameMatches, dirMatches);
  assert.deepEqual([...open].sort(), ['Hồ sơ', 'Kho', 'Kho/Thuốc bổ']);
  // "Thuốc" (cấp 1) và "Hồ sơ/Thuốc lẻ" khớp tên nhưng vẫn gập; file trong đó không tự hiện ra.
  assert.equal(open.has('Thuốc'), false);
  assert.equal(open.has('Hồ sơ/Thuốc lẻ'), false);
});

test('treeRows với fileFilter: file bị lọc gom vào một dòng "+ N file khác" cuối thư mục', () => {
  const entries = ['A x.pdf', 'B thuoc.pdf', 'C y.pdf'].map(name => makeEntry(name, null, 'K', 'Thuoc'));
  const rows = treeRows(entries, () => true, entry => entry.name.includes('thuoc'));
  assert.deepEqual(
    rows.map(row => [row.type, row.entry?.name ?? row.path, row.count]),
    [
      ['dir', 'Thuoc', 3],
      ['file', 'B thuoc', undefined],
      ['more', 'Thuoc', 2],
    ],
  );
  // Không lọc thì không có dòng "more".
  assert.equal(treeRows(entries, () => true).some(row => row.type === 'more'), false);
});
