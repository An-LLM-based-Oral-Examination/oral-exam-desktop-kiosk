# NoteToDiscuss

## PEN401 · Nghiệm thu giọng thật còn mở (20/12/2026)

**Trạng thái hiện tại thay thế ghi chú chờ tích hợp ngày 18/12.** Backend đã gọi Azure Speech F0 theo từng từ. Web Giảng viên đã hiển thị kết quả và cho nghe, duyệt từng từ. Desktop gửi bản đã chọn. Điểm đối chiếu nội dung và điểm phát âm là hai kết quả riêng. Giảng viên quyết định điểm cuối.

### Bằng chứng đã có

- Ngày 20/12, hai ca local `5e696c` và `dcccf9` dùng đề có sẵn, Electron development, giọng tổng hợp và Chrome. 18/18 file tải từ Web khớp SHA-256 của bản chọn trên Desktop, đã kiểm tra phát lại. Azure trả 17 kết quả SCRIPTED. Hai từ để trống không có kết quả phát âm. Cả hai ca đã khóa điểm và hoàn tất hậu kiểm. Điểm nhập theo kịch bản, chưa công bố. Part 2–4 được bỏ qua.
- Từ đích `had` được đọc bằng giọng tổng hợp nhưng Whisper nhận `add` hoặc `ad`, Azure cho 96,31/100. Đọc `hello` thay `had` vẫn được 80,63/100 phát âm. Đọc `orange` thay `manners` không có điểm Azure. API có thể trả `SERVICE_ERROR` khi có transcript nhưng thiếu kết quả, nên không thể chỉ dựa vào mã này để kết luận lỗi dịch vụ.
- [Biên bản 19/12](EXAM_DATA_LOSS_PREVENTION_PLAN.md) đã kiểm tra riêng từ TBM tạo khung đến nộp đủ bốn phần bằng mic mô phỏng. Part 4B trả `SKIPPED_NO_FOLLOWUP`. Hai lượt trên chưa chứng minh một ca xuyên suốt đến công bố.

### P0 · Checklist giọng thật — chưa nghiệm thu

Dùng ca mới, micro thật và bản EXE dự kiến phát hành. Dùng giọng được phép gửi đến dịch vụ chấm. Không đưa audio cá nhân hoặc URL có chữ ký vào Git.

- [ ] Một lượt. Đọc đúng, đọc khác từ, đọc thiếu âm cuối và bỏ trống ở các mục riêng. Kiểm tra tự chuyển từ, mục bỏ trống tính 0, không tạo yêu cầu chấm cho mục trống bằng log worker.
- [ ] Nhiều lượt. Thu hai nội dung khác nhau, chọn lần đầu ở một mục và lần sau ở mục khác. Kiểm tra số lượt, bản được chọn, SHA-256, âm thanh phát lại trên Web và đúng từ mục tiêu.
- [ ] Giám khảo nghe và đánh giá độc lập trước khi so với Whisper, Azure, điểm nội dung và điểm chốt. Ghi riêng trường hợp đọc đúng bị nhận sai và đọc sai được điểm phát âm cao. Thử lại với nhiều người nói trước khi đề xuất ngưỡng tự động.
- [ ] Ngắt ứng dụng giữa lượt một và giữa lượt hai. Kiểm tra Giám thị chuyển yêu cầu, Khảo thí duyệt hoặc từ chối, bù giờ, số lượt còn lại và bản được chấm sau khôi phục.
- [ ] Ghi lại mã ca, vé, bài, từ, lượt, phiên bản EXE/API, kết quả và lý do sửa điểm. Kiểm tra khóa bài, chốt ca, công bố và điểm sinh viên nhìn thấy trên ca thử.

### Các lượt riêng cần chạy tiếp

- [ ] Chạy trọn bốn phần trên cùng phiên bản từ tạo khung mới đến công bố. Part 4B cần ít nhất một lượt AI sinh câu phụ thật, một lượt dừng hợp lệ và kiểm tra điểm từng lượt.
- [ ] Kiểm tra mất mạng sát hạn, offline dài, qua giờ đóng ca, vé bị từ chối và phục hồi trên SE. Đối chiếu trạng thái của sinh viên, Giám thị và Khảo thí.
- [ ] Kiểm tra nhiều máy nộp cùng lúc, hàng đợi chấm, giới hạn F0, retry và tránh chấm trùng. Kiểm tra lỗi dịch vụ có chủ đích riêng với trường hợp không có kết quả.

Chờ tham vấn bộ môn về cách AI dẫn dắt lại khi lạc đề ở Part 4B. Chưa có quyết định dùng điểm Azure để tự động thay điểm giảng viên.

## Lịch sử Azure Speech Part 1 · Kế hoạch ngày 18/12/2026

**Quang Thanh đọc mục này trước khi tích hợp.** Tạm hoãn phần hiển thị Azure trên Web Giảng viên đến khi có phản hồi API mẫu và kết quả kiểm thử thật. Desktop tiếp tục ghi âm riêng từng từ như hiện tại. Giảng viên vẫn nghe và quyết định điểm cuối cùng.

### Quang Thanh cần kiểm tra và bàn giao

Các đường dẫn sau tính từ gốc repo `oral-exam-system`.

