// Gộp các file đã tick thành một PDF khổ A4, giống app desktop: số bản thực hiện bằng cách lặp trang,
// nên các bản của cùng một file ra liền nhau, đúng thứ tự trong hàng đợi.
// Không phụ thuộc giao diện: chạy được cả trong Node để test. Các việc cần canvas của trình duyệt được truyền vào:
// `convertImage` (BMP/TIFF/JPG có cờ xoay → PNG), `rasterizePdf` (PDF bị khoá quyền → ảnh từng trang)
// và `rasterizeWord` (file Word → ảnh từng trang).
import { fileType } from './catalog.js';
import { once } from './lazy.js';

// pdf-lib (~520 KB) chỉ được nạp khi in hoặc xem bản in lần đầu.
const loadPdfLib = once(() => import('../vendor/pdf-lib/pdf-lib.esm.min.js'));

// Mỗi lần in tối đa chừng này file: PDF gộp nằm trọn trong bộ nhớ trình duyệt, máy yếu sẽ không chịu nổi
// hàng nghìn file một lúc. Cùng con số với app desktop.
export const PRINT_CHUNK = 100;
const IMAGE_MARGIN = 18; // pt (~6 mm), tránh vùng máy in không in tới được
// Khổ A4 tính bằng pt, đúng như PageSizes.A4 của pdf-lib (chép ra đây để không phải nạp thư viện sớm).
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;

export class JobError extends Error {
  constructor(failures) {
    super(`Không đọc được các file sau:\n${failures.join('\n')}`);
    this.name = 'JobError';
    this.failures = failures;
  }
}

/**
 * In 2 mặt: máy in xếp trang lẻ mặt trước, trang chẵn mặt sau, nên một bản có số trang lẻ sẽ để bản/file kế tiếp
 * in vào mặt sau tờ cuối của nó. Chèn một trang trắng (cùng khổ với trang cuối) để bản kế tiếp sang tờ mới.
 * Mỗi bản bắt đầu ở trang lẻ, nên chỉ cần xét tổng số trang đã có là chẵn hay lẻ.
 */
const padToSheet = out => {
  const count = out.getPageCount();
  if (count % 2 === 0) {
    return;
  }
  const { width, height } = out.getPage(count - 1).getSize();
  out.addPage([width, height]);
};

export const splitIntoChunks = (items, size = PRINT_CHUNK) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }

  return chunks;
};

const describe = error => {
  switch (error.name) {
    case 'NotFoundError':
      return 'file không còn trong thư mục (đã bị xoá hoặc đổi tên)';
    case 'NotReadableError':
      return 'không đọc được file (có thể đang mở trong chương trình khác)';
    default:
      return error.message || String(error);
  }
};

/** Hướng xoay EXIF của ảnh JPG (1 = đúng chiều). Ảnh chụp điện thoại hay lưu nằm ngang kèm cờ xoay. */
export const jpegOrientation = bytes => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) {
    return 1;
  }
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    const length = view.getUint16(offset + 2);
    // APP1 bắt đầu bằng "Exif\0\0" (0x45786966) là khối EXIF.
    if (marker === 0xffe1 && offset + 10 <= view.byteLength && view.getUint32(offset + 4) === 0x45786966) {
      const tiff = offset + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const ifd = tiff + view.getUint32(tiff + 4, little);
      const count = view.getUint16(ifd, little);
      for (let i = 0; i < count; i += 1) {
        const tag = ifd + 2 + i * 12;
        if (view.getUint16(tag, little) === 0x0112) {
          return view.getUint16(tag + 8, little);
        }
      }

      return 1;
    }
    // Hết phần đầu file (bắt đầu dữ liệu ảnh) mà chưa thấy EXIF.
    if (marker === 0xffda || (marker & 0xff00) !== 0xff00) {
      return 1;
    }
    offset += 2 + length;
  }

  return 1;
};

const embedImage = async (out, bytes, ext, convertImage) => {
  if ((ext === '.jpg' || ext === '.jpeg') && jpegOrientation(bytes) === 1) {
    return out.embedJpg(bytes);
  }
  if (ext === '.png') {
    return out.embedPng(bytes);
  }
  if (!convertImage) {
    throw new Error('không đọc được loại ảnh này');
  }

  // BMP, TIFF và JPG có cờ xoay: vẽ lại qua canvas rồi nhúng dạng PNG.
  return out.embedPng(await convertImage(bytes, ext));
};

