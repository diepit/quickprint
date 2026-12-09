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
