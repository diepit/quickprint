# QuickPrint Web

Bản web của QuickPrint, chạy song song với app desktop (thư mục gốc). Cùng chức năng: chọn thư mục,
tìm không dấu, hàng đợi (tick, số bản, ▲▼, sắp xếp), xem trước, gộp PDF. Khác bản desktop ở một điểm:
**in qua hộp thoại in của trình duyệt**. Người dùng tự chọn máy in, khổ A4, 1 mặt, vì trình duyệt
không cho trang web tự chọn máy in.

- Chạy trên **Edge hoặc Chrome** (Firefox không cho trang web đọc thư mục).
- File tài liệu chỉ được đọc ngay trên máy người dùng, không tải lên đâu cả.
- Không có bước build: thư mục `web/` là toàn bộ trang web.

## Chạy thử trên máy này

```powershell
cd web
npm install      # chỉ lần đầu: tải thư viện để chạy test
npm run serve    # mở http://localhost:8765/
```

Phải mở qua `http://localhost` hoặc `https://`. Bấm đúp mở thẳng `index.html` thì trình duyệt không cho đọc thư mục.

## Test

```powershell
npm test
```

## Cập nhật thư viện (pdf.js, pdf-lib, UTIF, icon Phosphor)

```powershell
npm update
npm run vendor   # chép bản mới vào vendor/
npm test
```

## Đăng lên GitHub Pages

Trang đang chạy ở https://diepit.github.io/quickprint/ (repository `diepit/quickprint`, nhánh `main`, thư mục gốc).
Commit và push lên `main` là GitHub tự đăng bản mới sau khoảng 1 phút. Người dùng bấm Ctrl+F5 để tải lại;
app đã cài tự cập nhật ở lần mở sau.

Hướng dẫn cho người dùng nằm ở `huong-dan.html` (nút "Hướng dẫn" trên thanh trên cùng). Thêm hay đổi tính năng thì
cập nhật trang này, và mục "BẢN WEB" trong `HUONG-DAN.txt` của app desktop nếu cần.

## Cấu trúc

| File | Vai trò |
|---|---|
| `index.html`, `styles.css` | Giao diện |
| `huong-dan.html` | Hướng dẫn sử dụng cho người dùng |
| `js/app.js` | Nối giao diện với các phần bên dưới |
| `js/catalog.js` | Tìm không dấu, sắp xếp tự nhiên (cùng quy tắc `app/catalog.py`) |
| `js/queue.js` | Hàng đợi in |
| `js/folder.js` | Chọn / nhớ / quét thư mục |
| `js/selection.js` | Chọn dòng kiểu Windows (Ctrl, Shift, mũi tên) |
| `js/preview.js` | Khung xem trước |
| `js/print-job.js` | Gộp PDF A4, lặp trang theo số bản, chia đợt 100 file |
| `js/pdf-raster.js` | Vẽ lại PDF bị khoá quyền thành ảnh để in |
| `js/images.js` | Đọc ảnh BMP/TIFF/JPG có cờ xoay |
| `js/output.js` | Mở hộp thoại in, mở thẻ xem bản in |
| `vendor/` | Thư viện chép từ `node_modules` bằng `npm run vendor`, gồm cả sprite icon Phosphor (thêm icon: thêm tên vào danh sách `icons` trong `tools/vendor.js`) |
