# Runbook xử lý sự cố Desktop Kiosk

> Phạm vi: Giám thị điểm danh STT (`1..max_seats`), báo cáo vi phạm (`/hubs/anti-cheat`), xác minh sự cố tại phòng (`POST .../recovery/report`), chuyển tiếp gián đoạn phiên (`FORWARD`) và cấp lại lượt ghi âm (`GRANT_RECORDING` trong hạn mức phòng thi: tối đa 2 lượt/sinh viên/kỳ thi và 1 lượt/câu hỏi khi phiên đang `ACTIVE`/`null`). Cán bộ Khảo thí quyết định duyệt/từ chối vào lại phiên (`APPROVE_RESUME`/`DENY_RESUME`), cho nộp bù (`ALLOW_LATE`), đóng sự cố (`RESOLVE`), cấp lượt ghi âm vượt hạn mức, mở khóa/đổi thiết bị, cấu hình môi trường hoặc cấp mã thoát khẩn cấp. Desktop Kiosk không tự cấp các quyền này.

## Nguyên tắc xử lý

1. Không yêu cầu sinh viên tự sửa dữ liệu, xóa bản nháp, đổi hash hoặc đóng cưỡng bức Kiosk.
2. Ghi nhận MSSV, số ghế, phòng, thời điểm và thông báo đang hiển thị trước khi thao tác.
3. Khắc phục nguyên nhân trên máy trước; chỉ yêu cầu Khảo thí mở khóa sau khi Giám thị xác minh môi trường đã an toàn.
4. Khi mất mạng hoặc lỗi lưu, giữ nguyên Kiosk. Journal cục bộ tiếp tục giữ lượt trả lời; không đăng nhập đồng thời trên máy khác khi chưa được Khảo thí cho phép.
5. Nếu trạng thái Backend và màn hình sinh viên khác nhau, Backend là nguồn sự thật. Dùng thao tác kiểm tra trạng thái vé sau khi kết nối phục hồi.

## Ma trận thông báo và người xử lý