const appendImage = async (out, bytes, item, convertImage, endCopy) => {
  const image = await embedImage(out, bytes, item.entry.ext, convertImage);
  // Ảnh ngang đặt lên trang A4 ngang để không bị thu nhỏ quá mức.
  const landscape = image.width > image.height;
  const [width, height] = landscape ? [A4_HEIGHT, A4_WIDTH] : [A4_WIDTH, A4_HEIGHT];
  const scale = Math.min((width - 2 * IMAGE_MARGIN) / image.width, (height - 2 * IMAGE_MARGIN) / image.height);
  const drawn = { width: image.width * scale, height: image.height * scale };
  const position = { x: (width - drawn.width) / 2, y: (height - drawn.height) / 2 };
  // Nhúng ảnh một lần, các bản sau dùng lại: bản in nhiều bản không phình theo số bản.
  for (let copy = 0; copy < item.copies; copy += 1) {
    out.addPage([width, height]).drawImage(image, { ...position, ...drawn });
    endCopy(out);
  }
};

/** PDF bị khoá, file Word: in ảnh của từng trang ({ jpg, width, height }), mỗi trang nhúng một lần cho mọi bản. */
const appendRasterized = async (out, pages, item, endCopy) => {
  const images = await Promise.all(pages.map(page => out.embedJpg(page.jpg)));
  for (let copy = 0; copy < item.copies; copy += 1) {
    pages.forEach((page, index) => {
      out.addPage([page.width, page.height]).drawImage(images[index], { x: 0, y: 0, width: page.width, height: page.height });
    });
    endCopy(out);
  }
};

const appendPdf = async (out, bytes, item, rasterizePdf, endCopy) => {
  // ignoreEncryption + isEncrypted thay vì bắt EncryptedPDFError: pdf-lib biên dịch kiểu ES5 nên lỗi nó ném ra
  // chỉ là Error thường, `instanceof` luôn sai.
  const { PDFDocument } = await loadPdfLib();
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (source.isEncrypted) {
    // PDF chỉ khoá quyền (cấm sửa/chép, vẫn mở xem được) rất hay gặp ở biểu mẫu chính thức. pdf-lib không
    // giải mã được nên vẽ lại bằng pdf.js; file cần mật khẩu để mở thì pdf.js báo "file có mật khẩu".
    if (!rasterizePdf) {
      throw new Error('file PDF bị khoá (mật khẩu hoặc giới hạn quyền)');
    }
    await appendRasterized(out, await rasterizePdf(bytes), item, endCopy);

    return;
  }
  if (source.getPageCount() === 0) {
    throw new Error('file không có trang nào');
  }
  // Chép trang từng bản một: chép trang thật (không vẽ lại) để giữ nguyên nội dung ô điền trong biểu mẫu.
  for (let copy = 0; copy < item.copies; copy += 1) {
    const pages = await out.copyPages(source, source.getPageIndices());
    for (const page of pages) {
      out.addPage(page);
    }
    endCopy(out);
  }
};

/**
 * Trả về nội dung PDF đã gộp. File hỏng, có mật khẩu hay đã bị xoá đều được gom lại báo một lần theo tên,
 * thay vì dừng ở file lỗi đầu tiên. `duplex`: in 2 mặt, mỗi file (và mỗi bản của nó) bắt đầu ở tờ mới.
 */
export const buildJob = async (items, { convertImage, rasterizePdf, rasterizeWord, duplex = false, title = 'QuickPrint' } = {}) => {
  const { PDFDocument } = await loadPdfLib();
  const out = await PDFDocument.create();
  out.setTitle(title);
  const endCopy = duplex ? padToSheet : () => {};
  const failures = [];
  for (const item of items) {
    try {
      const file = await item.entry.handle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = fileType(item.entry.ext);
      if (type === 'pdf') {
        await appendPdf(out, bytes, item, rasterizePdf, endCopy);
      } else if (type === 'word') {
        await appendRasterized(out, await rasterizeWord(bytes, item.entry.ext), item, endCopy);
      } else {
        await appendImage(out, bytes, item, convertImage, endCopy);
      }
    } catch (error) {
      failures.push(`${item.entry.fileName}: ${describe(error)}`);
    }
  }
  if (failures.length > 0) {
    throw new JobError(failures);
  }

  return out.save();
};
