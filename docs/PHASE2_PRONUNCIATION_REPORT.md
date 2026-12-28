# PEN401 · Phase 2 · Kiểm chứng bản ghi và phát âm

**Đã kiểm chứng Desktop ở mức tự động. Còn chờ nghiệm thu Azure F0 với giọng thật.** Mốc đối chiếu là Desktop `0794b31` và Web/API `8961a0c4`, gồm các thay đổi local tại thời điểm chạy. Chỉ chỉnh mã nguồn và kiểm thử trong Desktop. Các đường dẫn Web/API dưới đây tính từ `oral-exam-system/`.

## 1. Đường đi của bản ghi

| Chặng | Hành vi đã kiểm tra | Bằng chứng |
| --- | --- | --- |
| Gửi bản đã chọn | Desktop gửi `questionItemId`, `confirmedTakeNumber`, `localRecordingCount` và `audioHashSha256` của âm thanh đã chọn. | [turn-sync.ts](../src/services/turn-sync.ts), [api.ts](../src/services/api.ts) |
| Xác nhận | Chỉ lưu biên nhận rồi dọn hàng gửi khi khớp vé, câu, mục, lượt hội thoại và SHA-256. Thiếu hash trong phản hồi audio thì giữ bản trên máy. Khi gặp `409 SUBMISSION_ALREADY_EXISTS`, đối chiếu vé và tính lại hash từ chính âm thanh đang gửi. | [turn-sync.ts](../src/services/turn-sync.ts) dòng 389–402 và 482–500 |
| Xếp hàng chấm | Backend lưu lượt được chọn và tạo job gắn với submission. | `backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialQuestionAnswer/SubmitOfficialQuestionAnswerCommandHandler.cs` dòng 723–755 |
| Xác định từ | Worker đọc `QuestionItem.PromptText` theo mục của submission. Với từng từ, gửi `ReferenceText` và `IsIndividualWord`. | `backend/src/API/Workers/OfficialExamGradingWorker.cs` dòng 264–279, 543–553, 2065–2074 |
| Đánh giá phát âm | Loại bài viết bị loại trừ. Cần bật dịch vụ, có cấu hình hợp lệ và đúng môn hoặc chương trình. Đọc từng từ được xét cả khi chế độ là `TRANSCRIPT_RUBRIC`. Bài `AUDIO_NATIVE_RUBRIC` hoặc `CROSS_BLOCK_CHECK` cũng đủ điều kiện loại câu. Audio được chuyển thành PCM 16 bit mono 16 kHz. Từ riêng có văn bản tham chiếu dùng `SCRIPTED`. | Worker dòng 312–316, `backend/src/Infrastructure/Services/AzurePronunciationAssessmentService.cs` dòng 85–119, 235–243, 433 |
| Hậu kiểm | Đối chiếu từng dòng `mainSubmissions[]` theo `submissionId`, `questionItemId`, `questionItemPrompt` và `audioHashSha256`. API hậu kiểm không trả số take trực tiếp trên dòng này. Cần so hash với file đã chọn, tránh suy ra từ thứ tự hoặc số lượng lượt. | `backend/src/Application/Features/OfficialExams/Common/AuditEvidenceItemBuilder.cs` dòng 622–625, 689–745. DTO tại `backend/src/Application/Features/OfficialExams/DTOs/OfficialExamDtos.cs` dòng 152–198 |

## 2. Trạng thái hậu kiểm

Đã chạy kiểm thử bộ phân loại lẫn truy vấn hậu kiểm với dữ liệu mô phỏng. Nguồn là `backend/src/Application/Features/OfficialExams/Common/PronunciationAssessmentStatuses.cs` và `backend/tests/OralExamination.UnitTests/Features/OfficialExams/PenEnglishAndWordReviewTests.cs` dòng 111–270.

