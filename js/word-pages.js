// Phần tính toán của việc dựng file Word, không cần trình duyệt nên test được trong Node.

/** Ký hiệu tạm thay cho số trang và tổng số trang, điền số thật sau khi chia trang xong. */
export const PAGE_MARK = '\uE001';
export const TOTAL_MARK = '\uE002';

const startsWith = (bytes, signature) => signature.every((value, index) => bytes[index] === value);

/**
 * Lý do không dựng được file (câu tiếng Việt), hoặc '' nếu là .docx thật. Xét theo nội dung chứ không theo đuôi:
 * nhiều file .doc thực ra là .docx đổi tên, vẫn mở được.
 */
export const wordProblem = (bytes, ext = '') => {
  if (startsWith(bytes, [0x50, 0x4b])) {
    return '';
  }
  const advice = 'Mở bằng Word, chọn Lưu thành (Save As) .docx hoặc PDF rồi thử lại';
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    // .docx đặt mật khẩu cũng được gói trong định dạng này.
    return ext === '.docx' ? 'file Word có mật khẩu' : `file Word đời cũ (.doc), trình duyệt không đọc được. ${advice}`;
  }

  return bytes.length === 0 ? 'file rỗng' : `không phải file Word (.docx) hợp lệ. ${advice}`;
};

const markOf = instruction => {
  const name = /^\s*(PAGE|NUMPAGES)\b/i.exec(instruction)?.[1].toUpperCase();

  return { PAGE: PAGE_MARK, NUMPAGES: TOTAL_MARK }[name] ?? '';
};

const byName = (root, name) => [...root.getElementsByTagName(name)];

/** Đặt ký hiệu vào chữ đầu tiên, xoá các chữ còn lại của kết quả cũ. */
const replaceText = (texts, mark) => {
  texts.forEach((text, index) => {
    text.textContent = index === 0 ? mark : '';
  });
};

/**
 * Đổi kết quả đã lưu của ô số trang (PAGE, NUMPAGES) trong đầu/chân trang thành ký hiệu tạm.
 * Word ghi ô này theo hai kiểu: gọn (w:fldSimple), hoặc trải trên nhiều w:r với begin / instrText / separate / end.
 */
export const markPageFields = xml => {
  for (const field of byName(xml, 'w:fldSimple')) {
    const mark = markOf(field.getAttribute('w:instr') ?? '');
    if (mark) {
      replaceText(byName(field, 'w:t'), mark);
    }
  }
  let field = null;
  for (const run of byName(xml, 'w:r')) {
    const type = byName(run, 'w:fldChar')[0]?.getAttribute('w:fldCharType');
    if (type === 'begin') {
      field = { instruction: '', result: false, texts: [] };
    } else if (field) {
      field.instruction += byName(run, 'w:instrText').map(node => node.textContent).join('');
      if (type === 'separate') {
        field.result = true;
      } else if (type === 'end') {
        const mark = markOf(field.instruction);
        if (mark) {
          replaceText(field.texts, mark);
        }
        field = null;
      } else if (field.result) {
        field.texts.push(...byName(run, 'w:t'));
      }
    }
  }
};

/**
 * Các vị trí cắt trang từ `top` đến `bottom` (gồm cả hai đầu), mỗi lát cao tối đa `capacity`, không cắt ngang
 * dòng chữ hay ảnh nào trong `boxes` ({ top, bottom }). Thứ cao hơn cả trang thì đành cắt ngang.
 */
export const cutPositions = (boxes, top, bottom, capacity) => {
  const cuts = [top];
  while (bottom - cuts.at(-1) > capacity) {
    const from = cuts.at(-1);
    const limit = from + capacity;
    let cut = limit;
    let moved = true;
    while (moved) {
      moved = false;
      for (const box of boxes) {
        if (box.top < cut && box.bottom > cut && box.top > from) {
          cut = box.top;
          moved = true;
        }
      }
    }
    cuts.push(cut);
  }

  return [...cuts, bottom];
};
