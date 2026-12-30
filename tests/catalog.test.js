import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  fileType,
  firstSortDesc,
  fold,
  isSupported,
  makeEntry,
  matchRanges,
  nameHasMatch,
  rankByMatch,
  search,
  sortEntries,
  textMatches,
} from '../js/catalog.js';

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

test('chỉ nhận đuôi PDF/Word/ảnh, không phân biệt hoa thường', () => {
  assert.ok(isSupported('a.PDF') && isSupported('b.tiff') && isSupported('c.JPEG'));
  assert.ok(isSupported('d.docx') && isSupported('d.DOC'));
  // '~$…' là file khoá tạm Word tạo khi đang mở tài liệu.
  assert.ok(!isSupported('~$d.docx') && !isSupported('d.xlsx'));
  assert.ok(!isSupported('pdf') && !isSupported('.pdf'));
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

test('rankByMatch: từ khoá càng gần đầu tên càng lên trước, file chỉ khớp tên thư mục xếp cuối', () => {
  const entries = sortEntries(
    [
      makeEntry('BM0001-Siro-530.pdf', null),
      makeEntry('BM0002 530 Siro.pdf', null),
      makeEntry('530-Siro ho.pdf', null),
      makeEntry('Phieu.pdf', null, 'Kho', 'Lo 530'),
      makeEntry('5301 Vitamin.pdf', null),
      makeEntry('BM0003_Siro_530.pdf', null),
    ],
    'name',
    false,
  );
  const hits = rankByMatch(search(entries, '530'), '530');
  assert.deepEqual(names(hits), [
    '530-Siro ho.pdf',
    '5301 Vitamin.pdf',
    'BM0002 530 Siro.pdf',
    'BM0001-Siro-530.pdf',
    'BM0003_Siro_530.pdf',
    'Phieu.pdf',
  ]);
  // Nhiều từ: lấy vị trí tốt nhất; không gõ gì thì giữ nguyên thứ tự.
  assert.equal(names(rankByMatch(search(entries, 'siro 530'), 'siro 530'))[0], '530-Siro ho.pdf');
  assert.equal(rankByMatch(entries, '  '), entries);
});

test('sắp theo ngày sửa: chưa có ngày coi là cũ nhất, cùng ngày theo tên; cột ngày bấm lần đầu là mới nhất trước', () => {
  const a = { ...makeEntry('b.pdf', null), modified: 2000 };
  const b = { ...makeEntry('a.pdf', null), modified: 2000 };
  const c = { ...makeEntry('c.pdf', null), modified: 3000 };
  const d = makeEntry('d.pdf', null);
  assert.deepEqual(names(sortEntries([c, a, d, b], 'modified', false)), ['d.pdf', 'a.pdf', 'b.pdf', 'c.pdf']);
  assert.deepEqual(names(sortEntries([c, a, d, b], 'modified', true)), ['c.pdf', 'b.pdf', 'a.pdf', 'd.pdf']);
  assert.equal(firstSortDesc('modified'), true);
  assert.equal(firstSortDesc('name'), false);
});

test('matchRanges: vị trí khớp trên tên gốc có dấu, gộp đoạn chồng nhau', () => {
  assert.deepEqual(matchRanges('Thuốc bổ gan 500mg', 'thuoc 500'), [[0, 5], [13, 16]]);
  assert.deepEqual(matchRanges('Đơn_thuốc', 'don thuoc'), [[0, 3], [4, 9]]);
  assert.deepEqual(matchRanges('aaaa', 'aa'), [[0, 4]]);
  assert.deepEqual(matchRanges('Phiếu', 'xyz'), []);
  assert.deepEqual(matchRanges('Phiếu', '  '), []);
});

test('tìm chính xác: nguyên từ (chữ/số liền nhau vẫn tách), đúng cụm, đúng dấu; hoa thường và - _ vẫn bỏ qua', () => {
  const entries = ['530-Siro ho', '5301 Vitamin', 'KT2530 x', 'L530 y', 'Siro_ho-tre', 'Ho siro', 'Thuoc bo', 'THUỐC bổ'].map(
    name => makeEntry(`${name}.pdf`, null),
  );
  const find = (query, options) => search(entries, query, { exact: true, ...options }).map(entry => entry.name);
  assert.deepEqual(find('530'), ['530-Siro ho', 'L530 y']);
  assert.deepEqual(find('siro ho'), ['530-Siro ho', 'Siro_ho-tre']);
  assert.deepEqual(find('thuốc'), ['THUỐC bổ']);
  assert.deepEqual(find('thuoc'), ['Thuoc bo']);
  // Không bật thì như cũ: "530" ra cả 5301, 2530.
  assert.equal(search(entries, '530').length, 4);
});

test('dấu phẩy là "hoặc", ở cả chế độ thường lẫn chính xác', () => {
  const entries = ['A 530', 'B 612', 'C 999'].map(name => makeEntry(`${name}.pdf`, null));
  assert.deepEqual(names(search(entries, '530, 612')), ['A 530.pdf', 'B 612.pdf']);
  assert.deepEqual(names(search(entries, '530,612', { exact: true })), ['A 530.pdf', 'B 612.pdf']);
  assert.deepEqual(names(search(entries, ' , ')), names(entries));
});

test('textMatches (tên thư mục) và matchRanges theo chế độ chính xác', () => {
  assert.equal(textMatches('Lô 530', '530', true), true);
  assert.equal(textMatches('Lô 5301', '530', true), false);
  assert.equal(textMatches('Lô 5301', '530'), true);
  assert.deepEqual(matchRanges('L2530 5301 530 L530', '530', true), [[11, 14], [16, 19]]);
  assert.deepEqual(matchRanges('Đơn__thuốc', 'đơn thuốc', true), [[0, 10]]);
});

test('rankByMatch chế độ chính xác: vị trí của cụm đứng riêng', () => {
  const entries = ['KT2530 x 530', '530 đầu', 'giữa 530 x'].map(name => makeEntry(`${name}.pdf`, null));
  const hits = rankByMatch(search(entries, '530', { exact: true }), '530', true);
  assert.deepEqual(names(hits), ['530 đầu.pdf', 'giữa 530 x.pdf', 'KT2530 x 530.pdf']);
});

test('phạm vi tìm: tên + thư mục, chỉ tên file, chỉ thư mục', () => {
  const entries = [
    makeEntry('Siro 530.pdf', null, 'K', 'Thuốc/Lô 530'),
    makeEntry('Phieu.pdf', null, 'K', 'Thuốc/Lô 530'),
    makeEntry('Siro.pdf', null, 'K', 'Kho'),
  ];
  const find = (query, options) => search(entries, query, options).map(entry => `${entry.dir}/${entry.name}`);
  assert.deepEqual(find('530', { scope: 'name' }), ['Thuốc/Lô 530/Siro 530']);
  assert.deepEqual(find('530', { scope: 'dir' }), ['Thuốc/Lô 530/Siro 530', 'Thuốc/Lô 530/Phieu']);
  assert.deepEqual(find('lô 530', { scope: 'dir', exact: true }), ['Thuốc/Lô 530/Siro 530', 'Thuốc/Lô 530/Phieu']);
  // Mặc định: từ có thể nằm ở thư mục hoặc tên ("kho" + "siro").
  assert.deepEqual(find('kho siro'), ['Kho/Siro']);
  assert.deepEqual(find('kho siro', { scope: 'name' }), []);
  assert.deepEqual(find('siro', { nameOnly: true }), find('siro', { scope: 'name' }));
});

test('nameHasMatch: đúng khi tên file (không tính thư mục) có chữ sẽ được tô', () => {
  const inName = makeEntry('Thuốc bổ.pdf', null, 'K', 'Kho');
  const inDir = makeEntry('Siro.pdf', null, 'K', 'Thuốc');
  const check = nameHasMatch('thuoc');
  assert.equal(check(inName), true);
  assert.equal(check(inDir), false);
  // Ô tìm nhiều từ: chỉ cần một từ có trong tên (từ còn lại có thể nằm ở tên thư mục).
  assert.equal(nameHasMatch('siro thuoc')(inDir), true);
  // Tìm chính xác: phải đúng dấu, nguyên từ.
  assert.equal(nameHasMatch('Thuốc', true)(inName), true);
  assert.equal(nameHasMatch('Thuoc', true)(inName), false);
  for (const entry of [inName, inDir]) {
    assert.equal(nameHasMatch('thuoc')(entry), matchRanges(entry.name, 'thuoc').length > 0);
  }
});

test('makeEntry: file cùng thư mục dùng chung phần tính từ thư mục, kết quả như tính riêng', () => {
  const a = makeEntry('A 1.pdf', null, 'K', 'Kho/Lô 2');
  const b = makeEntry('B 2.pdf', null, 'K', 'Kho/Lô 2');
  assert.equal(a.dirKey, b.dirKey);
  assert.equal(a.searchText, 'kho lo 2 a 1');
  assert.equal(a.exactText, 'kho lô 2 a 1');
  assert.equal(makeEntry('X.pdf').searchText, 'x');
});

test('rankByMatch: xếp theo vị trí từ khoá (từng ký tự), cùng vị trí thì file mới sửa lên trước', () => {
  const day = 24 * 60 * 60 * 1000;
  const make = (name, age, dir = '') => Object.assign(makeEntry(`${name}.pdf`, null, 'K', dir), { modified: 1e12 - age * day });
  const entries = sortEntries(
    [
      make('BM 530 cũ', 30),
      make('BM 530 mới', 1),
      make('KT01 530', 0),
      make('530 cũ', 10),
      make('530 mới', 2),
      make('Phieu cũ', 50, 'Lo 530'),
      make('Phieu mới', 3, 'Lo 530'),
      Object.assign(makeEntry('BM 530 chưa có ngày.pdf', null), { modified: null }),
    ],
    'name',
    false,
  );
  assert.deepEqual(names(rankByMatch(search(entries, '530'), '530')), [
    '530 mới.pdf',
    '530 cũ.pdf',
    'BM 530 mới.pdf',
    'BM 530 cũ.pdf',
    'BM 530 chưa có ngày.pdf',
    'KT01 530.pdf',
    'Phieu mới.pdf',
    'Phieu cũ.pdf',
  ]);
});

test('fileType: nhóm theo đuôi file', () => {
  assert.deepEqual(['.pdf', '.docx', '.doc', '.jpeg', '.tif'].map(fileType), ['pdf', 'word', 'word', 'image', 'image']);
});
