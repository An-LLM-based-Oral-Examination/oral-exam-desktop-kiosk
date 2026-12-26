# Phase 1 — Tích hợp Desktop, Backend và Web

Bản kiểm thử local. Chưa phát hành. Mốc đầu Web/API 8961a0c4, Desktop adfd08e. Phạm vi gồm cả thay đổi Desktop đang có trên máy từ phiên trước. [Tiêu chí nghiệm thu](PHASE1_RECORDING_RECOVERY_ACCEPTANCE.md).

## Luồng đã nối

1. GET /official-exams/tickets/current trả requiredKioskVersion và examConfigVersion. Mặc định cấu hình chính xác 0.3.0, giữ ngưỡng tối thiểu riêng. Đối chiếu ID và Version của cấu trúc đã bàn giao. Nếu chưa phân bộ đề thì dùng cấu trúc kỳ thi. Desktop giữ mốc trong phiên và kiểm tra lại khi tải vé. Sai bản thì đóng, thiếu thông tin thì thử lại. Backend cũng kiểm tra bản ứng dụng khi check-in và bắt đầu.
2. Khi hết giờ, ưu tiên bản đã xác nhận, nếu chưa xác nhận thì chọn bản hoàn chỉnh mới nhất trước hạn theo từng lượt. Bản không đạt khi xét hết hạn có dấu sự cố trong IndexedDB. Chưa từng thu không phát sinh dấu này.
3. POST /official-exams/tickets/{id}/recovery tách UPLOAD_PENDING sau 120 giây từ lúc đưa vào hàng gửi khỏi SYNC_TIMEOUT theo hạn thi. NO_VALID_RECORDING dùng cho bản không hợp lệ. Dữ liệu ngoại tuyến được đọc lại khi có mạng. Các bản cùng loại, cùng vé và trạng thái được xử lý theo nhóm, lưu từng dòng cho từng hash và lượt.
4. Giám thị kiểm tra tại ghế, ghi chú và chuyển. Khảo thí cho gửi bản khóa hoặc từ chối có lý do. Không có bản hợp lệ thì xử lý bằng quyết định kết thúc hoặc từ chối. Quyền gửi không mở quyền sửa. LATE_ALLOWED còn chờ nhận, lỗi từ chối nghiệp vụ khi gửi lại có thể chuyển UPLOAD_REJECTED. Không thay quy tắc bù giờ.
5. GET /official-exams/tickets/{id}/submission trả requiredAnswers sau khi nộp. Desktop so sánh vé, cấu hình, câu, mục, lượt thực tế, mã submission và SHA-256. Nếu thiếu dữ liệu thì giữ bài để đối soát. Không tính các lượt AI chưa sinh.

## Kiểm thử

- Desktop chạy npm run typecheck, npm run build, npm test đạt 304/304 và npm run test:recording-journal đạt 12/12 trong Chromium. Đây là build Electron và renderer, chưa đóng gói EXE.
- Frontend chạy npm run build và Vitest theo nhóm. 21 file đạt 182/182. Sau khi bổ sung test chạy lại 4 file đạt 57/57. Các nhóm có trùng lặp. Log chạy rộng hơn ghi nhận một lỗi ở [Wave2ShiftWorkflow](../../oral-exam-system/frontend/src/components/examination-officer/__tests__/Wave2ShiftWorkflow.test.tsx). Chạy riêng file đạt 13/13. Chưa có kết quả cuối toàn bộ Web.
- Backend chạy dotnet test OralExamination.UnitTests với bộ lọc FullyQualifiedName~OfficialExams|FullyQualifiedName~ExamServiceFault. DB mặc định đạt 1404/1405, thiếu ck_session_distribution ở test PostgreSQL phân bổ đồng thời. Test đó đạt 1/1 trên DB oralexam_phase1_1226_test mới do bộ test tự migrate. Chạy lại toàn bộ nhóm trên DB mới đạt 1405/1405. Không sửa schema DB mặc định.
- git diff --check cả hai repo sạch. Không có migration mới cho thay đổi này.

## Chưa nghiệm thu

- Chưa chạy 20 LOSS với EXE và 3 tài khoản thật. Chưa xác minh sự kiện tới Web trong thời gian thực, R2, mic và AI thật.
- Phiên bản cấu hình dựa trên liên kết cấu trúc của vé. Chưa có snapshot độc lập chống sửa trực tiếp DB hoặc đổi cấu trúc giữa hai lần mở ứng dụng.
- Cần thử mất điện trước khi tạo bản nháp, chỉ còn journal dở. Không coi kết quả kiểm thử bản nháp là bằng chứng cho mọi tình huống crash.
- Khi bị từ chối, bản khóa bị chặn gửi. Còn cần kiểm thử xử lý cuối toàn vé, dọn evidence chưa bàn giao và bản từ chối sau 10 ngày. Không xóa thủ công dữ liệu đang chờ.
- Chưa xác minh toàn bộ các sự cố Windows Agent và xung đột thiết bị qua ba vai trò. Chưa có bằng chứng nghiệm thu production.

