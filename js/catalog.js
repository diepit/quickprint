// Tìm file theo tên, không phân biệt dấu / hoa thường / dấu phân cách — cùng quy tắc với app desktop (app/catalog.py).
// Không tách tên thành mã / tên / lô: format tên file chưa cố định, tìm trên cả tên là cách không bao giờ đoán sai.

export const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.bmp', '.tif', '.tiff']);
// '-', '_', '.', '/', dấu cách đều coi là khoảng trắng: gõ 'siro ho' vẫn khớp 'Siro-ho', 'Siro_ho' và 'Siro/ho'.
const SEPARATORS = /[\s_\-./\\]+/g;
const COMBINING_MARKS = /\p{M}/gu;

export const fold = text =>
  // 'đ' không tách được bằng NFD nên phải thay tay.
  text
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(SEPARATORS, ' ')
    .trim();

/** Sắp 'SP2' trước 'SP10': mỗi đoạn số so theo giá trị, đoạn chữ so theo ký tự. Số đứng trước chữ. */
export const naturalKey = text =>
  fold(text)
    .split(/(\d+)/)
    .filter(Boolean)
    .map(part => (/^\d+$/.test(part) ? [0, Number(part)] : [1, part]));

const compareText = (a, b) => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

export const compareParts = (a, b) => {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const [tagA, valueA] = a[i];
    const [tagB, valueB] = b[i];
    const order = tagA - tagB || compareText(valueA, valueB);
    if (order !== 0) {
      return order;
    }
  }

  return a.length - b.length;
};

export const extensionOf = name => {
  const dot = name.lastIndexOf('.');

  return dot > 0 ? name.slice(dot).toLowerCase() : '';
};

export const isSupported = name => SUPPORTED_EXTENSIONS.has(extensionOf(name));

/**
 * `handle` là FileSystemFileHandle trên trình duyệt; trong test có thể là bất cứ thứ gì có getFile().
 * `folder` là tên thư mục đã chọn: hàng đợi vẫn giữ sau khi đổi thư mục, nên nhận diện file bằng cả thư mục lẫn tên.
 * `dir` là đường dẫn thư mục con bên trong thư mục đã chọn ('' khi file nằm ngay trong đó), vd 'Thuoc/Siro'.
 */
export const makeEntry = (fileName, handle, folder = '', dir = '') => {
  const ext = extensionOf(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;

  return {
    key: dir ? `${folder}/${dir}/${fileName}` : `${folder}/${fileName}`,
    fileName,
    name: stem,
    kind: ext.slice(1).toUpperCase(),
    ext,
    dir,
    handle,
    // Tìm cả theo tên thư mục con: gõ tên thư mục là ra mọi file trong đó.
    searchText: dir ? fold(`${dir} ${stem}`) : fold(stem),
    // Chỉ tên file: kiểu Thư mục đã hiện thư mục khớp thành dòng riêng, file chỉ cần khớp theo tên của nó.
    nameText: fold(stem),
    sortKey: naturalKey(stem),
    dirKey: naturalKey(dir),
  };
};

const compareDirs = (a, b) => compareParts(a.dirKey, b.dirKey);

export const compareByName = (a, b) =>
  compareParts(a.sortKey, b.sortKey) || compareText(a.ext, b.ext) || compareDirs(a, b);

export const compareByKind = (a, b) => compareText(a.kind, b.kind) || compareByName(a, b);

/** File nằm ngay trong thư mục đã chọn ('' ) đứng trước, rồi tới từng thư mục con theo thứ tự tự nhiên. */
export const compareByDir = (a, b) => compareDirs(a, b) || compareByName(a, b);

const COMPARERS = { name: compareByName, kind: compareByKind, dir: compareByDir };

export const comparerFor = column => COMPARERS[column] ?? compareByName;

export const sortEntries = (entries, column, desc) => {
  const compare = comparerFor(column);

  return [...entries].sort(desc ? (a, b) => compare(b, a) : compare);
};

/**
 * Mọi từ gõ vào phải có trong tên file (thứ tự từ không quan trọng). Giữ nguyên thứ tự của entries.
 * `nameOnly`: không tính tên thư mục chứa file.
 */
export const search = (entries, query, { nameOnly = false } = {}) => {
  const words = fold(query).split(' ').filter(Boolean);
  if (words.length === 0) {
    return entries;
  }

  const field = nameOnly ? 'nameText' : 'searchText';

  return entries.filter(entry => words.every(word => entry[field].includes(word)));
};
