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
    // Bản giữ dấu cho chế độ Tìm chính xác.
    exactText: exactFold(dir ? `${dir} ${stem}` : stem),
    exactName: exactFold(stem),
    // Chỉ đường dẫn thư mục: cho lựa chọn "Tìm trong: chỉ thư mục".
    dirText: fold(dir),
    exactDir: exactFold(dir),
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

/** Theo ngày sửa (ms); file chưa đọc được ngày tính là cũ nhất. Cùng ngày thì theo tên. */
export const compareByModified = (a, b) => (a.modified ?? 0) - (b.modified ?? 0) || compareByName(a, b);

const COMPARERS = { name: compareByName, kind: compareByKind, dir: compareByDir, modified: compareByModified };

/** Cột ngày: bấm lần đầu là mới nhất trước (như File Explorer); các cột chữ thì A→Z trước. */
export const firstSortDesc = column => column === 'modified';

export const comparerFor = column => COMPARERS[column] ?? compareByName;

export const sortEntries = (entries, column, desc) => {
  const compare = comparerFor(column);

  return [...entries].sort(desc ? (a, b) => compare(b, a) : compare);
};

// ---------- tìm kiếm ----------
//
// Ô tìm: các phần cách nhau bằng dấu phẩy là "hoặc" ("530, 612" ra file có 530 hoặc có 612).
// Mỗi phần, chế độ thường: mọi từ phải có trong tên, không cần dấu, thứ tự tuỳ ý.
// Chế độ Tìm chính xác: cả phần là một cụm phải có nguyên văn (đúng dấu, đúng thứ tự) và đứng thành từ riêng:
// "530" khớp "530-Siro", "L530" nhưng không khớp "5301", "2530". Hoa thường và dấu phân cách (- _ .) vẫn bỏ qua.

const SEPARATOR = /[\s_\-./\\]/;
const DIGIT = /\d/;

/** Giữ dấu, chỉ đổi chữ thường và dấu phân cách → khoảng trắng. */
const exactChar = char => (SEPARATOR.test(char) ? ' ' : char.toLowerCase());

/** Như fold() nhưng cho một ký tự (không gộp khoảng trắng). */
const foldChar = char => fold(char) || (SEPARATOR.test(char) ? ' ' : '');

/**
 * Chuỗi đã chuẩn hoá kèm vị trí trong `text` gốc của từng ký tự, để tô sáng đúng chỗ trên tên gốc.
 * Dấu phân cách liền nhau gộp thành một khoảng trắng, như fold().
 */
const foldWithMap = (text, foldOne) => {
  let folded = '';
  const starts = [];
  const ends = [];
  let index = 0;
  for (const char of text) {
    for (const piece of foldOne(char)) {
      if (piece !== ' ' || (folded !== '' && !folded.endsWith(' '))) {
        folded += piece;
        starts.push(index);
        ends.push(index + char.length);
      }
    }
    index += char.length;
  }

  return { folded, starts, ends };
};

function exactFold(text) {
  return foldWithMap(text.normalize('NFC'), exactChar).folded.trim();
}

/** Hai ký tự liền nhau có tách từ không: hết chuỗi, khoảng trắng, hoặc chuyển giữa chữ và số ("L|530"). */
const isBoundary = (before, after) =>
  before === undefined || after === undefined || before === ' ' || after === ' ' || DIGIT.test(before) !== DIGIT.test(after);

/** Các vị trí cụm `phrase` có trong `text` và đứng thành từ riêng. */
const phrasePositions = (text, phrase) => {
  const found = [];
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) {
    const end = at + phrase.length;
    if (isBoundary(text[at - 1], text[at]) && isBoundary(text[end - 1], text[end])) {
      found.push(at);
    }
  }

  return found;
};

/** [{ exact: false, words }] hoặc [{ exact: true, phrase }], mỗi phần cách nhau bằng dấu phẩy một mục. */
export const parseQuery = (query, exact = false) =>
  query
    .split(',')
    .map(part => (exact ? { exact, phrase: exactFold(part) } : { exact, words: fold(part).split(' ').filter(Boolean) }))
    .filter(part => (exact ? part.phrase !== '' : part.words.length > 0));

