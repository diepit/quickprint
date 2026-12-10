import assert from 'node:assert/strict';
import { test } from 'node:test';

import { once } from '../js/lazy.js';

test('once: chỉ nạp một lần, các lần gọi sau dùng lại kết quả', async () => {
  let calls = 0;
  const load = once(async () => {
    calls += 1;

    return 'lib';
  });
  assert.deepEqual(await Promise.all([load(), load()]), ['lib', 'lib']);
  assert.equal(await load(), 'lib');
  assert.equal(calls, 1);
});

test('once: nạp hỏng thì lần sau thử lại', async () => {
  let calls = 0;
  const load = once(async () => {
    calls += 1;
    if (calls === 1) {
      throw new Error('mạng rớt');
    }

    return 'lib';
  });
  await assert.rejects(load(), /mạng rớt/);
  assert.equal(await load(), 'lib');
  assert.equal(calls, 2);
});
