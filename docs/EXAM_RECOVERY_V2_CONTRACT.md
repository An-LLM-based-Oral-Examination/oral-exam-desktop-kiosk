# Khôi phục phiên thi và Part 1 tiếng Anh

V2 áp dụng thi chính thức ENT và SE khi Kiosk gửi header `X-Kiosk-Recovery: 2` (Web Kiosk Fallback giữ `ResumeState = null`). Giám thị xác minh và chuyển yêu cầu. Khảo thí duyệt vào lại. V3 khôi phục lượt bị gián đoạn theo phiên đã duyệt. Bù thời gian xác minh được tới khi máy nhận lại quyền, không lấn ca sau, cho vượt giờ ca riêng vé đó (`ExamShiftWindow.EndFor`). Không bù nếu chỉ mất mạng. Từ chối giữ khóa (`BLOCKED` / `Status = Locked`) và bảo toàn bằng chứng. Chỉ được nghe bản gián đoạn nếu allowRecordingPlayback bật. Ghi thay thì loại bản dở khỏi danh sách chọn. Part 1 ẩn từ ở cả đoạn và danh sách. TBM quy định số đoạn và tổng từ mỗi bài. Giảng viên tự phân bổ và chọn số ký tự gợi ý từng từ. Quyết định đã chốt và phương án kỹ thuật đề xuất được tách dưới đây.

## Quyết định nghiệp vụ đã chốt

- Sinh viên thoát bất thường báo Giám thị. Giám thị xác minh tại phòng và chuyển yêu cầu (`FORWARD`). Chỉ Khảo thí được quyết định cho thi tiếp (`APPROVE_RESUME`) hoặc từ chối (`DENY_RESUME`). Khi xác định gian lận, từ chối. Tín hiệu bất thường riêng lẻ cần đối chiếu.
- Không có yêu cầu hoàn lượt riêng. Quyền ghi thay thế gắn với mã bản ghi gián đoạn của phiên đã vào lại. Giám thị có quyền chuyển yêu cầu gián đoạn phiên trong phòng được phân công.
- Mỗi lần gián đoạn mới được xét riêng, không áp số lần duyệt cố định. Mở lại nhiều lần trong lúc chờ vẫn là cùng sự cố.
- Chấp thuận tự bù thời gian mất, không nhập tay. Khôi phục lượt trong cùng quyết định. Không cần sinh viên gửi yêu cầu thứ hai.
- Từ chối giữ khóa và bảo toàn dữ liệu để xử lý sau, không tự nộp hoặc cho 0 điểm. Mất mạng khi ứng dụng vẫn hoạt động tiếp tục cơ chế offline hiện hành.
- Giữ ghi âm từng từ. Mỗi bài tiếng Anh dạng đọc từ có một hoặc nhiều đoạn khuyết từ. Cần bổ sung cấu trúc, soạn đề và cách phát đề.

## Trạng thái V2

Tách trạng thái quyền vào thi, quyết định sự cố và trạng thái giao bài hiện có. Không dùng cờ khóa vi phạm hiện tại để tự mở khóa sau sự cố.

| Sự kiện | Trạng thái phiên | Trạng thái sự cố | Hành vi |
|---|---|---|---|
| Thi bình thường, kể cả mất mạng tạm thời | ACTIVE | — | Tiếp tục lưu trên máy. Không bù chỉ vì thiếu heartbeat |
| Mở lại phiên dở sau thoát bất thường | HOLD | OPEN | Xác thực danh tính, gửi bằng chứng, không cấp đề hoặc token làm bài |
| Giám thị đúng phòng chuyển yêu cầu | HOLD | FORWARDED | Khảo thí xem trạng thái máy, log, vi phạm, bản ghi và ghi nhận tại phòng |
| Khảo thí duyệt | RESUME_READY | APPROVED | Kiosk phải nhận lại quyền theo đúng vé và mã sự cố |
| Kiosk lấy quyền thành công | ACTIVE | RESUMED | Trả đồng hồ mới, đúng phần và trạng thái từng câu. Phiên cũ mất hiệu lực |
| Khảo thí từ chối | BLOCKED | DENIED | Chặn làm tiếp (`ticket.Status = Locked`, không khóa đóng ca), giữ bằng chứng, Kiosk thông báo từ chối, lý do nội bộ nằm trong hồ sơ |
| Đã khóa nộp trước sự cố | SYNC_ONLY | Đối soát giao bài | Chỉ nhận khi mọi phần đã hoàn tất và không còn bài chờ gửi (`PendingAnswerCount == 0`); chỉ gửi dữ liệu đã niêm phong |
| Đã hết giờ, đúng thiết bị, yêu cầu gửi lại bản đã khóa | SEALED_SYNC | Chờ xác nhận | Ẩn đề, không làm tiếp. Trong thời gian ân hạn, Writing được chốt khi trùng bản đã lưu trên máy chủ. Đáp án mới cần quyền gửi trễ khớp mã băm. |

