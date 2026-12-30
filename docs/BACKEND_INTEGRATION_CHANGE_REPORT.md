# Báo cáo thay đổi Backend phục vụ Desktop Kiosk

## Đợt 1 · CT6-A đến CT6-D

- Điểm danh mở trước 15 phút, nhận đến đúng phút thứ 10 sau giờ bắt đầu. Backend chỉ trả `checkedInAt` khi đã điểm danh. Desktop xác minh lại trạng thái SCHEDULED và giờ máy chủ sau hạn trước khi báo vắng.
- Khi máy chủ trả FREEZE và HOLD hoặc RESUME_READY, màn khôi phục hiển thị số giây Part và Slot máy chủ giữ lại. ACTIVE dùng hạn mới của máy chủ. Mọi hạn làm bài đều dừng chậm nhất lúc kết thúc ca.
- Khi gửi dữ liệu đã khóa, không báo trễ chỉ vì hết Part. Biên kỹ thuật tới hết 120 giây sau cuối ca chỉ cho đồng bộ dữ liệu hợp lệ. Biên nhận và cơ chế lưu V3 tiếp tục quyết định việc đối soát.
- Audio dùng chung số lượt của Slot. Đổi câu con không cấp thêm lượt. Desktop chặn phát khi hết lượt, Backend vẫn là nơi quyết định lượt nghe.
- Đối chiếu `Common/TicketConfiguration.cs`, hai truy vấn vé, `src/utils/exam-window.ts`, `src/utils/section-runtime.ts`, `src/services/session-resume.ts`, `src/App.tsx` và `src/screens/ExamScreen.tsx`. C2 chưa thay đổi cách tính thời gian chờ AI.

## C1 · Nộp sớm và đóng ứng dụng khi chưa có biên nhận

- Xác nhận nộp cuối bài đi qua `src/screens/ExamScreen.tsx` và `src/App.tsx`. Desktop lưu quyết định trong nhật ký V3, không mở lại bài để sửa. Backend chốt các Slot và Part còn mở trong SubmitOfficialExam. Chuyển Part giữa bài vẫn theo luồng cũ.
- Sau 15 giây chưa có xác nhận, Desktop đọc lại quyết định, lịch chuyển Part còn chờ và kiểm tra nội dung bài viết, bản ghi đang chờ bằng `src/services/section-journal.ts`. Khi đóng, kiểm tra lại lần nữa. Lỗi lưu hoặc dữ liệu không đọc được thì giữ màn hình chờ và Thoát khẩn cấp. Đóng ứng dụng dừng gửi bài.
- Khi đăng nhập lại đúng máy, đúng vé, `src/services/api.ts` gửi cả `X-Kiosk-Sealed: 1` và `X-Kiosk-Final: 1` tới check-in. Cập nhật API trước Desktop. CheckInExamTicketCommandHandler chỉ chuyển phiên ACTIVE đã gắn máy sang SEALED_SYNC hoặc SYNC_ONLY. Không cấp lại quyền thi, không bỏ qua HOLD hay đổi máy. Header cũ đứng riêng giữ nguyên nghĩa.
- Với SEALED_SYNC sớm, Common/OfflineDelivery.cs dùng mốc Backend nhận bàn giao trong AuditLogs để thu hẹp hạn ghi nhận. Mốc này không chứng minh được thời điểm bấm nộp khi mất mạng. Vẫn kiểm tra chữ ký, thiết bị, thời hạn câu và ca. 15 giây không thay đổi cửa sổ kỹ thuật 120 giây sau cuối ca hay quy trình 05-A.
- Chỉ thông báo thành công khi đối soát đủ biên nhận. Chưa triển khai luồng xử lý vé cũ song song với ca mới (C1.3).

## M4 · Chấm một lần cho cả hội thoại

- Giữ nguyên POST finish-roleplay và dữ liệu mã hóa V3. Khi hết Slot hoặc Part, App.tsx ghi quyết định kết thúc theo đúng phạm vi đã hết giờ sau khi xử lý ghi âm. roleplay-journal.ts đợi hàng đợi bản ghi của câu trống rồi mới gửi. Chỉ chuyển sealed sang received sau khi API xác nhận. HTTP 409 ROLEPLAY_RECEIPTS_PENDING giữ nguyên quyết định để thử lại, không cản đồng bộ câu khác.
- Backend kiểm tra chuỗi lượt, biên nhận và sự cố theo câu. Có thể chấm câu đã chốt trong lúc vé còn IN_PROGRESS. Chốt hội thoại không xác nhận đã nộp cả vé, không cho phép xóa bản ghi, không trả điểm hoặc cấp thời gian làm bài. Không thay đổi định dạng lưu, thời hạn lưu và điều kiện dọn dữ liệu V3.
- Kiểm tra bằng tests/recording-choice.test.mjs, tests/dialogue-browser.mjs và RoleplayRecoveryPostgresTests.cs. Kiểm thử giọng thật với EXE và kiểm tra đối soát cuối vé thuộc M5.

## M3 · Hội thoại chưa chốt và đồng hồ

- GET trạng thái vé và dữ liệu khôi phục trả thêm turnSubmittedAtUtc, roleplayFinished trong followUps. Giờ máy chủ và hạn vé, Part, Slot vẫn nằm trên trạng thái vé. App.tsx đối chiếu đúng ticketId, questionId, submissionId và phạm vi đang thi.
- Lưu quyết định kết thúc trong roleplay-journal.ts. Gửi hết audio đang chờ rồi gọi finish-roleplay. Cờ hiển thị roleplayFinished cục bộ không thay cho xác nhận API. Thử lại quyết định này an toàn. Lệnh thủ công chốt Slot, Part hoặc nộp khi vẫn còn hội thoại trả 409 ROLEPLAY_IN_PROGRESS. Không mở lại mic khi đã chốt.
- useRoleplaySession.ts giữ khóa qua cả hai mốc chờ. TimedRoleplay.tsx hiển thị thông báo tại hội thoại và yêu cầu xác nhận rõ ràng. Kiểm thử tại tests/dialogue-browser.mjs.
- Giữ nguyên HOLD theo CT-6. Khoảng lỗi dịch vụ Roleplay được kiểm chứng trên máy chủ và khấu trừ phần trùng với HOLD. Không tự cộng giây dựa vào thời gian hiển thị ở Desktop.

## M2 · Đối soát từng lượt Roleplay

- Triển khai Backend trước Desktop. Trong `seal` của yêu cầu cấp quyền và nộp bản ghi, lượt con dùng thêm `followUpIndex` và `parentSubmissionId`. Lượt gốc và Writing giữ chuỗi V3. Lượt con ký UTF-8 của `ticket|question|item-hoặc--|sha256|elapsedMs|followUpIndex|parentSubmissionId`, GUID và mã băm viết thường. Mục con trống dùng đúng một dấu `-`.
- Với lượt 3, chỉ số là 2 và mã cha là submissionId của lượt 2. Gửi lại cùng dấu niêm phong. Backend kiểm tra phiên máy, mốc neo, hạn, lượt trước đã xác minh và có phản hồi. Khi chỉ đồng bộ, GET trạng thái vé trả dữ liệu đối chiếu trong followUps, không cấp nội dung đề hay quyền hỏi tiếp.
- Khi phục hồi bản đã xin quyền hoặc đã upload, Desktop đối chiếu vé, câu, mục con, chỉ số, cha và SHA-256 trước khi gửi lại. Lưu biên nhận trước khi xóa bản chờ. Sai bằng chứng thì giữ bản mã hóa. Giữ nguyên thời hạn lưu và điều kiện dọn V3.
- Xem electron/preload.ts, src/App.tsx, src/services/offline-draft.ts, turn-sync.ts, roleplay-journal.ts và tests/recording-choice.test.mjs, tests/dialogue-browser.mjs.

