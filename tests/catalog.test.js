import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fold, isSupported, makeEntry, search, sortEntries } from '../js/catalog.js';

const names = entries => entries.map(entry => entry.fileName);

test('fold: bỏ dấu, đ, hoa thường, gộp dấu phân cách', () => {
  assert.equal(fold('Thuốc_bổ-gan  500mg.v2'), 'thuoc bo gan 500mg v2');
  assert.equal(fold('ĐƯỜNG đi'), 'duong di');
  assert.equal(fold('  __  '), '');
});

test('tìm: nhiều từ ghép AND, thứ tự từ không quan trọng, không dấu', () => {
  const entries = ['SP0635 Siro ho 210813.pdf', 'BM0660_Thuốc_bổ_gan_L24.jpeg', 'Siro-ho_L24.png'].map(name =>
    makeEntry(name, null),
  );
  assert.deepEqual(names(search(entries, 'siro ho')), ['SP0635 Siro ho 210813.pdf', 'Siro-ho_L24.png']);
  assert.deepEqual(names(search(entries, 'l24 THUOC')), ['BM0660_Thuốc_bổ_gan_L24.jpeg']);
  assert.equal(search(entries, '   ').length, 3);
});

test('sắp xếp tự nhiên: SP2 trước SP10, Z→A đảo ngược, theo Loại rồi tên', () => {
  const entries = ['SP10.pdf', 'sp2.png', 'SP2.pdf', 'Ab.jpg'].map(name => makeEntry(name, null));
  assert.deepEqual(names(sortEntries(entries, 'name', false)), ['Ab.jpg', 'SP2.pdf', 'sp2.png', 'SP10.pdf']);
  assert.deepEqual(names(sortEntries(entries, 'name', true)), ['SP10.pdf', 'sp2.png', 'SP2.pdf', 'Ab.jpg']);
  assert.deepEqual(names(sortEntries(entries, 'kind', false)), ['Ab.jpg', 'SP2.pdf', 'SP10.pdf', 'sp2.png']);
});

test('chỉ nhận đuôi PDF/ảnh, không phân biệt hoa thường', () => {
  assert.ok(isSupported('a.PDF') && isSupported('b.tiff') && isSupported('c.JPEG'));
  assert.ok(!isSupported('d.docx') && !isSupported('pdf') && !isSupported('.pdf'));
});

test('key gồm cả thư mục: cùng tên ở hai thư mục là hai file khác nhau', () => {
  assert.notEqual(makeEntry('a.pdf', null, 'Kho 1').key, makeEntry('a.pdf', null, 'Kho 2').key);
});

test('thư mục con: tìm khớp cả tên thư mục, key khác nhau khi trùng tên file', () => {
  const root = makeEntry('Don.pdf', null, 'Kho');
  const nested = makeEntry('Don.pdf', null, 'Kho', 'Thuốc/Siro');
  const other = makeEntry('Mau.pdf', null, 'Kho', 'Hoa chat');
  assert.notEqual(root.key, nested.key);
  assert.deepEqual(search([root, nested, other], 'thuoc siro'), [nested]);
  assert.deepEqual(search([root, nested, other], 'siro don'), [nested]);
});

test('sắp theo thư mục: file ở gốc trước, thư mục con theo thứ tự tự nhiên, rồi theo tên', () => {
  const entries = [
    makeEntry('b.pdf', null, 'Kho', 'Lo10'),
    makeEntry('a.pdf', null, 'Kho', 'Lo2'),
    makeEntry('c.pdf', null, 'Kho'),
    makeEntry('a.pdf', null, 'Kho', 'Lo10'),
  ];
  const order = sortEntries(entries, 'dir', false).map(entry => `${entry.dir}/${entry.fileName}`);
  assert.deepEqual(order, ['/c.pdf', 'Lo2/a.pdf', 'Lo10/a.pdf', 'Lo10/b.pdf']);
});

test('tìm chỉ theo tên file (nameOnly): không khớp vào tên thư mục', () => {
  const entry = makeEntry('Bien ban 0301.pdf', null, 'Kho', 'Thang 04');
  assert.equal(search([entry], 'thang 03').length, 1);
  assert.equal(search([entry], 'thang 03', { nameOnly: true }).length, 0);
  assert.equal(search([entry], 'bien 0301', { nameOnly: true }).length, 1);
});
