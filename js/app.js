// Nối giao diện với các phần logic: danh sách file + tìm kiếm | hàng đợi in | xem trước | in.
import {
  SEARCH_SCOPES,
  displayText,
  fileType,
  firstSortDesc,
  matchRanges,
  nameHasMatch,
  rankByMatch,
  search,
  sortEntries,
  textMatches,
} from './catalog.js';
import {
  folderPermission,
  forgetFolder,
  isFolderAccessSupported,
  loadModified,
  loadSavedFolder,
  pickFolder,
  requestFolderPermission,
  scanFolder,
} from './folder.js';
import { convertToPng } from './images.js';
import { openPendingTab, pdfBlob, printPdf, showInTab } from './output.js';
import { rasterizePdf } from './pdf-raster.js';
import { Preview } from './preview.js';
import { JobError, PRINT_CHUNK, buildJob, splitIntoChunks } from './print-job.js';
import { MAX_COPIES, MAX_QUEUE, PrintQueue } from './queue.js';
import { RowSelection } from './selection.js';
import { initSlipDialog } from './slip-dialog.js';
import { rasterizeWord } from './word.js';
import { autoOpenDirs, breadcrumbs, browseRows, filesInDir, isInside, parentOf, treeRows } from './tree.js';

// Giới hạn số dòng vẽ ra để máy yếu không bị khựng khi chưa gõ gì; gõ thêm để lọc.
const MAX_ROWS = 200;
// Từ mức này trở lên thì nhắc người dùng chia nhỏ đợt in.
const BIG_BATCH = 200;
// Hộp thoại báo file trùng chỉ liệt kê chừng này tên, còn lại gộp thành "… và N file khác".
const DUP_LIST_LIMIT = 8;
const SEARCH_DELAY_MS = 180;
const DOUBLE_CLICK_MS = 600;
const VIEW_KEY = 'quickprint.view';
const VIEWS = ['flat', 'tree', 'browse'];
const SELECT_HINT = 'Chọn dòng trong hàng đợi trước (giữ Ctrl/Shift để chọn nhiều).';

const $ = id => document.getElementById(id);

const initialView = () => {
  const saved = localStorage.getItem(VIEW_KEY);
  if (VIEWS.includes(saved)) {
    return saved;
  }

  // Bản trước chỉ có công tắc bật/tắt cây: ai đã bật thì giữ kiểu Cây.
  return localStorage.getItem('quickprint.treeView') === '1' ? 'tree' : 'flat';
};

const state = {
  folder: null,
  duplex: false,
  entries: [],
  hits: [],
  shown: [],
  sort: { column: 'name', desc: false },
  scanToken: 0,
  /** Lời hứa đọc xong ngày sửa của thư mục đang mở (đọc ngầm sau khi quét). */
  datesLoaded: Promise.resolve(),
  /** Tìm chính xác: đúng dấu, đúng cụm, nguyên từ (nút "Chính xác" cạnh ô tìm). */
  exact: localStorage.getItem('quickprint.exact') === '1',
  /** Bộ lọc dưới ô tìm: 'all' | 'pdf' | 'word' | 'image', và số ngày gần đây (0 = mọi ngày, 1 = hôm nay). */
  kindFilter: 'all',
  dateFilter: 0,
  /** Tìm trong: 'all' (tên + thư mục), 'name' (chỉ tên file), 'dir' (chỉ thư mục). App nhớ lựa chọn. */
  scope: SEARCH_SCOPES.includes(localStorage.getItem('quickprint.scope')) ? localStorage.getItem('quickprint.scope') : 'all',
  busy: false,
  searchTimer: 0,
  /** Khung xem trước đang ẩn, và file sẽ hiện khi mở lại khung. */
  previewHidden: false,
  previewEntry: null,
  /** Kiểu xem: 'flat' danh sách, 'tree' cây, 'browse' từng thư mục như Explorer. */
  view: initialView(),
  /** Thư mục đang xem ở kiểu Thư mục, tính từ thư mục đã chọn ('' là chính nó). */
  cwd: '',
  /** Kiểu Cây khi không tìm: các thư mục đang mở. */
  treeOpen: new Set(),
  /** Kiểu Cây khi đang tìm: thư mục tự mở (xem autoOpenDirs), và thư mục người dùng tự mở/gập (path → mở?). */
  treeAuto: new Set(),
  treeToggled: new Map(),
  searching: false,
  /**
   * Đang tìm và chưa bấm tiêu đề cột nào: kết quả xếp theo vị trí từ khoá rồi ngày sửa (rankByMatch).
   * `sortBeforeSearch`: cách xếp lúc bắt đầu tìm, để xoá ô tìm thì quay lại đúng như cũ.
   */
  relevance: true,
  sortBeforeSearch: null,
  lastQuery: '',
  dirClickAt: 0,
  /** Lời nhắc cho khung danh sách khi còn trống mà đã có thư mục: đang quét, quét lỗi, chờ cấp quyền. */
  folderNote: '',
  /** Đợt in đang dở: các phần (mỗi phần tối đa PRINT_CHUNK file), số phần đã mở hộp thoại in, số phần đã xoá. */
  printRun: null,
};
const queue = new PrintQueue();

const setStatus = text => {
  $('status').textContent = text;
};

// ---------- hộp thoại ----------

/** Hộp thoại có nhiều nút; trả về `value` của nút được bấm. Esc trả về nút có `cancel`. */
const ask = (message, buttons) =>
  new Promise(resolve => {
    const dialog = $('ask');
    $('ask-message').textContent = message;
    const box = $('ask-buttons');
    box.replaceChildren(
      ...buttons.map((button, index) => {
        const element = document.createElement('button');
        element.type = 'submit';
        element.value = String(index);
        element.textContent = button.label;
        if (button.primary) {
          element.className = 'primary';
        }
        if (button.focus) {
          element.dataset.focus = '';
        }

        return element;
      }),
    );
    dialog.returnValue = '';
    dialog.addEventListener(
      'close',
      () => {
        // Esc để returnValue rỗng; Number('') là 0 (nút đầu = nút đồng ý), nên phải xét riêng.
        const value = dialog.returnValue;
        const chosen = (value === '' ? undefined : buttons[Number(value)]) ?? buttons.find(button => button.cancel);
        resolve(chosen?.value ?? null);
      },
      { once: true },
    );
    dialog.showModal();
    (box.querySelector('[data-focus]') ?? box.querySelector('.primary'))?.focus();
  });

/** `danger`: việc không hoàn tác được, nên con trỏ đứng sẵn ở nút Huỷ (Enter lỡ tay không làm gì). */
const confirmYes = (message, yes = 'Đồng ý', { danger = false } = {}) =>
  ask(message, [
    { label: yes, value: true, primary: true },
    { label: 'Huỷ', value: false, cancel: true, focus: danger },
  ]);

const info = message => ask(message, [{ label: 'OK', value: true, primary: true, cancel: true }]);

const errorText = error => (error instanceof JobError ? error.message : `Lỗi không mong muốn: ${error.message}`);

// ---------- bảng ----------

const makeRow = (id, cells) => {
  const row = document.createElement('tr');
  row.id = id;
  row.setAttribute('aria-selected', 'false');
  for (const cell of cells) {
    row.append(cell);
  }

  return row;
};

/** Nút có icon: chỉ đổi phần chữ, giữ nguyên icon. */
const setLabel = (id, text) => {
  $(id).querySelector('.label').textContent = text;
};

/** Tiêu đề khung kèm ô số đếm nhỏ bên cạnh. */
const setHeading = (id, title, count) => {
  const badge = document.createElement('span');
  badge.className = 'count';
  badge.textContent = count;
  $(id).replaceChildren(title, ...(count ? [' ', badge] : []));
};

const textCell = (text, className) => {
  const cell = document.createElement('td');
  cell.textContent = text;
  // Tên dài bị cắt bằng "…": rê chuột vào để xem đủ.
  cell.title = text;
  if (className) {
    cell.className = className;
  }

  return cell;
};

const FILE_ICONS = { pdf: 'file-pdf', word: 'file-doc', image: 'file-image' };

/** Icon đầu ô tên theo loại file (PDF, Word hay ảnh) để nhận ra loại ngay khi lướt danh sách. */
const addFileIcon = (cell, entry) => {
  const type = fileType(entry.ext);
  cell.insertAdjacentHTML(
    'afterbegin',
    `<svg class="i file-icon ${type}" aria-hidden="true">` +
      `<use href="vendor/phosphor/sprite.svg#${FILE_ICONS[type]}" /></svg>`,
  );
};

const preview = new Preview($('preview-canvas'), ({ title, pageLabel, error }) => {
  $('preview-title').textContent = title ? `Xem trước: ${title}` : 'Xem trước';
  $('page-label').textContent = pageLabel;
  $('preview-error').textContent = error ?? '';
  $('preview-error').hidden = !error;
  $('preview-empty').hidden = Boolean(title) || Boolean(error);
});

