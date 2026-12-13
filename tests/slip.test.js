import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { makeEntry } from '../js/catalog.js';
import { codeSuffix, compact, fuzzyFind, matchRow, parseSlip, rowKey } from '../js/slip.js';

// Chữ Tesseract đọc thật từ một ảnh phiếu xuất kho chụp bằng điện thoại (31 dòng, có lỗi đọc như ngoài đời);
// đã bỏ các dòng tên, địa chỉ công ty ở đầu phiếu.
const ocr = readFileSync(new URL('fixtures/phieu-xuat-kho-ocr.txt', import.meta.url), 'utf8');

test('parseSlip: lấy được mã số và mã lô của các dòng trong phiếu thật', () => {
  const rows = parseSlip(ocr);
  // Dòng 9 bị mất hẳn khi đọc ảnh; còn lại 30 dòng, không lẫn dòng tiêu đề / lý do xuất kho.
  assert.equal(rows.length, 30);
  assert.deepEqual(rows[3], {
    stt: 4,
    name: 'Tui mat na sang da brightening biomask',
    code: '402922',
    lot: '10/26-1122210 M02',
  });
  const pentavitin = rows.find(row => row.stt === 26);
  assert.equal(pentavitin.code, '307660');
  assert.equal(pentavitin.lot, 'UQ60250001');
  // Bỏ cột đơn vị tính dính sau mã lô ("Chi"), bỏ dấu chấm thừa cuối lô.
  assert.equal(rows[0].lot, 'T1261552111M01');
  assert.equal(rows.find(row => row.stt === 28).lot, '004COC26');
  // Mã số 7 chữ số.
  assert.equal(rows[2].code, '5011041');
});

test('parseSlip: STT đọc sai thì suy từ dòng trước', () => {
  const stts = parseSlip(ocr).map(row => row.stt);
  assert.equal(stts[4], 5); // ô STT bị kẻ bảng đè, không đọc được
  assert.equal(stts[8], 10); // '10ni0-ves': số dính chữ
  assert.equal(stts[18], 20); // đọc thành '2'
  assert.ok(stts.every((stt, index) => index === 0 || stt > stts[index - 1]));
});

test('codeSuffix và compact', () => {
  assert.equal(codeSuffix('307660'), '660');
  assert.equal(codeSuffix('5011041'), '041');
  assert.equal(codeSuffix('12'), '');
  assert.equal(compact('11/26-155.2111.M01'), '11261552111m01');
});

test('fuzzyFind: số ký tự sai ít nhất để chuỗi nằm trong tên', () => {
  assert.equal(fuzzyFind('abc', 'xxabcxx'), 0);
  assert.equal(fuzzyFind('s6p260910854', '484s6p260910854hidal'), 0);
  assert.equal(fuzzyFind('s6260910854', '484s6p260910854hidal'), 1);
  assert.equal(fuzzyFind('t1261552111m01', '11261552111m01'), 1);
});

const files = [
  '660 Pentavitin UQ60250001.pdf',
  'COA_307660_UQ60250001_trang2.pdf',
  'Pentavitin UQ60250001 (ban cu).pdf',
  '484 Hidal S6P260910-854.pdf',
  '236 Lot thung 11-26-155.2111.M01.pdf',
  '332 Hyaluronic 2026091104.pdf',
  '104 Khac 2026091104.pdf',
  'BM0660 Thuoc bo gan.pdf',
].map(name => makeEntry(name, null));

const found = (row, entries = files) => {
  const result = matchRow(row, entries);

  return { level: result.level, names: result.files.map(entry => entry.fileName) };
};

test('matchRow: khớp khi tên có cả mã lô và 3 số cuối mã số', () => {
  assert.deepEqual(found({ code: '307660', lot: 'UQ60250001' }), {
    level: 'exact',
    names: ['660 Pentavitin UQ60250001.pdf', 'COA_307660_UQ60250001_trang2.pdf'],
  });
});

test('matchRow: mã lô có / . - trên phiếu vẫn khớp tên file dùng dấu khác', () => {
  assert.deepEqual(found({ code: '501236', lot: '11/26-155.2111.M01' }).names, ['236 Lot thung 11-26-155.2111.M01.pdf']);
});

test('matchRow: 3 số cuối nằm trong mã lô thì không tính', () => {
  // Lô 2026091104 có "104" ở cuối, nhưng mã số 309104 thì phải có "104" ở chỗ khác trong tên.
  assert.deepEqual(found({ code: '309104', lot: '2026091104' }).names, ['104 Khac 2026091104.pdf']);
});

test('matchRow: mã lô đọc sai 1–2 ký tự thì khớp gần đúng', () => {
  assert.deepEqual(found({ code: '309484', lot: 'S6260910-854' }), {
    level: 'near',
    names: ['484 Hidal S6P260910-854.pdf'],
  });
  assert.deepEqual(found({ code: '501236', lot: 'T1261552111M01' }), {
    level: 'near',
    names: ['236 Lot thung 11-26-155.2111.M01.pdf'],
  });
});

test('matchRow: đúng mã lô dài nhưng mã số khác thì báo là chỉ khớp lô', () => {
  assert.deepEqual(found({ code: '999999', lot: 'UQ60250001' }), {
    level: 'lotOnly',
    names: ['660 Pentavitin UQ60250001.pdf', 'COA_307660_UQ60250001_trang2.pdf', 'Pentavitin UQ60250001 (ban cu).pdf'],
  });
});

test('matchRow: không có file nào thì level none', () => {
  assert.deepEqual(found({ code: '307525', lot: 'AR2502' }), { level: 'none', names: [] });
  assert.deepEqual(found({ code: '307525', lot: '' }), { level: 'none', names: [] });
});

test('rowKey: hai dòng cùng mã số và lô là trùng', () => {
  assert.equal(rowKey({ code: '307660', lot: 'UQ60250001' }), rowKey({ code: '307660', lot: 'uq6025-0001' }));
  assert.notEqual(rowKey({ code: '307656', lot: '011COC26' }), rowKey({ code: '307656', lot: '004COC26' }));
});