## M1 · Gửi Writing đã khóa và xác nhận V3

- Khi khóa bài, Desktop giữ văn bản, phiên bản nháp, mã kiểm tra và bằng chứng thời gian đã lưu. Sau hạn sớm nhất của vé, ca, Part hoặc Slot, gửi trực tiếp bản đã khóa đến PUT answers. Không thay dấu niêm phong bằng giờ kết nối lại. Nội dung đã có trên máy chủ có thể chốt theo đường nháp trùng khớp.
- PUT answers trả thêm `writingSha256` cho Writing, kể cả khi gửi lại. SYNC_ONLY và SEALED_SYNC ẩn toàn văn. Desktop kiểm tra RECORDED, mã vé, câu, mục con, lượt, mã bài và SHA-256 của văn bản UTF-8 sau trimEnd. API cũ thiếu hash phải trả đúng toàn văn. Khi thiếu hoặc mâu thuẫn, giữ bài tại máy. Cập nhật Backend trước Desktop.
- Hết giờ không cho viết thêm. Máy chủ quyết định có nhận gói cũ đến hết giây +120 của ca đang mở hay không. Đóng ca không đồng nghĩa đã nhận gói. Nếu sự cố upload còn trỏ tới nội dung khác, giữ trạng thái cần đối soát 05-A. Lỗi chấm sau khi audio đã xác minh không làm mất biên nhận.
- Điểm kiểm tra trong Desktop gồm src/App.tsx, src/services/loss-prevention.ts, api.ts và offline-draft.ts. Test trong tests/loss-prevention.test.mjs, api-client.test.mjs và recovery-archive.test.mjs. Không thay đổi thời hạn giữ dữ liệu V3.

## M0 · Hợp đồng V3 sau khi đồng bộ develop 44ea3aaa

- API trả storageNamespace theo vé và ca. src/services/api.ts và storage-scope.ts đối chiếu với vé. Trường recoveryNamespace vẫn dùng nội bộ cho kho mã hóa cũ. Không đổi tên thư mục hay khóa mã hóa của bài đang khôi phục. Nếu có nhiều vùng cùng chứa bài của vé thì dừng và báo Giám thị.
- src/services/submission-receipts.ts đối chiếu requiredAnswers. RECEIVED cần đúng mã bài và dấu kiểm tra nội dung. UNANSWERED là bỏ trống. MISSING_EVIDENCE chặn xác nhận và dọn dữ liệu. NOT_ATTEMPTED chỉ phục vụ tương thích biên nhận cũ. Giữ V3 khi không đủ bằng chứng.
- Kiểm thử hợp đồng trong tests/api-client.test.mjs và tests/recovery-archive.test.mjs. Khi nghiệm thu EXE cần kiểm tra lại bài cũ sau nâng cấp và phát dở khi ứng dụng bị đóng.

## MF-04 · 07–08 · Quyết định cần triển khai và kiểm thử

**07.1-A và 07.2-C.** Máy chủ xác nhận điểm danh của Giám thị từ 15 phút trước giờ ca đến đúng 10 phút sau giờ bắt đầu theo lịch. Ca 09:00 nhận từ 08:45:00 đến 09:10:00. Sau mốc này, sinh viên chưa được điểm danh thấy “Đã hết thời gian điểm danh. Bạn không thể tham gia ca thi này.” và có thể đóng ứng dụng. Áp dụng cả khi đã vào Lobby. Giám thị và Khảo thí thấy **Vắng thi**, không có thao tác đề nghị, duyệt hoặc mở lại. Điểm 0 được chốt theo quy trình sau ca. Giờ tạo vé, kiểm tra thiết bị và mở đề không thay thế giờ điểm danh.

**07.3-A.** Người đã điểm danh hợp lệ vẫn được chuẩn bị thiết bị và bắt đầu khi đủ điều kiện trước giờ kết thúc ca. Bắt đầu lúc 09:45 với đề 60 phút, ca hết 10:30 thì chỉ còn 45 phút. Đến cuối ca chưa bắt đầu và không có sự cố thì ghi **Không làm bài**, 0 điểm, vẫn tính có mặt. Nếu có sự cố cần xem xét thì theo 05A. Bài đã bắt đầu nhưng bỏ trống được xử lý riêng. Giới hạn điểm danh không chặn khôi phục cùng bài hoặc đối soát bản đã khóa.

**08-B.** Chỉ chuyển sang một chính sách thời gian sau khi hết ca hoạt động và xử lý xong các phiên khôi phục đang mở. Giữ nguyên lịch sử, dữ liệu chờ và kết quả cũ. Khi lỗi hệ thống hoặc hạ tầng phòng đã xác minh khiến sinh viên không thể làm bài, bảo lưu phần thời gian còn lại trong giới hạn ca. Không giới hạn 5 phút, không vượt cuối ca. Lỗi cá nhân hoặc chưa rõ nguyên nhân vẫn tính giờ thực. Đồng bộ cả vé, Part, Slot và Roleplay. Mốc 120 giây của V3 dành cho gửi bài đã khóa. Sau mốc đó, áp dụng 03B khi ca còn mở và đủ bằng chứng, 04A khi ca đã đóng. Không mở lại quyền sửa bài.

Các mục trên là tiêu chí nghiệm thu. Những lần thử trước đây chưa xác nhận các thay đổi này.

## MF-04 · 06-A · Rời Roleplay khi AI chậm và quay lại đúng lượt

**Đã chốt về điều hướng.** Hội thoại tự động bình thường khóa chuyển Task từ khi sinh viên bắt đầu nói đến khi kết thúc hội thoại. Ngoại lệ này giúp sinh viên làm tiếp khi AI bị gián đoạn, đồng thời tránh hai Task cùng sử dụng micro.

1. **Task 2 đang chờ AI.** Tính từ lúc chốt lượt nói, bao gồm gửi bài, nhận dạng lời nói, tạo phản hồi và tạo giọng. Thử lại không đặt lại mốc. Từ giây 15, chỉ cho tạm rời nếu vẫn chưa thể đối thoại, bản ghi đã lưu an toàn theo V3, không đang thu hoặc phát và quy tắc Part cho phép đến Task khác. Không chốt Task 2, mở lại phần đã khóa hay cấp lượt ghi mới. Đồng hồ tiếp tục chạy khi còn Task làm được.
2. **Sinh viên sang Task 3.** Có mạng trở lại chỉ cho phép tiếp tục đồng bộ. Chỉ báo sẵn sàng khi có phản hồi sử dụng được đúng vé, Part, Task và lượt. Với Audio Only, còn thiếu tiếng thì chưa sẵn sàng. Không hiện nội dung trả lời trong thông báo. Không tự phát, bật micro, chuyển màn hình hoặc dùng lượt nghe.
3. **Quay lại.** Sinh viên tự chọn Task 2 và bấm **Resume conversation**. Kiểm tra lại quyền, thời gian và lượt trước khi tiếp tục. Không tự mở hội thoại nếu đã hết hạn, bị đình chỉ hoặc đã chốt.

**06.1-A đã chốt · Thông báo không ngắt lượt nghe.** Giữ dấu sẵn sàng tĩnh trên tab và sơ đồ bài thi. Tách việc nhận phản hồi khỏi việc hiện thông báo. Kiểm tra lại trạng thái ngay trước khi hiển thị.