1. Trong `backend/src/API/Workers/OfficialExamGradingWorker.cs`, kiểm tra điều kiện `shouldRunPronunciation` theo môn và cấu hình dịch vụ. Với từng từ, dùng chế độ đối chiếu có văn bản mẫu (Scripted), truyền đúng `wordTarget` và bản ghi sinh viên đã chốt. Kiểm tra trường hợp ghi lại cùng `submissionId` để tránh trả kết quả của lần thu cũ.
2. Trong `backend/src/Application/Features/OfficialExams/Common/AuditEvidenceItemBuilder.cs`, kiểm tra `BuildPronunciationAssessmentDto`. Gửi mẫu JSON đã ẩn thông tin sinh viên từ `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence`. Đối chiếu `mainSubmissions[].pronunciationAssessment` theo `submissionId` và `questionItemId` với `frontend/src/types/officialExam.types.ts`.
3. Chốt ý nghĩa và thang điểm của `accuracyScore`, `pronunciationScore`, `words[].errorType` và `words[].phonemeIssues`. DTO hiện có dữ liệu lỗi nhưng chưa có trường nhận xét bằng lời riêng. Thống nhất bên nào chuyển mã lỗi thành nhận xét ngắn và cách phân biệt chưa chấm, dịch vụ lỗi, không có dữ liệu. Không suy diễn lỗi âm cuối nếu thiếu bằng chứng.
4. Bàn giao kết quả thử bằng giọng thật cho các ca đọc đúng, đọc sai, ghi lại, bỏ trống và Azure không phản hồi. Bỏ trống nhận 0 và không gọi Azure. Có bản thu nhưng Azure lỗi thì giữ bản thu cho giảng viên nghe, không tự quy lỗi dịch vụ thành 0 điểm phát âm.

### Web Giảng viên làm sau khi chốt API

- Vào **Công tác chấm thi → Hậu kiểm → Phần 1 → chọn từ**. Trong `frontend/src/pages/lecturer/ReviewAnswer.tsx`, nhánh Part 1 trả về `WordReadingReview.tsx` riêng nên hiện chưa hiển thị thẻ Azure dùng ở các bài nói khác.
- Trong `frontend/src/pages/lecturer/WordReadingReview.tsx`, đặt đánh giá ngay dưới thanh âm thanh của từ đang mở. Tham khảo `frontend/src/components/audio/PronunciationAssessmentCard.tsx`. Chỉ hiện độ chính xác, điểm phát âm, nhận xét có căn cứ và chi tiết âm vị thu gọn. Không hiện tốc độ nói, độ trôi chảy hay ngữ điệu cho từ đơn. Khi thiếu dữ liệu Azure, giữ giao diện chấm tay. Câu trống chỉ hiện “Bỏ trống” và điểm 0.
- Giữ điểm đối chiếu nội dung của `WordReadingPolicy` riêng với đánh giá phát âm. Không dùng độ tin cậy nhận dạng làm điểm phát âm. Chưa có quyết định cộng điểm Azure vào điểm thi. Kiểm tra lưu từng từ và chốt điểm sau khi duyệt đủ.

**Mốc kiểm thử mới nhất.** Ca PEN401 dùng giọng thật đã kiểm tra nhận dạng và đối chiếu nội dung cho customs, respect (ghi lại), appointment (đọc Apple) và dentist (bỏ trống). Luồng lưu và chốt điểm đã thử trên vé riêng. Chưa nghiệm thu Azure Speech.

## Phạm vi ngày 17/12/2026

Tiếp tục theo [kế hoạch Desktop](DESKTOP_KIOSK_WORK_STATUS_AND_BUSINESS_QUESTIONS.md), [hợp đồng PEN](PEN_DESKTOP_BACKEND_CONTRACT.md) và [kế hoạch chống mất bài](DESKTOP_RECOVERY_DEFERRED_PLAN.md). Bản Web/API từ `38c7ad1d` đến `8b57537f` có 455 file thay đổi, gồm PR #96 về chấm, công bố và phúc khảo và PR #97 về luồng thi, lỗi API, giao diện và cấu hình mô hình. Mốc đối chiếu Desktop là `41a199b`. Phần lớn thay đổi trực tiếp tới Kiosk ở commit `71ac4068`.

## P0 · Hai lỗi tương thích cần sửa trước khi đóng gói

1. **Vé tại phòng chờ.** Backend `GetMyWorkstationTicketQueryHandler` chỉ trả thông tin vị trí, tiêu đề chờ, nội dung rỗng, danh sách câu con rỗng và không có cấu hình trình bày trước khi bắt đầu. Desktop cũ tại `src/services/api.ts` bắt buộc nội dung khác rỗng. Đã tái hiện “Câu hỏi thiếu nội dung” với dữ liệu mô phỏng đọc khuyết, nghe, Writing và đóng vai. Chấp nhận vé chờ, giữ kiểm tra nghiêm sau khi bắt đầu. Trong `src/App.tsx`, nếu /start thành công nhưng tải lại vé lỗi, phải giữ đồng hồ máy chủ, tải lại đúng vé và không cho làm bài trên đề rỗng.
2. **Mất tiêu điểm.** `OfficialExamRules` và `LogAntiCheatEventCommandHandler` đổi từ khóa lần 2 sang cảnh báo 3 lần, khóa lần 4. Desktop cũ ngừng mic và khóa lần 2 dù vé còn mở. Đọc ngưỡng do máy chủ cấp, dùng chung cho cảnh báo, chặn và đối soát. Ca tắt giám sát không tăng số lần. Kiểm tra cả máy chủ cũ, khi mất mạng và sau mở khóa.

## Ảnh hưởng khác và tiêu chí kiểm tra

