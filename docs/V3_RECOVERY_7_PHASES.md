# V3 – khôi phục phiên thi và Roleplay

Chủ trì xuyên suốt Desktop, Windows Agent, API và Web. Giữ migration đề sample cục bộ ngoài phạm vi. Không tự đồng bộ DB hay phát hành.

## Quyết định và hợp đồng

- 1B, 2A. Giám thị xác minh, ghi chú và chuyển. Khảo thí duyệt hoặc từ chối có lý do, không tự phân loại. Chưa xác định vẫn được duyệt với 0 giây. Cảnh báo không tự kết luận gian lận.
- 3A, 7A, 9A. Chỉ bù thời gian mất do lỗi hệ thống có bằng chứng, đến khi quay lại, tổng 300 giây/vé. Chặn trước lịch tiếp theo cùng phòng, người coi hoặc sinh viên, dành 15 phút điểm danh và 120 giây gửi. Không kéo dài lịch chung. Không thêm vòng duyệt chỉ vì quay lại muộn.
- 4A, 8A. Máy còn hoạt động tiếp tục offline trên Part đủ điều kiện. Duyệt nhóm vẫn phải kiểm từng vé, không tự cấp giờ cho cả phòng. Ngoại lệ diện rộng vượt trần xử lý riêng.
- 5A, 6A. Vào làm tiếp sau khi thoát cần HOLD → FORWARDED → APPROVED/RESUME_READY → RESUMED. Hết hạn hiệu lực chỉ được gửi bản đã khóa trên đúng vé, máy. SYNC_ONLY và SEALED_SYNC không mở editor. Quá 120 giây cần ALLOW_LATE.
- 10A. Roleplay thử lại có giới hạn, không tạo câu trả lời trùng. Chỉ ghi nhận gián đoạn thực khi không thể tiếp tục. TBM đặt MaxReRecordings 0..2 riêng cho mỗi lượt, mặc định 0. Chỉ bản chốt được gửi. Quy tắc mới bên dưới bổ sung điều kiện tự chốt khi hết giờ.
- Giữ API /tickets/{ticketId}/recovery, thêm incident.evidenceCode tùy chọn (mã thiết bị, không tin để cấp thời gian). API giám sát trả cause (SYSTEM, PERSONAL, UNKNOWN) và evidenceCode. Backend tự đối chiếu bằng chứng nội bộ, không nhận cause hay số giây từ người dùng. Lưu audit theo vé và sự cố. DENY_RESUME yêu cầu reason. Giữ hợp đồng duyệt nhóm.

## Quy tắc chốt bản ghi khi hết giờ

Đã chốt nghiệp vụ, chưa triển khai. Áp dụng cho mọi dạng câu cho ghi nhiều lần, kể cả từng lượt AI Roleplay.

- Nếu sinh viên đã Confirm, gửi đúng bản đã chọn.
- Nếu hết giờ mà chưa Confirm, tự chốt bản hợp lệ mới nhất đã lưu hoàn chỉnh trước hạn của câu, Task, Part hoặc toàn bài đang áp dụng. Ví dụ lượt 2 đã lưu trước hạn và lượt 3 còn ghi dở thì dùng lượt 2.
- Nếu không có bản hợp lệ đã lưu trước hạn, giữ dữ liệu phục vụ đối soát theo V3. Dạng chỉ ghi một lần giữ quy tắc hiện hành.
- Quy tắc mới thay thế cách chỉ lưu bằng chứng đối với trường hợp hết giờ có bản hợp lệ đủ điều kiện. Xử lý khi chủ động nộp bài hoặc gặp sự cố giữ theo các quy tắc riêng đã chốt.

Code hiện tại gọi `archiveUnconfirmedTakes` ở các nhánh đóng Task, Part và nộp toàn bài trong [App.tsx](../src/App.tsx). Hàm lưu bản chưa chốt với `evidenceOnly` và hàng đợi gửi loại các bản đó trong [offline-draft.ts](../src/services/offline-draft.ts). Khi triển khai, kiểm tra việc tự chốt trước bước lưu bằng chứng và đối chiếu rằng Backend nhận đúng một bản cho từng câu hoặc lượt Roleplay, kể cả mất mạng và thử gửi lại.

## Chờ kết thúc kiểm thử thủ công để triển khai chung Desktop và Backend

Các quyết định Roleplay sau đã chốt, chưa triển khai trong bản đang thử.

1. Trong Part cho phép tự chọn Task, chỉ giữ sinh viên ở lại khi đang ghi âm hoặc đang lưu bản ghi vào máy. Sau khi lưu an toàn, cho chuyển cả khi offline, đang gửi, đang đợi AI hoặc đã trả lời 2/3 lượt.
2. Giữ các bản chưa xác nhận, lựa chọn, số lượt và đồng hồ khi chuyển đi rồi quay lại. Giữ quy tắc tự chốt của dạng một lần. Với dạng nhiều lần, không tự gửi bản chưa xác nhận.
3. Khi AI phản hồi, đánh dấu Task và thông báo nhẹ. Không tự chuyển màn hình hoặc phát âm thanh xen vào Task khác. Khi quay lại, hiện đúng lịch sử và câu hỏi đang chờ.
4. Khi chủ động nộp toàn bài mà hội thoại còn dang dở, cảnh báo và cho phép xác nhận nộp. Tiếp tục gửi lại bản đã chốt theo V3, không gửi bản chưa chốt.
5. Backend kiểm soát thời gian. Loại khoảng làm Task khác khỏi thời gian chờ AI được xét bù, giữ quy tắc xử lý sự cố riêng.

