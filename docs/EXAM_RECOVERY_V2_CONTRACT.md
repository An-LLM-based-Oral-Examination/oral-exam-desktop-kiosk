# Khôi phục phiên thi và Part 1 tiếng Anh

V2 áp dụng thi chính thức ENT và SE. Giám thị chuyển, Khảo thí duyệt từng sự cố, không giới hạn số lần. Tự bù tới lúc máy nhận lại quyền, cho vượt giờ ca riêng vé đó. Không bù nếu chỉ mất mạng. Từ chối giữ khóa và bằng chứng. Chỉ được nghe ngoại lệ bản gián đoạn. Ghi thay thì loại bản dở khỏi danh sách chọn. Part 1 ẩn từ ở cả đoạn và danh sách. TBM quy định số đoạn và tổng từ mỗi bài. Giảng viên tự phân bổ và chọn số ký tự gợi ý từng từ. Quyết định đã chốt và phương án kỹ thuật đề xuất được tách dưới đây.

## Quyết định nghiệp vụ đã chốt

- Sinh viên thoát bất thường báo Giám thị. Giám thị xác minh tại phòng và chuyển yêu cầu. Chỉ Khảo thí được quyết định cho thi tiếp hoặc từ chối. Khi xác định gian lận, từ chối. Tín hiệu bất thường riêng lẻ cần đối chiếu.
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
| Khảo thí từ chối | BLOCKED | DENIED | Chặn làm tiếp, giữ bằng chứng, Kiosk thông báo từ chối, lý do nội bộ nằm trong hồ sơ |
| Đã khóa nộp trước sự cố | SYNC_ONLY | Đối soát giao bài | Chỉ gửi dữ liệu đã niêm phong. Đã nhận thì chỉ trả biên nhận |

Thiếu heartbeat chỉ là mất cập nhật. Khi check-in lại vé đã bắt đầu, server đặt HOLD nếu chưa niêm phong. Kiosk gửi bằng chứng. Giám thị cũng có thể báo từ phòng trước khi máy đăng nhập lại. Phiên cũ có ResumeState null giữ luồng cũ. API start bật ACTIVE cho vé mới.

## Thời gian và giới hạn

- SessionRecovery.OpenSession dùng LastSyncAt của server, xét mốc ghi âm trong khoảng từ lần đồng bộ cuối đến lúc nhận báo cáo. Nếu không có mã bản ghi và lần đồng bộ cách quá 45 giây, lấy lúc báo để tránh cộng trọn thời gian offline. Vì vậy sự cố không có bằng chứng mic báo chậm có thể bị thiếu giờ bù. Chưa có cách suy ra chính xác thời điểm crash khi offline.
- Chỉ cộng một lần khi nhận quyền. Lấy số giây tròn từ DetectedAt tới lúc nhận, giới hạn mốc cuối đến 120 giây sau phê duyệt. Đây là giới hạn triển khai cần xác nhận khi nghiệm thu. Cộng vào hạn bài và phần, bài con đang chạy còn hạn tại mốc sự cố. ExamShiftWindow.EndFor áp dụng theo vé, không sửa giờ của ca hay mở lại phần đã kết thúc.
- Cần kiểm chứng riêng ca qua giờ kết thúc có job tự đóng, ca đã hủy, hết hạn trước khi sự cố được báo và chờ quá 120 giây.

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
| POST recovery/{incidentId}/decision | Giám thị hoặc Khảo thí | action và reason. Giám thị chỉ FORWARD với phiên gián đoạn. Khảo thí APPROVE_RESUME hoặc DENY_RESUME khi FORWARDED |
| POST tickets/{ticketId}/resume | Sinh viên | incidentId đã duyệt. Ghi thời gian bù, trả hạn mới. Gửi lại cùng mã khi đã RESUMED không bù lần hai |

Dùng khóa hàng, chỉ mục duy nhất có điều kiện và kiểm tra trạng thái. Ghi AuditLogs cho thao tác chuyển, duyệt, từ chối và nhận quyền. Giữ mã capture để đối chiếu. Không cấp GRANT_RECORDING trực tiếp đối với vé V2. SYNC_ONLY dành cho retry nộp, chặn start, phát đề nghe, làm mới media và sinh câu phụ. Dấu niêm phong do client báo chưa tự chứng minh nội dung đã khóa trên máy.

## Part 1 tiếng Anh

- TBM đặt số đoạn và tổng số từ. Ví dụ itemGroups = [{"code":"CLOZE","label":"Đọc từ khuyết","passageCount":2,"count":3,"weight":1}]. MinSubItems = MaxSubItems = 3. Mỗi đoạn ít nhất một từ, tổng tối đa 20.
- Giảng viên chọn từ và độ dài gợi ý. ExamQuestion.Content lưu đoạn cách nhau bằng dòng trống, ví dụ “Learn [1:cus____].” và “Show [2:re_____] and [3:c___].”. Mỗi số ứng với OrderIndex của ExamQuestionItem chứa từ đầy đủ ở server. SlotPresentationRules kiểm tra thứ tự, độ dài, tiền tố và số đoạn.
- API Kiosk chỉ gửi gợi ý cho vị trí khuyết và danh sách. Desktop cho chọn ở cả hai nơi, mỗi từ một bản ghi độc lập. Azure Speech và màn hình chấm phát âm nằm ngoài đợt này.
