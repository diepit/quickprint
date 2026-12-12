// Hàng đợi in: cùng quy tắc với app desktop (app/ui.py). Không đụng tới giao diện để test được bằng Node.
import { comparerFor, firstSortDesc } from './catalog.js';

export const MAX_COPIES = 99;

// Hàng đợi vẽ mọi dòng ra bảng: đo với 9.480 dòng, vẽ lại mất 2–5 giây (máy yếu còn lâu hơn), app đứng hình.
// 1.000 file đã là 10 phần in; nhiều hơn thì lọc bớt rồi in nhiều đợt.
export const MAX_QUEUE = 1000;

const clampCopies = copies => Math.max(1, Math.min(MAX_COPIES, copies));

export class PrintQueue {
  /** @type {{entry: object, copies: number, checked: boolean}[]} */
  items = [];
  /** Cột và chiều đang sắp; null khi người dùng đã tự đổi thứ tự (thêm file, ▲▼). */
  sort = null;

  /** Tách thành file mới và dòng đã có trong hàng đợi (so theo key: thư mục + tên file). */
  classify(entries) {
    const byKey = new Map(this.items.map(item => [item.entry.key, item]));
    const seen = new Set();
    const fresh = [];
    const duplicates = [];
    for (const entry of entries) {
      const item = byKey.get(entry.key);
      if (item) {
        duplicates.push(item);
      } else if (!seen.has(entry.key)) {
        // Cùng một file xuất hiện hai lần trong một lần thêm chỉ tính một dòng.
        seen.add(entry.key);
        fresh.push(entry);
      }
    }

    return { fresh, duplicates };
  }

  /** Thêm file mới vào cuối; trả về vị trí dòng đầu tiên vừa thêm. */
  append(entries) {
    const start = this.items.length;
    for (const entry of entries) {
      this.items.push({ entry, copies: 1, checked: true });
    }
    if (entries.length > 0) {
      this.sort = null;
    }

    return start;
  }

  /** Tăng 1 bản cho các dòng; trả về số dòng thực sự tăng được (dòng đã đủ 99 bản thì đứng yên). */
  bump(items) {
    let changed = 0;
    for (const item of items) {
      if (item.copies < MAX_COPIES) {
        item.copies += 1;
        changed += 1;
      }
    }

    return changed;
  }

  changeCopies(indexes, delta) {
    for (const index of indexes) {
      const item = this.items[index];
      item.copies = clampCopies(item.copies + delta);
    }
  }

  /** Bỏ các dòng; trả về vị trí nên chọn tiếp (dòng ngay sau đoạn vừa xoá), hoặc -1 khi hàng đợi rỗng. */
  remove(indexes) {
    const drop = new Set(indexes);
    this.items = this.items.filter((_, index) => !drop.has(index));

    return Math.min(Math.min(...indexes), this.items.length - 1);
  }

  removeItems(items) {
    const drop = new Set(items);
    this.items = this.items.filter(item => !drop.has(item));
  }

  clear() {
    this.items = [];
  }

  /**
   * ▲ / ▼: dời mọi dòng đang chọn 1 bậc, giữ nguyên thứ tự giữa chúng. Dòng đã chạm mép thì đứng yên,
   * và dòng sau nó trong nhóm không vượt qua được, nên nhóm không bị đảo lộn khi bấm tiếp ở mép.
   * Trả về vị trí mới của các dòng đã chọn và việc có dòng nào thực sự di chuyển hay không.
   */
  move(indexes, delta) {
    // Đi từ phía mép đang hướng tới vào trong, để mỗi dòng biết chỗ trước mặt đã trống hay bị chặn.
    const order = [...indexes].sort((a, b) => (delta > 0 ? b - a : a - b));
    const moved = new Set();
    let changed = false;
    for (const index of order) {
      const target = index + delta;
      if (target >= 0 && target < this.items.length && !moved.has(target)) {
        [this.items[index], this.items[target]] = [this.items[target], this.items[index]];
        moved.add(target);
        changed = true;
      } else {
        moved.add(index);
      }
    }
    if (changed) {
      this.sort = null;
    }

    return { changed, selected: [...moved].sort((a, b) => a - b) };
  }

  /** Bấm tiêu đề cột: lần đầu A→Z, bấm lại cùng cột thì Z→A. Thứ tự mới là thứ tự in thật. */
  sortBy(column) {
    const desc = this.sort?.column === column ? !this.sort.desc : firstSortDesc(column);
    const compare = comparerFor(column);
    this.items.sort((a, b) => (desc ? compare(b.entry, a.entry) : compare(a.entry, b.entry)));
    this.sort = { column, desc };

    return this.sort;
  }

  /** Space / bấm ô "In": còn dòng chưa tick thì tick hết, ngược lại bỏ tick hết. */
  toggle(indexes) {
    const state = !indexes.every(index => this.items[index].checked);
    for (const index of indexes) {
      this.items[index].checked = state;
    }

    return state;
  }

  toggleAll() {
    const state = !this.allChecked();
    for (const item of this.items) {
      item.checked = state;
    }

    return state;
  }

  allChecked() {
    return this.items.length > 0 && this.items.every(item => item.checked);
  }

  checkedItems() {
    return this.items.filter(item => item.checked);
  }

  summary() {
    const checked = this.checkedItems();

    return {
      total: this.items.length,
      checked: checked.length,
      copies: checked.reduce((sum, item) => sum + item.copies, 0),
    };
  }
}
