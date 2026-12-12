// Đưa PDF ra ngoài trang: in qua hộp thoại in của trình duyệt, hoặc mở ở thẻ mới để xem.

const PDF = 'application/pdf';
// Thẻ mới / hộp thoại in vẫn cần dữ liệu một lúc sau khi mở; thu hồi muộn để không làm trang trắng.
const REVOKE_AFTER_MS = 10 * 60 * 1000;

let printFrame = null;
let printUrl = '';

const objectUrl = blob => {
  const url = URL.createObjectURL(blob);
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);

  return url;
};

/**
 * Mở hộp thoại in cho một PDF. Trình duyệt không cho trang web chọn máy in hay biết người dùng đã bấm In
 * hay Huỷ, nên hàm chỉ đảm bảo hộp thoại đã mở.
 */
export const printPdf = bytes =>
  new Promise((resolve, reject) => {
    // Đợt in trước đã qua hộp thoại in (đã gửi cho máy in): bỏ ngay, khỏi giữ hàng trăm MB trong bộ nhớ
    // suốt 10 phút khi in nhiều phần liên tiếp trên máy yếu.
    printFrame?.remove();
    if (printUrl) {
      URL.revokeObjectURL(printUrl);
    }
    const frame = document.createElement('iframe');
    frame.title = 'Bản in';
    // Khung ẩn khỏi mắt nhưng vẫn phải có kích thước: khung display:none thì trình duyệt không in được.
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;';
    frame.addEventListener('load', () => {
      // Đợi trình xem PDF dựng xong trang, gọi print() quá sớm có thể in ra trang trắng.
      setTimeout(() => {
        try {
          frame.contentWindow.focus();
          frame.contentWindow.print();
          resolve();
        } catch (error) {
          reject(error);
        }
      }, 400);
    });
    printUrl = URL.createObjectURL(new Blob([bytes], { type: PDF }));
    frame.src = printUrl;
    document.body.append(frame);
    printFrame = frame;
  });

/**
 * Mở thẻ mới ngay khi người dùng bấm nút. Phải mở trước khi gộp file xong: trình duyệt chặn cửa sổ mở ra
 * vài giây sau cú bấm (coi là quảng cáo bật lên).
 */
export const openPendingTab = message => {
  const tab = window.open('', '_blank');
  if (tab) {
    tab.document.title = 'QuickPrint';
    tab.document.body.style.font = '16px "Segoe UI", sans-serif';
    tab.document.body.textContent = message;
  }

  return tab;
};

export const showInTab = (tab, blob) => {
  const url = objectUrl(blob);
  if (tab && !tab.closed) {
    tab.location.href = url;
  } else {
    window.open(url, '_blank');
  }
};

export const pdfBlob = bytes => new Blob([bytes], { type: PDF });
