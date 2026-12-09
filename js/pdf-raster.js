// Vẽ lại từng trang PDF thành ảnh JPG để in. Chỉ dùng cho PDF bị khoá quyền (cấm sửa/chép nhưng vẫn xem được),
// loại pdf-lib không giải mã được nhưng pdf.js thì được.
import { closePdf, isPasswordError, openPdf } from './pdfjs-setup.js';

// 200 dpi: chữ in ra vẫn nét mà mỗi trang A4 chỉ tốn ~15 MB bộ nhớ khi đang vẽ, máy yếu vẫn chịu được.
const PRINT_DPI = 200;
const JPEG_QUALITY = 0.9;

/** Trả về các trang dạng { jpg, width, height } (width/height tính bằng pt, đúng khổ trang gốc). */
export const rasterizePdf = async bytes => {
  let doc;
  try {
    // pdf.js lấy luôn bộ nhớ của mảng được truyền vào: đưa bản sao để mảng gốc vẫn dùng được.
    doc = await openPdf(bytes.slice());
  } catch (error) {
    throw isPasswordError(error) ? new Error('file có mật khẩu') : error;
  }
  try {
    const pages = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PRINT_DPI / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
      pages.push({ jpg: new Uint8Array(await blob.arrayBuffer()), width: size.width, height: size.height });
      page.cleanup();
    }

    return pages;
  } finally {
    await closePdf(doc);
  }
};
