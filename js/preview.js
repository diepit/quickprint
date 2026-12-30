// Khung xem trước: vẽ một trang PDF, một trang Word hoặc một ảnh vừa khít khung, có chuyển trang.
import { fileType } from './catalog.js';
import { loadImage } from './images.js';
import { closePdf, isPasswordError, openPdf } from './pdfjs-setup.js';
import { openWord } from './word.js';

const PADDING = 8; // px quanh trang, để thấy rõ mép giấy

/** Mở file theo loại: PDFDocumentProxy, tài liệu Word (xem openWord) hoặc ImageBitmap. */
const openSource = async (file, ext) => {
  const type = fileType(ext);
  if (type === 'image') {
    return loadImage(file, ext);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());

  return type === 'pdf' ? openPdf(bytes) : openWord(bytes, ext);
};

/** Tài liệu PDF, Word hoặc ảnh: giải phóng bộ nhớ khi chuyển sang file khác (máy yếu, xem hàng trăm file liền). */
const releaseSource = source => {
  if (source?.numPages) {
    closePdf(source);
  } else {
    source?.close?.();
  }
};

export class Preview {
  entry = null;
  page = 0;
  count = 0;
  #canvas;
  #onState;
  #source = null; // kết quả của openSource cho file đang xem
  #token = 0;
  #resizeTimer = 0;
  #renderTask = null;

  /** `onState({ title, pageLabel, error })` báo cho giao diện cập nhật tiêu đề, số trang, lỗi. */
  constructor(canvas, onState) {
    this.#canvas = canvas;
    this.#onState = onState;
    // Đổi kích thước cửa sổ thì vẽ lại cho nét; gom các lần đổi liên tiếp thành một lần vẽ.
    new ResizeObserver(() => {
      clearTimeout(this.#resizeTimer);
      this.#resizeTimer = setTimeout(() => this.#render(), 150);
    }).observe(canvas.parentElement);
  }

  async show(entry) {
    if (entry === this.entry) {
      return;
    }
    this.#release();
    this.entry = entry;
    this.page = 0;
    this.count = 0;
    const token = ++this.#token;
    this.#onState({ title: entry.fileName, pageLabel: 'Đang mở…', error: null });
    try {
      const file = await entry.handle.getFile();
      const source = await openSource(file, entry.ext);
      // Người dùng đã chọn file khác trong lúc đang mở: bỏ kết quả cũ.
      if (token !== this.#token) {
        releaseSource(source);

        return;
      }
      this.#source = source;
      this.count = source.numPages ?? source.pages?.length ?? 1;
      await this.#render();
    } catch (error) {
      if (token === this.#token) {
        this.#clearCanvas();
        const reason = isPasswordError(error) ? 'file có mật khẩu' : error.message || String(error);
        this.#onState({ title: entry.fileName, pageLabel: '', error: `Không xem được file:\n${reason}` });
      }
    }
  }

  turn(delta) {
    const page = this.page + delta;
    if (this.#source && page >= 0 && page < this.count) {
      this.page = page;
      this.#render();
    }
  }

  clear() {
    this.#token += 1;
    this.#release();
    this.entry = null;
    this.count = 0;
    this.#clearCanvas();
    this.#onState({ title: '', pageLabel: '', error: null });
  }

  #release() {
    this.#renderTask?.cancel();
    releaseSource(this.#source);
    this.#source = null;
  }

  #clearCanvas() {
    this.#canvas.width = 0;
    this.#canvas.height = 0;
  }

  /** Vẽ lại trang hiện tại; lỗi khi vẽ (trang hỏng) hiện trong khung thay vì làm hỏng app. */
  async #render() {
    try {
      await this.#draw();
    } catch (error) {
      this.#clearCanvas();
      this.#onState({ title: this.entry?.fileName ?? '', pageLabel: '', error: `Không xem được trang này:\n${error.message}` });
    }
  }

  async #draw() {
    const source = this.#source;
    if (!source) {
      return;
    }
    const token = this.#token;
    // clientWidth/Height tính theo px bố cục; getBoundingClientRect thì đã nhân zoom CSS nên trang vẽ ra bị to quá khung.
    const box = this.#canvas.parentElement;
    const maxWidth = Math.max(box.clientWidth - 2 * PADDING, 50);
    const maxHeight = Math.max(box.clientHeight - 2 * PADDING, 50);
    // Vẽ theo mật độ điểm ảnh thật của màn hình (125%, 150%...) để chữ không bị mờ.
    const ratio = window.devicePixelRatio || 1;
    const canvas = this.#canvas;
    const context = canvas.getContext('2d');

    if (source.numPages) {
      const page = await source.getPage(this.page + 1);
      if (token !== this.#token) {
        return;
      }
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(maxWidth / base.width, maxHeight / base.height);
      const viewport = page.getViewport({ scale: scale * ratio });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
      canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
      // pdf.js không cho hai lần vẽ cùng lúc trên một canvas (bấm ▶ liên tục, kéo cửa sổ): huỷ lần vẽ dở.
      this.#renderTask?.cancel();
      const task = page.render({ canvas, canvasContext: context, viewport });
      this.#renderTask = task;
      try {
        await task.promise;
      } catch (error) {
        if (error.name === 'RenderingCancelledException') {
          return;
        }
        throw error;
      } finally {
        if (this.#renderTask === task) {
          this.#renderTask = null;
        }
      }
    } else if (source.pages) {
      const page = source.pages[this.page];
      const scale = Math.min(maxWidth / page.width, maxHeight / page.height);
      source.draw(this.page, canvas, scale * ratio);
      canvas.style.width = `${Math.floor(page.width * scale)}px`;
      canvas.style.height = `${Math.floor(page.height * scale)}px`;
    } else {
      const scale = Math.min(maxWidth / source.width, maxHeight / source.height, 1);
      const width = Math.floor(source.width * scale);
      const height = Math.floor(source.height * scale);
      canvas.width = Math.floor(width * ratio);
      canvas.height = Math.floor(height * ratio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    if (token === this.#token) {
      // Bản dựng ra số trang khác bản Word đã lưu: báo để người dùng xem kỹ trước khi in.
      const differs = source.wordPages > 0 && source.wordPages !== this.count;
      this.#onState({
        title: this.entry.fileName,
        pageLabel: `Trang ${this.page + 1}/${this.count}${differs ? ` (Word: ${source.wordPages})` : ''}`,
        error: null,
      });
    }
  }
}