Writing offline sau khi lưu thành công trên máy dùng thông báo ngắn “Essay saved. You can continue.” Kiểm thử cả hai dạng ghi âm với mất mạng, chuyển Task, quay lại và nộp bài.

## Tạm hoãn — mất mạng khi nộp toàn bài

Chưa triển khai, chưa chốt phương án đóng ca. Tách khỏi đợt chỉnh Roleplay và Writing. Giữ nguyên hành vi V3 hiện hành.

- Desktop dự kiến giữ bài đã khóa, tự thử gửi lại, cho kiểm tra hoặc đổi Wi-Fi trong Kiosk và thử lại thủ công. Sau 2 phút chưa xác nhận, hướng dẫn báo Giám thị. Không tự thoát hoặc mở lại bài. Phân biệt lỗi mạng, lỗi máy chủ, lỗi lưu trữ và chờ duyệt. Thời gian chờ giao diện độc lập với hạn gửi.
- Cần chốt cách bảo vệ vé chưa đối soát khi ca kết thúc. So sánh tạm chặn đóng ca với đóng ca và bảo lưu từng vé để Khảo thí duyệt gửi trễ. Làm rõ bằng chứng, thời hạn duyệt, bàn giao khi có ca sau và điều kiện chốt điểm.
- Khi tiếp tục, kiểm thử mất phản hồi sau khi máy chủ nhận bài, còn thiếu Writing hoặc audio, gửi trùng, biên 120 giây, đóng ca đồng thời, mất mạng cả phòng, khởi động lại và ca kế tiếp. Không coi trạng thái đã nộp trên máy chủ là đủ khi máy còn dữ liệu chưa đối soát.

## Thứ tự và kiểm chứng

1. Chốt hợp đồng, phạm vi và ca biên như trên.
2. Ghi nhận sự cố theo phiên, giới hạn dữ liệu kỹ thuật, không ghi thông tin đăng nhập hay nội dung bài.
3. Phân loại và thời hạn Backend. Kiểm tra giả mạo, lặp yêu cầu, hết giờ, lịch và trần cộng dồn.
4. Web Giám thị, Khảo thí, duyệt nhóm. Kiểm tra lý do từ chối, hiển thị kết quả và vé rủi ro.
5. TBM và Roleplay đồng bộ Web/API/Desktop. Kiểm tra một và nhiều lượt, lỗi AI và ngắt mạng.
6. Giới hạn phát, đồng bộ sau hết giờ, Lobby và audio thiếu. Kiểm tra LOSS-06.
7. Hồi quy 20 LOSS, nhiều phòng, offline và Roleplay. Ghi rõ mức kiểm chứng và phần chưa chạy.

## Kết quả kiểm tra bản làm việc

Các số liệu cũ trong EXAM_DATA_LOSS_PREVENTION_PLAN.md là lịch sử. Ví dụ bù 16 phút ở LOSS-14 đã hết hiệu lực. Chưa nghiệm thu đủ 20 ca trên EXE và hai giao diện Web.

- Backend chạy dotnet test với bộ lọc OfficialExams và ExamServiceFault trên DB kiểm thử riêng, đạt 1403/1403. DB test ban đầu thiếu constraint ck_session_distribution.
- Web build thành công. Vitest cho ExamRecoveryPanel, IncidentCenter, Wave1Mf04Frontend và Mf04V4DepartmentHead đạt 52/52 khi chạy lại với testTimeout 30000 ms sau lần vượt 5000 ms.
- Desktop npm run verify đạt 298/298. npm run test:recording-journal đạt 12/12. node tests/roleplay-browser.mjs đạt với phản hồi mô phỏng.
- API thật trên PostgreSQL tạm, đăng nhập ba vai trò, hai phòng, bốn vé. Ghi nhật ký dịch vụ giả lập vào DB. Một SYSTEM được bù 67 giây, gọi lại giữ nguyên hạn. Ba UNKNOWN gồm một vé đã phục hồi dịch vụ trước khi báo. Chặn sinh viên vào trước duyệt, Giám thị tự duyệt và Khảo thí từ chối thiếu lý do.

| LOSS | Bằng chứng ở lần chạy này | Còn cần thử xuyên suốt |
|---|---|---|
| 01, 03, 18 | Chromium khôi phục sau crash, hủy giao dịch, giữ và dọn theo biên nhận | Tắt máy thật, xác minh qua hai vai trò |
| 02, 15, 16, 19 | Hồi quy Desktop có nháp và phiên bản cũ | Gõ liên tục, đầy đĩa, xung đột phiên bản, xóa rồi viết lại và đối chiếu DB |
| 04, 06 | Kiểm tra chọn bản và giữ lượt chưa chốt ngoài hàng đợi | Nói thật một và nhiều lượt rồi đối chiếu file chấm |
| 05, 07, 08, 09 | Kiểm tra phát lại, biên nhận, niêm phong và hạn gửi | Cắt mạng khi chuyển Part, khởi động lại, gửi trễ và chặn đóng ca |
| 10, 12, 20 | Kiểm tra ràng buộc máy, vé, phản hồi cũ và gửi lại | Hai laptop, cắt phản hồi sau khi server đã nhận |
| 11 | Trình duyệt kiểm tra chờ, mất mạng và lỗi AI | Hội thoại dùng dịch vụ thật trên PEN401 |
| 13 | API nhiều phòng và test thành phần Web | Đo thời gian cập nhật trên hai giao diện thật |
| 14, 17 | API nhiều phòng, quyền, bù một lần, kiểm thử quy tắc lịch | Chạy từ lỗi dịch vụ thật đến phục hồi trên EXE và xem nhật ký |