| Nghiệp vụ | Thay đổi Web/API | Desktop cần kiểm tra |
| --- | --- | --- |
| Điểm danh | Start kiểm tra hạn ca, chính sách ảnh và xác minh trực tiếp | Thử bắt buộc ảnh, tắt ảnh, camera lỗi có giám thị xác nhận và đăng nhập lại. |
| Chuẩn bị | Kiểm tra thời gian trước khi cho nghe hoặc cấp quyền tải bản ghi | Đồng hồ theo máy chủ, hết chuẩn bị mới mở thao tác. Không mất lượt khi bị từ chối. |
| Chuyển bài | Kiểm tra trạng thái vé, ca, phần, vị trí và thời gian chặt hơn | Thử bỏ câu, đồng hồ riêng và dùng chung, hết giờ, xác nhận phần cuối. |
| Audio trả lời | Kiểm tra lại quyền và xung đột khi có lần cấp quyền mới giữa lúc xác minh và nộp | Kiểm tra retry, bảo toàn bản ghi khi lỗi 409 và không tạo lượt trùng. |
| Câu phụ | Bổ sung GradingMode và QuestionArchetype | Thử 4B đúng vai, giới hạn câu phụ, phân biệt SYSTEM_ERROR và NOT_REQUIRED. |
| Writing | Lọc và chuẩn hóa minWords, maxWords | Kiểm tra bộ đếm và cảnh báo, lưu nháp, hoàn tất bài. |
| Audio QA | Ẩn chữ khi câu có âm thanh đã ký | Kiểm tra clip theo câu, không lộ chữ, báo thiếu clip. |
| Phiên bản | Kiểm tra tối thiểu trên nhiều API hơn | Desktop gửi X-Kiosk-Version. Thử HTTP 426 ở đăng nhập, điểm danh, đang thi và nộp. |
| Chấm và phúc khảo | Thêm dữ liệu hai mô hình, bằng chứng câu thiếu, trạng thái chốt điểm | Đối chiếu bài đã nộp với bằng chứng và kết quả. Desktop không hiển thị điểm. |

## Cấu trúc đề và nội dung cần thống nhất với Quang Thanh

- Trưởng bộ môn và Giảng viên đối chiếu `OfficialBlueprintEditorPanel.tsx`, `SlotRulesEditor.tsx`, màn soạn, duyệt và audio câu con với `OfficialBlueprintsFeature.cs`, `SlotPresentationRules.cs` và `KioskQuestionPresentation.cs`. Web/API nhận diện nhóm và vai theo archetype, kiểm tra loại câu và CLO còn hoạt động, giới hạn lượt nghe nếu đặt từ 1 đến 5, không cấp lượt nghe cho Writing và Oral Reproduction.
- **Đã chốt (bản 0.3.0) — Mã loại câu tùy chỉnh (`questionTypeCode`) dùng chung `archetypeCode` & phạm vi lượt nghe Part 4C:**
  - Desktop chuyển toàn bộ quyết định bố cục và chức năng (`cardNavigation`, `specializedItems`, `allowNotepad`, `dialogue`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `recording-policy.ts`) sang kiểm tra theo `archetypeCode` trước, chỉ giữ `questionTypeCode` làm nhãn phụ và tương thích ngược với fixture cũ.
  - Phạm vi lượt nghe Part 4C (`AUDIO_PROMPT_ORAL`): chốt đếm theo **Slot (`slotId`)** khớp 100% Backend PR #101 (`POST .../slots/{slotId}/consume-audio-play` trên `TicketSlotState`), không tách đếm theo từng clip ở bản `0.3.0`. Nếu giai đoạn sau cần đếm theo từng clip, Backend phải mở rộng schema và endpoint trước khi đổi Desktop.
- **Đã chốt** Part 4A vẫn mở và giữ nguyên đề khi bỏ Part 3. Chấm độc lập đủ rubric Speaking. `OfficialExamGradingWorker` nay lấy bài nguồn cho CROSS_BLOCK_CHECK. Xác minh không trừ điểm vì thiếu Writing và phân biệt bỏ trống với sự cố đồng bộ. Thử thêm AudioNativeRubric, chấm hai mô hình và giọng thật. Thay đổi cấu hình mặc định không chứng minh có khóa dịch vụ.
- **Đã chốt (bản 0.3.0) — Xử lý và bù giờ khi `POST /start` thành công nhưng tải đề `503` kéo dài / khởi động lại app:**
  - Desktop **tuyệt đối không tự bù giờ** vì đồng hồ máy chủ là nguồn duy nhất. Khi gặp `503` kéo dài sau `/start`, thí sinh báo Giám thị lập biên bản để Khảo thí gia hạn ca (`ExtendShift`) trên Backend.
  - Phần lưu bền `pendingStart` qua khởi động lại ứng dụng thuộc nhóm Anti-Data-Loss được chuyển sang tài liệu bàn giao `docs/DESKTOP_SECURITY_AND_RECOVERY_HANDOFF.md`.

### Ghi chú phát hành phiên bản `0.3.0`

- **Phối hợp Backend khi triển khai:** Cần nâng `KioskSecurity:MinimumSupportedVersion = "0.3.0"` khi phát hành bản này để chặn bản Kiosk cũ hơn qua HTTP `426`.
- **Cảnh báo SmartScreen khi đóng gói `.exe`:** Bản cài đặt thử nghiệm chưa ký số Authenticode nên Windows sạch sẽ hiển thị cảnh báo SmartScreen khi chạy lần đầu.

## Trình tự thực hiện

1. P0 Desktop sửa hai lỗi trên. Kiểm tra lịch sử EF, sao lưu và áp dụng các migration còn thiếu gồm `20261215095929_AddMissingAnswerAppealScope` và `20261216025759_AddShiftGradingFinalizedAt`. Không reset dữ liệu.
2. P0 Desktop và Backend chạy PEN401 qua nhận vé, làm bài, chuyển phần, audio và nộp. Ghi riêng phạm vi mô phỏng và các lỗi còn chặn.
3. P1 phối hợp Quang Thanh về archetype, 4B, Part 4A. Desktop và Backend kiểm tra lại camera, điểm danh và phục hồi phiên.
4. P2 chủ dự án tiếp tục chống mất bài, chính sách giám sát và vận hành theo kế hoạch riêng. Bản ghi dở chỉ giữ làm bằng chứng, không tự nộp.