| Trạng thái | Ý nghĩa khi đối soát |
| --- | --- |
| `NOT_ENABLED` | Dịch vụ tắt, mục không đủ điều kiện, audio chung hoặc vượt giới hạn. Web duyệt từng từ ẩn biểu ngữ này và vẫn cho nghe, chấm tay. |
| `PENDING` | Job hoặc submission đang xử lý. Chưa có kết quả để kết luận. |
| `AVAILABLE` | Có bản ghi đánh giá. Đối chiếu chế độ, từ và hash trước khi dùng. Điểm phát âm cao không chứng minh đọc đúng từ. |
| `SERVICE_ERROR` | Job thất bại, có cờ lỗi hoặc có transcript nhưng thiếu kết quả sau xử lý. Giữ audio cho giảng viên. Không tự gán 0 vì lỗi dịch vụ. |
| `NO_SPEECH` | Có dấu hiệu không nhận được giọng nói, thiếu audio hoặc thiếu transcript khi không có cờ lỗi. Phân biệt với bỏ trống bằng trạng thái bài và file thực tế. |

**Giới hạn của mã trạng thái.** Khi không có cờ nguyên nhân và không có kết quả, dòng 99 của bộ phân loại suy ra trạng thái từ transcript. Không thể kết luận Azure đã lỗi hay sinh viên im lặng chỉ với mã này. Web nằm tại `frontend/src/components/audio/PronunciationAssessmentPanel.tsx` dòng 29–54 và `frontend/src/pages/lecturer/WordReadingReview.tsx` dòng 330–334.

## 3. Điểm cần Thành đối chiếu trước khi nghiệm thu

Quyết định của nhóm Desktop là tách phát âm, đối chiếu nội dung và điểm giảng viên. Có hai nhánh Backend cần đối chiếu với quyết định này.

1. **Transcript khớp nhưng điểm nội dung đề xuất bị giảm.** Với từ `customs`, Whisper trả `customs`, Azure đánh dấu nghi thiếu âm cuối và khung đặt 25%, `ContentScore` thành 2,5/10. Giảng viên vẫn phải duyệt. Đây là hành vi có kiểm thử tại `backend/tests/OralExamination.UnitTests/Services/R3GradingAzureAndAuditRegressionTests.cs` dòng 718–726. Quy tắc ở `backend/src/Application/Features/OfficialExams/Common/WordReadingPolicy.cs` dòng 114–138. Đề xuất giữ riêng điểm khớp từ và gợi ý trừ phát âm để tránh trừ hai lần.
2. **Whisper trống có thể được thay bằng từ Azure nhận dạng.** Worker dòng 801–845 dùng transcript phục hồi để tính nội dung. Test `PenEnglishAndWordReviewTests.cs` dòng 317–343 cho thấy `customs` có thể được đề xuất 10/10. Khi khung bật `AutoApproveClearMatches`, policy dòng 31–46 còn cho phép tự duyệt nếu đủ điều kiện. Đề xuất đánh dấu nguồn phục hồi và yêu cầu nghe lại khi thiếu căn cứ độc lập về nội dung.

Không thay đổi quy tắc chấm hoặc Web trong đợt này. Hoàng cần lưu ý phân biệt điểm đề xuất hiện tại với điểm phát âm và điểm giảng viên, tránh cộng thêm điểm Azure lần nữa.

## 4. Kiểm thử đã chạy