const partMatches = (part, folded, exactFolded) =>
  part.exact ? phrasePositions(exactFolded, part.phrase).length > 0 : part.words.every(word => folded.includes(word));

/** Tìm trong đâu: cả tên file lẫn đường dẫn thư mục chứa nó, chỉ tên file, hoặc chỉ đường dẫn thư mục. */
export const SEARCH_SCOPES = ['all', 'name', 'dir'];

const SCOPE_FIELDS = {
  all: ['searchText', 'exactText'],
  name: ['nameText', 'exactName'],
  dir: ['dirText', 'exactDir'],
};

/** Lọc file theo ô tìm, giữ nguyên thứ tự. `scope`: xem SEARCH_SCOPES (`nameOnly` = scope 'name'). */
export const search = (entries, query, { nameOnly = false, exact = false, scope = nameOnly ? 'name' : 'all' } = {}) => {
  const parts = parseQuery(query, exact);
  if (parts.length === 0) {
    return entries;
  }
  const [field, exactField] = SCOPE_FIELDS[scope] ?? SCOPE_FIELDS.all;

  return entries.filter(entry => parts.some(part => partMatches(part, entry[field], entry[exactField])));
};

/** Một tên bất kỳ (tên thư mục) có khớp ô tìm không. */
export const textMatches = (text, query, exact = false) => {
  const parts = parseQuery(query, exact);

  return parts.length > 0 && parts.some(part => partMatches(part, fold(text), exactFold(text)));
};

/** Vị trí (0 đầu, 1 giữa, 2 cuối, 3 không có) của `term` bắt đầu ở `at` trong `text`. */
const positionClass = (text, term, at) => {
  if (at < 0) {
    return 3;
  }
  if (at === 0) {
    return 0;
  }

  return at + term.length === text.length ? 2 : 1;
};

/** Vị trí tốt nhất của ô tìm trong tên file; 3 khi chỉ khớp tên thư mục chứa file. */
const matchRank = (entry, parts) => {
  let best = 3;
  for (const part of parts) {
    const terms = part.exact
      ? [[entry.exactName, part.phrase, phrasePositions(entry.exactName, part.phrase)[0] ?? -1]]
      : part.words.map(word => [entry.nameText, word, entry.nameText.indexOf(word)]);
    for (const [text, term, at] of terms) {
      best = Math.min(best, positionClass(text, term, at));
    }
  }

  return best;
};

/**
 * Kết quả tìm xếp theo vị trí từ khoá: tìm "530" thì "530-…" lên trước, rồi "…530…", rồi "…-530".
 * Trong mỗi nhóm giữ nguyên thứ tự đang có (sort của JS ổn định).
 */
export const rankByMatch = (entries, query, exact = false) => {
  const parts = parseQuery(query, exact);
  if (parts.length === 0) {
    return entries;
  }
  const ranks = new Map(entries.map(entry => [entry, matchRank(entry, parts)]));

  return [...entries].sort((a, b) => ranks.get(a) - ranks.get(b));
};

/**
 * Các đoạn [đầu, cuối) cần tô sáng trong `text` (đã chuẩn hoá NFC, xem `displayText`): gõ "thuoc" thì tô "Thuốc".
 * Các đoạn chồng nhau được gộp lại.
 */
export const matchRanges = (text, query, exact = false) => {
  const parts = parseQuery(query, exact);
  if (parts.length === 0) {
    return [];
  }
  const plain = foldWithMap(displayText(text), foldChar);
  const strict = exact ? foldWithMap(displayText(text), exactChar) : null;
  const ranges = [];
  const add = ({ starts, ends }, at, length) => ranges.push([starts[at], ends[at + length - 1]]);
  for (const part of parts) {
    if (part.exact) {
      phrasePositions(strict.folded, part.phrase).forEach(at => add(strict, at, part.phrase.length));
    } else {
      for (const word of part.words) {
        for (let at = plain.folded.indexOf(word); at >= 0; at = plain.folded.indexOf(word, at + 1)) {
          add(plain, at, word.length);
        }
      }
    }
  }
  ranges.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push([...range]);
    }
  }

  return merged;
};

/** Tên để hiện khi tô sáng: dạng NFC (trông y hệt) để vị trí tô khớp với chế độ tìm chính xác. */
export const displayText = text => text.normalize('NFC');