## Kết quả kiểm tra ngày 17/12/2026

Đã build API từ `8b57537f`. Đã sao lưu riêng hai database local `oralexam_v22_dev` và `oralexam_pen_web_1216`, chạy script EF idempotent và kiểm tra lịch sử cả hai đến `20261216025759_AddShiftGradingFinalizedAt`, gồm cả `20261216020608_AddSlotPresentationRules`. Không reset, không nhập dữ liệu production. Chỉ chạy ca thử trên database PEN riêng, API cổng 5027.

### P0 đã xử lý trên Desktop

- `src/services/api.ts` nhận câu có nội dung rỗng trước giờ bắt đầu. Khi vé đã bắt đầu, câu cần văn bản vẫn phải có nội dung. Câu chỉ nghe giữ quy tắc ẩn chữ.
- `src/App.tsx` tải lại đúng vé sau khi bắt đầu, kiểm tra khóa và nộp, dùng thời gian máy chủ. Lượt E2E gặp một HTTP 503 mô phỏng rồi tự vào đề. Lượt bổ sung gặp ba HTTP 503 liên tiếp. Đã sửa `src/screens/LobbyScreen.tsx` để hiện cảnh báo đồng hồ vẫn chạy và nút **Tải lại đề**. Kiểm tra lại thấy mỗi lượt chỉ gọi POST /start một lần. Không bảo đảm giữ trạng thái thử lại qua khởi động lại ứng dụng.
- Ngưỡng mất focus theo vé máy chủ. Test React kiểm tra ngưỡng 2 và 4 cả khi online và offline. Lượt Electron riêng sử dụng Playwright bật xử lý focus trong renderer dev và phát sự kiện blur/focus mô phỏng. API thật trả số lượt còn lại 3, 2, 1, 0. Ba lần đầu vẫn làm bài, lần bốn chuyển sang màn tạm dừng, PostgreSQL ghi `LOCKED`. Chưa xác nhận Alt+Tab vật lý trên EXE đóng gói.

### Kết quả luồng sinh viên PEN401

Vé `đã ẩn mã` dùng đề đã duyệt từ Web, mã môn ENT001. Electron dev dùng nguồn âm thanh giả lập, cho phép nhiều màn hình, tắt ảnh, chuẩn bị sẵn điểm danh. Không tạo lại khung, soạn hay duyệt lại đề trong lượt này.

| Phần | Bằng chứng |
| --- | --- |
| 1 | Hai bài đọc thành tiếng, đủ 2 bản ghi. |
| 2 | Đọc hiểu 3 câu, đọc kết hợp nghe 5 câu. Phát, dừng, tiếp tục đoạn 84 giây vẫn còn 1/2 lượt. Đã thử một phần đoạn nghe. |
| 3 | Lưu nháp hiện giờ lưu trên máy. Nộp bài viết 158 từ, database lưu 959 ký tự. Chưa thử tắt ngang. |
| 4 | 4A không hiển thị lại bài viết. 4B hiện vai, tình huống và gợi ý, lưu câu chính. 4C phát hết hai clip 6 và 8 giây, lưu đủ hai câu. |
| Nộp | Hộp xác nhận hiện 2/2, 8/8, 1/1, 4/4. Đã quay lại kiểm tra rồi nộp. API trả 202, vé SUBMITTED lúc 11:03:22 giờ Việt Nam. Có 15 câu trả lời thuộc 8 bài, 14 bản ghi có hash và thời điểm xác minh, 1 bài viết. Electron đã đóng. |

**Còn chặn nghiệm thu AI.** Môi trường cô lập không đưa khóa dịch vụ ngoài vào API. Log báo thiếu xác thực Whisper và Gemini dự phòng khi nhận dạng. 4B có `SKIPPED_SYSTEM_ERROR`, không sinh câu phụ. Cả 15 dòng có `grading_status = failed` tại thời điểm kiểm tra. Log riêng của bài Writing cũng báo thiếu cấu hình chấm AI trong chế độ StrictSingleModel. Không dùng kết quả này để kết luận cấu hình production. Cần thử lại với dịch vụ AI được cấu hình, giọng nói thật và đối chiếu kết quả chấm từng loại câu. Chưa nghiệm thu chấm, công bố, phúc khảo hay cài đặt trên máy sạch.

Đã chạy `npm run typecheck`, `npm test` (186/186 đạt) và `git diff --check -- src tests` (chỉ cảnh báo định dạng xuống dòng trên Windows).

## Kiểm thử bổ sung với Gemini thật · 17/12/2026

Kết quả này cập nhật tình trạng chặn AI ở lượt cô lập phía trên. Dùng Electron dev, mic cấp âm thanh tiếng Anh tổng hợp, API local 5027, đề PEN401 đã duyệt của ENT001. Không dùng điểm mô phỏng. Chưa kiểm tra giọng người thật, EXE đóng gói hoặc công bố điểm.