| Sinh viên đang làm gì ở Task 3? | Xử lý khi Task 2 có phản hồi |
|---|---|
| Đang bật mic, thu âm, dừng thu hoặc lưu bản ghi | Hoãn thông báo. Nếu sau khi lưu chuyển thẳng sang chọn bản ghi thì tiếp tục hoãn. |
| Nghe audio đề hoặc nghe lại bản thu | Chờ phát hết hoặc sinh viên tự dừng để giữ mạch nghe. Không tự tạm dừng, tua lại hoặc tiêu hao thêm lượt. Kiểm tra lại trước khi báo. Nếu đang chọn bản thu thì tiếp tục hoãn đến khi xong bước Confirm hoặc rời hợp lệ. |
| Chọn bản thu, chờ Confirm hoặc đang xác nhận | Giữ nguyên lựa chọn và con trỏ. Đợi hoàn tất hoặc rời bước này hợp lệ. Không tự xác nhận. |
| Đọc đề hoặc đã xong thao tác trên | Báo nhẹ một lần bằng ngôn ngữ bài thi, ví dụ “Task 2 is ready. Return when you’re ready.” Không phát âm báo, mở hộp thoại hay lấy tiêu điểm. |

Nếu nhiều điều kiện trùng nhau, đợi đến khi tất cả đều an toàn. Gộp phản hồi lặp theo vé, Task và lượt. Hủy thông báo chờ nếu sinh viên đã quay lại, lượt bị thay thế, phiên bị giữ, hết giờ, bị đình chỉ hoặc bài đã chốt. Không trì hoãn cảnh báo bắt buộc như hết giờ hay đình chỉ.

**Điểm rà soát trên nhánh Roleplay.** [useRoleplaySession](../src/hooks/useRoleplaySession.ts) quản lý trạng thái theo Task và mốc chờ. [App.tsx](../src/App.tsx) lưu phản hồi theo câu nhưng còn gọi `setNotice` ngay khi phản hồi đến ở Task khác. Đối chiếu [ExamScreen](../src/screens/ExamScreen.tsx), [trình phát đề](../src/components/QuestionStimulusPanel.tsx) và [chọn bản ghi](../src/components/RecordingReview.tsx) trước khi hiện thông báo. Đây là yêu cầu cần kiểm thử, chưa xác nhận chạy trên EXE.

**Nghiệm thu RP-11 và RP-14.** Thử rời ở 14,9 giây, 15 giây và khi chưa lưu xong. Khôi phục mạng trước khi có phản hồi, sau đó trả cùng một phản hồi hai lần khi đang thu → nghe lại → Confirm. Chỉ báo một lần sau khi thao tác kết thúc. Thử riêng audio đề còn một lượt, sinh viên đã tự quay lại và hết giờ trong lúc chờ.

## 28/12/2026 · Hội thoại Roleplay và biên nhận V3

Hai repo dùng nhánh `feat/roleplay-conversation`. Web/API dựa trên `4c6b6763`, Desktop dựa trên `18dbdb6`. Các thay đổi dưới đây đang ở máy phát triển.

P5 ngày 28/12 đã chạy EXE local với API, PostgreSQL, MinIO và dịch vụ AI thật. Đầu vào dùng file tiếng qua micro mô phỏng. Đã đối soát 11 vé nộp thành công với 16 bản ghi được xác minh và không còn bản chờ trên các vé này. Có một lần thử khôi phục tiếng kèm chữ chưa hoàn tất bước chốt. Xem `docs/AI_ROLEPLAY_P5_NGHIEM_THU.md` trong thư mục tài liệu chung của workspace. Chưa nghiệm thu giọng thật, thiết bị thi và toàn bộ 20 LOSS.