Thiếu heartbeat chỉ là mất cập nhật. Khi check-in lại vé đã bắt đầu, server đặt HOLD nếu chưa đủ điều kiện vào SYNC_ONLY hoặc SEALED_SYNC. Kiosk gửi bằng chứng. Giám thị cũng có thể báo từ phòng trước khi máy đăng nhập lại. Phiên cũ có ResumeState null (bao gồm Web Fallback không gửi `X-Kiosk-Recovery: 2`) giữ luồng cũ; `null` và `ACTIVE` tương đương là phiên đang thi hoạt động bình thường đối với các sự cố ghi âm. API start bật `ACTIVE` cho vé mới khi `X-Kiosk-Recovery: 2`.

## Thời gian và giới hạn

- Khi Khảo thí duyệt, dùng mốc ghi âm gián đoạn có mã bản ghi và câu hỏi hợp lệ, từ khi thi và không trước lần đồng bộ gần nhất hoặc sau giờ máy chủ. Nếu thiếu hoặc sai mốc thì lấy lúc Giám thị chuyển yêu cầu. Mốc thiết bị là bằng chứng cần đối chiếu, không tự cấp quyền.
- Chỉ cộng một lần khi nhận quyền (`POST .../resume`). Lấy số giây tròn từ `DetectedAt` tới khi nhận lại quyền, không đặt trần 600 giây. Không cho `ExamShiftWindow.EndFor(ticket) + SubmissionGracePeriod` (2 phút) lấn qua `StartTime` của ca kế tiếp chưa hủy có cùng `RoomLab`, `ProctorUserId` hoặc `ExaminerUserId` (các phòng song song khác `RoomLab` và khác cán bộ không chặn nhau). Cộng vào hạn bài và phần/slot đang chạy còn hạn tại mốc sự cố, ép chặt `slot.DeadlineUtc <= section.DeadlineUtc <= ticket.ExamDeadlineUtc`. `ExamShiftWindow.EndFor(ticket)` và `MaxEndForShift` được dùng nhất quán khi nộp bài, mở khóa máy, khóa vé, đóng/chốt ca, đánh vắng và công bố điểm.
- `RecoveryGate.BlocksClose` chặn đóng/chốt ca khi còn vé `InProgress` có `PendingAnswerCount > 0 || LastSyncAt != null`, hoặc còn sự cố ở trạng thái `OPEN`, `FORWARDED`, `APPROVED`, `LATE_ALLOWED`. Vé bị `DENY_RESUME` chuyển `Status = Locked` (`BLOCKED`) nên không làm kẹt đóng ca. Khi sự cố `SESSION_INTERRUPTED` đã `FORWARDED` hoặc `APPROVED`, `POST .../recovery` bỏ qua việc ghi đè `CaptureId`/`QuestionId`/`QuestionItemId` và trả `200 OK` êm để Kiosk `awaitResume()` poll lại không văng `409`.

## Lượt ghi âm

N = 1 + maxReRecordings. Tính riêng từng vé, câu, ý, lượt phụ. Một lần gián đoạn được duyệt không tính vào số bản ghi hoàn thành. Lượt còn lại bằng max(0, N − số lượt hoàn thành trước sự cố). Câu đã chốt luôn còn 0. Phê duyệt không cộng thêm một lượt nếu chưa bắt đầu ghi.

| N | Trước khi thoát | Có thể nghe khi quay lại | Lượt mới |
|---|---|---|---|
| 1 | Đang ghi lần 1 | Đoạn 1 hợp lệ | 1 |
| 2 | Đang ghi lần 1 | Đoạn 1 hợp lệ | 2 |
| 2 | Xong lần 1, chưa ghi lần 2 | Bản 1 | 1 |
| 2 | Đang ghi lần 2 | Bản 1 và đoạn 2 hợp lệ | 1 |
| 2 | Xong cả hai chưa chốt | Hai bản | 0 |