- Script API thử nghiệm cũ loại bỏ khóa AI. Đã dùng lại cấu hình Gemini local, không ghi khóa vào Git. Mô hình chấm 3.8 trả 503 và 429. Dịch vụ nhận dạng mặc định cũng gặp 429, còn Whisper thiếu thông tin xác thực. Cấu hình thử nghiệm đã chạy được dùng `Speech__PrimarySttProvider=Gemini`, `GEMINI_MODEL` và `Gemini__Model` cùng là `gemini-3.5-flash-lite`, `Gemini__SttApiUrl` trỏ đến generateContent của mô hình này. Chỉ áp dụng local, chưa đổi cấu hình production hay kiểm tra chấm hai mô hình.
- Vé `đã ẩn mã` gặp lỗi nhận dạng. Sáu tác vụ được worker tự chạy lại thành công, đạt 15/15 điểm thành phần, tổng AI 8,46/10. Câu phụ đã bị bỏ qua khi thi vẫn là SKIPPED_SYSTEM_ERROR. Không sinh bù sau khi nộp.
- Vé `đã ẩn mã` chạy đủ 8 bài. Desktop hiện 2 câu phụ, lưu 2 lượt trả lời khớp câu AI đã sinh. Có 16 audio đã xác minh, 16 transcript, 1 bài viết, 17/17 tác vụ hoàn thành, 17 nhận xét. Vé AI_GRADED, điểm 8,59/10 theo OfficialExamScoreAggregator, chưa công bố. Cả hai câu 4C nhận 0 vì câu trả lời thử nói về du lịch thay vì nhờ giúp đỡ và sửa đồ. Lượt 1 của 4B đảo vai.
- Sửa backend sau ca đầy đủ. `KioskQuestionPresentation.WithRoleplayContext` được dùng trong `GenerateOfficialExamFollowUpCommandHandler` và `OfficialExamGradingWorker` vì luồng trực tiếp có thể dùng lại câu do worker tạo. `GeminiAiGradingService` tách chỉ dẫn AI_ROLEPLAY khỏi câu hỏi đào sâu kiến thức. Gợi ý trên thẻ dành cho sinh viên. AI chỉ nói ở vai giám khảo. Không đổi schema, hợp đồng API hay luật tính điểm. 219/219 test backend liên quan đạt.
- Kiểm tra riêng sau sửa trên vé `đã ẩn mã`. Bỏ qua 6 bài đầu. Nhân viên hỏi khách cần nhận máy khi nào, sau đó hỏi báo qua điện thoại hay email. Điểm AI thang 10 cho 4B lần lượt 8, 10, 10. Hai câu 4C có câu trả lời đúng chủ đề đều được 10. Đã nộp và đóng Electron. Không cộng kết quả của vé này vào ca đầy đủ. Cần kiểm tra thêm nhiều tình huống, giọng và tải đồng thời trước khi chốt mô hình thi chính thức.

## Hoãn nghiệm thu Azure Speech Pronunciation Assessment · 17/12/2026

**Phụ trách chính là Web/API Backend.** Đã có mã tích hợp và bảng `pronunciation_assessments`. Local đang tắt Azure Speech. Lượt PEN401 có 16 bản ghi đã xác thực, 17/17 câu có điểm AI và 0 bản đánh giá Azure. Kết quả đó chỉ xác nhận luồng chấm hiện có.

- **Desktop** giữ luồng thu và tải bản ghi gốc theo đúng vé, câu, câu con và lượt hỏi phụ, kèm SHA-256. Chưa cần sửa API, chuyển định dạng tại máy thi, cài Azure SDK hoặc đưa khóa Azure vào Electron. Khi bật lại, kiểm thử bằng mic thật với bản đã đóng gói.
- **Backend** kiểm tra `backend/src/API/Workers/OfficialExamGradingWorker.cs` và `backend/src/Infrastructure/Services/AzurePronunciationAssessmentService.cs`. Cấu hình khóa qua môi trường, vùng, FFmpeg và tiền tố mã môn thực tế. Mặc định là ENT. Kiểm tra các bài nói dùng AudioNativeRubric hoặc CrossBlockCheck. Writing không chạy đánh giá phát âm.
- **Part 1** đối chiếu nội dung yêu cầu đọc với văn bản chuẩn do `backend/src/Application/Common/ClozeTargetWordsExtractor.cs` tạo. Nếu đề yêu cầu đọc năm từ, kiểm tra đúng thứ tự, đọc kèm số thứ tự và bỏ sót từ. Không tự lấy đáp án mẫu làm nội dung hiển thị trên Desktop.
- **Web** đối chiếu `frontend/src/components/audio/PronunciationAssessmentCard.tsx` với bản ghi gốc trên màn hình phúc khảo. Kiểm tra đúng lượt trả lời, mốc âm thanh và trường hợp không có dữ liệu Azure.
- **Điều kiện nghiệm thu** có kết quả Azure thật gắn đúng câu đủ điều kiện. Khi Azure lỗi, quá hạn hoặc hết hạn mức, xác nhận vẫn nộp được, giữ nguyên audio và luồng chấm dự phòng hoạt động. Chỉ xem xét đổi hợp đồng Desktop nếu bổ sung phản hồi phát âm trực tiếp trong lúc thi hoặc thay đổi cách thu âm.

**Thứ tự triển khai Azure Speech** — Đợi Quang Thanh hoàn thiện và xác nhận hợp đồng Web/API Backend trước. Sau đó phía Desktop mới kiểm thử tích hợp với bản ghi thật và bổ sung nếu hợp đồng thay đổi. Không chặn việc phát triển giao diện thi.

## Part 1, Reading và Listening · Ghi âm theo từng mục

**Yêu cầu mới** — Trưởng bộ môn cấu hình số bài và số từ theo khung đề. Bỏ giả định hai bài, năm từ mỗi bài. Mỗi từ có bản ghi riêng. Reading và Listening cũng giới hạn ghi âm lại theo từng câu trả lời. Trưởng bộ môn cấu hình số lần ghi âm lại, mặc định 1. Tách biệt với số lượt nghe đề.

**Đã chốt về nghiệp vụ**

