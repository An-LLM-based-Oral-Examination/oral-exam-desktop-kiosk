# Phase 3 — Hậu kiểm PEN401 và chốt điểm

**Kết quả** — Đã kiểm tra tự động phần bàn giao cho giảng viên và điều kiện công bố. Nghiệm thu bằng EXE, API, cơ sở dữ liệu, tài khoản thật và Azure F0 còn chờ Phase 5. [Hai ca giọng thật của Phase 2](PHASE2_PRONUNCIATION_REPORT.md#5-điều-kiện-nghiệm-thu-còn-mở) vẫn mở.

## Phạm vi và cách chạy lại

Tốt bổ sung [kịch bản Chromium](../scripts/verify-lecturer-handoff.mjs) trong repo Desktop. Mốc kiểm tra là Desktop `0794b31` và Web/API `8961a0c4` cùng các thay đổi cục bộ có sẵn. Giữ nguyên mã ứng dụng do Hoàng và Thành phụ trách.

Đặt hai repo cạnh nhau và cài sẵn phụ thuộc ở Desktop và Web. Chạy từ thư mục Desktop bằng Node hỗ trợ `import.meta.dirname`. Nếu đặt Web ở nơi khác, đặt `OES_FRONTEND_DIR` tới thư mục `frontend`. Trên máy thiếu Chrome hoặc Edge ở đường dẫn mặc định Windows, đặt `RECORDING_TEST_CHROMIUM_PATH` tới trình duyệt Chromium đã cài.

```powershell
node --check scripts/verify-lecturer-handoff.mjs
node scripts/verify-lecturer-handoff.mjs
npm.cmd run verify
```

Kịch bản chạy riêng với mã Web thật được Vite biên dịch trong bộ nhớ. Playwright giả lập người dùng, HTTP và dữ liệu lưu qua các lần tải lại. Chromium phát hai tệp WAV tạo trong kiểm thử. Không dùng tài khoản thật, không gửi dữ liệu ra ngoài, không kiểm tra CSS hoặc bố cục. Lệnh `verify` của Desktop chạy độc lập để repo này vẫn build được khi không có repo Web.

## Kết quả trên Chromium

| Tình huống | Điều đã kiểm tra |
| --- | --- |
| Chờ chấm, chưa bật dịch vụ | `PENDING` hiện trạng thái chờ. `NOT_ENABLED` không hiện thông báo đang chấm và vẫn cho duyệt tay. |
| Lỗi dịch vụ và chưa có điểm | `SERVICE_ERROR` hiện thiếu kết quả, điểm nội dung là dấu gạch và giảng viên vẫn nghe được bản ghi. |
| Im lặng và bỏ trống | `NO_SPEECH` có điểm 0 hiển thị 0,00. Từ bỏ trống không cho phát hoặc chấm như một bản ghi. |
| Chuyển từ | Trình phát chạy đúng WAV 1 giây và 2 giây tương ứng. Từ thứ hai hiển thị transcript `respect`, điểm từ 1/1, điểm phát âm 79/100 riêng. |
| Lỗi khi lưu | Lần lưu đầu nhận 409, hiển thị lỗi, vẫn còn từ chờ duyệt và chưa được khóa bài. |
| Lưu và tải lại | Ba lần lưu hợp lệ gửi đúng từng `submissionId` với 5, 10 và 0 trên thang 10. Tải lại hiện 0,50, 1,00 và 0,00 trên thang 1. |
| Chốt điểm | Khi còn từ bắt buộc, không thể khóa bài hoặc hoàn tất ca. Sau khi duyệt, xác nhận khóa bài và hoàn tất ca gọi mỗi API đúng một lần. Tải lại hiển thị tổng 1,50 do API giả lập trả về, không cộng thêm 79/100 và không cho sửa điểm. |

**Giới hạn** — Hai WAV chứng minh trình phát đổi nguồn khi chuyển từ. Việc đối chiếu file sinh viên đã Confirm với file Backend lưu cần dữ liệu thi thật. Kịch bản kiểm tra Web hiển thị đúng tổng do API trả về. Cách Backend tính tổng được kiểm tra riêng bằng unit test.

## Kiểm thử bổ sung

| Nhóm | Kết quả |
| --- | --- |
| Backend | 179/179 kiểm thử có chọn lọc đạt. |
| Web | 46/46 kiểm thử trong 5 file đạt. jsdom báo giới hạn audio và canvas, đã kiểm tra phát âm thanh bằng Chromium. |
| Desktop | Lần đầu 313/314, lỗi `Cannot convert undefined or null to object` ở `tests/m4-resilience.test.mjs:2704`. Hai test ngắt micro đạt khi chạy riêng. Lần chạy lại toàn bộ đạt 314/314, gồm bước kiểm tra kiểu, build Electron, renderer, Windows Agent và kiểm tra tiến trình. Chưa xác định nguyên nhân lỗi không ổn định. Vite có cảnh báo kích thước chunk trên 500 kB. |

Từ `oral-exam-system/backend` chạy

```powershell
dotnet test tests/OralExamination.UnitTests/OralExamination.UnitTests.csproj --no-restore -m:1 --filter 'FullyQualifiedName~FinalizeShiftGrading|FullyQualifiedName~PublishGrades|FullyQualifiedName~OverrideExamScore|FullyQualifiedName~RecordingLocksAndShiftCloseTests|FullyQualifiedName~GetAuditEvidence|FullyQualifiedName~PronunciationReview|FullyQualifiedName~OfficialExamAudioStream|FullyQualifiedName~Task09OfficialAuthorization|FullyQualifiedName~OfficialExamScoreAggregator' --verbosity quiet
```

Từ `oral-exam-system/frontend` chạy

```powershell
npm.cmd test -- AuditEvidenceWordReview AuditEvidenceTimelineSync WordReadingReview officialExam.service ExaminationOfficerGradePublicationPage --reporter=dot
```

## Đối chiếu mã Web/API

Các đường dẫn sau tính từ `oral-exam-system`.

| Phụ trách | Vị trí và điều kiện |
| --- | --- |
| Hoàng | `frontend/src/pages/lecturer/WordReadingReview.tsx:98–105,160–190,261–270` tách trạng thái, transcript và thao tác từng từ. `frontend/src/pages/lecturer/reviewWeights.ts:4–18` quy đổi điểm. |
| Hoàng | `frontend/src/pages/lecturer/AuditEvidencePage.tsx:550–570,807–947` kiểm tra trạng thái, lưu, tải lại, khóa và hoàn tất. `frontend/src/pages/examination-officer/ExaminationOfficerGradePublicationPage.tsx:600,678–681,726` kiểm tra điều kiện công bố. |
| Thành | `backend/src/API/Controllers/v1/OfficialExamsController.cs:265,340,401,1269` cho giảng viên hoặc Trưởng bộ môn chỉnh điểm, khóa và hoàn tất theo phân quyền. Chỉ Khảo thí có quyền gọi `publish-grades`. |
| Thành | Trong `backend/src/Application/Features/OfficialExams/`, `Commands/OverrideExamScore/OverrideExamScoreCommandHandler.cs:211–222,395–421` xử lý yêu cầu duyệt. `Common/OfficialExamTicketScoreHelper.cs:152–173` kiểm tra điểm đủ và công việc chấm còn chờ. |
| Thành | Cùng thư mục trên, `Commands/FinalizeShiftGrading/FinalizeShiftGradingCommandHandler.cs:61–89,184–204,238–241` kiểm tra quyền, tình trạng ca và điểm trước khi hoàn tất. `Commands/PublishGrades/PublishGradesCommandHandler.cs:146–153` kiểm tra đủ điểm, khóa và hoàn tất trước công bố. |

### Rủi ro cần chuyển Hoàng

Đã thử riêng trong bộ nhớ bằng cách đổi `pronunciationScore: 79` thành `pronunciationScore: null` trong đối tượng `AVAILABLE`, giữ nguyên provider và assessmentMode. Chromium hiện **0.0/100**. Trường hợp toàn bộ đối tượng là `null` kèm `SERVICE_ERROR` vẫn hiển thị thiếu kết quả đúng như mong đợi.

- `frontend/src/services/officialExam.service.ts:258–272` đổi điểm thiếu thành 0. `frontend/src/components/audio/PronunciationAssessmentCard.tsx:224` hiển thị giá trị đó.
- `backend/src/Application/Features/OfficialExams/DTOs/OfficialExamDtos.cs:85–100` quy định điểm phát âm là decimal bắt buộc. `Common/AuditEvidenceItemBuilder.cs:1016–1025` lấy giá trị từ bản ghi. Chưa có bằng chứng Backend hiện tại trả dữ liệu sai hợp đồng này.
- Đề nghị Hoàng kiểm tra đủ trường số bắt buộc trước khi hiện thẻ phát âm. Nếu thiếu thì báo chưa có kết quả và giữ quyền duyệt tay. Khi nhận giá trị 0 hợp lệ vẫn hiển thị 0.

## Việc còn mở

**Hoãn nghiệm thu E2E Phase 3 đến Phase 5.** Đặt trạng thái Pending cho cả ba ca bên dưới. Lưu bằng chứng đã ẩn danh theo từng vé, không ghi token hoặc URL phát có chữ ký.

- [ ] P3-E2E-01 — Từ EXE chọn bản ghi, mở Web bằng tài khoản giảng viên và nghe lại. Đối chiếu mã băm, từ, transcript và điểm nội dung với điểm phát âm riêng.
- [ ] P3-E2E-02 — Khi Azure chờ hoặc lỗi, kiểm tra quyền chấm tay. Thử lưu lỗi rồi lưu thành công, đăng nhập lại và đối chiếu điểm với DB. Phân biệt thiếu dữ liệu với điểm 0 thật.
- [ ] P3-E2E-03 — Thử hoàn tất ca khi còn từ chờ duyệt, sau đó duyệt đủ, khóa, hoàn tất và tải lại. Kiểm tra đúng quyền công bố của Khảo thí trên API thật.

- [x] Phase 4 đã kiểm tra tự động ngắt micro giữa lượt, giữ transcript sau lỗi tải tệp, gửi lại và nhận 409 khóa vé. Xem [kết quả và giới hạn kiểm thử](PHASE4_DESKTOP_RECOVERY_REPORT.md). Rút micro vật lý trên EXE vẫn thuộc Phase 5.
- [ ] Phase 5 thực hiện P2-E2E-01 và P2-E2E-02 với giọng thật. Cần mẫu audit evidence đã ẩn danh từ Thành trước khi nghiệm thu Azure.
- [ ] Với các vé mới, thử một lần ghi và nhiều lần ghi, lần lượt chọn take 1 và take 2. So sánh hash, submission, từ đích và âm thanh trên Web với bản được chọn ở Desktop.
- [ ] Dùng tài khoản được phân công trên ca thử nghiệm. Thử khóa và hoàn tất khi còn từ chờ duyệt, chấm tay, tải lại, hoàn tất, kiểm tra từ chối sai quyền và cho Khảo thí công bố khi đủ điều kiện. Đối chiếu điểm đã lưu trong DB sau khi đăng nhập lại.