## Kịch bản kiểm thử thủ công trên ca riêng

Chuẩn bị vé mới, ca đang mở, một Giám thị được phân phòng, một Khảo thí và Desktop kết nối cùng API. Dùng vé khác nhau cho các quyết định cuối. Không dùng vé đã nộp.

| Thao tác | Kết quả mong đợi |
|---|---|
| Đăng nhập bản sai, bản đúng, ngắt API khi lấy vé | Bản sai báo bản cần dùng và cho đóng. Không xác minh được thì thử lại. Chỉ bản đúng vào kiểm tra thiết bị |
| Thu 3 bản, xác nhận bản 1. Lặp với vé khác không xác nhận, bản 3 còn dở khi hết giờ | Lần đầu nhận bản 1, lần sau nhận bản 2 nếu đã lưu xong trước hạn |
| Để trống một câu, thu lỗi câu khác | Chỉ câu có ghi nhưng không có bản hợp lệ cần kiểm tra |
| Chặn đường gửi audio trên môi trường test, vẫn giữ API giám sát. Đợi trên 120 giây | Sự cố hiện ở ghế Giám thị. Khảo thí chưa thấy yêu cầu đến khi Giám thị xác minh và chuyển |
| Cho phép gửi, mở lại đường truyền | Chỉ gửi đúng bản khóa, nhận xong mới đóng. Đối chiếu hash và lượt ở phản hồi submission |
| Từ chối có lý do trên vé khác | Không được gửi lại bản từ chối, không tự mở quyền làm bài |
| Làm Roleplay nhiều lượt, Writing và nộp cuối | Chỉ báo thành công sau khi khớp biên nhận. Không đếm lượt AI chưa sinh |
| Thoát khẩn cấp, vào đúng máy và vé | Không lặp camera và mic. Chờ duyệt và chủ động bấm tiếp tục nếu còn giờ |

## Danh mục đường dẫn

Các liên kết Web/API dùng bố cục hai repo đặt cạnh nhau trong workspace. Danh mục lấy từ git status tại thời điểm lập báo cáo, gồm cả tài liệu và test từ phiên trước.

### Web/API