- Mặc định được ghi lại 1 lần ngoài lần đầu, tức tối đa 2 bản ghi thành công cho mỗi mục. Nếu không có lượt ghi lại, giao diện cảnh báo trước khi thu.
- Trưởng bộ môn cấu hình quyền nghe lại bản thu của sinh viên, độc lập với số lượt nghe đề và số lần ghi lại.
- **Quy tắc cũ, đã thay thế bên dưới.** Chỉ giữ bản ghi sinh viên đã chốt cho từng mục. Nếu thay thế thất bại, bản hợp lệ trước đó vẫn còn. Không cho chọn bản cũ hoặc lấy điểm cao nhất.
- AI Roleplay cho phép Trưởng bộ môn cấu hình ghi lại trước khi gửi. Nếu không cho ghi lại, dừng thu sẽ tự gửi. Sau khi gửi, khóa lượt đã gửi để giữ đúng mạch hội thoại. Chỉ nhận dạng và sinh câu phụ ngay khi cần, hoãn chấm điểm đến lúc kết thúc Part.
- Chấm bản đã chọn khi hoàn thành Part. Không yêu cầu đợi chấm xong để làm Part tiếp theo.

**Quyết định bổ sung đã chốt**

- Quyền nghe lại bản thu mặc định bật, không giới hạn số lượt trong Part hiện tại. Tắt quyền này vẫn cho ghi lại theo số lượt đã cấu hình.
- Trưởng bộ môn cấu hình từng bài. Mọi câu con trong bài dùng chung chính sách nhưng số lượt còn lại được tính riêng.
- Roleplay có lượt ghi lại thì luôn đợi sinh viên bấm gửi, kể cả đã dùng hết lượt. Nếu không có lượt ghi lại, báo trước và tự gửi ngay khi dừng thu.
- Khi hết giờ Part, gửi bản Roleplay hoàn chỉnh đang chọn chưa gửi, kết thúc Part và không sinh thêm câu phụ. Không tự nộp bản ghi dở khi crash.

**Kế hoạch triển khai và kiểm thử**

- Dùng một mã câu con ổn định cho từng từ hoặc câu. Không dùng chính từ vựng làm mã vì có thể trùng từ. Chỉ gửi nội dung được phép hiển thị. Chấm từng từ theo đúng mục và tổng hợp theo trọng số của đề.
- Khung mới mặc định một lượt ghi lại và bật nghe lại. Giữ giới hạn ghi âm cũ cho khung đã có, kiểm tra lại sau khi mở và lưu form.
- Backend quản lý số lượt, thay thế an toàn rồi dọn file cũ cả trên kho và bộ nhớ đệm. Gửi lại cùng bản do lỗi mạng không trừ lượt. Đăng nhập lại không đặt lại số lượt. Phân biệt bản thu dở khi crash đang được giữ làm bằng chứng với bản đã ghi thành công.
- Hiện SubmitOfficialQuestionAnswerCommandHandler tạo GradingJob khi nhận câu trả lời. Đề xuất lưu ngay từng bản hợp lệ, chỉ đưa bản đã chọn vào hàng đợi khi chốt Part thủ công hoặc tự động. Bảo đảm thao tác chốt lặp không chấm trùng. Dùng OfficialExamGradingDispatcher và OfficialExamGradingWorker xử lý nền, ưu tiên tài nguyên cho Roleplay đang thi. Đo tải khi nhiều người hoàn thành cùng lúc, tốc độ xử lý và khả năng thử lại sau HTTP 429/503.

### Đối chiếu triển khai ngày 17/12/2026

| Phạm vi | Điểm cần đọc khi phát triển tiếp |
| --- | --- |
| Trưởng bộ môn | Web `OfficialBlueprintEditorPanel.tsx` và API `OfficialBlueprintsFeature.cs` lưu `maxReRecordings`, `allowRecordingPlayback` theo từng bài. Giá trị 0 nghĩa là chỉ ghi lần đầu. Số lượt nghe đề `maxAudioPlays` độc lập. |
| Giảng viên | `PaperQuestionFields.tsx` và `ReadingWordsEditor.tsx` soạn từ theo thứ tự và giới hạn số mục của khung. Mỗi từ dùng một `questionItemId`. Đề cũ thiếu danh sách từ vẫn dùng đoạn văn cũ. |
| Desktop | `recording-policy.ts`, `RecordingReview.tsx`, `App.tsx` và `turn-sync.ts` quản lý bản nghe lại và bản đang chờ gửi. Với Roleplay, số lần thu trước khi gửi được kiểm tra ở Desktop. API chỉ nhận bản được gửi, không xác minh được số lần thu thử trên máy. |
| Web/API | `GetMyWorkstationTicketQueryHandler` trả `recordingStates`. Khi thay bản, Desktop gửi `expectedRecordingCount` để xin quyền tải lên. `RecordingPolicy` và `SubmitOfficialQuestionAnswerCommandHandler` kiểm tra phiên bản, quyền và trạng thái. Sau khi xác minh file mới, cập nhật cùng dòng trả lời. `RecordingCleanupWorker` dọn file cũ bất đồng bộ và thử lại nếu lỗi. |
| Chấm điểm | Migration `20261217144432_RecordingPolicyAndDeferredGrading` giữ 0 lượt ghi lại cho khung cũ. Job gắn `wait_for_section_state_id` được tạo ngay khi lưu. Dispatcher chỉ lấy job đó sau khi Part hoàn thành hoặc hết giờ. Job cũ không có liên kết này giữ hành vi cũ. |

**Phạm vi xác minh**

