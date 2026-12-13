// Hộp thoại "Tìm theo phiếu xuất kho": chọn/dán ảnh phiếu → đọc chữ → bảng các dòng (sửa được mã số, mã lô)
// kèm file tìm thấy cho từng dòng → thêm cả bảng vào hàng đợi theo đúng thứ tự trên phiếu.
import { prepareReader, readImageText, releaseReader } from './ocr.js';
import { matchRow, parseSlip, rowKey } from './slip.js';

const $ = id => document.getElementById(id);

const LEVEL_NOTES = {
  near: { text: 'Gần đúng: mã lô trong tên file khác 1–2 ký tự, kiểm tra lại', tone: 'warn' },
  lotOnly: { text: 'Chỉ khớp mã lô, tên file không có 3 số cuối mã số', tone: 'warn' },
  none: { text: 'Không tìm thấy file. Sửa mã số / mã lô cho đúng phiếu, hoặc bấm × nếu không cần', tone: 'bad' },
};

/**
 * `getEntries()`: các file của thư mục đang mở. `addEntries(entries)`: thêm vào hàng đợi (hỏi trùng, giới hạn…).
 * `setStatus(text)`: dòng trạng thái dưới chân app.
 */
export const initSlipDialog = ({ getEntries, addEntries, setStatus }) => {
  const dialog = $('slip');
  const body = $('slip-rows');
  /** Các dòng phiếu: { id, stt, name, code, lot, result, unchecked: Set<key file bỏ tick> }. Giữ lại khi đóng hộp thoại. */
  let rows = [];
  let nextId = 1;
  let reading = false;
  /** Bộ đọc chữ đã nạp xong chưa / nạp hỏng (mạng): nút chọn ảnh chỉ bật khi đã sẵn sàng. */
  let ready = false;
  let loadFailed = false;

  const search = row => {
    row.result = matchRow(row, getEntries());
  };

  /** Dòng đầu tiên có cùng mã số + mã lô với `row` (dòng trùng không hiện lại file, tránh in hai lần). */
  const firstSame = row => {
    const key = rowKey(row);

    return rows.find(other => other !== row && rowKey(other) === key && rows.indexOf(other) < rows.indexOf(row));
  };

  const chosenFiles = () => {
    const seen = new Set();
    const files = [];
    for (const row of rows) {
      if (firstSame(row)) {
        continue;
      }
      for (const entry of row.result?.files ?? []) {
        if (!row.unchecked.has(entry.key) && !seen.has(entry.key)) {
          seen.add(entry.key);
          files.push(entry);
        }
      }
    }

    return files;
  };

  const renderSummary = () => {
    const total = rows.length;
    const missing = rows.filter(row => !firstSame(row) && row.result?.level === 'none').length;
    const review = rows.filter(row => !firstSame(row) && ['near', 'lotOnly'].includes(row.result?.level)).length;
    const files = chosenFiles().length;
    const parts = [`${total} dòng`];
    if (missing > 0) {
      parts.push(`${missing} dòng không tìm thấy file`);
    }
    if (review > 0) {
      parts.push(`${review} dòng khớp gần đúng cần xem lại`);
    }
    $('slip-summary').textContent = total > 0 ? parts.join(' · ') : '';
    $('slip-summary').classList.toggle('bad', missing > 0);
    $('slip-queue').disabled = files === 0;
    $('slip-queue').textContent = files > 0 ? `Thêm ${files} file vào hàng đợi` : 'Thêm vào hàng đợi';
    $('slip-table').hidden = total === 0;
    $('slip-add-row').hidden = total === 0;
    $('slip-clear').hidden = total === 0;
  };

  const fileList = row => {
    const same = firstSame(row);
    const cell = document.createElement('div');
    cell.className = 'slip-files';
    if (same) {
      cell.textContent = `Trùng dòng ${same.stt}, dùng chung file ở dòng đó`;
      cell.classList.add('muted');

      return cell;
    }
    const { files, level } = row.result ?? { files: [], level: 'none' };
    for (const entry of files) {
      const label = document.createElement('label');
      label.className = 'slip-file';
      label.title = entry.dir ? `${entry.dir}/${entry.fileName}` : entry.fileName;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !row.unchecked.has(entry.key);
      box.addEventListener('change', () => {
        if (box.checked) {
          row.unchecked.delete(entry.key);
        } else {
          row.unchecked.add(entry.key);
        }
        renderSummary();
      });
      const name = document.createElement('span');
      name.textContent = entry.fileName;
      label.append(box, name);
      if (entry.dir) {
        const dir = document.createElement('span');
        dir.className = 'slip-dir';
        dir.textContent = entry.dir;
        label.append(dir);
      }
      cell.append(label);
    }
    const note = LEVEL_NOTES[level];
    if (note) {
      const text = document.createElement('p');
      text.className = `slip-note ${note.tone}`;
      text.textContent = note.text;
      cell.append(text);
    }

    return cell;
  };

  const codeInput = (row, field, label) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = row[field];
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.className = `slip-${field}`;
    input.setAttribute('aria-label', `${label} dòng ${row.stt}`);
    let timer = 0;
    input.addEventListener('input', () => {
      row[field] = input.value.trim();
      clearTimeout(timer);
      // Tìm lại sau khi ngừng gõ một chút: mỗi lần tìm duyệt hết file trong thư mục.
      timer = setTimeout(() => {
        row.unchecked.clear();
        search(row);
        // Sửa một dòng có thể làm dòng khác thành trùng / hết trùng: vẽ lại cột file của mọi dòng, giữ nguyên ô đang gõ.
        for (const element of body.children) {
          const other = rows.find(item => item.id === Number(element.dataset.id));
          element.classList.toggle('missing', !firstSame(other) && other.result?.level === 'none');
          element.querySelector('.slip-files').replaceWith(fileList(other));
        }
        renderSummary();
      }, 250);
    });

    return input;
  };

  const rowElement = row => {
    const tr = document.createElement('tr');
    tr.dataset.id = String(row.id);
    tr.classList.toggle('missing', !firstSame(row) && row.result?.level === 'none');
    const cells = [document.createElement('td'), document.createElement('td'), document.createElement('td')];
    cells[0].className = 'slip-stt';
    cells[0].textContent = String(row.stt);
    cells[1].className = 'slip-name';
    cells[1].textContent = row.name;
    cells[1].title = 'Tên đọc được từ ảnh (có thể sai chính tả, chỉ để đối chiếu)';
    cells[2].append(codeInput(row, 'code', 'Mã số'));
    const lot = document.createElement('td');
    lot.append(codeInput(row, 'lot', 'Mã lô'));
    const files = document.createElement('td');
    files.append(fileList(row));
    const remove = document.createElement('td');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost icon-only';
    button.title = 'Bỏ dòng này';
    button.setAttribute('aria-label', `Bỏ dòng ${row.stt}`);
    button.innerHTML = '<svg class="i" aria-hidden="true"><use href="vendor/phosphor/sprite.svg#x" /></svg>';
    button.addEventListener('click', () => {
      rows = rows.filter(item => item !== row);
      render();
    });
    remove.append(button);
    tr.append(...cells, lot, files, remove);

    return tr;
  };

  const render = () => {
    body.replaceChildren(...rows.map(rowElement));
    renderSummary();
  };

  /** `ratio` (0–1) thì thanh tiến độ chạy theo %, không có thì thanh chạy qua lại (chưa biết còn bao lâu). */
  const setProgress = (text, ratio, { busy = true } = {}) => {
    const progress = $('slip-progress');
    const bar = $('slip-bar');
    $('slip-status').hidden = !text;
    progress.textContent = ratio > 0 ? `${text} ${Math.round(ratio * 100)}%` : text;
    bar.hidden = !busy;
    if (ratio > 0) {
      bar.value = ratio;
    } else {
      bar.removeAttribute('value');
    }
  };

  const showMessage = text => setProgress(text, 0, { busy: false });

  const updateChoose = () => {
    const button = $('slip-choose');
    button.disabled = reading || (!ready && !loadFailed);
    button.lastChild.textContent = loadFailed ? ' Tải lại bộ đọc chữ' : ' Chọn ảnh phiếu…';
  };

  /** Nạp bộ đọc chữ ngay khi mở hộp thoại; xong mới cho chọn ảnh. */
  const loadReader = async () => {
    ready = false;
    loadFailed = false;
    updateChoose();
    try {
      await prepareReader(setProgress);
      if (!dialog.open) {
        return;
      }
      ready = true;
      if (!reading) {
        showMessage('');
      }
    } catch (error) {
      if (!dialog.open) {
        return;
      }
      loadFailed = true;
      showMessage(
        `Không tải được bộ đọc chữ (${error.message ?? error}). Kiểm tra kết nối mạng rồi bấm "Tải lại bộ đọc chữ".`,
      );
    } finally {
      updateChoose();
    }
  };

  /** Đọc lần lượt các ảnh (phiếu nhiều trang), nối các dòng vào bảng hiện có. */
  const readImages = async images => {
    const list = [...images].filter(file => file.type.startsWith('image/'));
    if (list.length === 0 || reading) {
      if (list.length === 0) {
        showMessage('Chỉ đọc được file ảnh (JPG, PNG…). Chụp hoặc scan phiếu thành ảnh rồi chọn lại.');
      }

      return;
    }
    reading = true;
    updateChoose();
    let added = 0;
    try {
      for (const [index, image] of list.entries()) {
        const page = list.length > 1 ? ` (ảnh ${index + 1}/${list.length})` : '';
        const text = await readImageText(image, (message, ratio) => setProgress(message + page, ratio));
        const offset = rows.at(-1)?.stt ?? 0;
        for (const parsed of parseSlip(text)) {
          // Trang sau đánh STT tiếp trang trước; ảnh đọc sai STT nhỏ hơn thì nối tiếp cho khỏi lẫn.
          const stt = parsed.stt > offset ? parsed.stt : offset + parsed.stt;
          const row = { ...parsed, stt, id: nextId++, unchecked: new Set() };
          search(row);
          rows.push(row);
          added += 1;
        }
      }
      showMessage(
        added > 0
          ? ''
          : 'Không đọc được dòng nào có mã số và mã lô. Chụp lại thẳng, rõ, đủ sáng (cả bảng nằm trong ảnh) rồi thử lại.',
      );
    } catch (error) {
      if (dialog.open) {
        showMessage(`Không đọc được ảnh: ${error.message ?? error}`);
      }
    } finally {
      reading = false;
      ready = ready && dialog.open;
      updateChoose();
      render();
    }
  };

  $('slip-open').addEventListener('click', () => {
    if (getEntries().length === 0) {
      setStatus('Chọn thư mục chứa file trước, rồi mới tìm theo phiếu.');

      return;
    }
    // Thư mục có thể đã đổi hoặc quét lại từ lần trước: tìm lại cho mọi dòng.
    rows.forEach(search);
    render();
    dialog.showModal();
    loadReader();
  });
  // Đóng hộp thoại (nút ×, Esc, hay sau khi thêm vào hàng đợi) thì tắt bộ đọc chữ cho nhẹ máy.
  dialog.addEventListener('close', () => {
    ready = false;
    releaseReader();
  });
  $('slip-choose').addEventListener('click', () => {
    if (loadFailed) {
      loadReader();
    } else {
      $('slip-file').click();
    }
  });
  $('slip-file').addEventListener('change', event => {
    readImages(event.target.files);
    event.target.value = '';
  });
  $('slip-clear').addEventListener('click', () => {
    rows = [];
    if (ready) {
      showMessage('');
    }
    render();
  });
  $('slip-add-row').addEventListener('click', () => {
    // Dòng bị đọc sót (vd thiếu STT 9 giữa 8 và 10) thì chèn đúng chỗ đó: thứ tự bảng là thứ tự vào hàng đợi.
    const gap = rows.findIndex((item, index) => index > 0 && item.stt > rows[index - 1].stt + 1);
    const at = gap === -1 ? rows.length : gap;
    const stt = gap === -1 ? (rows.at(-1)?.stt ?? 0) + 1 : rows[gap - 1].stt + 1;
    const row = { stt, name: '', code: '', lot: '', id: nextId++, unchecked: new Set() };
    search(row);
    rows.splice(at, 0, row);
    render();
    const element = body.children[at];
    element?.scrollIntoView({ block: 'center' });
    element?.querySelector('input')?.focus();
  });
  $('slip-close').addEventListener('click', () => dialog.close());
  $('slip-queue').addEventListener('click', async () => {
    const files = chosenFiles();
    dialog.close();
    await addEntries(files);
  });
  // Kéo thả hoặc dán ảnh (vd chụp màn hình Zalo rồi Ctrl+V) thẳng vào hộp thoại.
  dialog.addEventListener('dragover', event => {
    event.preventDefault();
    dialog.classList.add('dragging');
  });
  dialog.addEventListener('dragleave', () => dialog.classList.remove('dragging'));
  dialog.addEventListener('drop', event => {
    event.preventDefault();
    dialog.classList.remove('dragging');
    readImages(event.dataTransfer.files);
  });
  dialog.addEventListener('paste', event => {
    if (event.clipboardData.files.length > 0) {
      event.preventDefault();
      readImages(event.clipboardData.files);
    }
  });

  render();
};