**Đợt A sau lần thử trên.** Chế độ kết hợp tính chung 15 giây cho tải, giải mã và chờ xác nhận phát. Khi chỉ dùng chữ, Desktop ghi `text-only` theo vé và phản hồi trong cache mã hóa, không gửi `COMPLETED` và không tạo bản nộp. Giao thức V3 giữ nguyên. Chạy `node tests/dialogue-browser.mjs --load` để thử ba chế độ và 4.500 lượt với API mô phỏng. Bản portable mới cổng 5147 chỉ được kiểm tra tĩnh. Xem [kế hoạch hai đợt](../../docs/PLAN_AI_ROLEPLAY_HOI_THOAI_TU_DO.md) và [bằng chứng Đợt A](../../docs/AI_ROLEPLAY_P5_NGHIEM_THU.md#dot-a) trong workspace.

### Nhận vé và tương thích

- Desktop gửi `X-Roleplay-Protocol: 1` khi lấy vé hiện tại và Start. Backend kiểm tra khả năng này khi có Slot hội thoại mới. Đề cũ thiếu `responseMode` giữ quy tắc cũ. Không tự chuyển vé đang thi sang chế độ mới.
- `roleplayResponseMode` nhận `TEXT_ONLY`, `AUDIO_ONLY` hoặc `AUDIO_AND_TEXT`. `roleplayFinished` báo câu đã chốt. Desktop không dùng giới hạn lượt để điều khiển hội thoại mới.
- Nếu `RequiredVersion` để trống, Backend so sánh với `MinimumSupportedVersion` và trả về số phiên bản của bản đã được duyệt. Nếu cấu hình bản cụ thể, ứng dụng phải khớp chính xác. Quy tắc này độc lập với `examConfigVersion` của vé.

### Hợp đồng trên đường dẫn `/api/v1/official-exams/tickets/{ticketId}`

| POST | Dữ liệu và hành vi |
| --- | --- |
| `submissions/{submissionId}/next-followup` | Yêu cầu phản hồi theo đúng lượt đã nộp. Với AUDIO_ONLY, nội dung lời AI được ẩn khỏi phản hồi và dữ liệu vé. |
| `submissions/{submissionId}/roleplay-audio` | Trả `audioBase64`, `contentType`, `playbackState`. Tải xong và giải mã được mới báo bắt đầu phát. |
| `submissions/{submissionId}/roleplay-playback` | Gửi `playbackState` bằng `PLAYING` hoặc `COMPLETED`. Không gửi vị trí từng giây. Chỉ khôi phục lượt đang phát dở khi đã được duyệt và dùng quyền thi tiếp. |
| `questions/{questionId}/finish-roleplay` | Chốt theo vé và câu, gọi lặp an toàn. Lưu quyết định trên máy trước, chờ gửi xong bản ghi của câu rồi mới đồng bộ quyết định chốt. Không dùng thao tác này để xác nhận nộp toàn bài. |

### Đối soát

`totalSubmissions` phải bằng số ID bài nộp trong `requiredAnswers`. Ví dụ, bảy lượt nói của một hội thoại có bảy biên nhận và một kết quả chấm. Lời cuối của AI không tự sinh một lượt bỏ trống. Chỉ đối soát sau khi có `submittedAt`, đúng phiên bản cấu hình và đủ biên nhận, kể cả vé đã hậu kiểm. Không tính lại mốc dọn 10 ngày vì đổi trạng thái chấm.

### Tra cứu mã và kiểm thử

- Desktop dùng `src/services/api.ts`, `src/services/roleplay-journal.ts`, `src/components/TimedRoleplay.tsx`, `src/hooks/useRoleplaySession.ts`, `src/services/submission-receipts.ts`. Kiểm tra bằng `npm test` và `node tests/dialogue-browser.mjs`. Bài chạy Chrome dùng âm thanh và API mô phỏng.
- Web/API dùng `backend/src/API/Controllers/v1/OfficialExamSubmissionsController.cs` và `backend/src/Application/Features/OfficialExams/` với `Commands/RoleplayAudio/RoleplayActionCommand.cs`, `Common/SessionRecovery.cs`, `Queries/GetOfficialExamSubmissionStatus/GetOfficialExamSubmissionStatusQueryHandler.cs`. Migration là `20261228160000_TimeBasedRoleplay`.
- Backend giới hạn 14 MiB audio mỗi yêu cầu chấm. Hội thoại dài được phân tích theo lô nguyên lượt, chấm một lần và gắn cờ hậu kiểm. Nếu một bản ghi riêng vượt giới hạn thì chuyển sang Giảng viên xử lý.
- Đợt B cần kiểm thử giọng thật, mất điện giữa phát và xác nhận, đổi thiết bị, đồng hồ khi dịch vụ gặp lỗi sát hạn, hội thoại dài và toàn bộ LOSS trên EXE kết nối API thật.

## Báo cáo trước đó

> Cập nhật ngày 07/12/2026
> Phạm vi: các thay đổi Backend được Desktop Kiosk sử dụng trực tiếp cho DK-11 và MF-04 V4.1.  
> Trạng thái Git: báo cáo từ working tree hiện tại; chưa stage, chưa commit, chưa push.

## 1. Ranh giới hợp đồng và quyền thay đổi

Hợp đồng `HUONG_DAN_TICH_HOP_MF04_V4_1_DESKTOP_KIOSK.md`, Mục 0.1, ghi rõ:

- `oral-exam-desktop-kiosk/**`: team Desktop được toàn quyền thi công.
- `backend/**`: **CẤM sửa**; mọi lệch DTO hoặc route phải báo Team Leader đối chiếu contract.
- `frontend/**`: **CẤM sửa**.
- Phải giữ nguyên BYOD lock, `Oes.WindowsAgent`, `setContentProtection`, Electron sandbox và cơ chế không lưu token ra plain disk.

Trong hội thoại sau đó, chủ dự án đã cấp quyền rõ ràng: **“Tôi cho phép bạn điều chỉnh backend để phát triển tiếp”** và tiếp tục **approve thay đổi backend**. Vì vậy, các thay đổi dưới đây được thực hiện theo quyền bổ sung của chủ dự án, nhưng là ngoại lệ so với ranh giới ban đầu của tài liệu member. Chúng cần được Backend owner review trước khi nhập vào nhánh chung.

## 2. Vì sao phải bổ sung Backend

Desktop không thể tự bảo đảm các quy tắc V4.1 chỉ bằng UI hoặc IndexedDB:

1. Slot timer và trạng thái Slot phải do server làm nguồn sự thật để chống sửa giờ máy, đổi máy và retry.
2. Giới hạn lượt nghe audio phải tăng nguyên tử trên Backend; bộ đếm trong Desktop có thể bị xóa hoặc can thiệp.
3. Hai câu con của cùng câu hỏi phải có `questionItemId` trong khóa dữ liệu, nếu không audio/câu trả lời có thể ghi đè nhau.
4. Writing draft cần version/hash phía server để phát hiện replay hoặc bản nháp cũ.
5. Writing là câu trả lời văn bản, không được tạo audio giả chỉ để đi qua pipeline chấm cũ.
6. URL tải media R2 private phải ngắn hạn và chỉ cấp cho đúng vé, đúng device/session.
7. Check-in, ticket state và heartbeat phải cùng trả trạng thái runtime để Desktop phục hồi sau mất mạng hoặc mở lại app.

## 3. Ma trận móc nối Backend ↔ Desktop

| Năng lực | Backend đã bổ sung/thay đổi | Desktop sử dụng | Lý do cần Backend |
| --- | --- | --- | --- |
| Hoàn thành Slot | `POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/complete`; `CompleteKioskSlotCommandHandler` | `apiClient.completeSlot()`; `App.completeActiveSlot()` | Server khóa Slot, tính carry-over trong cùng Section và mở Slot kế tiếp |
| Đồng hồ và phục hồi Slot | `ticket_slot_states`, `KioskRuntimeGuard.ReconcileExpiredRuntimeAsync`; ticket state và heartbeat trả `activeSlotId`, `slotStates` | Đồng hồ Slot, heartbeat và chọn câu theo `activeSlotId` | Không tin đồng hồ local; phục hồi đúng trạng thái sau sleep/mất mạng |
| Giới hạn lượt nghe | `POST .../slots/{slotId}/consume-audio-play`; bộ đếm và `clientAttemptId` idempotent | `apiClient.consumeSlotAudioPlay()` trước khi giải mã/phát audio | Chống reset bộ đếm ở client và chống double count khi retry |
| Writing autosave | `PUT .../questions/{questionId}/writing-draft`; lưu `draftVersion`, hash, thời gian | `apiClient.saveWritingDraft()`; Ctrl+S và autosave trong `ExamScreen` | Đồng bộ nháp có version, phát hiện stale/replay và hỗ trợ phục hồi |
| Nộp Writing | `SubmitOfficialQuestionAnswer` nhận `writtenAnswerText`, `draftVersion`, audio nullable | `App.saveWritingAnswer(..., true)` gửi câu trả lời không audio | Writing không cần R2/audio; vẫn tạo submission và grading job hợp lệ |
| Câu hỏi nhiều ý | `exam_question_items`; submission và authorization nhận `questionItemId`; unique key gồm item | IndexedDB key, upload authorization, turn sync và submit đều gửi `questionItemId` | Ngăn câu con 1 và câu con 2 ghi đè audio/submission của nhau |
| Media R2 private | `POST .../tickets/{ticketId}/media-urls`; presigned URL 5 phút cho stimulus/item TTS | Lobby gọi `refreshMediaUrls()`, Electron Main tải và IndexedDB mã hóa cache | Renderer không giữ quyền truy cập storage rộng; URL hết hạn có thể cấp lại an toàn |
| Runtime khi check-in | `CheckInExamTicketCommandHandler.EnsureKioskRuntimeAsync` tạo Section/Slot state lần đầu | Nhận runtime sau check-in và mở đúng Slot đầu tiên | Mỗi vé cần state riêng, không thể suy từ cấu trúc đề ở client |
| Ticket/state/heartbeat DTO | Bổ sung Section, Slot, item, writing draft, media pre-cache và deadline | Parser additive trong `src/services/api.ts` | Desktop dùng cùng snapshot server ở login, recovery và heartbeat |
| Chấm bài Writing | `OfficialExamGradingWorker` dùng `WrittenAnswerText` làm transcript đầu vào, bỏ Whisper/R2 cho Writing | Không có call trực tiếp; kết quả phát sinh từ submission của Desktop | Writing vẫn đi qua rubric/AI grading mà không tạo audio giả |
| Fixture phát triển | Seeder tạo 1 Section, Oral Slot 2 items và Writing Slot; reset runtime vé test | Runner `npm run test:e2e:v41` | Có dữ liệu lặp lại được để kiểm thử luồng V4.1 |

## 4. Thay đổi persistence và migration

Migration `20261202141707_AddOfficialExamKioskV41Runtime` hiện thực các thay đổi sau:

- Thêm bảng `exam_structure_sections`.
- Thêm bảng `exam_structure_slots`.
- Thêm bảng `exam_question_items`.
- Thêm bảng `ticket_section_states`.
- Thêm bảng `ticket_slot_states`.
- Thêm `structure_slot_id` vào mapping câu hỏi trong đề.
- Thêm `exam_started_at`, `exam_deadline_utc` vào vé.
- Thêm `question_item_id`, `written_answer_text`, `draft_version`, `draft_content_hash`, `draft_saved_at` vào submission.
- Thay unique index submission để phân biệt `(ticket, question, questionItem, followUpIndex)`.

Các entity nằm trong:

- `Domain/Entities/OfficialExamKioskRuntime.cs`
- `Domain/Entities/OfficialExamKioskRuntime.Extensions.cs`

EF mapping nằm trong `OralExamDbContext.OfficialExamV41.cs`; `IApplicationDbContext` và `OralExamDbContext` expose các `DbSet` tương ứng.

## 5. API và application layer đã thay đổi

### 5.1. Endpoint runtime mới

`OfficialExamKioskController` hiện có bốn endpoint V4.1:

1. `POST tickets/{ticketId}/slots/{slotId}/complete`
2. `POST tickets/{ticketId}/slots/{slotId}/consume-audio-play`
3. `PUT tickets/{ticketId}/questions/{questionId}/writing-draft`
4. `POST tickets/{ticketId}/media-urls`

Tất cả đi qua `KioskRuntimeGuard.LoadAsync`, yêu cầu đúng student, vé, device, kiosk session, trạng thái vé và ca thi. Các thao tác thay đổi runtime chạy qua `ExecuteTicketDecisionAsync` để serialize quyết định trên cùng vé.

### 5.2. Endpoint cũ được mở rộng additive

- Check-in khởi tạo runtime V4.1 nếu vé có cấu trúc Section/Slot; vé legacy không có Section giữ luồng cũ.
- `GET tickets/current`, ticket state và heartbeat trả thêm deadline, active Section/Slot, `sectionStates`, `slotStates`, items, writing draft và media pre-cache khi có.
- Audio upload authorization và submit answer nhận thêm `questionItemId`.
- Submit answer nhận Writing với audio/hash nullable.
- Object key audio có thêm `questionItemId` để tách file các câu con.

## 6. Security và failure cases

Các chốt đang có trong Backend:

- Bắt buộc bound device và `X-Kiosk-Session-Token` cho runtime endpoint.
- `SLOT_LOCKED` khi thao tác Slot không còn `IN_PROGRESS`.
- `AUDIO_PLAY_LIMIT_EXCEEDED` khi quá số lượt nghe.
- `STALE_DRAFT_VERSION` khi client gửi bản Writing cũ.
- `DRAFT_VERSION_CONTENT_MISMATCH` khi cùng version nhưng khác hash.
- `QUESTION_NOT_WRITING` khi dùng Writing endpoint cho loại câu khác.
- `questionItemId` tham gia unique key và object key audio.
- Media endpoint chỉ sinh presigned download URL ngắn hạn từ object key đã gắn cấu trúc đề.

## 7. Kiểm thử đã bổ sung

- `OfficialExamKioskRuntimeModelTests`: mapping, unique key, tách item và chuyển Slot hết hạn.
- `OfficialExamGradingWorkerWhisperAndR2Tests`: Writing đi thẳng vào grading, không bắt buộc Whisper/R2.
- `DomainEntitiesAndDbContextTests`: entity và table mapping mới.
- `DevelopmentDataSeederTests`: fixture V4.1.
- Các test handler/runtime targeted đã được chạy ở checkpoint trước; Desktop hiện `npm run verify` PASS và 90/90 tests PASS ngày 03/12/2026.

E2E V4.1 thật đã PASS ngày 03/12/2026 bằng Electron + API source + PostgreSQL 16 + Cloudflare R2 private. Artifact: `tmp/e2e-v41-2026-12-03T02-37-27.601Z`. Runner xác nhận hai câu con không ghi đè audio, media cache/lượt nghe, Writing Ctrl+S, complete Slot/Section và trạng thái `SUBMITTED`; report không có HTTP/CORS error.

## 8. Phạm vi cần Backend owner review trước khi merge

1. Tên bảng/cột/index và migration có khớp nhánh Backend V4.1 chính thức của member hay không.
2. Contract lỗi RFC 7807 cho `SLOT_LOCKED`, audio limit và draft conflict.
3. Carry-over chỉ giữa Slot trong cùng Section; Section không carry-over.
4. Concurrency của complete Slot, consume audio và autosave Writing trên PostgreSQL thật.
5. Quy tắc grading cho Writing và rubric đầu vào.
6. Chính sách cấp media URL và object key R2 production.
7. Seeder chỉ chạy development và không reset dữ liệu production.

## 9. Nhật ký cập nhật

| Ngày | Thay đổi | Backend | Desktop liên quan | Kiểm chứng |
| --- | --- | --- | --- | --- |
| 02/12/2026 | Bổ sung runtime V4.1, schema, endpoint Slot/Writing/Media, DTO và fixture | Các file liệt kê tại Mục 3–7 | API client, IndexedDB v4, ExamScreen và App state machine | Backend targeted tests và Desktop quality gate tại checkpoint phát triển |
| 03/12/2026 | Sửa Desktop không tự vượt từ Oral sang Writing trước khi complete Slot; thêm runner E2E V4.1 | Không sửa Backend | `App.tsx`, `scripts/e2e-v41.mjs`, tests và plan | `npm run verify` PASS, 90/90 tests; E2E thật BLOCKED do thiếu runtime fixture/env |
| 03/12/2026 | Tạo báo cáo truy vết Backend ↔ Desktop và xác nhận ranh giới hợp đồng | Không sửa Backend | Tài liệu này | Đối chiếu contract V3/V4.1 và working-tree diff |
| 03/12/2026 | Gắn media fixture private cho Oral Slot V4.1: object key `development/kiosk-v41/stimulus.wav`, giới hạn 2 lượt nghe; thêm assertion seeder | `DevelopmentDataSeeder.cs`, `DevelopmentDataSeederTests.cs` | Lobby pre-cache, `refreshMediaUrls()`, Electron Main private download và `consumeSlotAudioPlay()` | IMPLEMENTED; chờ targeted test, upload R2 và E2E runtime |
| 03/12/2026 | Lần upload fixture đầu tiên qua `CloudflareR2StorageService.UploadFileAsync` bị R2 từ chối `STREAMING-AWS4-HMAC-SHA256-PAYLOAD-TRAILER`; chuyển công cụ fixture sang presigned PUT, đúng đường upload Desktop đang dùng | Không sửa production service; chỉ công cụ tạm trong `tmp/` | Cùng cơ chế presigned PUT của Electron Main | Lần đầu FAIL; chờ xác minh upload presigned và metadata |
| 03/12/2026 | Upload fixture audio WAV lên R2 thành công; chạy E2E phát hiện Desktop chưa khởi tạo `questionItemId` khi câu hỏi được mở sau check-in, khiến object key rơi về khóa legacy và xung đột SHA-256 với audio cũ | Không sửa Backend ở bước chẩn đoán này | Sửa dependency khởi tạo item trong `App.tsx`; runner lưu RFC 7807 body và ảnh lỗi | Fixture R2 PASS; E2E lần 1 FAIL có bằng chứng 409 `AudioHashMismatch`; đang chạy lại sau fix |
| 03/12/2026 | E2E đi qua 2 câu Oral và media R2 nhưng Writing autosave bị PostgreSQL chặn vì handler dùng `grading_status=draft` trong khi constraint cũ chưa cho phép `draft`; mở rộng constraint và tạo migration sửa schema | `OralExamDbContext.cs`, migration corrective và snapshot tương ứng | `PUT .../writing-draft` từ `saveWritingDraft()`; khi finalize, submit answer đổi trạng thái sang `pending` và tạo grading job | Oral multi-item PASS, media R2 PASS; Writing FAIL có bằng chứng constraint; đang tạo/chạy migration và E2E lại |
| 03/12/2026 | Sửa preflight fail-closed nhận diện uniqueness V4.1: khi schema có `question_item_id`, kiểm tra trùng theo `(ticket, question, item, followUpIndex)`; schema legacy vẫn dùng khóa cũ | `PostgresSchemaReconciler.cs` | Cho phép hai câu con hợp lệ cùng câu cha tồn tại sau E2E, vẫn chặn bản ghi trùng thật | API startup trước fix FAIL; sau fix targeted tests và API startup/health PASS |
| 03/12/2026 | Hoàn tất corrective migration cho `grading_status='draft'` và preflight uniqueness theo `question_item_id` | `OralExamDbContext.cs`, migration `AllowOfficialExamWritingDraftStatus`, snapshot, `PostgresSchemaReconciler.cs`, model/reconciler tests | Writing autosave/finalize và nhiều câu con V4.1 | Backend targeted model/reconciler `18/18` PASS; API health `Healthy`, migration + preflight PASS |
| 03/12/2026 | Nghiệm thu fixture V4.1 có media R2 private và toàn bộ runtime | Seeder + R2 fixture development; không thêm endpoint production | `refreshMediaUrls`, media cache, consume play, audio theo `questionItemId`, Writing draft/finalize, Slot/Section submit | `npm run test:e2e:v41` PASS; artifact `tmp/e2e-v41-2026-12-03T02-37-27.601Z` |
| 03/12/2026 | Nghiệm thu DK-11 trên API/DB thật; Backend không cần sửa thêm | Không sửa Backend ở bước này | Version gate và emergency challenge từ EO tới Desktop | `npm run test:e2e:dk11` PASS `426`, fail-closed, wrong code/device, expiry, success và replay; artifact `tmp/e2e-dk11-2026-12-03T02-46-20.755Z` |
| 03/12/2026 | Chạy gate cuối và reset dữ liệu dùng một lần | Không sửa thêm production Backend | Toàn bộ Desktop + Backend contracts liên quan | Desktop `npm run verify` PASS `91/91`; Backend targeted PASS `42/42`; R2 answer prefix đã dọn, API khởi động lại với lifetime mặc định và health `Healthy` |
| 03/12/2026 | Đối soát stash Kiosk với Backend `develop` mới; giữ minimum-version gate và loại emergency-exit challenge khỏi lần tích hợp này | Thêm `KioskSecurityOptions`, kiểm tra phiên bản tại auth/check-in/heartbeat và trả RFC 7807 HTTP 426; không thêm entity, bảng, migration hay endpoint emergency-exit | Desktop phải xử lý `KIOSK_UPGRADE_REQUIRED`; luồng emergency challenge hiện phải tắt hoặc điều chỉnh cho tới khi Backend owner duyệt persistence/API tương ứng | Backend Release build PASS 0 warning/0 error; Unit Tests PASS 3683/3683; version policy PASS 6/6 |
| 04/12/2026 | Đối soát E2E với Backend `develop` sau lần pull mới | Không sửa Backend; xác nhận endpoint emergency exit chưa tồn tại và fixture Ready-to-Test chưa liên kết đủ cấu trúc câu hỏi V4.1 | Runner V4.1 dừng sau check-in vì thiếu ít nhất hai Oral items; DK-11 dừng tại issue challenge với HTTP 404 | Desktop `npm test` PASS 95/95; E2E V4.1 và DK-11 được đánh dấu BLOCKED thay vì giữ kết quả lịch sử làm trạng thái hiện hành |
| 04/12/2026 | Khóa định dạng thu âm theo contract Backend hiện hành | Không sửa Backend; Desktop yêu cầu Chromium xác nhận `audio/webm` trước pre-check/start/record | Ngăn upload dữ liệu codec mặc định bị gắn nhãn WebM sai; sinh viên phải đổi máy nếu capability không đạt | Unit/contract/runtime PASS 95/95; cần xác nhận lại bằng Electron E2E sau khi fixture Backend sẵn sàng |
| 05/12/2026 | Khôi phục đầy đủ DK-11 và fixture Ready-to-Test V4.1 sau khi chủ dự án cho phép sửa Backend | Thêm entity/bảng/migration `kiosk_emergency_exit_challenges`; API EO cấp challenge và API sinh viên tiêu thụ challenge; challenge băm SHA-256, ràng buộc ticket/device/session, hết hạn, dùng một lần và có audit. Seeder gắn `PRN231-SET03` với `STIMULUS_MULTI_ORAL` (3 items + media) và `TEXT_WRITING` | `ApiClient.consumeEmergencyExitChallenge`, modal thoát khẩn cấp fail-closed, runner `e2e-dk11.mjs`; runtime V4.1 nhận đúng câu con, media và Writing slot | Backend build PASS; targeted 55/55 PASS; full Unit Tests PostgreSQL 16 PASS 3765/3765; migration baseline -> V4.1 -> Emergency Exit PASS và tạo đúng bảng |
| 05/12/2026 | Sửa fixture V4.1 trả sai metadata Slot do `PRN231-SET03` còn dùng khung STANDARD | Tạo phiên bản kế tiếp hợp lệ của khung PRN231, hạ active khung v1 theo version-chain, gắn Set03 vào hai Slot `STIMULUS_MULTI_ORAL` và `TEXT_WRITING`; giữ nguyên tham chiếu của các bộ đề cũ. Mỗi Slot có timer, tổng điểm và grading mode đúng invariant Backend | Desktop nhận 3 item tabs, object key audio tách theo `questionItemId`, chỉ mở Writing sau khi complete Oral Slot | Seeder tests PASS 16/16; PostgreSQL 16 xác nhận Set03 dùng structure v2 và đúng hai archetype; E2E Electron V4.1 PASS toàn tuyến, artifact `tmp/e2e-v41-2026-12-05T00-59-12.206Z`; không HTTP/CORS error; `npm run verify` PASS 95/95 |
| 05/12/2026 | Cập nhật runner V4.1 để không giả định fixture chỉ có hai câu con | Không sửa production Backend | `scripts/e2e-v41.mjs` chờ cả thông báo chuyển item kế tiếp, follow-up hoặc hoàn tất Slot; nhờ đó kiểm tra đủ mọi item do Backend trả | Runner gửi đủ 3 answer với ba `questionItemId`, complete Oral/Writing Slot, autosave Writing và nộp bài thành công |
| 05/12/2026 | Sửa finding Backend owner review: challenge thoát khẩn cấp phải thuộc đúng phiên Kiosk tại thời điểm cấp | Thêm `kiosk_session_token_hash` vào entity, EF mapping và migration Emergency Exit; handler đóng dấu hash session khi cấp và xác minh constant-time khi consume | Desktop không đổi contract HTTP; vẫn gửi `X-Kiosk-Session-Token`, nhưng mã cũ bị từ chối sau unlock/rebind kể cả khi dùng lại cùng `DeviceId` | TESTED; regression Emergency Exit 9/9 PASS, nhóm review API/migration/V4.1 50/50 PASS, Release build 0 warning/0 error, migration SQL có cột session hash NOT NULL |
| 06/12/2026 | Sửa startup seeder trên database development cũ có xung đột GUID course | `DevelopmentDataSeeder.EnsurePrnAndEntCatalogAsync` phân giải course theo `Code`; nếu GUID chuẩn đã thuộc course khác thì giữ bản ghi/FK cũ và cấp GUID mới cho course còn thiếu. Không thêm entity, bảng, cột hay migration | Desktop cần API healthy và fixture PRN/ENT trước login/check-in; không thay đổi endpoint hoặc DTO | TESTED; regression mới PASS, toàn bộ `DevelopmentDataSeederTests` 18/18 PASS; Docker API + PostgreSQL trên `oralexam_kiosk_p0_temp` healthy, 7 course PRN/ENT và 5 vé. E2E V4.1 dừng ở pre-check do máy test còn ứng dụng bị cấm và audio giả 0 dB, chưa phải lỗi API |
| 07/12/2026 | Cập nhật cấu hình provider Gemini và fallback theo model đang dùng cho Official Exam | `.env.example`, `appsettings.Production.json`, `docker-compose.yml`, `GeminiAiGradingService.cs`, `GeminiQuestionGenerationService.cs`, test model. Default `gemini-3.8-flash`, fast `gemini-3.5-flash-lite`; không đổi endpoint/DTO/schema | Runner follow-up cần provider sinh câu phụ ổn định; Desktop không phụ thuộc tên model | TESTED — TARGETED; model tests 8/8 PASS, Backend build 0 warning/0 error. Chưa thay thế gate integration PostgreSQL/E2E |
| 07/12/2026 | Phân biệt “grading đang xử lý” với kết quả cuối “không có câu phụ” | `OfficialExamNextFollowUpResponse` thêm field additive `isProcessing`; `GenerateOfficialExamFollowUpCommandHandler` trả `true` khi hết cửa sổ chờ 10 giây nhưng grading job chưa kết thúc. Không thêm entity, bảng, cột hoặc migration | `src/services/api.ts` parse field; `src/App.tsx` polling hữu hạn tối đa 6 lần x 1 giây và dừng khi hết quyền follow-up/đang submit | IMPLEMENTED + CONTRACT TESTED; Desktop TypeScript/build và 97/97 tests PASS. E2E mới nhất dừng ở pre-check micro trước khi tới follow-up, nên trạng thái toàn tuyến vẫn BLOCKED |

## 10. Đánh giá thay đổi Backend tại checkpoint 07/12/2026

### Phạm vi dữ liệu

- **Không tạo bảng mới, không thêm migration, không đổi index hay constraint.**
- Seeder chỉ sửa cách lựa chọn/cấp `Course.Id` trong database development cũ; không chạy như migration production.
- Field `isProcessing` là thay đổi DTO additive; client cũ bỏ qua field vẫn hoạt động theo contract JSON hiện có.

### Vì sao Backend phải thay đổi

Desktop không thể suy ra an toàn rằng HTTP 200 không có câu phụ là kết quả cuối hay grading worker còn chạy. Nếu tự polling mù mà Backend không báo trạng thái, Desktop có thể bỏ qua câu phụ hợp lệ hoặc chờ vô hạn. Backend là nơi duy nhất biết trạng thái grading job, nên phải phát tín hiệu `isProcessing`; Desktop chỉ chịu trách nhiệm polling hữu hạn và tôn trọng deadline/section state.

### Success và failure case cần giữ

| Case | Kết quả yêu cầu |
| :--- | :--- |
| Grading hoàn tất và có prompt | Trả câu phụ với parent/index đúng; `isProcessing=false`. |
| Grading hoàn tất và không cần câu phụ | Trả kết quả rỗng cuối cùng; `isProcessing=false`. |
| Grading chưa hoàn tất sau cửa sổ chờ | Trả `isProcessing=true`; Desktop polling hữu hạn. |
| Section hết thời gian, đang submit hoặc vượt giới hạn câu phụ | Desktop dừng polling; không tạo lượt trả lời mới. |
| Provider lỗi/hết fallback | Không biến thành vòng chờ vô hạn; ghi log và trả trạng thái lỗi/kết quả cuối theo handler hiện hành. |

### Gate còn thiếu trước khi merge/release

1. Sửa và chứng minh pre-check micro của runner không flaky.
2. Chạy lại E2E follow-up với DB/R2 cô lập và xác nhận có ít nhất một câu phụ.
3. Chạy Backend build + full unit + PostgreSQL integration sau thay đổi DTO/handler.
4. Chạy lại V4.1, DK-11 và Desktop `npm run verify`.
5. Backend owner review field additive và policy timeout/polling trước khi merge.

## 11. Quy tắc cập nhật từ thời điểm này

Mỗi thay đổi Backend phục vụ Desktop phải cập nhật file này trong cùng lượt làm việc, tối thiểu gồm:

1. File/backend contract đã sửa.
2. Endpoint, DTO, entity hoặc migration bị ảnh hưởng.
3. Call site Desktop sử dụng thay đổi đó.
4. Lý do không thể giải quyết chỉ ở Desktop.
5. Success case, failure case và test đã chạy.
6. Trạng thái `IMPLEMENTED`, `TESTED`, `E2E PASS` hoặc `BLOCKED` riêng biệt.

# Bổ sung 2026-12-07 — UX-07 chính sách mất focus và môi trường nghiêm trọng

## Lý do thay đổi Backend

Desktop có thể tự che nội dung hoặc khóa cục bộ, nhưng client không được là nguồn thẩm quyền cuối cho trạng thái vé. Nếu Backend vẫn dùng ngưỡng cũ, sinh viên có thể khởi động lại ứng dụng hoặc đồng bộ journal muộn và nhận trạng thái khác với Kiosk. Vì vậy ngưỡng khóa và các tín hiệu môi trường nghiêm trọng phải được thực thi lại ở Backend.

## Thay đổi Backend

- `OfficialExamRules`: đổi chính sách `WINDOW_BLUR` thành cho phép một lần cảnh báo và khóa ở lần thứ hai (`MaxAllowedWindowBlurs=1`, `WindowBlurLockThreshold=2`).
- `LogAntiCheatEventCommandHandler`: lần mất focus thứ hai được nâng thành `CRITICAL` và khóa vé; `VM_DETECTED`, `REMOTE_CONTROL`, `DEVICE_DISCONNECTION` khóa ngay lần đầu đối với sự kiện do sinh viên gửi.
- Giữ nguyên tính idempotent của `clientEventId`, cửa sổ đếm mới sau khi Khảo thí mở khóa, thông báo realtime và cơ chế journal offline.
- Audit phân biệt `TICKET_AUTO_LOCKED_BLUR_VIOLATION` với `TICKET_AUTO_LOCKED_CRITICAL_ENVIRONMENT` để Giám thị/Khảo thí biết nguyên nhân.
- Các loại vi phạm thường khác vẫn chỉ nâng severity sau ba sự kiện; chúng không tự khóa vé qua nhánh môi trường nghiêm trọng.

## Móc nối Desktop

- Lần mất focus đầu: `App.tsx` che toàn bộ đề và chặn tương tác; `useAntiCheatMonitor` bỏ lớp che khi cửa sổ visible/focus trở lại. Đồng hồ thi vẫn chạy.
- Lần mất focus thứ hai: Desktop dừng microphone và khóa cục bộ ngay, không chờ round-trip mạng; log được gửi hoặc xếp hàng để Backend khóa vé theo cùng ngưỡng.
- VM, phần mềm điều khiển từ xa hoặc mất Windows Agent: Desktop khóa ngay và gửi sự kiện tương ứng để Backend ghi log, audit và khóa vé.

## Dữ liệu và tương thích

Không thêm bảng, cột, migration hay endpoint. DTO hiện có chỉ trả giá trị chính sách mới qua các field `maxViolations`, `lockThreshold` và `remainingStrikes`; Desktop cũ vẫn đọc được cùng cấu trúc nhưng phải nâng cấp để có hành vi che đề và khóa cục bộ đồng nhất.

## Kiểm chứng

- Desktop: `npm test` PASS `108/108`; `npm run typecheck` PASS.
- Backend: targeted `AntiCheatLogTests` và `Mf04V3BlueprintBankAndKioskRuntimeTests` PASS `16/16`, gồm idempotency, mở khóa/reset counter và khóa ngay ba tín hiệu môi trường nghiêm trọng.
- Chưa tuyên bố E2E thực tế: cần chạy file `.exe` với Windows Agent thật và quan sát đồng thời UI sinh viên, vé thi Backend và màn hình giám sát.

# Bổ sung 2026-12-07 — thông tin môn học trên vé Kiosk

## Lý do thay đổi Backend

Màn hình thi cần hiển thị đúng `Tên môn - Mã môn`. Response Kiosk trước đây chỉ có `sessionTitle`; trường này là tên phiên thi và không thể dùng thay tên môn. `examSetCode` là mã bộ đề nên cũng không được dùng thay mã môn.

## Thay đổi Backend

- `StudentWorkstationTicketResponse` bổ sung hai field nullable, additive: `courseCode` và `courseName`.
- `GetMyWorkstationTicketQueryHandler` nạp `Shift.Session.Course` và ánh xạ `Course.Code`, `Course.Name` vào response.
- Không thêm bảng, cột, index, constraint hoặc migration.
- Client cũ có thể bỏ qua hai field mới; Desktop mới vẫn fallback về `sessionTitle` khi kết nối Backend cũ trong giai đoạn chuyển tiếp.

## Móc nối Desktop

- `src/services/api.ts` parse hai field mới.
- `src/types/official-exam.types.ts` khai báo contract nullable để giữ tương thích ngược.
- `ExamScreen` dùng dữ liệu này trong nhóm `Môn thi`; không suy diễn từ mã bộ đề.
- Tổng thời gian chuyển sang cột trái; thời lượng Section hiển thị cạnh Section; thời gian Slot chỉ hiển thị cạnh câu hoặc nhóm câu khi Backend trả Slot state có thời hạn.

## Kiểm chứng

- Backend targeted `OfficialExamCheckInTests.GetCurrentTicket_InsideShift_ReturnsSeat`: PASS 1/1, có assertion cho cả mã và tên môn.
- Backend Application build: PASS, 0 warning, 0 error.
- Desktop typecheck và build: PASS.
- Desktop regression: PASS 109/109; TypeScript typecheck và production build PASS.

# Bổ sung 2026-12-08 — retry idempotent Writing và đồng bộ câu con

## Hiện tượng và nguyên nhân

Trong ca ENT kiểm thử, Backend đã lưu ba câu con Speaking, một câu Speaking đơn và một bài Writing, nhưng Desktop vẫn hiển thị `3 câu chờ gửi`. Khi response thành công bị mất, client retry và nhận `SUBMISSION_ALREADY_EXISTS`; client cũ không đối chiếu đúng `questionItemId` nên không dám xóa journal. Writing còn có thể tăng `draftVersion` cục bộ trước lần retry, làm Backend từ chối dù nội dung chốt không đổi.

## Thay đổi Backend

- `SubmitOfficialQuestionAnswerCommandHandler` coi Writing finalize lặp lại là idempotent khi nội dung bài viết giống hệt submission đã lưu. `draftVersion` cao hơn do retry không biến một request an toàn thành xung đột.
- Nếu nội dung Writing khác, Backend vẫn trả `SUBMISSION_ALREADY_EXISTS`; client không thể ghi đè bài đã chốt.
- Không thêm bảng, cột, index, endpoint hoặc migration.

## Móc nối Desktop

- Parser ticket giữ `questionItemId` trong follow-up/submission state.
- Khi turn retry nhận `SUBMISSION_ALREADY_EXISTS`, Desktop gọi lại ticket state và chỉ xóa journal nếu server có đúng bộ `questionId + followUpIndex + questionItemId`.
- Writing retry cũng chỉ được coi là thành công sau khi ticket state xác nhận câu Writing tương ứng đã tồn tại.
- UI chỉ hiển thị một banner theo ưu tiên `lỗi thao tác > cảnh báo môi trường > thông tin`; chi tiết `SUBMISSION_ALREADY_EXISTS` và `AUDIO_ALREADY_SEALED` không còn lộ cho sinh viên.

## Kiểm chứng

- Desktop: `npm test` PASS `110/110`; `npm run typecheck` PASS; `npm run build` PASS.
- Backend: hai test Writing idempotency/xung đột PASS `2/2`, bao gồm retry cùng text với `draftVersion` mới và từ chối nội dung thay đổi.
- Trạng thái: `E2E PASS` ngày 08/12/2026 trên database tạm `oralexam_ent_ui_temp`, Electron + API local + PostgreSQL 16. Artifact `tmp/e2e-v41-2026-12-08T05-39-54.017Z` ghi nhận 6/6 chặng PASS, không có HTTP/console error. Sau khi nộp, ticket đã chuyển tới `AI_GRADED`, có 6 submission và toàn bộ Slot `COMPLETED`.

## Bổ sung 2026-12-08 — xác nhận Writing và phạm vi Slot/Section

- Writing không gửi ngay khi bấm `Hoàn thành bài viết`; Desktop mở hộp xác nhận trước khi gọi API finalize.
- Khi server xác nhận, textarea bị khóa và nút đổi thành `Đã nộp bài viết`, không cho gửi lặp bằng UI.
- Với Section có nhiều Slot, bộ đếm câu chưa trả lời chỉ xét Slot hiện tại. Nút hoàn thành chuyển Slot trước; chỉ khóa Section sau Slot cuối.
- Runner V4.1 đã được cập nhật theo UI hiện hành và kiểm tra ba câu con, Speaking độc lập/follow-up, Writing, Slot cuối, Section và submit toàn bài.
- Không phát sinh thay đổi bảng, cột, migration hoặc API Backend trong đợt sửa UI/state machine này.

## H-09 / H-10 · Đồng bộ V3

- Triển khai đồng bộ API và Kiosk. POST recovery nhận thêm sealKey (khóa công khai SPKI P-256 dạng base64). API lưu mốc đăng ký theo vé, thiết bị và số lần đổi thiết bị trong AuditLog. Không lưu khóa ký hoặc nội dung bài trong log.
- Yêu cầu cấp URL audio, chốt đáp án và xóa trắng nháp nhận thêm seal gồm key, elapsedMs và signature. Preload ký bằng ECDSA/SHA-256, chữ ký P1363 base64. Dữ liệu UTF-8 gồm ticketId, questionId, questionItemId hoặc dấu trừ, SHA-256 hex nội dung và elapsedMs nối bằng dấu |. GUID và hash viết thường. Writing loại khoảng trắng cuối, audio dùng byte thực gửi.
- Máy chủ đối chiếu mốc đăng ký cộng thời gian đã trôi với hạn sớm nhất của vé, ca, phần và lượt. Cho phép vận chuyển đáp án đã khóa tối đa 120 giây sau hạn. Đồng hồ bắt đầu trước khi đăng ký nên có thể từ chối sát hạn nếu kết nối chậm. Đây là bằng chứng phần mềm trên máy đã gắn vé, không chứng minh tính toàn vẹn của máy bị can thiệp. Mất bằng chứng thì dùng quy tắc cũ về nháp, lease hoặc ALLOW_LATE. Không tự cấp thêm thời gian thi.
- Phản hồi sự cố đổi canUseGrant thành canReplaceInterruptedRecording. Desktop kiểm tra ACTIVE, RESUMED, vé, câu, mục và captureId. Giữ trần lượt ghi và chính sách nghe của khung đề. Trường grantedByIncidentId chỉ để đọc nhật ký cũ.
