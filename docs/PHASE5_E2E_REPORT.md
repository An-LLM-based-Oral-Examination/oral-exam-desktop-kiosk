# Phase 5 — E2E PEN401 với Desktop, Giám thị và Khảo thí

## Phạm vi

Đã build một bản EXE V3 riêng cho local, dùng API trên cổng 5129, Web trên cổng 5197, PostgreSQL bản sao `oes_phase5_local` và bucket MinIO riêng. Bản build chưa ký và chạy ở chế độ kiểm thử, không khóa Windows. Không dùng production.

- EXE [PEN401-Phase5-V3-Local.exe](../../outputs/V3-Phase5-5129/PEN401-Phase5-V3-Local.exe)
- Mã SHA-256 `B093D97371289EDC8E769ADAC7BC0545778363DE285B470D41E6E01BB962D63E`
- Tài khoản và vé nằm trong `tmp/p5fx`. Các file này chỉ là fixture local, không đưa vào báo cáo công khai.

## Kết quả các ca

| Nhóm | Kết quả | Bằng chứng |
| --- | --- | --- |
| Phase 2, đọc từ | Đã gửi một lượt, nhận transcript và chấm AI. Một audio tổng hợp không có kết quả phát âm tự động được đặt ở trạng thái cần hậu kiểm, không tự coi là điểm 0 cuối. | `tmp/p5/single-result.json`, `single-db.json` |
| Phase 2, hậu kiểm | Giảng viên nghe được đúng audio đã gửi. Khảo thí không thể công bố trước khi hậu kiểm. Sau chấm tay, trạng thái được cập nhật và công bố. | `tmp/p5web/single-audit.json`, `single-publish.json` |
| Phase 3, một take | Bản ghi được Backend xác nhận, hash trên Desktop và DB trùng, không hiển thị điểm trong Desktop. | `tmp/p5/single-result.json`, `single-db.json` |
| Phase 3, nhiều take | Có hai take và `recording_count=2`. Khi chọn take 1 rồi xác nhận, hash nhận ở Backend là hash của bản đã chọn. | `tmp/p5/multi1b-result.json`, `multi1b-db.json` |
| Phase 4, mất mạng trước/sau Confirm | F8 trước Confirm, xác nhận trong trạng thái offline, F9 khôi phục và gửi thành công. Vé kết thúc không có pending upload. | `tmp/p5/multi1b-result.json` |
| Phase 4, chọn take 2 | Có hai take, chọn take 2, mô phỏng lỗi upload rồi kết nối lại. Bản ghi được gửi sau retry, không quay về take 1. | `tmp/p5/multi2-result.json`, `multi2-db.json` |
| Phase 4, hết hạn | Chờ hết hạn Part, Desktop giữ bản ghi và gửi bản đủ điều kiện cuối cùng đã lưu. Không có upload tệp đang ghi dở. | `tmp/p5/expiry60-result.json`, `expiry60-db.json` |
| Phase 4, ghi nhiều từ | Ghi liên tiếp nhiều item trong Part 1. Các item có receipt độc lập, không trộn hash giữa các từ. | `tmp/p5/voice5-result.json`, `voice5-db.json` |
| Ba vai trò | Giám thị và Khảo thí cùng nhìn thấy trạng thái của đúng `ticketId` sau điểm danh, refresh và reconnect. Sinh viên không thấy điểm hoặc chi tiết nội bộ. | `tmp/p5web/single-watch.json`, `single-watch2.json`, `multi1-watch2.json` |

## Điều chỉnh trong khi kiểm thử

- Lần chạy đầu dùng API 5119 cũ nên Desktop chặn ở bước đăng nhập vì thiếu `requiredKioskVersion` và `examConfigVersion`. Đây là lỗi chọn sai tiến trình kiểm thử. Đã chuyển toàn bộ Phase 5 sang API recovery 5129, không sửa logic version gate.
- Test chọn radio take bằng `.check()` không phù hợp với component controlled. Đã đổi harness sang click rồi chờ giá trị `:checked`. Không thay đổi code sản phẩm.
- `multi1` ban đầu dùng fixture đã chạy dở, sau đó tạo `multi1b` mới và chạy lại thành công.
- Bản ghi tổng hợp cho một ca có trạng thái `NO_SPEECH` và `requires_pronunciation_review=true`. Đây là kết quả của dữ liệu âm thanh thử nghiệm, không phải lỗi chuyển điểm. Hậu kiểm tay vẫn hoạt động.

## Kiểm chứng tự động

- `npm.cmd run verify` — TypeScript, build Electron/renderer, Windows Agent, 14 kiểm tra process và **319/319 test** đạt.
- `npm.cmd run test:recording-journal` — **14/14** kiểm tra Chromium đạt.
- EXE portable smoke — mở đúng bản đóng gói, đúng API 5129, Windows Agent sẵn sàng, F8/F9 hoạt động.
- Build Backend recovery PR #122 — `dotnet build` đạt 0 warning, 0 error trong thư mục build tách biệt `tmp/p5/recovery`.

## Còn chưa nghiệm thu

- Chưa chạy giọng nói người thật trên EXE. Các ca Desktop dùng MediaRecorder thật trong Chromium/Electron với audio WAV tổng hợp.
- Chưa kiểm tra máy Windows sạch, camera/microphone vật lý, mất điện thật và crash process thật ngoài các ca renderer/Chromium.
- Azure Speech thật không được gọi trong gói Phase 5 vì cần giữ quota F0 và chờ audit evidence đã ẩn danh. Kết quả `NO_SPEECH` ở trên là dữ liệu local.
- Cần chạy lại hậu kiểm đầy đủ cho `multi1b`, `multi2`, `expiry60` và `voice5` nếu muốn công bố điểm của từng ca. Các ca hiện chỉ chứng minh delivery, recovery, trạng thái vai trò và quyền hậu kiểm.

Chưa commit và chưa push. Các fixture, log và EXE chỉ phục vụ kiểm thử local.
