import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeEntry } from '../js/catalog.js';
import { MAX_COPIES, PrintQueue } from '../js/queue.js';

const entries = (...names) => names.map(name => makeEntry(name, null, 'F'));
const order = queue => queue.items.map(item => item.entry.name);

const filled = (...names) => {
  const queue = new PrintQueue();
  queue.append(entries(...names));

  return queue;
};

test('classify: tách file mới / đã có; chọn trùng trong cùng lần thêm chỉ tính một', () => {
  const queue = filled('a.pdf');
  const { fresh, duplicates } = queue.classify(entries('a.pdf', 'b.pdf', 'b.pdf'));
  assert.deepEqual(
    fresh.map(entry => entry.name),
    ['b'],
  );
  assert.equal(duplicates.length, 1);
});

test('bump và +1/−1 bản giữ trong khoảng 1–99', () => {
  const queue = filled('a.pdf', 'b.pdf');
  queue.items[0].copies = MAX_COPIES;
  assert.equal(queue.bump(queue.items), 1);
  assert.deepEqual(
    queue.items.map(item => item.copies),
    [99, 2],
  );
  queue.changeCopies([0, 1], -5);
  assert.deepEqual(
    queue.items.map(item => item.copies),
    [94, 1],
  );
});

test('▲▼ dời cả nhóm, chạm mép thì đứng yên và báo không đổi', () => {
  const queue = filled('a.pdf', 'b.pdf', 'c.pdf', 'd.pdf');
  let result = queue.move([1, 3], -1);
  assert.deepEqual(order(queue), ['b', 'a', 'd', 'c']);
  assert.deepEqual(result.selected, [0, 2]);
  result = queue.move([0, 2], -1);
  assert.deepEqual(order(queue), ['b', 'd', 'a', 'c']);
  result = queue.move([0, 1], -1);
  assert.equal(result.changed, false);
  assert.deepEqual(result.selected, [0, 1]);
});

test('sắp xếp đổi thứ tự in; bấm lại đảo chiều; thêm file hoặc ▲▼ bỏ trạng thái đã sắp', () => {
  const queue = filled('SP10.pdf', 'SP2.pdf', 'a.png');
  queue.sortBy('name');
  assert.deepEqual(order(queue), ['a', 'SP2', 'SP10']);
  assert.deepEqual(queue.sortBy('name'), { column: 'name', desc: true });
  assert.deepEqual(order(queue), ['SP10', 'SP2', 'a']);
  queue.append(entries('z.pdf'));
  assert.equal(queue.sort, null);
});

test('tick: còn dòng chưa tick thì tick hết, ngược lại bỏ hết; tổng số bản chỉ tính dòng tick', () => {
  const queue = filled('a.pdf', 'b.pdf', 'c.pdf');
  queue.items[1].checked = false;
  assert.equal(queue.toggle([0, 1]), true);
  assert.equal(queue.toggle([0, 1]), false);
  queue.items[2].copies = 3;
  assert.deepEqual(queue.summary(), { total: 3, checked: 1, copies: 3 });
  queue.toggleAll();
  assert.ok(queue.allChecked());
});

test('xoá trả về dòng nên chọn tiếp; xoá hết trả về -1', () => {
  const queue = filled('a.pdf', 'b.pdf', 'c.pdf', 'd.pdf');
  assert.equal(queue.remove([1, 2]), 1);
  assert.deepEqual(order(queue), ['a', 'd']);
  assert.equal(queue.remove([0, 1]), -1);
});