- [backend/src/API/appsettings.json](../../oral-exam-system/backend/src/API/appsettings.json)
- [backend/src/Application/Features/OfficialExams/Commands/CheckInExamTicket/CheckInExamTicketCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/CheckInExamTicket/CheckInExamTicketCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Commands/CompleteTicketSection/CompleteTicketSectionCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/CompleteTicketSection/CompleteTicketSectionCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Commands/CreateQuestionAudioUploadAuthorization/CreateQuestionAudioUploadAuthorizationCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/CreateQuestionAudioUploadAuthorization/CreateQuestionAudioUploadAuthorizationCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Commands/SaveWritingDraft/SaveWritingDraftCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/SaveWritingDraft/SaveWritingDraftCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Commands/StartExamTicket/StartExamTicketCommand.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/StartExamTicket/StartExamTicketCommand.cs)
- [backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialExam/SubmitOfficialExamCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialExam/SubmitOfficialExamCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialQuestionAnswer/SubmitOfficialQuestionAnswerCommandHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialQuestionAnswer/SubmitOfficialQuestionAnswerCommandHandler.cs)
- [backend/src/Application/Features/OfficialExams/Common/ExamRecovery.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/ExamRecovery.cs)
- [backend/src/Application/Features/OfficialExams/Common/IncidentCenter.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/IncidentCenter.cs)
- [backend/src/Application/Features/OfficialExams/Common/KioskSecurityOptions.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/KioskSecurityOptions.cs)
- [backend/src/Application/Features/OfficialExams/Common/OfflineDelivery.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/OfflineDelivery.cs)
- [backend/src/Application/Features/OfficialExams/DTOs/OfficialExamDtos.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/DTOs/OfficialExamDtos.cs)
- [backend/src/Application/Features/OfficialExams/DTOs/OfficialExamSubmissionDtos.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/DTOs/OfficialExamSubmissionDtos.cs)
- [backend/src/Application/Features/OfficialExams/Queries/GetMyWorkstationTicket/GetMyWorkstationTicketQueryHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Queries/GetMyWorkstationTicket/GetMyWorkstationTicketQueryHandler.cs)
- [backend/src/Application/Features/OfficialExams/Queries/GetOfficialExamSubmissionStatus/GetOfficialExamSubmissionStatusQueryHandler.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Queries/GetOfficialExamSubmissionStatus/GetOfficialExamSubmissionStatusQueryHandler.cs)
- [backend/src/Infrastructure/DependencyInjection.cs](../../oral-exam-system/backend/src/Infrastructure/DependencyInjection.cs)
- [backend/tests/OralExamination.UnitTests/Features/OfficialExams/KioskVersionPolicyTests.cs](../../oral-exam-system/backend/tests/OralExamination.UnitTests/Features/OfficialExams/KioskVersionPolicyTests.cs)
- [backend/tests/OralExamination.UnitTests/Features/OfficialExams/Mf04V4KioskClockAudioAndWritingTests.cs](../../oral-exam-system/backend/tests/OralExamination.UnitTests/Features/OfficialExams/Mf04V4KioskClockAudioAndWritingTests.cs)
- [backend/tests/OralExamination.UnitTests/Features/OfficialExams/ResumeAndClozeTests.cs](../../oral-exam-system/backend/tests/OralExamination.UnitTests/Features/OfficialExams/ResumeAndClozeTests.cs)
- [backend/tests/OralExamination.UnitTests/Features/OfficialExams/TotIntegrationSyncTests.cs](../../oral-exam-system/backend/tests/OralExamination.UnitTests/Features/OfficialExams/TotIntegrationSyncTests.cs)
- [frontend/src/components/examination-officer/IncidentCenter.tsx](../../oral-exam-system/frontend/src/components/examination-officer/IncidentCenter.tsx)
- [frontend/src/components/official-exams/ExamRecoveryPanel.test.tsx](../../oral-exam-system/frontend/src/components/official-exams/ExamRecoveryPanel.test.tsx)
- [frontend/src/components/official-exams/ExamRecoveryPanel.tsx](../../oral-exam-system/frontend/src/components/official-exams/ExamRecoveryPanel.tsx)
- [frontend/src/components/official-exams/room/roomStatus.ts](../../oral-exam-system/frontend/src/components/official-exams/room/roomStatus.ts)
- [frontend/src/lib/examRecoveryRules.ts](../../oral-exam-system/frontend/src/lib/examRecoveryRules.ts)
- [frontend/src/pages/proctor/ProctorAttendancePage.tsx](../../oral-exam-system/frontend/src/pages/proctor/ProctorAttendancePage.tsx)
- [frontend/src/pages/proctor/RoomReviews.tsx](../../oral-exam-system/frontend/src/pages/proctor/RoomReviews.tsx)
- [frontend/src/pages/proctor/__tests__/proctorRoom.test.ts](../../oral-exam-system/frontend/src/pages/proctor/__tests__/proctorRoom.test.ts)
- [frontend/src/services/examRecovery.service.ts](../../oral-exam-system/frontend/src/services/examRecovery.service.ts)
- [backend/src/Application/Features/OfficialExams/Common/DeliveryRecovery.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/DeliveryRecovery.cs)
- [backend/src/Application/Features/OfficialExams/Common/TicketConfiguration.cs](../../oral-exam-system/backend/src/Application/Features/OfficialExams/Common/TicketConfiguration.cs)

### Desktop

- [docs/V3_RECOVERY_7_PHASES.md](../docs/V3_RECOVERY_7_PHASES.md)
- [scripts/verify-recording-journal-browser.mjs](../scripts/verify-recording-journal-browser.mjs)
- [src/App.tsx](../src/App.tsx)
- [src/components/WritingAnswerPanel.tsx](../src/components/WritingAnswerPanel.tsx)
- [src/services/api.ts](../src/services/api.ts)
- [src/services/offline-draft.ts](../src/services/offline-draft.ts)
- [src/services/session-resume.ts](../src/services/session-resume.ts)
- [src/services/submission-receipts.ts](../src/services/submission-receipts.ts)
- [src/services/turn-sync.ts](../src/services/turn-sync.ts)
- [src/types/official-exam.types.ts](../src/types/official-exam.types.ts)
- [src/types/offline-draft.types.ts](../src/types/offline-draft.types.ts)
- [tests/api-client.test.mjs](../tests/api-client.test.mjs)
- [tests/dk-v41-audit-fixes.test.mjs](../tests/dk-v41-audit-fixes.test.mjs)
- [tests/golive-hardening.test.mjs](../tests/golive-hardening.test.mjs)
- [tests/loss-prevention.test.mjs](../tests/loss-prevention.test.mjs)
- [tests/m4-resilience.test.mjs](../tests/m4-resilience.test.mjs)
- [tests/mf04-contract.test.mjs](../tests/mf04-contract.test.mjs)
- [tests/r1-r5-kiosk-fixes.test.mjs](../tests/r1-r5-kiosk-fixes.test.mjs)
- [tests/r4-r5-writing-item-switch-regression.test.mjs](../tests/r4-r5-writing-item-switch-regression.test.mjs)
- [tests/recording-choice.test.mjs](../tests/recording-choice.test.mjs)
- [tests/session-resume.test.mjs](../tests/session-resume.test.mjs)
- [docs/PHASE1_RECORDING_RECOVERY_ACCEPTANCE.md](../docs/PHASE1_RECORDING_RECOVERY_ACCEPTANCE.md)
