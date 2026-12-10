# System unhappy-case backlog

Tài liệu này lưu các sự cố kỹ thuật không do thí sinh, giám thị hoặc cán bộ khảo thí chủ động gây ra. Đây là backlog để thiết kế và kiểm thử sau; trạng thái trong bảng không được hiểu là đã kiểm thử đạt.

| ID | Sự cố | Hành vi an toàn mong đợi | Trạng thái hiện tại | Kiểm thử cần bổ sung | Ưu tiên |
|---|---|---|---|---|---|
| SYS-01 | Mất mạng hoàn toàn khi đang thi | Tiếp tục giữ câu hỏi đã tải, lưu cục bộ câu trả lời, hiển thị trạng thái ngắn gọn và tự đồng bộ khi mạng trở lại | Có cơ chế bản nháp và retry; cần E2E mất mạng dài | Ngắt mạng giữa lúc ghi âm, viết bài và nộp bài | P0 |
| SYS-02 | Mạng chập chờn, request timeout hoặc trả kết quả muộn | Không gửi trùng câu trả lời; cùng idempotency key phải cho cùng kết quả | Có idempotency ở các luồng chính; chưa bao quát mọi thời điểm lỗi | Fault injection timeout trước/sau khi server commit | P0 |
| SYS-03 | DNS, TLS hoặc chứng thư máy chủ lỗi | Dừng gọi API, không hạ cấp sang kết nối không an toàn, giữ dữ liệu cục bộ | Cần nghiệm thu trên bản đóng gói | DNS sai, chứng thư hết hạn, chứng thư không tin cậy | P0 |
| SYS-04 | API restart hoặc crash | Kiosk giữ phiên và phục hồi khi API sẵn sàng; không mất bản nháp | Có heartbeat/retry; cần E2E restart | Restart API tại từng bước của bài thi | P0 |
| SYS-05 | PostgreSQL restart, deadlock hoặc hết connection | API trả lỗi có kiểm soát; kiosk retry an toàn và không nhân đôi dữ liệu | Chưa có bằng chứng E2E đầy đủ | Restart DB, inject deadlock, làm cạn pool | P0 |
| SYS-06 | Object storage/R2 không truy cập được hoặc URL hết hạn | Làm mới URL khi được phép; không bỏ qua kiểm tra toàn vẹn; giữ media/bài ghi cục bộ | Có cache và refresh URL; cần kiểm thử outage dài | Chặn R2, URL 401/403, upload gián đoạn | P0 |
| SYS-07 | Máy mất điện, BSOD hoặc Electron crash | Phục hồi đúng vé, câu hiện tại và bản nháp sau khi mở lại | Có local recovery; cần clean-machine crash test | Kill process/mất điện giả lập tại mọi trạng thái | P0 |
| SYS-08 | Ổ đĩa đầy, IndexedDB lỗi hoặc dữ liệu cục bộ hỏng | Cảnh báo rõ, không báo lưu thành công giả; fail-closed trước khi tiếp tục | Chưa bao quát đầy đủ | Quota exceeded, corrupt store, khóa mã hóa mất | P0 |
| SYS-09 | Máy ngủ, đổi giờ hệ thống hoặc lệch đồng hồ | Thời gian thi dựa trên server; không được cộng thêm thời gian ngoài chính sách | Có server clock/deadline; cần thử sleep/resume | Sleep/resume, đổi timezone và clock | P1 |
| SYS-10 | Microphone/Bluetooth bị ngắt hoặc driver reset | Dừng ghi an toàn, giữ phần đã thu nếu hợp lệ, yêu cầu kiểm tra lại thiết bị | Có phát hiện device change; cần nhiều loại thiết bị thật | Rút USB, tắt Bluetooth, đổi default device | P0 |
| SYS-11 | Dịch vụ STT/AI/queue chậm hoặc gián đoạn | Không làm mất audio gốc; trạng thái xử lý có thể tiếp tục ở server | Backend có queue/resilience; cần E2E outage | Provider timeout, circuit open, worker restart | P1 |
| SYS-12 | Windows Agent dừng hoặc IPC bị mất | Ghi nhận sự cố, khóa/đình chỉ theo chính sách và báo giám thị | Có tín hiệu fail-closed; cần test bản EXE | Kill agent, pipe disconnect, agent trả dữ liệu lỗi | P0 |
| SYS-13 | Thay đổi số màn hình/độ phân giải giữa phiên | Áp dụng chính sách ca thi hiện hành và ghi nhận thay đổi | Đang hoàn thiện cấu hình theo ca | Cắm/rút màn hình trước và trong khi thi | P0 |
| SYS-14 | Hai thao tác đồng thời: nộp bài, hết giờ, heartbeat hoặc câu hỏi phụ | Backend quyết định một trạng thái cuối duy nhất; client không hiển thị trạng thái mâu thuẫn | Có state guards; cần race E2E | Gửi đồng thời các request tại deadline | P0 |

## Nguyên tắc xử lý sau

- Backend giữ quyền quyết định trạng thái vé, deadline, idempotency và kết quả nộp bài.
- Kiosk không xóa dữ liệu cục bộ trước khi nhận xác nhận bền vững từ Backend.
- Mọi test phải ghi rõ điểm xảy ra lỗi, dữ liệu trước/sau và bằng chứng không trùng hoặc mất bài.
- Các mục chỉ chuyển sang `PASS` sau khi có test tự động hoặc biên bản kiểm thử thủ công trên bản EXE.