Nếu chọn bản dở hợp lệ, đưa vào luồng chọn và xác nhận của câu. Nếu chọn ghi thay, sau khi bắt đầu ghi thành công thì bản dở chỉ còn là bằng chứng, không nằm trong danh sách chọn. Giữ bản trước hoàn thành. Khởi tạo mic thất bại không trừ lượt. Đoạn lỗi không được nộp. Phân biệt STOPPED đã hoàn tất với RECORDING dở. Khôi phục journal, khóa chọn và lượt còn lại qua restart. Không phát lại lượt khi retry. Không chạy STT hoặc chấm bản bằng chứng. Áp dụng cùng quy tắc cho câu độc lập và lượt phụ, không phát sinh lại câu phụ đã sinh.

## Hợp đồng API hiện hành

Tiền tố /api/v1/official-exams. Đối chiếu ExamRecoveryController.cs, Common/ExamRecovery.cs, Common/SessionRecovery.cs. Trạng thái giao bài độc lập với xét duyệt sự cố.

| Phương thức và đường dẫn | Quyền | Dữ liệu và kết quả |
|---|---|---|
| POST tickets/{ticketId}/recovery | Sinh viên đúng vé, thiết bị và phiên | Báo đồng bộ, incident.kind = SESSION_INTERRUPTED kèm mã sự cố và thông tin capture nếu có. Trả resumeState, resumeIncidentId và incidents |
| GET shifts/{shiftId}/recovery | Giám thị được phân công, Khảo thí | Đối soát từng vé và sự cố |
| POST shifts/{shiftId}/recovery/report | Giám thị | ticketId, reason. Báo từ phòng |
| POST recovery/{incidentId}/decision | Giám thị hoặc Khảo thí | `action` và `reason`. Giám thị được `FORWARD` cho `SESSION_INTERRUPTED`. Khảo thí được `APPROVE_RESUME`, `DENY_RESUME` (`FORWARDED`/`APPROVED`), `ALLOW_LATE`, `RESOLVE` |
| POST tickets/{ticketId}/resume | Sinh viên | `incidentId` đã duyệt. Ghi thời gian bù (không lấn ca kế tiếp), trả hạn mới. Gửi lại cùng mã khi đã `RESUMED` không bù lần hai |

Dùng khóa hàng, chỉ mục duy nhất có điều kiện và kiểm tra trạng thái. Ghi AuditLogs cho thao tác chuyển, duyệt, từ chối và nhận quyền. Giữ mã capture để đối chiếu. `ExamRecoveryController` trả mã lỗi chuẩn: `400` (validation/thiếu lý do/hash/question), `403` (`FORBIDDEN`), `404` (`NOT_FOUND`), `409` (xung đột trạng thái ca/vé/sự cố), `422` (dữ liệu không xử lý được). `SYNC_ONLY` dành cho retry nộp cuối khi mọi phần đã xong, chặn start, phát đề nghe, làm mới media, lưu nháp và sinh câu phụ. Dấu niêm phong do client báo chưa tự chứng minh nội dung đã khóa trên máy.

## Part 1 tiếng Anh

- TBM đặt số đoạn và tổng số từ. Ví dụ itemGroups = [{"code":"CLOZE","label":"Đọc từ khuyết","passageCount":2,"count":3,"weight":1}]. MinSubItems = MaxSubItems = 3. Mỗi đoạn ít nhất một từ, tổng tối đa 20.
- Giảng viên chọn từ và độ dài gợi ý. ExamQuestion.Content lưu đoạn cách nhau bằng dòng trống, ví dụ “Learn [1:cus____].” và “Show [2:re_____] and [3:c___].”. Mỗi số ứng với OrderIndex của ExamQuestionItem chứa từ đầy đủ ở server. SlotPresentationRules kiểm tra thứ tự, độ dài, tiền tố và số đoạn.
- API Kiosk chỉ gửi gợi ý cho vị trí khuyết và danh sách. Desktop cho chọn ở cả hai nơi, mỗi từ một bản ghi độc lập. Azure Speech và màn hình chấm phát âm nằm ngoài đợt này.
