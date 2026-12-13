// Tìm file theo phiếu xuất kho: tách các dòng (mã số, mã lô) từ chữ đọc được trong ảnh phiếu, rồi tìm file khớp.
// Quy ước tên file: có mã lô và 3 số cuối của mã số (vd mã số 307660, lô UQ60250001 → "660 … UQ60250001.pdf").
// Chữ đọc từ ảnh chụp điện thoại hay sai vài ký tự, nên ngoài khớp đúng còn khớp gần đúng (đánh dấu để người dùng xem lại).

import { fold } from './catalog.js';

// Mã số trên phiếu: 6–7 chữ số đứng riêng (vd 307660, 5011041).
const CODE = /(?<![\dA-Za-z])(\d{6,7})(?!\d)/;
// Rác đầu dòng do kẻ bảng: | [ ! ( … đọc ra thành ký tự.
const LEADING_JUNK = /^[\s|[\]!(){}'"‘’“”,.:;=_-]+/;
// Mỗi dòng tìm tối đa chừng này file: lô ngắn khớp gần đúng có thể ra rất nhiều, không cần hiện hết.
const MAX_FILES_PER_ROW = 20;

/** Chỉ giữ chữ và số (đã bỏ dấu, chữ thường): '11/26-155.2111.M01' → '11261552111m01'. */
export const compact = text => fold(text).replace(/[^a-z0-9]/g, '');

/** 3 số cuối của mã số; mã chưa đủ 3 chữ số thì trả về ''. */
export const codeSuffix = code => {
  const digits = String(code).replace(/\D/g, '');

  return digits.length >= 3 ? digits.slice(-3) : '';
};

/**
 * Tách các dòng hàng trong chữ đọc từ ảnh phiếu: dòng nào có mã số và có mã lô theo sau là một dòng.
 * Mã lô là cụm ngay sau mã số (Tesseract giữ khoảng cách giữa các cột thành 2+ dấu cách); bỏ các chữ không có số
 * ở cuối cụm, vì đó là cột đơn vị tính dính vào (Cái, Gram…).
 */
export const parseSlip = text => {
  const rows = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(LEADING_JUNK, '');
    const found = CODE.exec(line);
    if (!found) {
      continue;
    }
    const tokens = line
      .slice(found.index + found[0].length)
      .trim()
      .split(/\s{2,}/)[0]
      .split(/\s+/)
      .filter(Boolean);
    while (tokens.length > 0 && !/\d/.test(tokens.at(-1))) {
      tokens.pop();
    }
    const lot = tokens.join(' ').replace(/[|\]}.,]+$/, '');
    const lotKey = compact(lot);
    if (lotKey.length < 3 || !/\d/.test(lotKey)) {
      continue;
    }
    const before = line.slice(0, found.index).trim();
    // STT đọc sai thường gặp: mất số (ô kẻ đè), dính chữ ('25#enthvitin'), mất một chữ số ('2' thay cho '20').
    // Không đọc được hoặc không lớn hơn dòng trước thì lấy dòng trước + 1.
    const numbered = /^(\d{1,3})(?!\d)\W*(.*)$/.exec(before);
    const previous = rows.at(-1)?.stt ?? 0;
    const stt = numbered ? Number(numbered[1]) : 0;
    rows.push({
      stt: stt > previous ? stt : previous + 1,
      name: (numbered ? numbered[2] : before).replace(/^[^\p{L}\d]+/u, '').trim(),
      code: found[1],
      lot,
    });
  }

  return rows;
};

/** Regex tìm mã lô trong tên đã fold(), cho phép dấu phân cách bất kỳ giữa các ký tự ('11/26-155' khớp '11 26 155'). */
const lotPattern = lotKey => new RegExp(lotKey.split('').join('[^a-z0-9]*'));

/** `digits` đứng ở cuối một cụm số (không có số liền sau): '660' khớp 'BM0660', '307660 ', không khớp '6601'. */
const suffixPattern = digits => new RegExp(`${digits}(?!\\d)`);

/**
 * Khoảng cách sửa nhỏ nhất giữa `needle` và một đoạn bất kỳ của `hay` (thuật toán Sellers): số ký tự phải thêm,
 * bớt hoặc thay để `needle` xuất hiện trong `hay`.
 */
export const fuzzyFind = (needle, hay) => {
  let previous = new Array(hay.length + 1).fill(0);
  for (let i = 1; i <= needle.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= hay.length; j += 1) {
      const cost = needle[i - 1] === hay[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost));
    }
    previous = current;
  }

  return Math.min(...previous);
};

/** Số ký tự đọc sai cho phép theo độ dài mã lô: lô ngắn mà cho sai nhiều thì khớp bừa. */
const allowedErrors = length => {
  if (length >= 10) {
    return 2;
  }

  return length >= 6 ? 1 : 0;
};

/**
 * Tìm file cho một dòng phiếu trong `entries` (danh sách file đã quét, xem makeEntry). Trả về:
 * - `exact`: tên có đúng mã lô và 3 số cuối mã số;
 * - `near`: tên có 3 số cuối mã số và mã lô sai lệch vài ký tự (chữ đọc từ ảnh sai, hoặc tên file gõ khác);
 * - `lotOnly`: tên có đúng mã lô dài nhưng không có 3 số cuối mã số (có thể mã số đọc sai).
 * Hai loại sau chỉ tìm khi không có file khớp đúng.
 */
export const matchRow = (row, entries) => {
  const lotKey = compact(row.lot);
  const suffix = codeSuffix(row.code);
  if (lotKey.length < 3) {
    return { files: [], level: 'none' };
  }
  const lot = lotPattern(lotKey);
  const hasSuffix = suffix ? suffixPattern(suffix) : null;
  const exact = [];
  const lotOnly = [];
  for (const entry of entries) {
    const found = lot.exec(entry.nameText);
    if (!found) {
      continue;
    }
    // Xét 3 số cuối mã số ở phần tên ngoài mã lô: lô '2026091104' không được tính là có '104'.
    const rest = entry.nameText.slice(0, found.index) + ' ' + entry.nameText.slice(found.index + found[0].length);
    if (hasSuffix?.test(rest)) {
      exact.push(entry);
    } else {
      lotOnly.push(entry);
    }
  }
  if (exact.length > 0) {
    return { files: exact.slice(0, MAX_FILES_PER_ROW), level: 'exact' };
  }
  const errors = allowedErrors(lotKey.length);
  if (hasSuffix && errors > 0) {
    const near = entries.filter(
      entry => hasSuffix.test(entry.nameText) && fuzzyFind(lotKey, compact(entry.nameText)) <= errors,
    );
    if (near.length > 0) {
      return { files: near.slice(0, MAX_FILES_PER_ROW), level: 'near' };
    }
  }
  if (lotKey.length >= 8 && lotOnly.length > 0) {
    return { files: lotOnly.slice(0, MAX_FILES_PER_ROW), level: 'lotOnly' };
  }

  return { files: [], level: 'none' };
};

/** Khoá so trùng: hai dòng cùng mã số và mã lô (vd xuất cùng một lô hai lần) dùng chung một bộ file. */
export const rowKey = row => `${codeSuffix(row.code)}|${compact(row.lot)}`;
