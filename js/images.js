// Đọc ảnh cho khung xem trước và bản in. Chỉ chạy trên trình duyệt (cần canvas); TIFF giải mã bằng UTIF
// (nạp sẵn bằng thẻ <script> trong index.html) vì trình duyệt không tự hiển thị được TIFF.

const isTiff = ext => ext === '.tif' || ext === '.tiff';

const decodeTiff = buffer => {
  const { UTIF } = globalThis;
  const [first] = UTIF.decode(buffer);
  if (!first) {
    throw new Error('ảnh TIFF không có trang nào');
  }
  UTIF.decodeImage(buffer, first);
  const rgba = new Uint8ClampedArray(UTIF.toRGBA8(first));

  return new ImageData(rgba, first.width, first.height);
};

/** Ảnh dưới dạng thứ vẽ được lên canvas, đã xoay đúng chiều theo EXIF (ảnh chụp bằng điện thoại). */
export const loadImage = async (blob, ext) => {
  if (isTiff(ext)) {
    return createImageBitmap(decodeTiff(await blob.arrayBuffer()));
  }

  return createImageBitmap(blob, { imageOrientation: 'from-image' });
};

/** Chuyển ảnh sang PNG để nhúng vào PDF (pdf-lib chỉ nhận JPG/PNG). */
export const convertToPng = async (bytes, ext) => {
  const bitmap = await loadImage(new Blob([bytes]), ext);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await canvas.convertToBlob({ type: 'image/png' });

  return new Uint8Array(await png.arrayBuffer());
};
