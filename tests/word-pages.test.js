import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeEntry } from '../js/catalog.js';
import { buildJob } from '../js/print-job.js';
import { cutPositions, wordProblem } from '../js/word-pages.js';

test('wordProblem: xét theo nội dung, không theo đuôi', () => {
  const zip = new Uint8Array([0x50, 0x4b, 3, 4]);
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
  assert.equal(wordProblem(zip, '.docx'), '');
  assert.equal(wordProblem(zip, '.doc'), ''); // .docx đổi tên
  assert.match(wordProblem(ole, '.doc'), /đời cũ.*Save As/);
  assert.match(wordProblem(ole, '.docx'), /mật khẩu/);
  assert.match(wordProblem(new Uint8Array(), '.docx'), /rỗng/);
});

test('cutPositions: mỗi lát không quá một trang, không cắt ngang dòng nào', () => {
  // 50 dòng cao 18, cách nhau 2.
  const boxes = Array.from({ length: 50 }, (_, index) => ({ top: index * 20, bottom: index * 20 + 18 }));
  const cuts = cutPositions(boxes, 0, 998, 250);
  assert.equal(cuts[0], 0);
  assert.equal(cuts.at(-1), 998);
  cuts.slice(1).forEach((cut, index) => assert.ok(cut > cuts[index] && cut - cuts[index] <= 250));
  for (const cut of cuts) {
    assert.ok(!boxes.some(box => box.top < cut && box.bottom > cut), `cắt ngang dòng ở ${cut}`);
  }
});

test('cutPositions: vật cao hơn cả trang thì cắt ngang, không lặp vô hạn', () => {
  assert.deepEqual(cutPositions([{ top: 0, bottom: 500 }], 0, 500, 200), [0, 200, 400, 500]);
});

test('buildJob: file Word in bằng ảnh từng trang, đúng khổ và số bản', async () => {
  // JPG 1×1 điểm ảnh.
  const jpg = Uint8Array.from(
    atob(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z',
    ),
    char => char.charCodeAt(0),
  );
  const entry = makeEntry('a.docx', { getFile: async () => new Blob([new Uint8Array([0x50, 0x4b])]) });
  const rasterizeWord = async (bytes, ext) => {
    assert.equal(ext, '.docx');

    return [
      { jpg, width: 595, height: 842 },
      { jpg, width: 842, height: 595 },
    ];
  };
  const doc = await PDFDocument.load(await buildJob([{ entry, copies: 2 }], { rasterizeWord }));
  assert.deepEqual(doc.getPages().map(page => page.getWidth()), [595, 842, 595, 842]);
});
