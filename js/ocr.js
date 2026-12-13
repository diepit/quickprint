// Đọc chữ trong ảnh (phiếu xuất kho) bằng Tesseract chạy ngay trong trình duyệt: ảnh không rời máy.
// Bộ đọc (~7 MB gồm lõi và dữ liệu chữ) chỉ tải khi mở hộp thoại "Tìm theo phiếu", trình duyệt giữ lại cho các lần sau.
// Mở hộp thoại thì nạp sẵn để chọn ảnh xong là đọc ngay; đóng hộp thoại thì tắt, máy yếu khỏi giữ ~100 MB bộ nhớ.

const vendor = path => new URL(`../vendor/tesseract/${path}`, import.meta.url).href;

// Các bước Tesseract báo khi khởi động, đổi sang lời dễ hiểu; tỉ lệ % chỉ có ở bước tải dữ liệu.
const LOAD_STEPS = {
  'loading tesseract core': 'Đang tải bộ đọc chữ (lần đầu khoảng 7 MB)…',
  'initializing tesseract': 'Đang khởi động bộ đọc chữ…',
  'loading language traineddata': 'Đang tải dữ liệu chữ…',
  'initializing api': 'Đang khởi động bộ đọc chữ…',
};

let pending = null;
/** Nơi nhận tiến độ hiện tại: lúc nạp là hàm của prepareReader, lúc đọc ảnh là hàm của readImageText. */
let report = () => {};

/**
 * Nạp bộ đọc chữ (chỉ một lần cho tới khi releaseReader). `onProgress(text, ratio)` báo các bước tải.
 * Nạp hỏng (mạng chập chờn) thì quên đi, lần sau thử lại.
 */
export const prepareReader = (onProgress = () => {}) => {
  report = onProgress;
  pending ??= (async () => {
    report('Đang tải bộ đọc chữ (lần đầu khoảng 7 MB)…', 0);
    const { default: Tesseract } = await import('../vendor/tesseract/tesseract.esm.min.js');
    const worker = await Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
      workerPath: vendor('worker.min.js'),
      corePath: vendor('core/'),
      langPath: vendor('lang/'),
      gzip: true,
      logger: message => {
        if (message.status === 'recognizing text') {
          report('Đang đọc chữ trong ảnh…', message.progress);
        } else if (LOAD_STEPS[message.status]) {
          report(LOAD_STEPS[message.status], message.progress);
        }
      },
    });
    // Chia khối theo dòng và giữ nguyên khoảng cách giữa các cột: parseSlip dựa vào đó để tách cột mã lô.
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });

    return worker;
  })().catch(error => {
    pending = null;
    throw error;
  });

  return pending;
};

/** Đọc chữ trong `image` (File/Blob ảnh); bộ đọc chưa nạp thì nạp trước. */
export const readImageText = async (image, onProgress = () => {}) => {
  const worker = await prepareReader(onProgress);
  report = onProgress;
  const { data } = await worker.recognize(image);

  return data.text;
};

/** Tắt bộ đọc chữ, giải phóng bộ nhớ (lần mở sau nạp lại từ bộ nhớ đệm trình duyệt, nhanh hơn lần đầu). */
export const releaseReader = async () => {
  const current = pending;
  pending = null;
  report = () => {};
  const worker = await current?.catch(() => null);
  await worker?.terminate();
};