// ---------- ẩn/hiện khung xem trước ----------

const PREVIEW_KEY = 'quickprint.previewHidden';
const DUPLEX_KEY = 'quickprint.duplex';

/** In 2 mặt: bản gộp chèn trang trắng để mỗi file sang tờ mới; người dùng vẫn phải chọn 2 mặt trong hộp thoại in. */
const setDuplex = duplex => {
  state.duplex = duplex;
  $('duplex').checked = duplex;
  localStorage.setItem(DUPLEX_KEY, duplex ? '1' : '0');
  $('print-hint').textContent = duplex
    ? 'In khổ A4, 2 mặt: mỗi file bắt đầu ở tờ mới. Trong hộp thoại in, chọn "In 2 mặt" (Hai mặt), khổ A4 và tỉ lệ "Vừa với trang".'
    : 'In khổ A4, 1 mặt. Trong hộp thoại in, chọn khổ giấy A4 và tỉ lệ "Vừa với trang".';
};

/** File cần xem: luôn ghi lại, nhưng chỉ mở và vẽ khi khung đang hiện (máy yếu đỡ tốn sức lúc ẩn). */
const showPreview = entry => {
  state.previewEntry = entry;
  if (!state.previewHidden) {
    preview.show(entry);
  }
};

const setPreviewHidden = hidden => {
  state.previewHidden = hidden;
  $('panes').classList.toggle('preview-hidden', hidden);
  localStorage.setItem(PREVIEW_KEY, hidden ? '1' : '0');
  if (hidden) {
    preview.clear(); // nhả bộ nhớ của file đang xem
  } else if (state.previewEntry) {
    preview.show(state.previewEntry);
  }
};

const initialPreviewHidden = () => {
  const saved = localStorage.getItem(PREVIEW_KEY);

  // Mặc định ẩn để danh sách và hàng đợi rộng hơn; ai đã bấm hiện thì giữ theo lựa chọn đó.
  return saved === null || saved === '1';
};

// ---------- cài thành app ----------

const INSTALL_GUIDE =
  'Cài QuickPrint thành app để có biểu tượng ngoài Desktop và mở như một phần mềm riêng:\n\n' +
  'Trên Microsoft Edge: bấm nút ··· ở góc trên bên phải, chọn "Ứng dụng", ' +
  'rồi chọn "Cài đặt trang web này dưới dạng ứng dụng".\n\n' +
  'Trên Google Chrome: bấm biểu tượng cài đặt (hình màn hình có mũi tên) ở cuối thanh địa chỉ. ' +
  'Nếu không thấy, bấm nút ⋮ ở góc trên bên phải, chọn "Truyền, lưu và chia sẻ", ' +
  'rồi chọn "Cài đặt trang dưới dạng ứng dụng".\n\n' +
  'Tên các mục có thể hơi khác tuỳ phiên bản trình duyệt.';

/** Đang chạy trong cửa sổ app đã cài (không phải thẻ trình duyệt). */
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches;

// Edge/Chrome báo khi trang cài được: giữ lại để nút "Cài app" mở thẳng hộp cài của trình duyệt.
let installPrompt = null;
const INSTALL_DISMISSED_KEY = 'quickprint.installDismissed';

const hideInstallBar = () => {
  $('install-bar').hidden = true;
  localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
};

const setupInstall = () => {
  $('install-app').hidden = isInstalled();
  // Lần đầu mở trong trình duyệt: hiện thanh mời cài app; bấm "Để sau" thì không hiện lại (nút ở góc trên vẫn còn).
  $('install-bar').hidden = isInstalled() || localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    $('install-app').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    $('install-app').hidden = true;
    $('install-bar').hidden = true;
    setStatus('Đã cài QuickPrint. Lần sau mở bằng biểu tượng QuickPrint ngoài Desktop hoặc trong menu Start.');
  });
};

const installApp = async () => {
  if (!installPrompt) {
    // Trình duyệt chưa cho hiện hộp cài (đã cài rồi, hoặc trình duyệt không hỗ trợ): hướng dẫn cài bằng menu.
    await info(INSTALL_GUIDE);

    return;
  }
  const prompt = installPrompt;
  installPrompt = null; // mỗi sự kiện chỉ dùng được một lần
  try {
    await prompt.prompt();
  } catch (error) {
    // Trình duyệt từ chối mở hộp cài (ví dụ vừa bấm Huỷ): vẫn còn cách cài bằng menu.
    console.warn('Không mở được hộp cài app:', error);
    await info(INSTALL_GUIDE);

    return;
  }
  const { outcome } = await prompt.userChoice;
  if (outcome !== 'accepted') {
    setStatus('Chưa cài app. Bấm "Cài app" ở góc trên bên phải khi cần.');
  }
};

const results = new RowSelection($('results-table'), {
  onChange: () => {
    const row = state.shown[results.cursor];
    if (row?.type === 'file') {
      showPreview(row.entry);
    }
  },
  onActivate: () => activateResults(),
});

const queueSelection = new RowSelection($('queue-table'), {
  onChange: () => {
    const item = queue.items[queueSelection.cursor];
    if (item) {
      showPreview(item.entry);
    }
  },
  onActivate: () => {},
  // Bấm ô tick của một dòng trong nhóm đang chọn: giữ nguyên vùng chọn để tick/bỏ tick cả nhóm.
  ignorePointer: (event, index) => event.target.matches('input') && queueSelection.selected.has(index),
});

// ---------- thư mục ----------

const showFolder = handle => {
  $('folder-name').textContent = handle ? handle.name : 'Chọn thư mục tài liệu';
  $('close-folder').hidden = !handle;
  $('rescan').hidden = !handle;
  // Chưa có thư mục thì cả ô thư mục được tô nổi: đó là việc đầu tiên cần làm.
  document.querySelector('.folder-chip').classList.toggle('none', !handle);
  $('reopen-folder').hidden = true;
};

/** `quiet`: lúc mở app thì lỗi chỉ báo ở dòng trạng thái (ổ mạng/USB chưa sẵn sàng là chuyện thường). */
const startScan = async (handle, quiet = false) => {
  if (state.folder !== handle) {
    state.treeOpen.clear();
    state.cwd = '';
  }
  state.folder = handle;
  showFolder(handle);
  setStatus('Đang quét thư mục…');
  state.folderNote = 'Đang quét thư mục…';
  refreshResults();
  const token = ++state.scanToken;
  try {
    const { entries, skippedDirs } = await scanFolder(handle, found => {
      if (token === state.scanToken) {
        setStatus(`Đang quét thư mục… đã thấy ${found} file.`);
      }
    });
    // Người dùng đã đóng thư mục hoặc chọn thư mục khác trong lúc quét: bỏ kết quả cũ.
    if (token !== state.scanToken) {
      return;
    }
    state.entries = sortEntries(entries, state.sort.column, state.sort.desc);
    state.folderNote = '';
    const skipped = skippedDirs.length > 0 ? ` Không đọc được ${skippedDirs.length} thư mục con.` : '';
    setStatus(`Đã quét ${entries.length} file.${skipped}`);
    refreshResults();
    // Đọc ngày sửa ngầm sau khi đã hiện danh sách: không bắt người dùng chờ, xong thì điền vào cột Ngày sửa.
    state.datesLoaded = loadModified(entries).then(() => {
      if (token !== state.scanToken) {
        return;
      }
      // Đang lọc theo ngày, hoặc đang tìm (cùng vị trí từ khoá thì xếp theo ngày sửa): dựng lại danh sách.
      if (state.dateFilter || (state.searching && state.relevance)) {
        refreshResults();
      } else {
        fillDates();
      }
    });
  } catch (error) {
    if (token !== state.scanToken) {
      return;
    }
    state.folderNote =
      'Chưa đọc được thư mục này. Bấm nút quét lại cạnh tên thư mục khi ổ đĩa sẵn sàng, hoặc chọn thư mục khác.';
    refreshResults();
    if (quiet) {
      setStatus('Không mở được thư mục đã lưu. Bấm "Quét lại" khi ổ đĩa sẵn sàng, hoặc chọn thư mục khác.');

      return;
    }
    setStatus('Quét thất bại.');
    await info(`Không đọc được thư mục:\n${error.message}`);
  }
};

const chooseFolder = async () => {
  try {
    const handle = await pickFolder();
    if (handle) {
      await startScan(handle);
    }
  } catch (error) {
    await info(`Không mở được thư mục:\n${error.message}`);
  }
};

