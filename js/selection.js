// Chọn dòng trong bảng giống danh sách của Windows: bấm, Ctrl+bấm, Shift+bấm, mũi tên (Shift để chọn đoạn),
// Home/End, Page Up/Down, Ctrl+A. Dòng được nhận diện bằng vị trí (tbody.rows[i]).
const PAGE = 10;

export class RowSelection {
  selected = new Set();
  /** Dòng đang đứng (để xem trước và để mũi tên đi tiếp từ đó); -1 khi chưa có. */
  cursor = -1;
  #anchor = -1;
  #table;
  #body;
  #onChange;
  #ignorePointer;

  /**
   * `onActivate()` khi bấm đúp hoặc Enter; `onChange()` mỗi khi vùng chọn đổi.
   * `ignorePointer(event, index)` trả về true để bỏ qua cú bấm (bấm ô tick trong nhóm đang chọn).
   */
  constructor(table, { onChange, onActivate, ignorePointer = () => false }) {
    this.#table = table;
    this.#body = table.tBodies[0];
    this.#onChange = onChange;
    this.#ignorePointer = ignorePointer;

    this.#body.addEventListener('mousedown', event => {
      const index = this.#rowIndex(event.target);
      if (index < 0 || event.button !== 0 || this.#ignorePointer(event, index)) {
        return;
      }
      if (event.shiftKey) {
        this.#selectRange(index, event.ctrlKey);
      } else if (event.ctrlKey) {
        this.#toggle(index);
      } else {
        this.set([index]);
      }
    });
    this.#body.addEventListener('dblclick', event => {
      if (this.#rowIndex(event.target) >= 0) {
        onActivate();
      }
    });
    table.addEventListener('keydown', event => this.#onKey(event, onActivate));
  }

  get count() {
    return this.#body.rows.length;
  }

  indexes() {
    return [...this.selected].sort((a, b) => a - b);
  }

  /** Chọn đúng các dòng này; dòng đứng là `cursor` (mặc định dòng đầu). */
  set(indexes, cursor = indexes[0] ?? -1) {
    this.selected = new Set(indexes.filter(index => index >= 0 && index < this.count));
    this.cursor = cursor;
    this.#anchor = cursor;
    this.#apply();
  }

  /** Gọi sau khi vẽ lại cả bảng: bỏ vùng chọn cũ (vị trí dòng đã đổi). */
  reset() {
    this.selected = new Set();
    this.cursor = -1;
    this.#anchor = -1;
    this.#apply(false);
  }

  #rowIndex(target) {
    const row = target.closest('tr');

    return row?.parentElement === this.#body ? row.sectionRowIndex : -1;
  }

  #toggle(index) {
    if (this.selected.has(index)) {
      this.selected.delete(index);
    } else {
      this.selected.add(index);
    }
    this.cursor = index;
    this.#anchor = index;
    this.#apply();
  }

  #selectRange(index, keep) {
    const anchor = this.#anchor >= 0 ? this.#anchor : index;
    const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
    if (!keep) {
      this.selected.clear();
    }
    for (let i = from; i <= to; i += 1) {
      this.selected.add(i);
    }
    this.cursor = index;
    this.#apply();
  }

  #onKey(event, onActivate) {
    if (this.count === 0) {
      return;
    }
    const last = this.count - 1;
    const moves = {
      ArrowDown: this.cursor + 1,
      ArrowUp: this.cursor - 1,
      PageDown: this.cursor + PAGE,
      PageUp: this.cursor - PAGE,
      Home: 0,
      End: last,
    };
    if (event.key in moves) {
      event.preventDefault();
      const target = Math.max(0, Math.min(last, this.cursor < 0 ? 0 : moves[event.key]));
      if (event.shiftKey) {
        this.#selectRange(target, false);
      } else {
        this.set([target]);
      }
    } else if (event.key === 'a' && event.ctrlKey) {
      event.preventDefault();
      this.set(
        Array.from({ length: this.count }, (_, index) => index),
        Math.max(this.cursor, 0),
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onActivate();
    }
  }

  #apply(notify = true) {
    // Chỉ đổi thuộc tính, không vẽ lại dòng: hàng đợi có thể tới hàng nghìn dòng.
    for (const row of this.#table.querySelectorAll('tbody tr[aria-selected="true"], tbody tr.cursor')) {
      row.setAttribute('aria-selected', 'false');
      row.classList.remove('cursor');
    }
    for (const index of this.selected) {
      this.#body.rows[index]?.setAttribute('aria-selected', 'true');
    }
    const cursorRow = this.#body.rows[this.cursor];
    if (cursorRow) {
      cursorRow.classList.add('cursor');
      cursorRow.scrollIntoView({ block: 'nearest' });
      this.#table.setAttribute('aria-activedescendant', cursorRow.id);
    } else {
      this.#table.removeAttribute('aria-activedescendant');
    }
    if (notify) {
      this.#onChange();
    }
  }
}