| Hiện tượng trên máy sinh viên | Sinh viên thực hiện | Giám thị thực hiện | Chuyển Cán bộ Khảo thí khi | Hệ thống hiện có |
| --- | --- | --- | --- | --- |
| `Quay về đăng nhập và tắt các ứng dụng chạy nền.` | Quay về đăng nhập; đóng ứng dụng bị cấm; mở lại luồng kiểm tra | Kiểm tra Task Manager, phần mềm điều khiển từ xa, máy ảo và màn hình phụ | Agent vẫn báo lỗi sau khi đã đóng ứng dụng bị cấm và ngắt màn hình phụ, hoặc cần đổi máy | Windows Agent quét tiến trình, VM/RDP/remote control/màn hình; pre-check chặn điểm danh trong chế độ nghiêm ngặt |
| `Không thể ghi âm. Hãy báo Giám thị.` | Không điểm danh; giữ màn hình kiểm tra | Chọn đúng micro, kiểm tra quyền Windows, kết nối lại thiết bị rồi cho kiểm tra lại | Phải đổi máy hoặc vé đã bị khóa với thiết bị cũ | Pre-check fail-closed nếu codec/micro không dùng được |
| `Ca thi chưa bắt đầu. Vui lòng chờ Giám thị.` | Chờ tại phòng thi | Đối chiếu giờ, trạng thái ca và việc phát đề | Ca đúng giờ nhưng chưa mở/phát đề | Lobby tự lấy lại trạng thái; Khảo thí quản lý lịch và phát đề |
| `Không thể tải âm thanh. Hãy thử lại hoặc báo Giám thị.` | Thử lại một lần; không bắt đầu bài khi vẫn lỗi | Kiểm tra mạng và ghi thời điểm/object bài thi liên quan từ log vận hành | Nhiều máy cùng lỗi hoặc thử lại vẫn thất bại | Media được tải trước và mã hóa; nút bắt đầu bị khóa khi cache lỗi |
| `Mất kết nối. Hãy giữ nguyên màn hình; hệ thống sẽ tự thử lại.` | Không đóng ứng dụng, tiếp tục trong phạm vi màn hình cho phép | Kiểm tra mạng phòng thi và ghi thời gian mất/phục hồi | Mất mạng kéo dài, ca kết thúc trong lúc offline hoặc cần đổi máy | Audio/Writing journal lưu cục bộ; heartbeat và hàng đợi tự thử lại |
| Cảnh báo mất tiêu điểm | Quay lại Kiosk ngay và không đổi cửa sổ tiếp | Xác minh nguyên nhân, ghi biên bản nếu cần | Vé đã khóa hoặc cần quyết định cho tiếp tục | Anti-cheat gửi log; vượt ngưỡng chuyển sang màn hình khóa |
| `Môi trường thi chưa đạt yêu cầu...` trong lúc thi | Giữ nguyên máy và báo Giám thị | Kiểm tra Agent, màn hình, ứng dụng mới mở hoặc thiết bị bị ngắt | Cần mở khóa sau khi đã khắc phục | Heartbeat/Agent gửi tín hiệu; lỗi nghiêm trọng có thể khóa vé |
| `Thiết bị chưa được phép tiếp tục. Hãy báo Giám thị.` hoặc màn hình thiết bị không khớp | Không thử đăng nhập trên nhiều máy | Đối chiếu MSSV, số ghế và máy đã bind | Đổi máy, gỡ binding hoặc xử lý phiên đang hoạt động | Backend khóa một vé với một thiết bị và một phiên Kiosk |
| `Phiên thi đã tạm dừng/khóa` | Giữ nguyên trạng thái máy | Kiểm tra nguyên nhân; báo sự cố từ phòng (`recovery/report`) hoặc chuyển tiếp (`FORWARD`) sự cố `SESSION_INTERRUPTED` lên Khảo thí | Chờ Khảo thí duyệt `APPROVE_RESUME` hoặc từ chối `DENY_RESUME` | Desktop chỉ kiểm tra lại trạng thái; Giám thị chỉ chuyển tiếp `FORWARD`, quyền duyệt/từ chối thuộc Khảo thí |
| Sự cố ghi âm / xin hoàn lượt ghi âm (`RECORDING_INTERRUPTED`, `RECORDING_REFUND`) | Báo trên Kiosk khi phiên đang hoạt động (`ACTIVE`) | Xác minh lỗi micro/ngắt quãng; có thể cấp `GRANT_RECORDING` (tối đa **2** lượt/SV/kỳ thi & **1** lượt/câu hỏi) | Vượt hạn mức (`422 RECORDING_GRANT_LIMIT_EXCEEDED`) hoặc phiên đang bị giữ (`HOLD`/`BLOCKED`) | Khảo thí có quyền cấp không giới hạn; hệ thống chặn cấp khi vé đã khóa/hết giờ bù (`EndFor`) |
| `Chưa thể lưu câu trả lời. Hãy giữ nguyên màn hình và báo Giám thị.` | Không ghi đè câu khác, không thoát Kiosk | Ghi câu/phần/thời điểm; kiểm tra kết nối rồi chờ retry | Lỗi lặp lại, nhiều máy cùng lỗi hoặc hash/object không khớp | Persist-first giữ audio trước STT/upload; Backend/R2 xác minh checksum. Không sửa hash DB để hợp thức hóa object sai |
| `Ứng dụng cần được cập nhật. Hãy báo Giám thị.` | Không tiếp tục bằng bản cũ | Xác nhận version và chuyển sang bộ cài đã được duyệt | Cần điều chỉnh minimum version hoặc phát hành bộ cài mới | Backend trả `426`; Kiosk fail-closed |
| `Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.` | Đăng nhập lại trên chính máy | Hỗ trợ nếu không vào lại được | Phiên bị thu hồi, xung đột thiết bị hoặc vé bị khóa | Token chỉ giữ trong RAM; refresh thất bại xóa phiên cục bộ |

## Những việc Giám thị không được tự thực hiện

- Không duyệt hoặc từ chối cho thi tiếp (`APPROVE_RESUME`, `DENY_RESUME`), không mở nộp bù (`ALLOW_LATE`) hay đóng sự cố (`RESOLVE`); các thao tác này bị Backend chặn `403 FORBIDDEN`.
- Không cấp quá hạn mức `GRANT_RECORDING` (**2** lượt/sinh viên/kỳ thi, **1** lượt/câu hỏi); khi hệ thống báo `422`, chuyển Cán bộ Khảo thí xử lý.
- Không mở/đóng ca thi, không phát đề, không cấp/nhập mã thoát khẩn cấp, và không xem/sửa/công bố điểm thay Cán bộ Khảo thí.
- Không sửa database, hash audio, object R2 hoặc trạng thái vé bằng câu lệnh trực tiếp.
- Không cho sinh viên đổi máy trước khi binding thiết bị cũ được Khảo thí xử lý.
- Không coi nút “Kiểm tra lại trạng thái vé” là thao tác mở khóa; nút này chỉ đọc trạng thái mới nhất từ Backend.

## Dữ liệu cần chuyển khi báo Khảo thí

- MSSV, họ tên, phòng, số ghế.
- Tên ca thi, phần/nhóm câu/câu đang làm.
- Thời điểm bắt đầu lỗi và thời điểm kết nối phục hồi nếu có.
- Thông báo ngắn đang hiển thị và số lần mất tiêu điểm nếu liên quan.
- Máy có đổi mạng, micro, màn hình hay ứng dụng chạy nền ngay trước lỗi hay không.

Chi tiết kỹ thuật, mã lỗi, SHA-256 và object key chỉ lấy từ log vận hành có kiểm soát; không hiển thị cho sinh viên và không chép vào phần trả lời bài thi.
