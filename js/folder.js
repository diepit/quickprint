// Chọn và đọc thư mục trên máy bằng File System Access API (Edge/Chrome). File chỉ được đọc tại chỗ,
// không tải lên đâu. Thư mục đã chọn được nhớ trong IndexedDB để lần sau mở lại không phải tìm lại.
import { compareByName, isSupported, makeEntry } from './catalog.js';

const DB_NAME = 'quickprint';
const STORE = 'settings';
const FOLDER_KEY = 'folder';

export const isFolderAccessSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

const openDb = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const withStore = async (mode, action) => {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
};

/** Không lưu được (trình duyệt ẩn danh, bộ nhớ đầy) thì lần sau chọn lại thư mục, không đáng báo lỗi. */
const quietly = async (promise, fallback) => {
  try {
    return await promise;
  } catch {
    return fallback;
  }
};

export const loadSavedFolder = () => quietly(withStore('readonly', store => store.get(FOLDER_KEY)), undefined);

export const forgetFolder = () => quietly(withStore('readwrite', store => store.delete(FOLDER_KEY)), undefined);

/** Hiện hộp thoại chọn thư mục; trả về null khi người dùng bấm Huỷ. */
export const pickFolder = async () => {
  try {
    // `id` để lần sau hộp thoại mở đúng chỗ đã chọn lần trước.
    const handle = await window.showDirectoryPicker({ id: 'quickprint', mode: 'read' });
    await quietly(
      withStore('readwrite', store => store.put(handle, FOLDER_KEY)),
      undefined,
    );

    return handle;
  } catch (error) {
    if (error.name === 'AbortError') {
      return null;
    }
    throw error;
  }
};

/** 'granted' khi đọc được ngay; 'prompt' khi phải bấm nút để trình duyệt hỏi lại quyền (phải do người dùng bấm). */
export const folderPermission = handle => handle.queryPermission({ mode: 'read' });

export const requestFolderPermission = async handle => (await handle.requestPermission({ mode: 'read' })) === 'granted';

// Thư mục ẩn/hệ thống ('.git', '$RECYCLE.BIN', 'System Volume Information') không chứa tài liệu cần in.
const isSkippedDir = name => name.startsWith('.') || name.startsWith('$') || name === 'System Volume Information';

/** Báo tiến độ mỗi khi quét thêm chừng này file, để thư mục lớn không trông như treo. */
const PROGRESS_EVERY = 500;

// Đọc cùng lúc chừng này thư mục: phần lớn thời gian quét là chờ ổ đĩa/ổ mạng trả danh sách, không phải tính toán.
// Đo với 10.000 file / 2.220 thư mục: lần lượt 3,7 s; 4 → 2,3 s; 8 → 2,2 s; 16 → 2,6 s (chậm lại).
const SCAN_WIDTH = 8;

/**
 * Đọc ngày sửa của các file chưa có (`entry.modified`, ms). Cần mở từng file nên không làm lúc quét: thư mục lớn
 * trên máy yếu/ổ mạng sẽ quét chậm hẳn đi. File không đọc được thì bỏ qua, để trống ngày.
 */
export const loadModified = async entries => {
  const todo = entries.filter(entry => entry.modified === undefined);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const entry = todo[next];
      next += 1;
      try {
        entry.modified = (await entry.handle.getFile()).lastModified;
      } catch {
        entry.modified = null;
      }
    }
  };
  await Promise.all(Array.from({ length: SCAN_WIDTH }, worker));
};

/**
 * Mọi file hỗ trợ trong thư mục và các thư mục con, đã sắp theo tên.
 * Thư mục con không đọc được (bị khoá quyền, ổ mạng rớt giữa chừng) thì bỏ qua và đếm vào `skippedDirs`,
 * không làm hỏng cả lần quét. Chỉ lỗi ở chính thư mục đã chọn mới ném ra ngoài.
 */
export const scanFolder = async (handle, onProgress = () => {}) => {
  const entries = [];
  const skippedDirs = [];
  // Hàng chờ thay vì đệ quy để cây thư mục sâu cũng không tràn stack.
  const pending = [{ dirHandle: handle, dir: '' }];

  const readDir = async ({ dirHandle, dir }) => {
    try {
      for await (const [name, child] of dirHandle.entries()) {
        if (child.kind === 'directory') {
          if (!isSkippedDir(name)) {
            pending.push({ dirHandle: child, dir: dir ? `${dir}/${name}` : name });
          }
        } else if (isSupported(name)) {
          entries.push(makeEntry(name, child, handle.name, dir));
          if (entries.length % PROGRESS_EVERY === 0) {
            onProgress(entries.length);
          }
        }
      }
    } catch (error) {
      if (dirHandle === handle) {
        throw error;
      }
      console.warn('Bỏ qua thư mục không đọc được:', dir, error);
      skippedDirs.push(dir);
    }
  };

  // Luôn giữ tối đa SCAN_WIDTH thư mục đang đọc; đọc xong một cái thì lấy tiếp từ hàng chờ (thư mục con vừa tìm thấy
  // cũng vào hàng chờ). Hết hàng chờ và không còn cái nào đang đọc là xong.
  let active = 0;
  await new Promise((resolve, reject) => {
    const pump = () => {
      if (pending.length === 0 && active === 0) {
        resolve();

        return;
      }
      while (active < SCAN_WIDTH && pending.length > 0) {
        active += 1;
        readDir(pending.pop()).then(() => {
          active -= 1;
          pump();
        }, reject);
      }
    };
    pump();
  });

  return { entries: entries.sort(compareByName), skippedDirs };
};
