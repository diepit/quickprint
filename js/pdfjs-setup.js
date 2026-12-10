// Cấu hình pdf.js dùng chung cho khung xem trước và cho việc vẽ lại PDF bị khoá khi in.
// pdf.js (~470 KB, chưa kể bộ xử lý nền) chỉ được nạp khi mở PDF đầu tiên.
import { once } from './lazy.js';

const vendor = path => new URL(`../vendor/pdfjs/${path}`, import.meta.url).href;

const loadPdfjs = once(async () => {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.mjs');

  return pdfjs;
});

export const openPdf = async data => {
  const pdfjs = await loadPdfjs();

  return pdfjs.getDocument({
    data,
    cMapUrl: vendor('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: vendor('standard_fonts/'),
    wasmUrl: vendor('wasm/'),
    iccUrl: vendor('iccs/'),
  }).promise;
};

export const isPasswordError = error => error?.name === 'PasswordException';

/** Giải phóng bộ nhớ của tài liệu (pdf.js 6 không còn doc.destroy(), phải huỷ qua loadingTask). */
export const closePdf = doc => doc?.loadingTask?.destroy();