- Desktop chạy `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test` và `npm.cmd run verify` thành công. 314/314 test, có build Windows Agent và kiểm tra phân loại tiến trình. Vite cảnh báo tệp JS 611,51 kB sau thu gọn. Chưa đóng gói EXE.
- [m4-resilience.test.mjs](../tests/m4-resilience.test.mjs) tái hiện lỗi thiếu hash và sai vé trước khi sửa, sau đó kiểm tra cả sai mục và sai hash. [p0-p1-kiosk-hardening.test.mjs](../tests/p0-p1-kiosk-hardening.test.mjs) đối chiếu hash độc lập của take 1. [api-client.test.mjs](../tests/api-client.test.mjs) kiểm tra biên nhận trả cho giao diện sinh viên loại bỏ các trường chấm điểm.
- `npm.cmd run test:recording-journal` đạt 13/13 trong Chromium. [Bộ chạy](../scripts/verify-recording-journal-browser.mjs) gọi [verify-word-audio.mjs](../scripts/verify-word-audio.mjs). Hai âm tổng hợp tạo bằng MediaRecorder, hai mục cùng câu lần lượt có take đã chọn là 1 và 2. Phản hồi đầu trả nhầm mục. Ba lần gửi metadata chỉ tải hai file. Hai file giải mã được với FFmpeg theo tham số Backend. Muốn chạy lại cả bước PCM, đặt `RECORDING_TEST_FFMPEG_PATH` tới FFmpeg có sẵn trước khi chạy. Đây là IndexedDB và HTTP client thật với phản hồi HTTP và lưu trữ ngoài trình duyệt mô phỏng.
- Backend chạy bộ chọn mở rộng dưới đây, 128/128 đạt. Bao gồm các test trong lần chạy đầu 111/111. Các kiểm thử dùng dữ liệu kiểm thử, dịch vụ mô phỏng và mã xử lý Backend hiện có.
- Web chạy `npm.cmd test -- src/pages/lecturer/__tests__/WordReadingReview.test.tsx PronunciationAssessmentPanel --reporter=dot` từ `frontend/`. Một tệp `WordReadingReview.test.tsx` khớp, 8/8 đạt.

Chạy lại từ `oral-exam-system/backend/` khi đã khôi phục các gói phụ thuộc.

```powershell
dotnet test tests/OralExamination.UnitTests/OralExamination.UnitTests.csproj --no-restore --filter 'FullyQualifiedName~Pronunciation|FullyQualifiedName~WordReading|FullyQualifiedName~PenEnglishAndWordReview|FullyQualifiedName~Azure|FullyQualifiedName~OfficialExamGradingWorkerWhisperAndR2|FullyQualifiedName~GetAuditEvidence|FullyQualifiedName~LegacyTicket_SelectFirstTake|FullyQualifiedName~OfficialExamAudioStream|FullyQualifiedName~FiltersUnconfirmedTakes'
```

## 5. Điều kiện nghiệm thu còn mở

**Hoãn kiểm thử E2E giọng thật đến Phase 5 theo yêu cầu của Tốt.** Dùng ca PEN401 mới, EXE đúng phiên bản, giọng được phép sử dụng và Azure F0. Theo dõi thêm hai ca bắt buộc dưới đây. Kết quả tự động của Phase 3 không thay thế các ca này.

- [ ] **P2-E2E-01** — Đọc đúng từ nhưng thiếu âm cuối. Giữ transcript khớp, đối chiếu cờ thiếu âm cuối, điểm nội dung, điểm phát âm và số điểm cuối do giảng viên chốt. Kiểm tra không bị trừ hai lần.
- [ ] **P2-E2E-02** — Whisper trả trống nhưng Azure nhận dạng được từ. Xác minh nguồn transcript, trạng thái cần duyệt và khả năng tự duyệt theo khung. Kiểm tra giảng viên có đủ căn cứ nghe lại trước khi chốt.

- [ ] Thành cung cấp phản hồi `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence` đã ẩn danh trên cấu hình F0 hiện hành. Giữ ID thay thế nhất quán, bỏ tên, MSSV, token, URL ký và khóa dịch vụ.
- [ ] Với giọng thật được phép sử dụng, thử đọc đúng, sai từ, thiếu âm cuối, im lặng và bỏ trống. Thử hai lượt khác nhau rồi chọn lượt 1 và lượt 2 ở hai lần thi riêng. So sánh âm thanh đã chọn, hash, từ đích, submission và kết quả `SCRIPTED` sau khi chấm và khi job chạy lại.
- [ ] Kiểm tra ca lỗi dịch vụ còn nghe được audio và duyệt tay, không tự chuyển điểm thiếu thành 0. Thành đối chiếu hai nhánh ở mục 3 trước khi chốt cách diễn giải điểm với Hoàng.

[Ghi nhận lần chạy trước](NoteToDiscuss.md) dùng giọng tổng hợp. Lần này không gọi Azure thật, không dùng quota F0 và chưa nghiệm thu xuyên suốt từ EXE đến màn hình giảng viên.