/** Hộp quyền của trình duyệt không đổi được giao diện, nên báo trước người dùng sẽ thấy gì và nên bấm gì. */
const PERMISSION_HINT =
  'Ngay sau đó trình duyệt sẽ hiện một hộp nhỏ ngay dưới thanh địa chỉ để hỏi quyền xem file. ' +
  'Hãy bấm "Allow on every visit" (Cho phép mỗi lần truy cập) để lần sau không bị hỏi lại. ' +
  'Nếu không có nút đó thì bấm "Allow" (Cho phép).';

const ensurePermission = async handle => {
  if ((await folderPermission(handle)) === 'granted') {
    return true;
  }
  const go = await confirmYes(`Cho phép đọc lại thư mục "${handle.name}"?\n\n${PERMISSION_HINT}`, 'Tiếp tục');

  // Bấm nút trong hộp của app cũng là một lần bấm của người dùng, nên trình duyệt cho phép hỏi quyền ngay sau đó.
  return go && requestFolderPermission(handle);
};

const rescan = async () => {
  if (!state.folder) {
    await chooseFolder();

    return;
  }
  if (await ensurePermission(state.folder)) {
    await startScan(state.folder);
  }
};

const closeFolder = async () => {
  state.scanToken += 1; // lần quét đang chạy dở (nếu có) sẽ bị bỏ qua khi xong
  state.folder = null;
  state.treeOpen.clear();
  state.cwd = '';
  state.folderNote = '';
  state.entries = [];
  await forgetFolder();
  showFolder(null);
  $('search').value = '';
  refreshResults();
  state.previewEntry = null;
  preview.clear();
  const note = queue.items.length > 0 ? ` Hàng đợi vẫn giữ ${queue.items.length} file.` : '';
  setStatus(`Đã đóng thư mục.${note}`);
};

// ---------- danh sách file & tìm kiếm ----------

const COLUMN_TITLES = { name: 'Tên file', dir: 'Thư mục', kind: 'Loại', modified: 'Ngày sửa' };

const pad2 = value => String(value).padStart(2, '0');

