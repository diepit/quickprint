// Cấu hình pdf.js dùng chung cho khung xem trước và cho việc vẽ lại PDF bị khoá khi in.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';

const vendor = path => new URL(`../vendor/pdfjs/${path}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.mjs');

export const openPdf = data =>
  pdfjs.getDocument({
    data,
    cMapUrl: vendor('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: vendor('standard_fonts/'),
    wasmUrl: vendor('wasm/'),
    iccUrl: vendor('iccs/'),
  }).promise;

export const isPasswordError = error => error?.name === 'PasswordException';

/** Giải phóng bộ nhớ của tài liệu (pdf.js 6 không còn doc.destroy(), phải huỷ qua loadingTask). */
export const closePdf = doc => doc?.loadingTask?.destroy();
