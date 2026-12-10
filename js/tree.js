// Chế độ "Xem theo thư mục": dựng các dòng của cây từ danh sách file phẳng. Không đụng giao diện để test bằng Node.
import { compareParts, naturalKey } from './catalog.js';

const newNode = (name, path) => ({ name, path, dirs: new Map(), files: [], count: 0 });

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
export const treeRows = (entries, isOpen) => {
  const rows = [];
  const walk = (node, depth) => {
    const dirs = [...node.dirs.values()].sort((a, b) => compareParts(naturalKey(a.name), naturalKey(b.name)));
    for (const dir of dirs) {
      const open = isOpen(dir.path);
      rows.push({ type: 'dir', path: dir.path, name: dir.name, depth, count: dir.count, open });
      if (open) {
        walk(dir, depth + 1);
      }
    }
    for (const entry of node.files) {
      rows.push({ type: 'file', entry, depth });
    }
  };
  walk(buildTree(entries), 0);

  return rows;
};

/** Mọi file nằm trong thư mục `path`, kể cả thư mục con của nó. */
export const filesInDir = (entries, path) =>
  entries.filter(entry => entry.dir === path || entry.dir.startsWith(`${path}/`));
