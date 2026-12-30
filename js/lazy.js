// Nạp thư viện nặng (pdf.js, pdf-lib, UTIF) chỉ khi cần, để trang mở nhanh trên máy yếu: phần lớn thời gian
// người dùng chỉ chọn thư mục và tìm file, chưa cần xem trước hay in.

/**
 * Bọc `load` để chỉ chạy một lần, các lần gọi sau dùng lại kết quả.
 * Nạp hỏng (mạng chập chờn) thì quên đi, lần gọi sau thử lại thay vì nhớ mãi lỗi cũ.
 */
export const once = load => {
  let pending = null;

  return () => {
    pending ??= load().catch(error => {
      pending = null;
      throw error;
    });

    return pending;
  };
};

/** Nạp script kiểu cũ (gắn biến toàn cục, không phải ES module). */
export const loadScript = url =>
  new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      reject(new Error(`không tải được ${url.split('/').pop()}, kiểm tra kết nối mạng rồi thử lại`));
    };
    document.head.append(script);
  });

/** Tải một file chữ (mã nguồn thư viện chạy trong khung riêng). */
export const fetchText = async url => {
  const failed = `không tải được ${url.split('/').pop()}, kiểm tra kết nối mạng rồi thử lại`;
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) {
    throw new Error(failed);
  }

  return response.text();
};
