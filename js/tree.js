// Chế độ "Xem theo thư mục": dựng các dòng của cây từ danh sách file phẳng. Không đụng giao diện để test bằng Node.
import { compareParts, naturalKey } from './catalog.js';

const newNode = (name, path) => ({ name, path, key: naturalKey(name), dirs: new Map(), files: [], count: 0 });

/** Gom file theo thư mục con; thứ tự file trong mỗi thư mục giữ nguyên như `entries` (đã sắp sẵn). */
const buildTree = entries => {
  const root = newNode('', '');
  for (const entry of entries) {
    let node = root;
    node.count += 1;
    if (entry.dir) {
      for (const part of entry.dir.split('/')) {
        const path = node.path ? `${node.path}/${part}` : part;
        if (!node.dirs.has(part)) {
          node.dirs.set(part, newNode(part, path));
        }
        node = node.dirs.get(part);
        node.count += 1;
      }
    }
    node.files.push(entry);
  }

  return root;
};

/**
 * Các dòng đang thấy của cây: `{ type: 'dir', path, name, depth, count, open }` và `{ type: 'file', entry, depth }`.
 * Thư mục đứng trước file (như File Explorer), thư mục sắp tự nhiên A→Z. `isOpen(path)` quyết định thư mục nào mở.
 */
export const treeRows = (entries, isOpen, fileFilter = null) => {
  const rows = [];
  const walk = (node, depth) => {
    const dirs = [...node.dirs.values()].sort((a, b) => compareParts(a.key, b.key));
    for (const dir of dirs) {
      const open = isOpen(dir.path);
      rows.push({ type: 'dir', path: dir.path, name: dir.name, depth, count: dir.count, open });
      if (open) {
        walk(dir, depth + 1);
      }
    }
    // `fileFilter(entry, path)` (khi tìm): chỉ hiện một phần file của thư mục, phần còn lại gom vào một dòng
    // "+ N file khác" để bấm hiện thêm.
    const files = fileFilter ? node.files.filter(entry => fileFilter(entry, node.path)) : node.files;
    for (const entry of files) {
      rows.push({ type: 'file', entry, depth });
    }
    if (files.length < node.files.length) {
      rows.push({ type: 'more', path: node.path, depth, count: node.files.length - files.length });
    }
  };
  walk(buildTree(entries), 0);

  return rows;
};

/** `path` và mọi thư mục cha của nó (không gồm gốc ''). */
const withAncestors = path => {
  const paths = [];
  for (let at = path; at !== ''; at = at.slice(0, Math.max(at.lastIndexOf('/'), 0))) {
    paths.push(at);
  }

  return paths;
};

/**
 * Kiểu Cây khi đang tìm: thư mục nào tự mở. Chỉ mở đường dẫn tới file có tên khớp (`nameMatches(entry)`), và tới
 * thư mục có tên khớp (`dirMatches(tên)`) nhưng để chính thư mục đó gập: file bên trong khớp nhờ tên thư mục,
 * mở hết ra sẽ thành một danh sách dài toàn file không có chữ nào được tô.
 */
export const autoOpenDirs = (hits, nameMatches, dirMatches) => {
  const open = new Set();
  const dirs = new Set();
  for (const entry of hits) {
    const paths = withAncestors(entry.dir);
    paths.forEach(path => dirs.add(path));
    if (nameMatches(entry)) {
      paths.forEach(path => open.add(path));
    }
  }
  for (const path of dirs) {
    if (dirMatches(path.slice(path.lastIndexOf('/') + 1))) {
      withAncestors(parentOf(path)).forEach(parent => open.add(parent));
    }
  }

  return open;
};

/** Mọi file nằm trong thư mục `path`, kể cả thư mục con của nó. */
export const filesInDir = (entries, path) =>
  entries.filter(entry => entry.dir === path || entry.dir.startsWith(`${path}/`));

// ---------- chế độ "Thư mục" (giống File Explorer) ----------

/** `dir` nằm trong `cwd` (hoặc chính là `cwd`); `cwd` rỗng là thư mục gốc đã chọn. */
export const isInside = (dir, cwd) => cwd === '' || dir === cwd || dir.startsWith(`${cwd}/`);

/** Thư mục cha của `path` ('' khi đã ở cấp 1). */
export const parentOf = path => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

const lastPart = path => path.slice(path.lastIndexOf('/') + 1);

/** Mọi đường dẫn thư mục (kể cả thư mục cha của chúng) nằm trong `cwd`, mỗi cái kèm số file bên trong. */
const dirCounts = (entries, cwd) => {
  const counts = new Map();
  for (const entry of entries) {
    if (!entry.dir || !isInside(entry.dir, cwd)) {
      continue;
    }
    // Đếm cho thư mục chứa file và mọi thư mục cha của nó, dừng ở `cwd`.
    let path = entry.dir;
    while (path !== cwd && path !== '') {
      counts.set(path, (counts.get(path) ?? 0) + 1);
      const slash = path.lastIndexOf('/');
      path = slash < 0 ? '' : path.slice(0, slash);
    }
  }

  return counts;
};

const dirRowOf = (path, count) => ({ type: 'dir', path, name: lastPart(path), depth: 0, count, open: false });

/**
 * Các dòng của thư mục `cwd`: thư mục con (đứng trước, sắp tự nhiên) rồi tới file.
 * Không tìm (`folderMatches` null): chỉ thư mục con trực tiếp và file nằm ngay trong `cwd`.
 * Đang tìm: mọi thư mục ở mọi tầng dưới `cwd` có tên khớp (`folderMatches(tên)`), và `hits` là file khớp.
 * `entries` là toàn bộ file (để đếm số file trong mỗi thư mục), `hits` là file sẽ hiện, đã sắp sẵn.
 */
export const browseRows = (entries, hits, cwd, folderMatches = null) => {
  const counts = dirCounts(entries, cwd);
  const keep = folderMatches ? path => folderMatches(lastPart(path)) : path => parentOf(path) === cwd;
  // Tính khoá sắp xếp một lần cho mỗi thư mục, không tính lại trong mỗi lần so sánh (cây vài nghìn thư mục).
  const dirs = [...counts.keys()]
    .filter(keep)
    .map(path => ({ path, key: naturalKey(path) }))
    .sort((a, b) => compareParts(a.key, b.key))
    .map(({ path }) => dirRowOf(path, counts.get(path)));
  const files = folderMatches ? hits : hits.filter(entry => entry.dir === cwd);

  return [...dirs, ...files.map(entry => ({ type: 'file', entry, depth: 0 }))];
};

/** Thanh đường dẫn: [{ name, path }] từ gốc tới `cwd`. */
export const breadcrumbs = (rootName, cwd) => {
  const crumbs = [{ name: rootName, path: '' }];
  if (cwd) {
    const parts = cwd.split('/');
    parts.forEach((part, index) => crumbs.push({ name: part, path: parts.slice(0, index + 1).join('/') }));
  }

  return crumbs;
};