- Chỉ áp dụng migration trên bản sao PostgreSQL local `oes_recording_1217`. Dùng đề PEN401 tám bài có sẵn, bổ sung dữ liệu từng từ và chính sách trực tiếp trên bản sao. Chưa xác minh toàn bộ chuỗi tạo đề mới qua trình duyệt.
- Electron dùng micro mô phỏng phát file WAV, API thật và MinIO local. Đã thử hai từ độc lập, ghi lại Reading và Listening, tắt nghe lại, giới hạn 0, gửi Roleplay thủ công, bỏ qua một số câu, nộp và đóng ứng dụng. Hai lượt đầu có sáu file âm thanh mỗi lượt sau dọn, sáu câu có transcript và điểm. Kết quả này không đo chất lượng chấm.
- Cần kiểm tra thêm bằng giọng thật, mất mạng khi thay file, hết giờ khi còn bản Roleplay chờ gửi, đăng nhập lại sau crash và tải đồng thời. Azure Speech tiếp tục theo kế hoạch riêng.
- Part 4B, lượt đầu AI không yêu cầu hỏi tiếp. Lượt sau yêu cầu bị hủy, trạng thái cũ kẹt ở `PROCESSING`. Đã sửa `GenerateOfficialExamFollowUpCommandHandler` và chạy lại riêng 4B. Sau khi hủy, trạng thái là `SKIPPED_SYSTEM_ERROR`, bản đã gửi vẫn được nhận dạng và chấm sau khi chốt Part. Chưa xác nhận sinh thành công câu phụ mới qua AI thật trong đợt này.

## Part 1 · Quy tắc duyệt từng từ trước khi tích hợp Azure Speech

- Quyết định 1A. Chỉ đọc từ được giao. Đọc thêm cụm hoặc cả câu, kể cả có chứa từ đích, đề xuất 0 điểm. So khớp nguyên từ, không suy diễn bằng cách tìm chuỗi con hoặc sửa lỗi chính tả.
- Quyết định 2A. Bỏ qua số thứ tự tương ứng ở đầu và âm ngập ngừng. Nếu đọc lặp cùng từ, chỉ xét lần cuối trong bản được chốt. Không chọn lần tốt nhất. Giữ bản gốc để giảng viên nghe lại.
- Quyết định 3A. Backend kiểm tra nội dung STT, không tự đánh giá phát âm bằng Gemini. Điểm nội dung đúng/sai là đề xuất trên thang 10. Giảng viên xác nhận phát âm trước khi chốt. Không có câu trả lời thì 0. Bản có audio nhưng STT không rõ, độ tin cậy thấp hoặc lỗi kỹ thuật cần người kiểm tra, không mặc định sinh viên bỏ trống.
- Phạm vi áp dụng theo loại câu ORAL_CLOZE_READ_ALOUD có mục từ riêng, không theo số thứ tự Part, mã môn hay số từ cố định. Không thay đổi đề cũ đọc đoạn văn. Phần Azure Speech do Quang Thanh phụ trách sau.
- Kiểm tra theo thứ tự quy tắc nội dung → worker → quyền duyệt và công bố → Electron với WAV mô phỏng. Không dùng các lượt mô phỏng để xác nhận chất lượng phát âm.

### Kết quả triển khai và kiểm thử 18/12/2026

- Backend `WordReadingPolicy` so khớp transcript với từ của từng `questionItemId`. Đúng từ đề xuất 10/10, sai hoặc thừa nội dung đề xuất 0/10. Hệ thống tổng hợp theo trọng số hiện có. Không dùng Gemini để cho điểm phát âm. Bộ nhận dạng vẫn có thể nghe sai và có thể lược bỏ từ lặp. Giảng viên nghe bản gốc để đánh giá lần phát âm cuối.
- Migration `20261218084812_RequireWordPronunciationReview` thêm `requires_pronunciation_review` trên câu trả lời, mặc định false cho dữ liệu cũ. Áp dụng migration trước khi chạy API mới. Bài có file nhưng transcript trống, độ tin cậy dưới 0,70 hoặc tiền tố dễ nghe nhầm như “to respect” ở mục 2 sẽ chờ duyệt, điểm nội dung để trống. Điểm tin cậy do nhà cung cấp trả về có thể là giá trị mặc định, không phải xác suất phát âm chuẩn.
- Web Giảng viên → Hậu kiểm. Xem từng từ, nghe file và lưu điểm theo đúng `submissionId`, kể cả khi giữ nguyên điểm đề xuất. `AI_GRADED` chỉ xác nhận worker đã chạy xong. Vé chưa đủ xác nhận bị chặn ghi đè toàn vé, khóa, chốt ca và công bố. Không bắt duyệt mục bỏ trống không có bản thu.
- Electron với WAV mô phỏng, API thật, MinIO, PostgreSQL bản sao. Đọc riêng, có số thứ tự, lặp và ngập ngừng đã kiểm thử. Câu đầy đủ chứa “nature” từ lượt trước đã chuyển từ 10 xuống 0. Thử gián đoạn toàn vẹn bằng cách mô phỏng SHA-256 không khớp trên vé riêng, job sang failed, giữ điểm trống và cờ duyệt. Bỏ trống từ thứ hai nhận 0. Im lặng bị Desktop chặn trước upload.
- API giảng viên đã kiểm tra số từ còn chờ 2 → 1 → 0, chặn khóa khi còn từ chưa duyệt và cho phép khóa sau khi duyệt hết. Chưa nghiệm thu bằng giọng sinh viên thật. Azure Speech vẫn là phần phát triển sau.

## Chọn và chốt bản ghi theo từng câu hoặc từ

Áp dụng cho các mục trả lời miệng có nhiều lượt, kể cả Reading và Listening. Số lượt tối đa bằng 1 cộng số lần ghi lại mà Trưởng bộ môn cấu hình. Không dùng số lượt nghe đề để giới hạn ghi âm.