/** ['dd/mm/yyyy', 'hh:mm'] (vi-VN của Intl để giờ trước ngày, khó đọc khi dò cột); null khi chưa có ngày. */
const dateParts = modified => {
  if (!modified) {
    return null;
  }
  const date = new Date(modified);

  return [
    `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`,
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}`,
  ];
};

/** Giờ nằm trong span riêng để khung hẹp ẩn đi, chỉ giữ ngày (styles.css, @container). */
const setDate = (cell, modified) => {
  const parts = dateParts(modified);
  if (!parts) {
    cell.replaceChildren();
    cell.title = '';

    return;
  }
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = ` ${parts[1]}`;
  cell.replaceChildren(parts[0], time);
  cell.title = parts.join(' ');
};

const dateCell = entry => {
  const cell = textCell('', 'col-date');
  setDate(cell, entry?.modified);

  return cell;
};

/** Ngày sửa đọc xong sau khi đã vẽ bảng: điền thẳng vào các ô, không vẽ lại (giữ nguyên dòng đang chọn). */
const fillDates = () => {
  state.shown.forEach((row, index) => {
    const cell = row.type === 'file' ? $(`r-${index}`)?.querySelector('.col-date') : null;
    if (cell) {
      setDate(cell, row.entry.modified);
    }
  });
  queue.items.forEach((item, index) => {
    const cell = $(`q-${index}`)?.querySelector('.col-date');
    if (cell) {
      setDate(cell, item.entry.modified);
    }
  });
};

/** Sắp mặc định (Tên file A→Z): khi đang tìm thì xếp theo vị trí từ khoá trong tên thay vì theo tên. */
const rankHits = (hits, query) => (query && state.relevance ? rankByMatch(hits, query, state.exact) : hits);

/** Bắt đầu tìm: nhớ cách xếp hiện tại, xếp theo vị trí từ khoá. Hết tìm: quay về cách xếp đã nhớ. */
const switchSearchSort = searching => {
  if (searching) {
    state.sortBeforeSearch = { ...state.sort };
    state.relevance = true;

    return;
  }
  const saved = state.sortBeforeSearch;
  state.sortBeforeSearch = null;
  state.relevance = true;
  if (saved && (saved.column !== state.sort.column || saved.desc !== state.sort.desc)) {
    state.sort = saved;
    state.entries = sortEntries(state.entries, saved.column, saved.desc);
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;

const filtersActive = () => state.kindFilter !== 'all' || state.dateFilter > 0;

/** File còn lại sau bộ lọc loại file / ngày sửa; mọi kiểu xem và ô tìm đều làm việc trên danh sách này. */
const filteredEntries = () => {
  if (!filtersActive()) {
    return state.entries;
  }
  const { kindFilter, dateFilter } = state;
  const since = dateFilter === 1 ? new Date().setHours(0, 0, 0, 0) : Date.now() - dateFilter * DAY_MS;

  return state.entries.filter(
    entry =>
      (kindFilter === 'all' || kindFilter === fileType(entry.ext)) &&
      (dateFilter === 0 || (entry.modified ?? 0) >= since),
  );
};

const updateResultHeadings = () => {
  for (const button of document.querySelectorAll('[data-sort]')) {
    const column = button.dataset.sort;
    const title = COLUMN_TITLES[column];
    const arrow = state.sort.desc ? ' ▼' : ' ▲';
    // Đang xếp theo vị trí từ khoá: không cột nào mang mũi tên.
    const sorted = column === state.sort.column && !(state.searching && state.relevance);
    button.textContent = sorted ? title + arrow : title;
  }
};

/** Cột Thư mục chỉ hiện khi có file nằm trong thư mục con; thư mục phẳng thì giữ bảng gọn như cũ. */
const showDirColumn = (tableId, entries) => {
  $(tableId).classList.toggle('has-dirs', entries.some(entry => entry.dir));
};

// Gọi cho từng dòng khi vẽ: nhớ kết quả theo danh sách file thay vì duyệt lại hàng chục nghìn file mỗi lần.
let subfolderCache = { entries: null, value: false };

const hasSubfolders = () => {
  if (subfolderCache.entries !== state.entries) {
    subfolderCache = { entries: state.entries, value: state.entries.some(entry => entry.dir) };
  }

  return subfolderCache.value;
};

/** Kiểu xem đang dùng thật: thư mục không có thư mục con thì chỉ có kiểu danh sách. */
const viewMode = () => (hasSubfolders() ? state.view : 'flat');

/**
 * Khi đang tìm thì thư mục dẫn tới file có tên khớp tự mở (để thấy ngay file khớp), người dùng vẫn mở/gập tay được;
 * khi không tìm thì thư mục gập sẵn, bấm mới mở.
 */
const isDirOpen = path =>
  state.searching ? (state.treeToggled.get(path) ?? state.treeAuto.has(path)) : state.treeOpen.has(path);

/** Kiểm tra tên file có chữ được tô không, cho ô tìm hiện tại; tạo một lần mỗi lần vẽ lại (xem nameHasMatch). */
const nameHighlighter = query =>
  searchScope() === 'dir' || !query ? () => false : nameHasMatch(query, state.exact);

/** Tên thư mục có chữ nào được tô không (cùng quy tắc với tô sáng, theo phạm vi tìm đang chọn). */
const hasHighlight = (text, field) => {
  const scope = searchScope();

  return (scope === 'all' || scope === field) && matchRanges(text, state.lastQuery, state.exact).length > 0;
};

const fileRow = (row, index, view) => {
  const { entry } = row;
  const name = textCell(entry.name, 'col-name');
  if (view === 'tree') {
    name.classList.add('tree-file');
    name.style.setProperty('--depth', String(row.depth));
  }
  // Kiểu Thư mục: cột Thư mục ghi đường dẫn tính từ thư mục đang xem.
  const dir = view === 'browse' ? relativeDir(entry.dir) : entry.dir;
  fillHighlighted(name, entry.name, 'name');
  addFileIcon(name, entry);
  const dirCell = textCell(dir, 'col-dir');
  // Kiểu Thư mục: file chỉ khớp theo tên (thư mục khớp đã thành dòng riêng), không tô cột Thư mục.
  if (view !== 'browse') {
    fillHighlighted(dirCell, dir, 'dir');
  }

  return makeRow(`r-${index}`, [name, dirCell, dateCell(entry), textCell(entry.kind, 'col-kind')]);
};

/** Ghi `text` vào ô, tô sáng các đoạn khớp với ô tìm (không tìm thì để chữ thường). */
/** Phạm vi tìm thật sự: thư mục không có thư mục con thì ô chọn bị ẩn, luôn là tìm theo tên. */
const searchScope = () => (hasSubfolders() ? state.scope : 'all');

/** `field`: 'name' (tên file) hoặc 'dir' (tên/đường dẫn thư mục); chỉ tô phần nằm trong phạm vi đang tìm. */
const fillHighlighted = (element, original, field) => {
  const scope = searchScope();
  const inScope = scope === 'all' || scope === field;
  const ranges = state.searching && inScope ? matchRanges(original, state.lastQuery, state.exact) : [];
  if (ranges.length === 0) {
    element.textContent = original;

    return;
  }
  // Vị trí tô tính trên dạng NFC của tên (trông y hệt tên gốc).
  const text = displayText(original);
  const parts = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) {
      parts.push(text.slice(at, start));
    }
    const mark = document.createElement('mark');
    mark.className = 'hit';
    mark.textContent = text.slice(start, end);
    parts.push(mark);
    at = end;
  }
  if (at < text.length) {
    parts.push(text.slice(at));
  }
  element.replaceChildren(...parts);
};

const relativeDir = dir => (state.cwd && isInside(dir, state.cwd) ? dir.slice(state.cwd.length + 1) : dir);

const dirRow = (row, index, view) => {
  const name = document.createElement('td');
  name.className = 'tree-dir';
  name.style.setProperty('--depth', String(row.depth));
  name.title = row.path;
  name.innerHTML =
    '<svg class="i caret" aria-hidden="true"><use href="vendor/phosphor/sprite.svg#caret-right" /></svg>' +
    '<svg class="i folder" aria-hidden="true"><use href="vendor/phosphor/sprite.svg#folder" /></svg>';
  const label = document.createElement('span');
  label.className = 'dir-name';
  fillHighlighted(label, row.name, 'dir');
  const count = document.createElement('span');
  count.className = 'dir-count';
  count.textContent = `${row.count} file`;
  name.append(label, count);
  // Kiểu Thư mục khi tìm: thư mục khớp có thể nằm sâu, ghi thư mục cha của nó ở cột Thư mục.
  const where = view === 'browse' ? relativeDir(parentOf(row.path)) : '';
  const element = makeRow(`r-${index}`, [name, textCell(where, 'col-dir'), dateCell(null), textCell('', 'col-kind')]);
  element.classList.add('dir-row');
  if (view === 'tree') {
    element.setAttribute('aria-expanded', String(row.open));
  }

  return element;
};

/** Kiểu Cây khi tìm: dòng "+ N file khác" thay cho các file trong thư mục không có chữ khớp trong tên. */
const moreRow = (row, index) => {
  // Đủ 4 ô như dòng file (không colSpan: cột Thư mục có thể đang ẩn, ô trải cột ẩn làm lệch cả bảng).
  const cell = textCell(`+ ${row.count} file khác (khớp theo tên thư mục)`, 'tree-more');
  cell.title = 'Bấm để hiện các file này';
  cell.style.setProperty('--depth', String(row.depth));
  const element = makeRow(`r-${index}`, [cell, textCell('', 'col-dir'), dateCell(null), textCell('', 'col-kind')]);
  element.classList.add('more-row');

  return element;
};

const rowElement = (row, index, view) => {
  if (row.type === 'dir') {
    return dirRow(row, index, view);
  }

  return row.type === 'more' ? moreRow(row, index) : fileRow(row, index, view);
};

/** Hiện nốt các file đang gom trong dòng "+ N file khác". */
const showMore = index => {
  const row = state.shown[index];
  if (row?.type !== 'more') {
    return;
  }
  state.treeToggled.set(row.path, true);
  refreshResults();
  results.set([index]);
};

/** Thư mục khớp ô tìm khi tìm ở kiểu Thư mục: cùng quy tắc với tên file (thường / chính xác, dấu phẩy là hoặc). */
const folderMatcher = query => name => textMatches(name, query, state.exact);

/** Các dòng cần vẽ theo kiểu xem; đồng thời đặt `state.hits` = các file mà "Thêm tất cả" sẽ thêm. */
const buildRows = (view, query) => {
  if (view === 'browse') {
    // Thư mục đang xem không còn file nào (vừa quét lại, thư mục đã bị xoá/đổi tên): quay về gốc.
    if (state.cwd && !state.entries.some(entry => isInside(entry.dir, state.cwd))) {
      state.cwd = '';
    }
    // Không tìm: "Thêm tất cả" chỉ lấy file đang thấy trong thư mục này (muốn lấy cả thư mục con thì chọn dòng
    // thư mục rồi bấm Thêm). Đang tìm: file khớp ở mọi tầng bên dưới, như ô tìm của Explorer.
    const pool = filteredEntries();
    const scope = searchScope();
    // Kiểu Thư mục khi tìm: thư mục khớp hiện thành dòng riêng, file khớp theo tên. "Chỉ thư mục" thì không hiện
    // file (chọn dòng thư mục rồi bấm Thêm), "Chỉ tên file" thì không hiện dòng thư mục.
    if (query) {
      const files = scope === 'dir' ? [] : search(pool.filter(entry => isInside(entry.dir, state.cwd)), query, {
        scope: 'name',
        exact: state.exact,
      });
      state.hits = rankHits(files, query);
    } else {
      state.hits = pool.filter(entry => entry.dir === state.cwd);
    }
    const folders = query && scope !== 'name' ? folderMatcher(query) : null;
    // "Chỉ tên file" khi tìm: không dòng thư mục nào khớp, nhưng vẫn phải ở chế độ tìm (file ở mọi tầng).
    const matcher = query && scope === 'name' ? () => false : folders;

    return browseRows(pool, state.hits, state.cwd, matcher);
  }
  state.hits = rankHits(search(filteredEntries(), query, { exact: state.exact, scope: searchScope() }), query);
  if (view === 'tree') {
    const nameHit = nameHighlighter(query);
    state.treeAuto = query ? autoOpenDirs(state.hits, nameHit, name => hasHighlight(name, 'dir')) : new Set();

    // Thư mục tự mở khi tìm chỉ hiện file có tên khớp (được tô); file khớp nhờ tên thư mục gom vào dòng
    // "+ N file khác". Thư mục người dùng tự bấm mở thì hiện đủ.
    const fileFilter = query
      ? (entry, path) => state.treeToggled.get(path) === true || nameHit(entry)
      : null;

    return treeRows(state.hits, isDirOpen, fileFilter);
  }

  return state.hits.map(entry => ({ type: 'file', entry, depth: 0 }));
};

const renderCrumbs = view => {
  renderPlaceholder();
  $('crumbs').hidden = view !== 'browse';
  if (view !== 'browse') {
    return;
  }
  const crumbs = breadcrumbs(state.folder?.name ?? '', state.cwd);
  const items = crumbs.map((crumb, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'crumb';
    button.textContent = crumb.name;
    button.dataset.path = crumb.path;
    if (index === crumbs.length - 1) {
      button.setAttribute('aria-current', 'location');
    }
    item.append(button);

    return item;
  });
  $('crumb-list').replaceChildren(...items);
  $('folder-up').disabled = state.cwd === '';
};

const renderViewMode = () => {
  $('view-mode').hidden = !hasSubfolders();
  // Không có thư mục con thì tìm theo thư mục chẳng có nghĩa gì.
  $('scope').hidden = !hasSubfolders();
  for (const button of $('view-mode').querySelectorAll('[data-view]')) {
    button.setAttribute('aria-checked', String(button.dataset.view === state.view));
  }
};

const refreshResults = () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = 0;
  const query = $('search').value.trim();
  // Đổi từ khoá tìm thì quên các thư mục người dùng đã mở/gập trong lần tìm trước.
  if (query !== state.lastQuery) {
    state.treeToggled.clear();
    state.lastQuery = query;
  }
  if (state.searching !== (query !== '')) {
    switchSearchSort(query !== '');
  }
  state.searching = query !== '';
  updateResultHeadings();
  const view = viewMode();
  const allRows = buildRows(view, query);
  state.shown = allRows.slice(0, MAX_ROWS);
  const rows = state.shown.map((row, index) =>
    rowElement(row, index, view),
  );
  // Cột Thư mục: kiểu danh sách luôn cần; kiểu Cây thì cây đã cho thấy; kiểu Thư mục chỉ cần khi kết quả tìm nằm sâu.
  const dirSources = { flat: state.entries, tree: [], browse: state.searching ? state.entries : [] };
  showDirColumn('results-table', dirSources[view]);
  $('results-table').classList.toggle('browse', view === 'browse');
  renderViewMode();
  renderCrumbs(view);
  $('results').replaceChildren(...rows);
  results.reset();
  const hidden = allRows.length > state.shown.length;
  const shownFiles = state.shown.filter(row => row.type === 'file').length;
  const count = hidden && view === 'flat' ? `${shownFiles}/${state.hits.length}` : String(state.hits.length);
  setHeading('results-title', 'Danh sách file', state.entries.length > 0 ? count : '');
  $('results-more').textContent = `Chỉ hiện ${state.shown.length} dòng đầu tiên. Gõ thêm chữ vào ô tìm để lọc.`;
  $('results-more').hidden = !hidden;
  const addAllText = state.hits.length > 0 ? `Thêm tất cả ${state.hits.length} file` : 'Thêm tất cả';
  setLabel('add-all', `${addAllText} vào hàng đợi in`);
  $('add-all').disabled = state.hits.length === 0;
  $('slip-open').disabled = state.entries.length === 0;
  $('results-empty').textContent = resultsEmptyText();
};

const resultsEmptyText = () => {
  if (!state.folder) {
    return 'Bấm vào ô "Chọn thư mục tài liệu" ở trên cùng để bắt đầu.';
  }
  if (state.folderNote) {
    return state.folderNote;
  }
  if (state.entries.length === 0) {
    return 'Thư mục này chưa có file PDF, Word hoặc ảnh nào.';
  }

  const query = $('search').value.trim();
  const inFolder = viewMode() === 'browse' && state.cwd !== '';
  let reason = query ? `Không có file nào khớp "${query}".` : 'Không có file nào.';
  if (query && inFolder) {
    reason = `Không có file nào khớp "${query}" trong thư mục "${state.cwd}". Xoá ô tìm (Esc) để xem mọi file ở đây.`;
  }
  // Nhắc các tuỳ chọn đang thu hẹp kết quả, để người dùng không tưởng là file đã mất.
  const notes = [
    state.exact && query ? 'đang bật Tìm chính xác (đúng dấu, nguyên từ)' : '',
    searchScope() !== 'all' && query ? `chỉ tìm trong ${searchScope() === 'name' ? 'tên file' : 'tên thư mục'}` : '',
    filtersActive() ? 'đang lọc theo loại file / ngày sửa' : '',
  ].filter(Boolean);

  return notes.length > 0 ? `${reason} Lưu ý: ${notes.join(', ')}.` : reason;
};

/** Sắp theo ngày sửa cần đọc xong ngày của mọi file (thường đã xong ngầm từ lúc quét). */
const waitForDates = async entries => {
  if (entries.every(entry => entry.modified !== undefined)) {
    return;
  }
  setStatus('Đang đọc ngày sửa của các file…');
  await Promise.all([state.datesLoaded, loadModified(entries)]);
  fillDates();
  setStatus('');
};

/** Bấm tiêu đề cột: lần đầu A→Z (cột ngày: mới nhất trước), bấm lại cùng cột thì đảo chiều. */
const sortResults = async column => {
  if (column === 'modified') {
    await waitForDates(state.entries);
  }
  // Đang xếp theo vị trí từ khoá thì bấm cột nào cũng bắt đầu từ chiều mặc định của cột đó.
  const flip = state.sort.column === column && !(state.searching && state.relevance);
  state.sort = { column, desc: flip ? !state.sort.desc : firstSortDesc(column) };
  state.relevance = false;
  state.entries = sortEntries(state.entries, state.sort.column, state.sort.desc);
  updateResultHeadings();
  refreshResults();
};

const focusSearch = () => {
  $('search').focus();
  $('search').select();
};

const onSearchKey = event => {
  if (event.key !== 'Enter' && event.key !== 'ArrowDown') {
    return;
  }
  event.preventDefault();
  if (state.searchTimer) {
    refreshResults();
  }
  if (state.shown.length === 0) {
    return;
  }
  $('results-table').focus();
  // Vừa thêm file xong (con trỏ về ô tìm, danh sách chưa đổi): đi tiếp từ dòng đang đứng, không quay về dòng đầu.
  const { cursor } = results;
  if (cursor < 0) {
    results.set([0]);

    return;
  }
  const next = event.key === 'ArrowDown' ? Math.min(cursor + 1, state.shown.length - 1) : cursor;
  results.set([next]);
};

// ---------- hàng đợi ----------

const queueRow = (item, index) => {
  const checkCell = document.createElement('td');
  checkCell.className = 'col-check';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = item.checked;
  // Không cho Tab dừng ở từng ô (hàng nghìn dòng): dùng phím Space trên dòng đang chọn.
  checkbox.tabIndex = -1;
  checkbox.setAttribute('aria-label', `In ${item.entry.fileName}`);
  checkCell.append(checkbox);
  const name = textCell(item.entry.name, 'col-name');
  addFileIcon(name, item.entry);
  const row = makeRow(`q-${index}`, [
    checkCell,
    textCell(String(index + 1), 'col-idx'),
    name,
    textCell(item.entry.dir, 'col-dir'),
    dateCell(item.entry),
    textCell(item.entry.kind, 'col-kind'),
    textCell(String(item.copies), 'col-copies'),
  ]);
  row.classList.toggle('unchecked', !item.checked);

  return row;
};

/** Cập nhật tại chỗ thay vì vẽ lại cả bảng, để vùng chọn nhiều dòng vẫn giữ nguyên. */
const updateQueueRows = indexes => {
  const body = $('queue');
  for (const index of indexes) {
    const item = queue.items[index];
    const row = body.rows[index];
    row.querySelector('input').checked = item.checked;
    row.classList.toggle('unchecked', !item.checked);
    row.querySelector('.col-copies').textContent = String(item.copies);
  }
  updateQueueSummary();
};

const updateQueueSummary = () => {
  const { total, checked, copies } = queue.summary();
  setHeading('queue-title', 'Hàng đợi in', total > 0 ? `${checked}/${total} file · ${copies} bản` : '');
  // Ô tick ở tiêu đề cột: đủ tick khi tất cả được in, gạch ngang khi chỉ một phần.
  const all = queue.allChecked();
  const toggle = $('toggle-all');
  toggle.disabled = total === 0;
  toggle.checked = total > 0 && all;
  toggle.indeterminate = checked > 0 && !all;
};

const updateQueueHeadings = () => {
  for (const button of document.querySelectorAll('[data-queue-sort]')) {
    const column = button.dataset.queueSort;
    const title = COLUMN_TITLES[column];
    const arrow = queue.sort?.desc ? ' ▼' : ' ▲';
    button.textContent = queue.sort?.column === column ? title + arrow : title;
  }
};

const renderQueue = (select = []) => {
  showDirColumn('queue-table', queue.items.map(item => item.entry));
  $('queue').replaceChildren(...queue.items.map(queueRow));
  queueSelection.reset();
  if (select.length > 0) {
    queueSelection.set(select);
  }
  updateQueueSummary();
  updateQueueHeadings();
};

/** Thêm `count` file mới có làm hàng đợi vượt MAX_QUEUE không; vượt thì báo và trả về false. */
const roomFor = async count => {
  const total = queue.items.length + count;
  if (count === 0 || total <= MAX_QUEUE) {
    return true;
  }
  const room = Math.max(MAX_QUEUE - queue.items.length, 0);
  await info(
    `Hàng đợi chứa tối đa ${MAX_QUEUE} file, để app không bị đơ. Đang có ${queue.items.length} file, ` +
      `muốn thêm ${count} file mới (chỉ còn chỗ cho ${room}).\n\n` +
      'Gõ thêm chữ vào ô tìm hoặc chọn thư mục nhỏ hơn để lọc bớt, hoặc in xong rồi xoá các file đã in khỏi hàng đợi.',
  );

  return false;
};

const addOne = async entry => {
  const { fresh, duplicates } = queue.classify([entry]);
  if (duplicates.length > 0) {
    const [item] = duplicates;
    const index = queue.items.indexOf(item);
    if (item.copies >= MAX_COPIES) {
      setStatus(`"${entry.fileName}" đã có ${MAX_COPIES} bản trong hàng đợi, không tăng thêm được.`);
    } else if (await confirmYes(`"${entry.fileName}" đã có trong hàng đợi.\nTăng thêm 1 bản?`, 'Tăng 1 bản')) {
      queue.bump([item]);
      updateQueueRows([index]);
      setStatus(`"${entry.fileName}": ${item.copies} bản.`);
    }

    return;
  }
  if (!(await roomFor(fresh.length))) {
    return;
  }
  const start = queue.append(fresh);
  renderQueue([start]);
  setStatus(`Đã thêm ${entry.fileName}`);
};

const duplicateMessage = (duplicates, freshCount) => {
  const names = duplicates.slice(0, DUP_LIST_LIMIT).map(item => `  • ${item.entry.fileName}`);
  const more = duplicates.length > DUP_LIST_LIMIT ? [`  … và ${duplicates.length - DUP_LIST_LIMIT} file khác`] : [];

  return [
    `${duplicates.length} file đã có trong hàng đợi:`,
    ...names,
    ...more,
    '',
    `Tăng 1 bản: tăng thêm 1 bản cho các file này (và thêm ${freshCount} file mới)`,
    `Bỏ qua: chỉ thêm ${freshCount} file mới`,
    'Huỷ: không thêm gì',
  ].join('\n');
};

/** Thêm hàng loạt. File đã có trong hàng đợi thì hỏi một lần cho cả nhóm. */
const addMany = async entries => {
  const { fresh, duplicates } = queue.classify(entries);
  if (!(await roomFor(fresh.length))) {
    return;
  }
  let bump = false;
  if (duplicates.length > 0) {
    const answer = await ask(duplicateMessage(duplicates, fresh.length), [
      { label: 'Tăng 1 bản', value: 'bump', primary: true },
      { label: 'Bỏ qua', value: 'skip' },
      { label: 'Huỷ', value: null, cancel: true },
    ]);
    if (answer === null) {
      setStatus('Đã huỷ, không thêm file nào.');

      return;
    }
    bump = answer === 'bump';
  }
  if (bump) {
    queue.bump(duplicates);
  }
  const start = queue.append(fresh);
  renderQueue(fresh.length > 0 ? [start] : []);
  const parts = fresh.length > 0 ? [`thêm ${fresh.length} file mới`] : [];
  if (duplicates.length > 0) {
    parts.push(`${bump ? 'tăng thêm 1 bản cho' : 'bỏ qua'} ${duplicates.length} file đã có`);
  }
  setStatus(parts.length > 0 ? `Đã ${parts.join(', ')}.` : 'Không có file nào để thêm.');
};

/**
 * File bên trong một dòng thư mục khi bấm Thêm. Kiểu Cây lấy theo kết quả tìm (đúng những file đang thấy trong cây);
 * kiểu Thư mục thì thư mục khớp theo tên của chính nó, nên lấy mọi file bên trong.
 */
const folderSource = () => (viewMode() === 'browse' ? filteredEntries() : state.hits);

/**
 * Kiểu Thư mục: vào thư mục `path`; `focusPath` là dòng sẽ đứng sẵn. Giữ nguyên từ khoá: tìm tiếp, nhưng chỉ trong
 * thư mục mới (muốn xem hết file thì xoá ô tìm).
 */
const enterDir = (path, focusPath = null) => {
  state.cwd = path;
  refreshResults();
  const index = focusPath === null ? 0 : state.shown.findIndex(row => row.type === 'dir' && row.path === focusPath);
  if (state.shown.length > 0) {
    results.set([Math.max(index, 0)]);
    $(`r-${Math.max(index, 0)}`)?.scrollIntoView({ block: 'nearest' });
  }
  $('results-table').focus();
};

/** Ra thư mục cha, đứng sẵn ở thư mục vừa ra (như Explorer). */
const leaveDir = () => {
  if (state.cwd !== '') {
    enterDir(parentOf(state.cwd), state.cwd);
  }
};

/** File ứng với một dòng: thư mục = mọi file (khớp ô tìm) bên trong; dòng "+ N file khác" = các file đang gom. */
const rowFiles = row => {
  if (row.type === 'dir') {
    return filesInDir(folderSource(), row.path);
  }
  if (row.type === 'more') {
    const nameHit = nameHighlighter(state.lastQuery);

    return state.hits.filter(entry => entry.dir === row.path && !nameHit(entry));
  }

  return [row.entry];
};

/** Nút ➜ / Enter / bấm đúp: chuyển các dòng đang chọn bên danh sách file sang hàng đợi. */
const addSelected = async () => {
  const rows = results.indexes().map(index => state.shown[index]);
  if (rows.length === 0) {
    setStatus('Chọn file ở danh sách bên trái trước (giữ Ctrl/Shift để chọn nhiều).');

    return;
  }
  const dirs = rows.filter(row => row.type === 'dir');
  // Chọn dòng thư mục = lấy mọi file (khớp ô tìm) bên trong nó; Set để file vừa được chọn riêng vừa nằm trong thư mục chỉ tính một lần.
  const entries = [
    ...new Set(rows.flatMap(row => rowFiles(row))),
  ];
  if (dirs.length > 0) {
    if (!(await roomFor(queue.classify(entries).fresh.length))) {
      return;
    }
    const where = dirs.length === 1 ? `thư mục "${dirs[0].path}"` : `${dirs.length} thư mục đã chọn`;
    if (!(await confirmYes(`Thêm ${entries.length} file trong ${where} vào hàng đợi?`))) {
      return;
    }
  }
  await (entries.length === 1 ? addOne(entries[0]) : addMany(entries));
  focusSearch();
};

/** Mở/gập thư mục ở dòng `index`, rồi đứng lại đúng dòng đó. */
const toggleDir = (index, open) => {
  const row = state.shown[index];
  if (row?.type !== 'dir' || row.open === open) {
    return;
  }
  const opened = open ?? !row.open;
  if (state.searching) {
    state.treeToggled.set(row.path, opened);
  } else if (opened) {
    state.treeOpen.add(row.path);
  } else {
    state.treeOpen.delete(row.path);
  }
  refreshResults();
  results.set([index]);
  $(`r-${index}`)?.scrollIntoView({ block: 'nearest' });
};

/** Bấm đúp / Enter: trên một dòng thư mục thì mở/gập; còn lại thì thêm vào hàng đợi như cũ. */
const activateResults = async () => {
  const indexes = results.indexes();
  const row = indexes.length === 1 ? state.shown[indexes[0]] : null;
  if (row?.type === 'dir' && viewMode() === 'browse') {
    enterDir(row.path);

    return;
  }
  if (row?.type === 'more') {
    showMore(indexes[0]);

    return;
  }
  if (row?.type === 'dir') {
    // Bấm đúp = hai cú bấm đơn (mỗi cú đã mở/gập) + sự kiện bấm đúp: bỏ qua cái sau, kẻo thư mục mở ra rồi gập ngay.
    if (performance.now() - state.dirClickAt > DOUBLE_CLICK_MS) {
      toggleDir(indexes[0]);
    }

    return;
  }
  await addSelected();
};

const addAll = async () => {
  const { hits } = state;
  // Quá giới hạn hàng đợi thì báo ngay, khỏi hỏi "Thêm cả N file?" rồi mới từ chối.
  if (hits.length === 0 || !(await roomFor(queue.classify(hits).fresh.length))) {
    return;
  }
  // Danh sách chỉ vẽ MAX_ROWS dòng đầu, nhưng nút này thêm mọi file khớp: nói rõ để người dùng không bất ngờ.
  const unseen = hits.length - state.shown.filter(row => row.type === 'file').length;
  const scope = $('search').value.trim() ? 'khớp ô tìm' : 'trong thư mục';
  let message = `Thêm ${hits.length} file đang hiện trong danh sách vào hàng đợi?`;
  if (unseen > 0) {
    message = `Thêm cả ${hits.length} file ${scope} vào hàng đợi (gồm ${unseen} file chưa hiện trong danh sách)?`;
  }
  if (hits.length > BIG_BATCH) {
    message +=
      `\n\nLưu ý: in hơn ${BIG_BATCH} file một lần có thể làm máy in chậm hoặc kẹt lệnh in. ` +
      'Có thể thêm hết rồi bỏ tick bớt, in thành nhiều đợt.';
  }
  if (await confirmYes(message)) {
    await addMany(hits);
  }
};

/** Chạy `action(indexes)` với các dòng đang chọn trong hàng đợi; chưa chọn dòng nào thì nhắc. */
const withSelectedRows = action => {
  const indexes = queueSelection.indexes();
  if (indexes.length === 0) {
    setStatus(SELECT_HINT);

    return;
  }
  action(indexes);
};

const toggleChecked = indexes => {
  queue.toggle(indexes);
  updateQueueRows(indexes);
};

const toggleAll = () => {
  queue.toggleAll();
  updateQueueRows(queue.items.map((_, index) => index));
};

const changeCopies = delta =>
  withSelectedRows(indexes => {
    queue.changeCopies(indexes, delta);
    updateQueueRows(indexes);
  });

const moveSelected = delta =>
  withSelectedRows(indexes => {
    const { changed, selected } = queue.move(indexes, delta);
    if (!changed) {
      setStatus(delta < 0 ? 'Các dòng đã ở đầu hàng đợi.' : 'Các dòng đã ở cuối hàng đợi.');

      return;
    }
    renderQueue();
    queueSelection.set(selected, delta < 0 ? selected[0] : selected.at(-1));
  });

const removeSelected = () =>
  withSelectedRows(indexes => {
    const next = queue.remove(indexes);
    // Chọn dòng đứng ngay sau đoạn vừa xoá, để bấm ⬅ liên tục là xoá tiếp được.
    renderQueue(next >= 0 ? [next] : []);
    setStatus(`Đã bỏ ${indexes.length} file khỏi hàng đợi.`);
  });

const clearQueue = async () => {
  if (queue.items.length > 0 && (await confirmYes('Xoá toàn bộ hàng đợi?', 'Xoá hết', { danger: true }))) {
    queue.clear();
    renderQueue();
  }
};

/** Bấm tiêu đề cột hàng đợi: sắp xếp thật (đổi thứ tự in), giữ nguyên các dòng đang chọn. */
const sortDirectionText = (column, desc) => {
  if (column === 'modified') {
    return desc ? '(mới nhất trước)' : '(cũ nhất trước)';
  }

  return desc ? 'Z→A' : 'A→Z';
};

const sortQueue = async column => {
  if (column === 'modified') {
    await waitForDates(queue.items.map(item => item.entry));
  }
  const selected = new Set(queueSelection.indexes().map(index => queue.items[index]));
  const { desc } = queue.sortBy(column);
  const rows = queue.items.flatMap((item, index) => (selected.has(item) ? [index] : []));
  renderQueue(rows);
  setStatus(`Đã sắp xếp hàng đợi theo ${COLUMN_TITLES[column].toLowerCase()} ${sortDirectionText(column, desc)}.`);
};

const onQueueClick = event => {
  if (!event.target.matches('input[type="checkbox"]')) {
    return;
  }
  const index = event.target.closest('tr').sectionRowIndex;
  const selected = queueSelection.indexes();
  // Ô tick của dòng trong nhóm đang chọn: đổi cả nhóm; dòng ngoài nhóm: chỉ dòng đó.
  toggleChecked(selected.includes(index) ? selected : [index]);
};

const onQueueKey = event => {
  const actions = {
    ' ': () => withSelectedRows(toggleChecked),
    Delete: removeSelected,
    '+': () => changeCopies(1),
    '=': () => changeCopies(1),
    '-': () => changeCopies(-1),
  };
  const action = actions[event.key];
  if (action && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    action();
  }
};

// ---------- xem & in ----------

const setBusy = (busy, message) => {
  state.busy = busy;
  for (const id of ['print', 'review', 'print-next']) {
    $(id).disabled = busy;
  }
  document.body.classList.toggle('busy', busy);
  if (message) {
    setStatus(message);
  }
};

const ensureChecked = async () => {
  if (queue.items.length === 0) {
    await info('Hàng đợi đang trống.');

    return false;
  }
  if (queue.checkedItems().length === 0) {
    await info('Chưa tick file nào. Bấm vào ô ở cột "In" để chọn file cần in.');

    return false;
  }

  return true;
};

const jobTitle = (count, part) => {
  const now = new Date();
  const pad = number => String(number).padStart(2, '0');
  const date = `${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()} ${pad(now.getHours())}-${pad(now.getMinutes())}`;

  return `QuickPrint ${date} (${count} file)${part}`;
};

const reviewJob = async () => {
  if (state.busy || !(await ensureChecked())) {
    return;
  }
  const items = queue.checkedItems();
  if (items.length > BIG_BATCH && !(await confirmYes(`Gộp ${items.length} file để xem có thể chậm trên máy yếu. Tiếp tục?`))) {
    return;
  }
  const tab = openPendingTab('Đang gộp file để xem lại…');
  setBusy(true, 'Đang gộp file để xem lại…');
  try {
    const bytes = await buildJob(items, {
      convertImage: convertToPng,
      rasterizePdf,
      rasterizeWord,
      duplex: state.duplex,
      title: jobTitle(items.length, ''),
    });
    showInTab(tab, pdfBlob(bytes));
    setBusy(false, 'Đã mở bản in gộp ở thẻ mới.');
  } catch (error) {
    tab?.close();
    setBusy(false, 'Có lỗi, chưa gộp được.');
    await info(errorText(error));
  }
};

const hidePrintBar = () => {
  $('print-bar').hidden = true;
};

const showPrintBar = () => {
  const run = state.printRun;
  const total = run.chunks.length;
  const part = total > 1 ? ` phần ${run.opened}/${total}` : '';
  $('print-bar-text').textContent = `Đã mở hộp thoại in${part}. Sau khi in xong:`;
  const next = $('print-next');
  next.hidden = run.opened >= total;
  setLabel('print-next', `In phần tiếp theo (${run.opened + 1}/${total})`);
  const pending = run.chunks.slice(run.forgotten, run.opened).flat();
  const forget = $('forget-printed');
  forget.hidden = pending.length === 0;
  forget.textContent = `Xoá ${pending.length} file đã in khỏi hàng đợi`;
  $('print-bar').hidden = false;
};

const printChunk = async index => {
  const run = state.printRun;
  const total = run.chunks.length;
  const part = total > 1 ? ` phần ${index + 1}/${total}` : '';
  setBusy(true, `Đang gộp file${part}…`);
  let bytes;
  try {
    bytes = await buildJob(run.chunks[index], {
      convertImage: convertToPng,
      rasterizePdf,
      rasterizeWord,
      duplex: state.duplex,
      title: jobTitle(run.items, total > 1 ? ` phần ${index + 1}-${total}` : ''),
    });
  } catch (error) {
    setBusy(false, index === 0 ? 'Có lỗi, chưa in gì.' : `Có lỗi ở${part}, phần này chưa được in.`);
    await info(errorText(error));
    if (run.opened > 0) {
      showPrintBar();
    }

    return;
  }
  setBusy(false, `Đã mở hộp thoại in${part}.`);
  run.opened = index + 1;
  showPrintBar();
  try {
    await printPdf(bytes);
  } catch (error) {
    await info(`Không mở được hộp thoại in:\n${error.message}`);
  }
};

const PRINT_CHECK_KEY = 'quickprint.skipPrintCheck';

/**
 * Hỏi trước khi in, kèm nhắc chọn khổ A4 và tỉ lệ "Vừa với trang": trang web không tự chỉnh được hộp thoại in,
 * mà máy in để khổ Letter, tỉ lệ Mặc định thì trình duyệt in nguyên cỡ và cắt mất ~18 mm cuối mỗi trang A4.
 */
const askPrint = (title, note) =>
  new Promise(resolve => {
    const dialog = $('print-check');
    $('print-check-title').textContent = title;
    $('print-check-steps').hidden = localStorage.getItem(PRINT_CHECK_KEY) === '1';
    $('print-check-skip').checked = false;
    $('print-check-note').textContent = note;
    $('print-check-note').hidden = note === '';
    dialog.returnValue = '';
    dialog.addEventListener(
      'close',
      () => {
        const go = dialog.returnValue === 'print';
        if (go && $('print-check-skip').checked) {
          localStorage.setItem(PRINT_CHECK_KEY, '1');
        }
        resolve(go);
      },
      { once: true },
    );
    dialog.showModal();
    $('print-check-go').focus();
  });

const printAll = async () => {
  if (state.busy || !(await ensureChecked())) {
    return;
  }
  const items = queue.checkedItems();
  const { copies } = queue.summary();
  const chunks = splitIntoChunks(items);
  const note =
    chunks.length > 1
      ? `Có hơn ${PRINT_CHUNK} file nên sẽ in thành ${chunks.length} lần, mỗi lần tối đa ${PRINT_CHUNK} file.`
      : '';
  if (!(await askPrint(`In ${items.length} file (${copies} bản)?`, note))) {
    return;
  }
  hidePrintBar();
  state.printRun = { chunks, items: items.length, opened: 0, forgotten: 0 };
  await printChunk(0);
};

const forgetPrinted = () => {
  const run = state.printRun;
  const printed = run.chunks.slice(run.forgotten, run.opened).flat();
  queue.removeItems(printed);
  run.forgotten = run.opened;
  renderQueue();
  setStatus(`Đã xoá ${printed.length} file đã in khỏi hàng đợi.`);
  if (run.opened >= run.chunks.length) {
    hidePrintBar();
  } else {
    showPrintBar();
  }
};

const openCurrentFile = async () => {
  const entry = preview.entry;
  if (!entry) {
    return;
  }
  const tab = openPendingTab('Đang mở file…');
  try {
    const file = await entry.handle.getFile();
    showInTab(tab, file);
  } catch (error) {
    tab?.close();
    await info(`Không mở được file:\n${error.message}`);
  }
};

// ---------- kiểu xem ----------

const setView = view => {
  state.view = view;
  localStorage.setItem(VIEW_KEY, view);
  refreshResults();
};

const EXACT_KEY = 'quickprint.exact';

/** Gợi ý trong ô tìm; ở kiểu Thư mục khi đã vào một thư mục thì nói rõ chỉ tìm trong thư mục đó. */
const renderPlaceholder = () => {
  const inFolder = viewMode() === 'browse' && state.cwd !== '';
  if (inFolder) {
    const name = state.cwd.slice(state.cwd.lastIndexOf('/') + 1);
    $('search').placeholder = state.exact ? `Tìm chính xác trong "${name}"` : `Tìm trong thư mục "${name}"`;

    return;
  }
  $('search').placeholder = state.exact ? 'Tìm chính xác: đúng dấu, đúng cụm từ' : 'Tìm theo tên file, không cần dấu';
};

const renderSearchTools = () => {
  $('exact').setAttribute('aria-pressed', String(state.exact));
  renderPlaceholder();
  $('kind-filter').value = state.kindFilter;
  $('kind-filter').classList.toggle('active', state.kindFilter !== 'all');
  $('scope').value = state.scope;
  $('scope').classList.toggle('active', state.scope !== 'all');
  $('date-filter').value = String(state.dateFilter);
  $('date-filter').classList.toggle('active', state.dateFilter > 0);
};

const bindSearchTools = () => {
  $('exact').addEventListener('click', () => {
    state.exact = !state.exact;
    localStorage.setItem(EXACT_KEY, state.exact ? '1' : '0');
    renderSearchTools();
    refreshResults();
  });
  $('kind-filter').addEventListener('change', event => {
    state.kindFilter = event.target.value;
    renderSearchTools();
    refreshResults();
  });
  $('scope').addEventListener('change', event => {
    state.scope = event.target.value;
    localStorage.setItem('quickprint.scope', state.scope);
    renderSearchTools();
    refreshResults();
  });
  $('date-filter').addEventListener('change', async event => {
    const days = Number(event.target.value);
    if (days > 0) {
      await waitForDates(state.entries);
    }
    state.dateFilter = days;
    renderSearchTools();
    refreshResults();
  });
};

const bindViews = () => {
  $('view-mode').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (button) {
      setView(button.dataset.view);
    }
  });
  $('crumb-list').addEventListener('click', event => {
    const crumb = event.target.closest('.crumb');
    if (crumb && crumb.dataset.path !== state.cwd) {
      enterDir(crumb.dataset.path);
    }
  });
  bind('folder-up', leaveDir);
  // Kiểu Cây: bấm một lần vào dòng thư mục là mở/gập (Ctrl/Shift+bấm thì chỉ chọn, để chọn nhiều thư mục).
  // Kiểu Thư mục thì như Explorer: bấm một lần chỉ chọn, bấm đúp mới vào.
  $('results').addEventListener('click', event => {
    const more = event.target.closest('tr.more-row');
    if (more && event.detail === 1 && !event.ctrlKey && !event.shiftKey) {
      showMore(more.sectionRowIndex);

      return;
    }
    const row = event.target.closest('tr.dir-row');
    if (!row || viewMode() !== 'tree' || event.detail !== 1 || event.ctrlKey || event.shiftKey) {
      return;
    }
    state.dirClickAt = performance.now();
    toggleDir(row.sectionRowIndex);
  });
  $('results-table').addEventListener('keydown', event => {
    const view = viewMode();
    // Kiểu Thư mục: Backspace hoặc Alt+↑ để ra thư mục cha.
    if (view === 'browse' && (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowUp'))) {
      event.preventDefault();
      event.stopPropagation();
      leaveDir();

      return;
    }
    // Kiểu Cây: → mở, ← gập (như cây thư mục của Windows).
    if (view !== 'tree' || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) {
      return;
    }
    const { cursor } = results;
    if (state.shown[cursor]?.type === 'dir') {
      event.preventDefault();
      toggleDir(cursor, event.key === 'ArrowRight');
    }
  }, true);
};

// ---------- khởi động ----------

const bind = (id, handler) => $(id).addEventListener('click', handler);

const bindEvents = () => {
  bindViews();
  bindSearchTools();
  $('duplex').addEventListener('change', event => setDuplex(event.target.checked));
  bind('choose-folder', chooseFolder);
  bind('rescan', rescan);
  bind('close-folder', closeFolder);
  bind('add-all', addAll);
  bind('add-selected', addSelected);
  bind('remove-selected', removeSelected);
  bind('toggle-all', toggleAll);
  bind('hide-preview', () => setPreviewHidden(true));
  bind('install-app', installApp);
  bind('install-bar-go', installApp);
  bind('install-bar-later', hideInstallBar);
  bind('show-preview', () => setPreviewHidden(false));
  // Ô tick ở tiêu đề nằm trong bảng: không để phím Space/mũi tên của nó lọt lên bảng (bảng dùng Space để tick dòng).
  $('toggle-all').addEventListener('keydown', event => event.stopPropagation());
  bind('move-up', () => moveSelected(-1));
  bind('move-down', () => moveSelected(1));
  bind('copies-up', () => changeCopies(1));
  bind('copies-down', () => changeCopies(-1));
  bind('remove', removeSelected);
  bind('clear', clearQueue);
  bind('page-prev', () => preview.turn(-1));
  bind('page-next', () => preview.turn(1));
  bind('open-file', openCurrentFile);
  bind('review', reviewJob);
  bind('print', printAll);
  bind('print-next', () => printChunk(state.printRun.opened));
  bind('forget-printed', forgetPrinted);
  bind('close-print-bar', hidePrintBar);
  for (const button of document.querySelectorAll('[data-sort]')) {
    button.addEventListener('click', () => sortResults(button.dataset.sort));
  }
  for (const button of document.querySelectorAll('[data-queue-sort]')) {
    button.addEventListener('click', () => sortQueue(button.dataset.queueSort));
  }

  $('search').addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(refreshResults, SEARCH_DELAY_MS);
  });
  $('search').addEventListener('keydown', onSearchKey);
  $('queue').addEventListener('click', onQueueClick);
  $('queue-table').addEventListener('keydown', onQueueKey);

  document.addEventListener('keydown', event => {
    if ($('ask').open) {
      return;
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'p') {
      // Chặn lệnh in cả trang web của trình duyệt: Ctrl+P trong app nghĩa là in các file đã tick.
      event.preventDefault();
      printAll();
    } else if (event.ctrlKey && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      focusSearch();
    } else if (event.key === 'Escape') {
      $('search').value = '';
      refreshResults();
      $('search').focus();
    }
  });
  // Hàng đợi chỉ nằm trong trang: lỡ đóng thẻ hay tải lại là mất, nên hỏi lại trước khi rời trang.
  window.addEventListener('beforeunload', event => {
    if (queue.items.length > 0) {
      event.preventDefault();
    }
  });
};

const restoreFolder = async () => {
  const saved = await loadSavedFolder();
  if (!saved) {
    setStatus('Bấm vào ô "Chọn thư mục tài liệu" ở trên cùng để bắt đầu.');

    return;
  }
  if ((await folderPermission(saved)) === 'granted') {
    await startScan(saved, true);

    return;
  }
  // Trình duyệt chỉ cấp lại quyền đọc thư mục khi người dùng bấm, nên hiện nút thay vì tự quét.
  state.folder = saved;
  showFolder(saved);
  state.folderNote = 'Bấm nút "Mở lại thư mục" ở trên để trình duyệt cho đọc thư mục đã chọn lần trước.';
  refreshResults();
  const reopen = $('reopen-folder');
  setLabel('reopen-folder', `Mở lại thư mục "${saved.name}"`);
  reopen.hidden = false;
  // Gán onclick (không addEventListener): bấm "Chặn" rồi bấm lại nút vẫn hỏi lại được, không bị gắn trùng.
  reopen.onclick = () => reopenSaved(saved);
  setStatus('Bấm "Mở lại thư mục" để trình duyệt cho phép đọc thư mục đã chọn lần trước.');
  await reopenSaved(saved);
};

/** Hỏi bằng hộp của app trước, rồi mới để trình duyệt hiện hộp xin quyền của nó. */
const reopenSaved = async saved => {
  const choice = await ask(`Mở lại thư mục "${saved.name}" đã dùng lần trước?\n\n${PERMISSION_HINT}`, [
    { label: 'Mở lại', value: 'open', primary: true },
    { label: 'Chọn thư mục khác', value: 'other' },
    { label: 'Để sau', value: 'later', cancel: true },
  ]);
  if (choice === 'other') {
    await chooseFolder();

    return;
  }
  if (choice !== 'open') {
    return;
  }
  if (await requestFolderPermission(saved)) {
    await startScan(saved); // startScan → showFolder ẩn nút "Mở lại thư mục"
  } else {
    setStatus('Trình duyệt chưa được phép đọc thư mục. Bấm lại nút "Mở lại thư mục" và chọn Cho phép.');
  }
};

const main = async () => {
  if (!isFolderAccessSupported()) {
    $('unsupported').hidden = false;

    return;
  }
  bindEvents();
  initSlipDialog({ getEntries: () => state.entries, addEntries: addMany, setStatus });
  setupInstall();
  setPreviewHidden(initialPreviewHidden());
  // Mặc định in 2 mặt (khách hàng in 2 mặt là chính); ai đã bỏ tick thì giữ theo lựa chọn đó.
  setDuplex(localStorage.getItem(DUPLEX_KEY) !== '0');
  renderSearchTools();
  updateResultHeadings();
  refreshResults();
  renderQueue();
  focusSearch();
  await restoreFolder();
};

main();