- Một lượt. Hiển thị cảnh báo trước khi thu. Khi máy chủ nhận thành công, tự chuyển sang mục chưa làm tiếp theo. Không chuyển Part tự động vì đã làm hết từ.
- Nhiều lượt. Mặc định chọn bản thành công mới nhất. Giữ nguyên câu kể cả khi hết lượt. Chọn lần khác để lưu ngay, không thêm nút lưu. Khi tắt nghe lại, vẫn chọn theo số thứ tự. Bấm **Chốt và tiếp tục** để khóa lựa chọn và chuyển đến mục chưa làm. Không cần dùng hết lượt. Đổi tab chỉ lưu lựa chọn. Kết thúc Part thì chốt các bản đang chọn còn lại.
- Hội thoại AI. Chọn trong các bản nháp mã hóa trước khi gửi. Gửi là chốt và dùng bản đó để tiếp tục hội thoại. Không đổi lượt đã gửi. API chỉ nhận bản đã gửi đối với hội thoại.
- Desktop giữ bản dự phòng mã hóa trong IndexedDB, tách khỏi hàng đợi nộp. Bản thu dở do crash chỉ là bằng chứng. Nếu mất kết nối, chỉ coi lựa chọn đã đổi sau khi API xác nhận.
- Backend lưu các lượt trong recording_takes. PUT answers gửi enableTakeSelection. POST recording-selection nhận questionId, questionItemId, expectedRecordingCount, takeNumber và finalize. Khi đổi, đồng bộ cả audio, hash và transcript. Chốt xong giữ một đáp án, đưa file thừa vào hàng đợi xóa. Một đáp án chỉ có một công việc chấm. Không chấm từng lần để tìm điểm cao nhất.

### Triển khai và kiểm thử lựa chọn bản ghi

Áp dụng migration `20261218120022_RecordingTakeChoices` trước khi chạy API mới. Cập nhật API trước Desktop để hỗ trợ chọn lại bản cũ. Bản Desktop cũ không gửi cờ chọn bản ghi sẽ tiếp tục theo cơ chế thay thế cũ đối với đáp án chưa bật chọn lượt.

- Backend kiểm tra phiên, thiết bị, thời gian, phạm vi câu và số lượt trước khi đổi. Chốt lại cùng lựa chọn có thể thử lại khi Part còn mở. Chọn bản khác sau khi chốt bị từ chối.
- Kiểm thử local dùng Electron, âm thanh mô phỏng, API, PostgreSQL riêng và MinIO. Đã thử tự chuyển từ, chốt sớm, nghe và chọn lại bản đầu, chuyển bài rồi hoàn thành Part, nộp và đóng ứng dụng. Đã đối chiếu hash của bản được chấm và kiểm tra từ chối đổi sau chốt.
- Đã thử đóng đột ngột lúc đang thu lần 2 và sau khi đã lưu đủ hai lượt. Đã thử ngắt kết nối ngắn lúc lưu lượt 2 và lúc chọn lại lượt 1. Khi chọn thất bại cần chọn lại sau khi có mạng.
- Reading đã chọn lần 1 sau hai lượt. Listening đã chốt sau lần đầu. Roleplay đã chọn lần 1, đổi bài, quay lại và gửi thành công. Lượt này không đánh giá chất lượng câu hỏi phụ.
- Còn kiểm thử thủ công bằng giọng thật trên EXE đóng gói, mất mạng kéo dài qua hạn nộp và kiểm thử tải. Việc chấm phát âm Azure có kế hoạch riêng.

## Quyết định mới thay thế lưu nhiều bản trên máy chủ

- Bấm thẻ câu hỏi để chọn, bấm Record riêng. Khi thu hoặc phát âm thanh, khóa chuyển câu. Task chưa làm có nhãn cam. Làm xong một Task thì ưu tiên Next task nếu còn Task khác.
- Từ dài hiển thị nguyên dòng. Ghi chú có bong bóng khi rê chuột, kể cả khi tắt tạo highlight. Giảm số lần cập nhật giao diện đồng hồ.
- Các lượt thu được phép chọn lưu trong IndexedDB mã hóa theo vé, câu và lượt. Chấm cam báo chờ chốt. Chỉ tích xanh sau khi API nhận đáp án. Một lượt vẫn tự gửi. Xác nhận kết thúc Part hoặc hết giờ dùng bản đang chọn. Crash khi đang thu không nộp bản dở.
- Với VoiceOnly, chỉ xin quyền upload khi chốt. Câu có chỉnh transcript vẫn cần STT và có thể gửi audio để nhận dạng trước khi chốt. Không lưu các bản thay thế trên kho đáp án cho luồng mới.
- PUT answers nhận localRecordingCount và confirmedTakeNumber. Backend kiểm tra giới hạn và khóa đáp án. Đây là số lượt Desktop khai báo, không chứng minh được số lần thu vật lý trên máy đã bị can thiệp. Giữ API cũ cho các vé đang có nhiều bản trên server. Không cần migration mới ngoài RecordingTakeChoices.
- Thiết bị mất dữ liệu trước khi chốt sẽ mất các bản nháp chưa gửi. Kiểm thử lại mất mạng sát hạn, crash và nộp toàn bài với bản Desktop và API cùng phiên bản.

## Part 4B AI Roleplay – Chờ tham vấn chuyên môn

Hiện tại, nếu câu trả lời lạc đề hoặc AI không đề xuất câu hỏi tiếp theo, hội thoại có thể dừng trước số lượt tối đa.

Đề xuất để phát triển sau khi tham vấn bộ môn Tiếng Anh: cho AI giữ vai, hỏi lại hoặc dẫn dắt sinh viên trở về tình huống của đề trong giới hạn số lượt đã cấu hình. Ví dụ, khi sinh viên nói lạc đề tại cửa hàng sửa máy tính, nhân viên có thể hỏi lại máy gặp vấn đề gì.

Cần thống nhất khi nào nên gợi mở, khi nào dừng và cách tính điểm sau khi được gợi mở. Backend kiểm soát số lượt. Desktop hiển thị lời thoại và lượt còn lại theo phản hồi của API. Chưa thay đổi nghiệp vụ sinh câu hỏi hoặc chấm điểm trong đợt này.
