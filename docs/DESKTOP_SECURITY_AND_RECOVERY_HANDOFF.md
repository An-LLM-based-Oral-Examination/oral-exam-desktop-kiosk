# BÀN GIAO KỸ THUẬT — CHỐNG MẤT BÀI (ANTI-DATA-LOSS) & BẢO MẬT DESKTOP KIOSK (`oral-exam-desktop-kiosk`)

> **Phạm vi đối chiếu:** `D:\Đồ Án\oral-exam-desktop-kiosk` (nhánh `feat/kiosk-exam-experience`) đối chiếu hợp đồng Backend tại `D:\Đồ Án\05_Source_Code` (nhánh `develop` @ `6fb26e75`, PR #101).
> **Tính chất tài liệu:** Tài liệu kiểm toán và bàn giao kỹ thuật cho đợt xử lý tiếp theo (R3). **Không thay đổi mã nguồn** ở đợt bàn giao này; toàn bộ số dòng `file:line` đã được xác minh trực tiếp trên mã nguồn hiện hành của hai kho.
> **Ràng buộc hợp đồng:** Mọi giải pháp đề xuất dưới đây đều tương thích ngược với hợp đồng Backend PR #101 (`recording_takes`, `POST /api/v1/official-exams/tickets/{ticketId}/recording-selection`, `enableTakeSelection`, `localRecordingCount`, `confirmedTakeNumber`, `createQuestionAudioUploadAuthorization`, `PUT .../writing-draft`).

---

## Tóm tắt điều hành

Qua kiểm toán mã nguồn Desktop Kiosk và đối chiếu chéo với Backend PR #101, nhóm kiểm toán ghi nhận:
1. **Nhóm Chống mất bài & Phục hồi sự cố / Đổi máy BYOD (6 hạng mục `ADL-01..ADL-06`):** Nghiêm trọng nhất là **`ADL-01`** khi câu hỏi `VoiceOnly` bật ghi âm nhiều lượt (`maxReRecordings > 0`, không phải `AI_ROLEPLAY`) giữ bản thu hoàn chỉnh ở `stage: 'RECORDED'` trong IndexedDB cục bộ thay vì đồng bộ từng lượt lên `recording_takes` trên server, đồng thời bộ đếm pending bị bỏ qua và hàng đợi replay bỏ qua các bản nháp có `reviewCount` khi `requestFollowUp === true`, cộng thêm race condition với `completeSlot` khi `SLOT_TIMEOUT`. Các mục `ADL-02..ADL-06` liên quan đến thiếu metadata `reviewCount` sau STT, xin upload lease R2 quá sớm ở `VoiceWithTranscriptEdit`, thiếu dependency `activeQuestionItemId` ở auto-save Writing 45s, nuốt lỗi giải mã IndexedDB ở `loadTicketTurnDrafts`, và `pendingStart` chỉ nằm trong RAM.
2. **Nhóm Bảo mật Desktop Kiosk (9 hạng mục `SEC-01..SEC-09`):** Trọng tâm là chưa khóa `@electron/fuses` khi đóng gói `.exe`, CSP trên `file://` không ổn định kèm `<meta>` quá rộng, CORS bridge xóa `Origin` và ép `Access-Control-Allow-Origin: 'null'`, `isTrustedSender` chưa kiểm tra `event.senderFrame?.url`, fallback `deviceId` dạng plaintext khi thiếu `safeStorage`, khóa AES-GCM IndexedDB nằm cùng profile với dữ liệu mã hóa, khoảng trống kiểm tra môi trường ngay trước `POST /start`, và lỗi vòng đời `exitAuthorized` / `check-api-health` trong `electron/main.ts`. Chính sách fail-closed `certificate-error` ở bản đóng gói (`SEC-08`) đã đạt chuẩn và cần giữ nguyên.

---

## Phần I — Chống mất bài & Phục hồi sự cố / Đổi máy BYOD (Anti-Data-Loss)

### 1. Bảng tổng hợp các phát hiện (`ADL-01` .. `ADL-06`)

| Mã | Mức độ | Vị trí xác minh (`file:line`) | Vấn đề cốt lõi | Tác động thực tế |
| --- | --- | --- | --- | --- |
| **ADL-01** | **Nghiêm trọng (P0)** | `src/App.tsx:2819-2826, 2154, 2236, 4344-4350`, `src/services/turn-sync.ts:407, 468-476` | Bản thu `VoiceOnly` đa lượt chưa chốt bị giữ hoàn toàn trên máy (`RECORDED`), bỏ qua cập nhật `pendingTurnDraftsCount`, bị bỏ qua khi flush nếu `requestFollowUp === true`, và đua với `completeSlot` khi `SLOT_TIMEOUT` | **Mất toàn bộ bài nói** khi app crash, hết pin, hoặc thí sinh đổi sang máy BYOD khác; kẹt `409 SLOT_LOCKED` lúc hết giờ Slot |
| **ADL-02** | **Cao (P0)** | `src/App.tsx:2893-2922` (cụ thể `:2916`) | Nhánh `!isVoiceOnly` (`VoiceWithTranscriptEdit` có `maxReRecordings > 0`) gọi `saveTurnDraft` sau STT nhưng thiếu trường `reviewCount` | Crash/reload lúc đang `transcriptReviewPending` làm mất cờ đa lượt, phục hồi thành nộp đơn lẻ sai `localRecordingCount` |
| **ADL-03** | **Trung bình (P1)** | `src/App.tsx:2834-2841`, Backend `OfficialExamRules.cs:13` | Xin `createQuestionAudioUploadAuthorization` sớm trước khi chọn take cuối ở `VoiceWithTranscriptEdit` | URL upload R2 hết hạn sau `10 phút`, hoặc fencing/lease lệch khi thí sinh nghe lại và chọn Take 1 muộn |
| **ADL-04** | **Cao (P0)** | `src/screens/ExamScreen.tsx:465` | `useEffect` auto-save Writing 45s thiếu `activeQuestionItemId` trong dependency array | Chuyển giữa các câu con (`items`) trong cùng một câu Writing khiến closure giữ `hasSavedWritingDraft` cũ ở chu kỳ đầu |
| **ADL-05** | **Cao (P0)** | `src/services/offline-draft.ts:207-209` (đối chiếu `:293-297`) | `loadTicketTurnDrafts` nuốt lỗi giải mã/parse bằng `catch` rỗng thay vì fail-closed như `loadTicketWritingDrafts` | Bản thu hỏng/sai khóa bị bỏ qua âm thầm, giao diện tưởng không còn draft pending và cho nộp thiếu câu nói |
| **ADL-06** | **Trung bình (P1)** | `src/App.tsx:410, 2439-2478`, `src/screens/LobbyScreen.tsx:106-112` | `pendingStart` chỉ lưu trong RAM React state | Nếu `POST /start` thành công rồi gặp `503` kéo dài khiến thí sinh restart app, trạng thái chờ tải đề (`awaitingPaper`) bị mất |

---

### 2. Phân tích chi tiết từng hạng mục

#### ADL-01 (Nghiêm trọng): Mất bài nói `VoiceOnly` đa lượt chưa chốt khi sập app, hết pin, đổi máy BYOD hoặc hết giờ Slot

1. **Bằng chứng mã nguồn Desktop:**
   - Tại `src/App.tsx:2749-2753`, khi câu hỏi hỗ trợ chọn nhiều lượt (`supportsTakeSelection` tại `src/utils/recording-policy.ts:23-25`: có `sectionId`, `followUpIndex === 0`, `maxReRecordings > 0`, không phải `AI_ROLEPLAY`), Desktop gán `localReview = true` và `reviewCount = policy.count + 1` (khi `!isAutoBufferFinalize && !sendReview`).
   - Tại `src/App.tsx:2789-2818`, bản ghi mới được lưu vào IndexedDB ở `stage: 'RECORDED'` cùng bản sao lưu `:take:N` (`saveTurnDraft(..., archiveReview = true)` tại `src/services/offline-draft.ts:152-156`).
   - **Điểm đứt gãy 1 (`src/App.tsx:2819-2826`):** Ngay sau khi lưu IndexedDB, khối lệnh tại `:2824` thực hiện `if (reviewCount && isVoiceOnly) return null`. Câu lệnh cập nhật bộ đếm local pending (`const savedDrafts = await loadTicketTurnDrafts(ticket.id); setPendingTurnDraftsCount(savedDrafts.length)`) nằm ở `:2825-2826` **sau lệnh `return null`**, khiến `pendingTurnDraftsCount` không phản ánh bản thu chưa chốt này ở UI/Lobby.
   - **Điểm đứt gãy 2 (`src/services/turn-sync.ts:407` & `src/App.tsx:2154, 2236`):** Khi thí sinh vào lại Lobby sau sự cố (`handleCheckIn` tại `src/App.tsx:2154` và `refreshLobbyTicket` tại `src/App.tsx:2236`), Desktop gọi `flushPendingTurnDrafts(..., true)` với `requestFollowUp === true`. Bên trong `flushPendingTurnDraftsQueue` (`src/services/turn-sync.ts:407`), dòng `if (metadata.reviewCount && requestFollowUp) continue` bỏ qua toàn bộ bản nháp có `reviewCount` (dù câu đó không hề có follow-up hay đang cần đồng bộ lên server).
   - **Điểm đứt gãy 3 (`src/App.tsx:4344-4350` & `:4367`):** Khi `SLOT_TIMEOUT` xảy ra, `completeActiveSlot` gọi `sealActiveVoiceDraftForSlotTimeout(currentTicket)` (`:4346`, định nghĩa `:4208-4319`) rồi bắn tiến trình nền không chờ `void flushPendingTurnDrafts(currentTicket, false).catch(() => undefined)` (`:4349`) ngay trước khi gọi `apiClient.completeSlot(currentTicket.id, activeSlot.slotId, { reason, confirmUnanswered })` (`:4367`). Lúc `completeSlot` khóa Slot trên server, bản nháp `VoiceOnly` đang ở `RECORDED`/`UPLOAD_AUTHORIZED` (chưa hoàn tất upload R2 và `PUT .../answers`) sẽ đua trực tiếp với `completeSlot` và nhận về `409 SLOT_LOCKED`. Dù `turn-sync.ts:468-476` giữ lại bản nháp trong IndexedDB, câu trả lời đó không kịp nằm trên server khi Slot đã đóng.

2. **Kịch bản tái hiện luồng mất bài:**
   - **Kịch bản A (Sập app / Hết pin / Đổi máy BYOD):**
     1. Thí sinh thi câu `VoiceOnly` có `maxReRecordings = 1` (ví dụ Part 1 đọc từng từ `ORAL_CLOZE_READ_ALOUD` hoặc Reading/Listening cấu hình chọn lượt).
     2. Thí sinh ghi Take 1 (và/hoặc Take 2). Vì `reviewCount` tồn tại và `isVoiceOnly === true`, `completeQuestion` thoát sớm tại `src/App.tsx:2824`: audio chỉ nằm trong IndexedDB máy hiện tại, chưa từng gọi `createQuestionAudioUploadAuthorization` hay `PUT .../answers`.
     3. Máy hết pin, app crash hoặc thí sinh chuyển sang máy BYOD dự phòng (sau khi Giám thị/Khảo thí mở khóa thiết bị).
     4. Khi đăng nhập lại trên máy mới, `GetMyWorkstationTicketQueryHandler` trả `recordingStates: []` cho câu đó vì server chưa từng nhận lượt nào; toàn bộ bản thu trên máy cũ **mất hoàn toàn** đối với phiên làm bài đang tiếp tục. Ngay cả nếu mở lại trên chính máy cũ và quay lại Lobby, `handleCheckIn` (`:2154`) / `refreshLobbyTicket` (`:2236`) gọi với `requestFollowUp = true` nên `turn-sync.ts:407` vẫn bỏ qua bản nháp này.
   - **Kịch bản B (`SLOT_TIMEOUT` đua với `completeSlot`):**
     1. Thí sinh đang giữ bản thu `VoiceOnly` ở trạng thái review (hoặc đang ghi dở đến sát `SLOT_TIMEOUT`).
     2. Hết giờ Slot, `completeActiveSlot('SLOT_TIMEOUT', true)` chạy `sealActiveVoiceDraftForSlotTimeout` (`:4346`), phát `void flushPendingTurnDrafts(currentTicket, false)` chạy nền (`:4349`) và ngay lập tức gửi `POST .../slots/{slotId}/complete` (`:4367`).
     3. `completeSlot` thắng race và khóa Slot trên DB trước khi `executeTurnUploadAndSubmit` kịp hoàn tất chuỗi `createQuestionAudioUploadAuthorization` $\to$ `PUT R2` $\to$ `PUT .../answers`. Request nộp câu trả lời bị server từ chối `409 SLOT_LOCKED` và kẹt ở máy thí sinh.

3. **Đối chiếu sẵn sàng của Backend PR #101 (`05_Source_Code`):**
   Backend PR #101 đã hoàn thiện hạ tầng lưu nhiều lượt trên server và giữ nguyên tương thích ngược cho cả hai chế độ:
   - `SubmitOfficialQuestionAnswerCommandHandler.cs:129-135, 607-662`: Hỗ trợ hai cơ chế **loại trừ lẫn nhau** (cấm gửi đồng thời `enableTakeSelection: true` và `localRecordingCount`/`confirmedTakeNumber` theo dòng `:131-134`):
     - **Luồng đồng bộ từng lượt lên server (`enableTakeSelection: true`):** Mỗi lượt được tải lên R2 và gọi `PUT .../answers` với `enableTakeSelection: true` (`:654-658`), Backend lưu từng bản vào `recording_takes` (#56) và giữ nguyên `AudioVerifiedAt`. Thí sinh đổi lượt bằng `POST /api/v1/official-exams/tickets/{ticketId}/recording-selection` (`OfficialExamSubmissionsController.cs:197-208`, `SelectRecordingCommand.cs:10-72`), khi chốt (`finalize: true`) hoặc khi hết Phần/nộp bài thì `RecordingPolicy.Seal` / `SealPendingAsync` (`RecordingPolicy.cs:10-29`) niêm phong lượt đã chọn và xếp phần dư vào `pending_recording_deletions`. Khi đổi máy BYOD, `GetMyWorkstationTicketQueryHandler.cs:310-340` trả đầy đủ `recordingStates` (`takes`, `selectedTakeNumber`, `isFinalized`, signed `playbackUrl`).
     - **Luồng chốt cục bộ gửi một lần (`localRecordingCount` + `confirmedTakeNumber`):** Nếu Desktop giữ ở local và chỉ gửi khi chốt, Backend vẫn nhận và đặt `RecordingFinalized = true` ngay (`SubmitOfficialQuestionAnswerCommandHandler.cs:648-653`).
   - `OfficialExamRules.cs:26-28`: Server cấp ân hạn `SectionSubmissionGraceSeconds = 5`, `SlotSubmissionGraceSeconds = 5`, và `SealedAudioUploadGraceSeconds = 120`.

4. **Phương án khắc phục đề xuất (tương thích 100% Backend PR #101):**
   - **Bước 1 (Sửa ngay bộ đếm & điều kiện flush):**
     - Di chuyển `loadTicketTurnDrafts` + `setPendingTurnDraftsCount` lên **trước** `if (reviewCount && isVoiceOnly) return null` ở `src/App.tsx:2824-2826`.
     - Tại `src/services/turn-sync.ts:407`, chỉ bỏ qua bản nháp đang giữ ở bước chọn tay nếu bản nháp đó thực sự đang chờ người dùng chọn trong phiên hiện tại (không bỏ qua khi hồi phục ở Lobby/khi `completeActiveSection`/`submitExam`); hoặc tách rõ cờ `skipLocalReviewDrafts` thay vì dùng chung cờ `requestFollowUp`.
   - **Bước 2 (Khôi phục đồng bộ `recording_takes` cho `supportsTakeSelection` — khuyến nghị cho BYOD):**
     - Với các câu `supportsTakeSelection(question, 0)` (không phải `AI_ROLEPLAY`), đồng bộ ngay từng lượt thu hợp lệ lên server qua `PUT .../answers` với `enableTakeSelection: true` (đây chính là đường đi mà `turn-sync.ts:260-261, 353` và `api.ts:832-844` đã cài sẵn, đồng thời bỏ giới hạn giữ hoàn toàn ở local cho `VoiceOnly` không phải `AI_ROLEPLAY`), hoặc nếu vẫn giữ mô hình chọn local-first theo `NoteToDiscuss.md:192-194` thì **bắt buộc**:
       1. Khóa chuyển câu/chuyển máy an toàn bằng cảnh báo nổi bật khi `pendingTurnDraftsCount > 0` ("Còn X bản ghi chưa chốt lên máy chủ — không tắt máy/đổi máy trước khi bấm Chốt").
       2. Cho phép người dùng bấm 1 nút đồng bộ ngay bản nháp pending lên server (`enableTakeSelection: true` hoặc chốt `localRecordingCount` + `confirmedTakeNumber`) khi quay lại Lobby sau crash trên cùng máy.
   - **Bước 3 (Khử race condition `SLOT_TIMEOUT` tại `src/App.tsx:4344-4367`):**
     - Tuần tự hóa `await flushPendingTurnDrafts(currentTicket, false)` (hoặc đặt timeout chờ tối đa trong cửa sổ ân hạn `SlotSubmissionGraceSeconds = 5s` trừ phần `completeSlot`) **trước** khi gọi `apiClient.completeSlot(...)`.
     - Lưu ý `sealActiveVoiceDraftForSlotTimeout` (`src/App.tsx:4240-4312`): khi seal bản nháp `VoiceOnly` đã có `reviewCount` (từ `existingDraft` trong IndexedDB), giữ nguyên `reviewCount` và `selectedTakeNumber` để `executeTurnUploadAndSubmit` gửi đúng cặp `(localRecordingCount, confirmedTakeNumber)` thay vì mất `reviewCount` như hiện tại (`:4240-4271` chỉ đọc `expectedRecordingCount`, không giữ `reviewCount` / `selectedTakeNumber` từ `existingDraft`).

---

#### ADL-02: Nhánh `!isVoiceOnly` (`VoiceWithTranscriptEdit`) lưu draft sau STT nhưng thiếu `reviewCount`

1. **Bằng chứng mã nguồn:**
   - Trong `completeQuestion` tại `src/App.tsx:2812` (lưu `RECORDED`) và `:2865` (lưu `UPLOAD_AUTHORIZED`), metadata đều ghi cả `expectedRecordingCount, reviewCount`.
   - Tuy nhiên, sau khi gọi `/speech/transcribe` (`:2879`), lời gọi `saveTurnDraft` ở `src/App.tsx:2893-2922` (cụ thể dòng `:2916`: `expectedRecordingCount,`) **bỏ sót `reviewCount`** (và `selectedTakeNumber`).
   - Sau đó ở `:2986`, lúc kết thúc buffer review mới bổ sung lại `reviewCount`.

2. **Kịch bản lỗi:**
   - Thí sinh làm câu `VoiceWithTranscriptEdit` có `maxReRecordings > 0` (`reviewCount = 1` hoặc `2`).
   - STT chạy xong, `saveTurnDraft` tại `:2893-2922` ghi đè bản ghi trong IndexedDB với `reviewCount = undefined`.
   - App crash/reload trong lúc `transcriptReviewPending === true` (`:2943-2946`).
   - Khi khởi động lại, `loadTicket()` tại `src/App.tsx:1746-1753` đọc `localDrafts` nhưng `if (!reviewCount) continue` bỏ qua khôi phục `takes`, còn `flushPendingTurnDrafts` gửi bản nháp đó lên như nộp đơn lẻ thay vì gửi kèm `localRecordingCount` + `confirmedTakeNumber` (hoặc thiếu `enableTakeSelection` vì `expectedRecordingCount === 0` tại `:2753`).

3. **Phương án khắc phục:**
   - Thêm `reviewCount` (và `selectedTakeNumber: activeTake?.selectedTakeNumber ?? reviewCount`) vào object `metadata` tại `src/App.tsx:2916`.
   - Bổ sung unit test mô phỏng crash ngay sau `transcribe` ở `VoiceWithTranscriptEdit` với `maxReRecordings > 0` để xác minh `loadTicket()` khôi phục đúng `reviewCount`.

---

#### ADL-03: Xin R2 upload authorization sớm cho từng take thử ở `VoiceWithTranscriptEdit`

1. **Bằng chứng mã nguồn:**
   - Tại `src/App.tsx:2834-2841`, ngay sau khi lưu `RECORDED`, `completeQuestion` gọi `apiClient.createQuestionAudioUploadAuthorization(...)` cho mọi câu nói chưa trả về ở `:2824` — bao gồm cả `VoiceWithTranscriptEdit` đang bật chọn nhiều lượt (`reviewCount` tồn tại và `!isVoiceOnly`).
   - Tại `D:\Đồ Án\05_Source_Code\backend\src\Application\Features\OfficialExams\OfficialExamRules.cs:13`, thời hạn của presigned upload URL là `AudioUploadUrlLifetimeMinutes = 10` phút.
   - Tại `CreateQuestionAudioUploadAuthorizationCommandHandler.cs:307-322`, mỗi lần cấp quyền upload ghi nhận `AuditLog` fencing (`KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED`) gắn với `objectKey` tại thời điểm đó; nếu thí sinh thu thêm Take 2 rồi quay lại chọn Take 1, lease/fencing và hạn URL 10 phút có nguy cơ không còn đồng bộ (hoặc gây nhiễu `PendingRecordingDeletions` tại `:290-303`).
   - Trong khi đó, gọi STT `apiClient.transcribe(...)` (`src/App.tsx:2879`) truyền thẳng `audio` Blob qua endpoint `/speech/transcribe`, hoàn toàn không phụ thuộc vào R2 upload authorization.

2. **Phương án khắc phục:**
   - Không gọi `createQuestionAudioUploadAuthorization` ở `src/App.tsx:2834-2841` khi `reviewCount` đang hoạt động (như đã thống nhất cho `VoiceOnly` tại `docs/NoteToDiscuss.md:193`).
   - Để `executeTurnUploadAndSubmit` (`src/services/turn-sync.ts:308-322`) xin upload authorization đúng tại thời điểm thí sinh bấm **Gửi** / **Chốt và tiếp tục** (hoặc trong luồng flush khi hết giờ). `turn-sync.ts:305-322` vốn đã xử lý tự động bước từ `RECORDED` $\to$ `UPLOAD_AUTHORIZED` $\to$ `AUDIO_UPLOADED` $\to$ `PUT .../answers`.

---

#### ADL-04: `useEffect` auto-save Writing 45s thiếu dependency `activeQuestionItemId`

1. **Bằng chứng mã nguồn:**
   - Trong `src/screens/ExamScreen.tsx:438-465`, `useEffect` thiết lập `setInterval(..., WRITING_SERVER_SYNC_INTERVAL_MS)` (45 giây) để đồng bộ bài Writing lên server.
   - Danh sách dependency tại `src/screens/ExamScreen.tsx:465` là:
     `[hasSavedWritingDraft, isOnline, isWriting, question.questionId, writingRecoveryBlocked, currentQuestionCompleted]`
   - So với `activeQuestionItemId` (được truyền làm prop ở `ExamScreen.tsx` và dùng để xác định câu con Writing đang mở), nếu một câu hỏi `TEXT_WRITING` có nhiều câu con (`items.length > 1`) và thí sinh chuyển sang item mới nhưng vô tình `hasSavedWritingDraft`, `isWriting`, `question.questionId`, `writingRecoveryBlocked`, `currentQuestionCompleted` không đổi giá trị boolean, `useEffect` không khởi tạo lại interval. Closure cũ vẫn đọc giá trị `hasSavedWritingDraft` của item trước cho chu kỳ đầu (và reset bộ đếm thời gian đồng bộ không gắn với thời điểm mở item mới). Lưu ý tương tự cho `useEffect` debounce local save ở `:414-436` (dòng `:436`).

2. **Phương án khắc phục:**
   - Bổ sung `activeQuestionItemId` vào dependency array tại `src/screens/ExamScreen.tsx:465` (và `src/screens/ExamScreen.tsx:436` để đồng bộ scope key khi đổi câu con).

---

#### ADL-05: `loadTicketTurnDrafts` nuốt lỗi giải mã im lặng (trái nguyên tắc fail-closed)

1. **Bằng chứng mã nguồn:**
   - Tại `src/services/offline-draft.ts:186-216`, hàm `loadTicketTurnDrafts` bọc phần giải mã AES-GCM và `JSON.parse` trong khối `try { ... } catch { // Skip unreadable draft entry rather than crashing recovery. }` (`:207-209`).
   - Ngược lại, `loadTicketWritingDrafts` (`src/services/offline-draft.ts:293-297`) và `loadRecordingCaptures` (`src/services/recording-journal.ts:293-299`) đều áp dụng cơ chế **fail-closed**: ném lỗi rõ ràng yêu cầu báo Giám thị và chặn nộp bài thiếu dữ liệu.

2. **Kịch bản lỗi:**
   - Nếu một bản ghi âm trong `encrypted-turn-drafts` bị hỏng do tắt nguồn giữa chừng (hiếm) hoặc lỗi khóa giải mã (`SEC-06`), `loadTicketTurnDrafts` trả mảng rỗng hoặc bỏ qua entry đó.
   - Tại `submitExam` (`src/App.tsx:4574-4583`), kiểm tra `remainingTurnDrafts.length > 0` không phát hiện được bản thu hỏng, cho phép tiến hành `submitExam` và xóa sạch local drafts (`clearTicketDrafts` ở `:4607`) dẫn đến mất vĩnh viễn bài nói đó.

3. **Phương án khắc phục:**
   - Không nuốt lỗi ở `src/services/offline-draft.ts:207-209`. Tách rõ:
     - Trường hợp không có bản ghi (`records.length === 0`): trả `[]`.
     - Trường hợp giải mã thất bại hoặc dữ liệu metadata sai cấu trúc: ném lỗi có cấu trúc (ví dụ `TurnDraftCorruptedError` kèm `draftKey`) hoặc trả về đối tượng báo lỗi phục hồi rõ ràng để `loadTicket()` và `submitExam()` chặn nộp âm thầm và hiển thị cảnh báo báo Giám thị (giữ nguyên dữ liệu gốc trên đĩa để forensic nếu cần).

---

#### ADL-06: `pendingStart` chỉ nằm trong RAM React state, mất trạng thái thử lại qua app restart

1. **Bằng chứng mã nguồn:**
   - `const [pendingStart, setPendingStart] = useState<StartExamTicketResponse | null>(null)` (`src/App.tsx:410`).
   - Trong `startExam()` (`src/App.tsx:2439-2478`): sau khi gọi `apiClient.startExam(ticket.id)` (`:2441`), Desktop lưu kết quả vào `pendingStart` (`:2444`), sau đó thử tải lại `getCurrentTicket()` 3 lần với backoff `1s`, `2s` (`:2451-2477`). Nếu lỗi hết, `LobbyScreen.tsx:106-112` hiển thị `"Đồng hồ thi vẫn chạy"` dựa vào `awaitingPaper={pendingStart?.ticketId === ticket.id}` (`App.tsx:4992`).
   - Nếu thí sinh đóng hoặc khởi động lại ứng dụng khi đang ở màn hình chờ do `503` kéo dài: state `pendingStart` bị xóa sạch. Khi mở lại app và đăng nhập, nếu `getCurrentTicket()` thành công và trả `examStartedAt != null`, nhánh `:2434` bỏ qua `POST /start`; nhưng nếu `getCurrentTicket()` tiếp tục lỗi hoặc trả `examStartedAt != null && questions.length === 0`, Desktop không nhận diện được trạng thái `awaitingPaper` để hướng dẫn thí sinh chính xác.

2. **Phương án khắc phục:**
   - Lưu metadata nhẹ của `pendingStart` (`ticketId`, `examStartedAt`, `examDeadlineUtc`, `recordedAtUtc`) vào storage tạm bền vững theo `ticketId` (xóa ngay khi `refreshedTicket.questions.length > 0` hoặc khi vé chuyển sang `SUBMITTED`/`LOCKED`).
   - Xử lý tường minh trạng thái `ticket.examStartedAt != null && ticket.questions.length === 0` trong `loadTicket()` / `LobbyScreen.tsx` để giữ giao diện `"Đồng hồ thi vẫn chạy"` + nút `"Tải lại đề"` mà **tuyệt đối không gọi `POST /start` lần 2** và **tuyệt đối không tự bù giờ phía client** (giữ nguyên nguyên tắc Server clock là nguồn sự thật duy nhất tại `docs/NoteToDiscuss.md:52`).

---

## Phần II — Bảo mật Desktop Kiosk (`electron/`, `native/`, IndexedDB, Anti-Cheat)

### 1. Bảng tổng hợp các phát hiện (`SEC-01` .. `SEC-09`)

| Mã | Mức độ | Vị trí xác minh (`file:line`) | Lỗ hổng / Vấn đề | Hướng khắc phục |
| --- | --- | --- | --- | --- |
| **SEC-01** | **Nghiêm trọng (P0)** | `package.json:52-86`, `.github/workflows/release.yml:1-75` | Chưa bật `@electron/fuses` khi đóng gói `.exe` | Tích hợp `@electron/fuses` trong hook `afterPack` để khóa `RunAsNode`, `NODE_OPTIONS`, `--inspect`, bật ASAR integrity |
| **SEC-02** | **Nghiêm trọng (P0)** | `electron/main.ts:42-53, 542, 545-555`, `index.html:6-9` | CSP bản đóng gói trên `file://` không ổn định và `<meta>` mở rộng quá mức (`https:`, `127.0.0.1`, `ws:`) | Chuyển renderer sang custom protocol (`app://`) kèm HTTP CSP chặt và thu hẹp `<meta>` CSP bản production |
| **SEC-03** | **Cao (P1)** | `electron/main.ts:557-613` | CORS Bridge xóa `Origin` và ép `Access-Control-Allow-Origin: 'null'` | Chuyển API requests qua Electron Main (`net.fetch`) hoặc custom protocol có origin cố định, gỡ bỏ hack `origin: 'null'` |
| **SEC-04** | **Cao (P0)** | `electron/main.ts:55-57` | `isTrustedSender` không kiểm tra `event.senderFrame?.url` | Bắt buộc kiểm tra `isTrustedRendererUrl(event.senderFrame?.url ?? '', electronDirectory)` trong mọi IPC handler |
| **SEC-05** | **Cao (P1)** | `electron/device.ts:69` | Fallback ghi `kiosk-device-id.txt` dạng plaintext khi `safeStorage` không khả dụng | Cấm fallback plaintext ở bản packaged production; fail-closed hoặc buộc ràng buộc `deviceFingerprint` từ `Oes.WindowsAgent` |
| **SEC-06** | **Cao (P1)** | `src/services/offline-draft.ts:118`, `src/services/recording-journal.ts:156` | Khóa AES-GCM WebCrypto lưu trong cùng IndexedDB với dữ liệu mã hóa | Bọc khóa / derive key từ secret bảo vệ bởi OS DPAPI (`safeStorage`) ở Electron Main (đi kèm `SEC-01` & `SEC-02`) |
| **SEC-07** | **Cao (P1)** | `src/App.tsx:2410-2533`, `electron/windows-agent.ts:103-160`, `native/Oes.WindowsAgent/Services/KeyboardLockdownService.cs:1-168` | Không quét lại `getSecuritySnapshot(true)` ngay trước `startExam()`; khoảng nghỉ restart `1s..30s` của sidecar; giới hạn hook user-mode đối với `Ctrl+Alt+Del` | Gọi `getSecuritySnapshot(true)` ngay đầu `startExam()`; xử lý fail-closed nếu sidecar mất kết nối kéo dài; giữ trụ cột bảo vệ `setContentProtection` + `blur > 3 -> LOCKED` |
| **SEC-08** | **Đạt chuẩn (Giữ nguyên)** | `electron/main.ts:621-628` | `certificate-error` chỉ bypass `host.docker.internal:9000` khi `!app.isPackaged`; bản packaged gọi `callback(false)` | Giữ nguyên chính sách fail-closed; thêm test hồi quy kiểm tra nhánh `app.isPackaged === true` |
| **SEC-09** | **Cao (P0)** | `electron/main.ts:37, 175-179, 181-218, 478, 655, 672-674` | `exitAuthorized` không được reset về `false` ở `enter-authenticated-mode` / `enter-sign-in-mode`; `check-api-health` đăng ký trong `createMainWindow()` thay vì `configureIpc()` | Reset `exitAuthorized = false` khi chuyển phiên/chế độ; đưa `ipcMain.handle('check-api-health', ...)` vào `configureIpc()` |

---

### 2. Phân tích chi tiết từng hạng mục

#### SEC-01: Chưa bật `@electron/fuses` khi đóng gói (`.exe` NSIS)

- **Hiện trạng (`package.json:52-86`, `.github/workflows/release.yml:1-75`):**
  - Cấu hình `electron-builder` hiện có `"asar": true` (`package.json:58`) nhưng không có hook `afterPack` cấu hình `@electron/fuses`. Quy trình CI tại `.github/workflows/release.yml:49-50` chạy trực tiếp `npx electron-builder --win nsis --publish never` mà không lật Electron Fuses.
  - Theo mặc định của Electron binary, các cờ `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments` đang bật; các cờ `OnlyLoadAppFromAsar` và `EnableEmbeddedAsarIntegrityValidation` chưa bật.
  - Thực tế ở `package.json:14-15` đã phải tự xóa `Env:ELECTRON_RUN_AS_NODE` khi chạy dev, cho thấy trên máy thí sinh chỉ cần đặt biến môi trường `ELECTRON_RUN_AS_NODE=1`, `NODE_OPTIONS=--require ...` hoặc truyền tham số `--inspect` là có thể chạy binary Kiosk như Node.js thuần hoặc mở trình gỡ lỗi V8 để đọc/sửa bộ nhớ tiến trình thi. Ngoài ra, thiếu ASAR integrity validation cho phép chỉnh sửa trực tiếp `resources/app.asar` trên máy BYOD.
- **Khuyến nghị khắc phục:**
  - Cài `@electron/fuses` vào `devDependencies` và cấu hình `"afterPack": "./scripts/apply-electron-fuses.cjs"` trong `package.json` (`build`).
  - Bắt buộc thiết lập các fuse sau cho bản build packaged:
    - `FuseV1Options.RunAsNode`: `false`
    - `FuseV1Options.EnableNodeOptionsEnvironmentVariable`: `false`
    - `FuseV1Options.EnableNodeCliInspectArguments`: `false`
    - `FuseV1Options.EnableCookieEncryption`: `true`
    - `FuseV1Options.OnlyLoadAppFromAsar`: `true`
    - `FuseV1Options.EnableEmbeddedAsarIntegrityValidation`: `true`
    - `FuseV1Options.GrantFileProtocolExtraPrivileges`: `false`

---

#### SEC-02: CSP bản đóng gói trên `file://` và `<meta>` quá rộng

- **Hiện trạng (`electron/main.ts:42-53, 542, 545-555`, `index.html:6-9`):**
  - Bản đóng gói tải UI bằng `mainWindow.loadFile(path.join(electronDirectory, '..', 'dist', 'index.html'))` (`electron/main.ts:542`), chạy trên scheme `file://`.
  - Hàm `configurePackagedContentSecurityPolicy()` (`electron/main.ts:545-555`) cố gắn HTTP header `Content-Security-Policy` (`PACKAGED_CSP` tại `:42-53`) thông qua `session.defaultSession.webRequest.onHeadersReceived`. Tuy nhiên với giao thức `file://`, Electron không đảm bảo chặn/áp dụng response header như HTTP(S) chuẩn, nên CSP hiệu lực thực tế phụ thuộc vào thẻ `<meta http-equiv="Content-Security-Policy">` trong `index.html:6-9`.
  - Trong `index.html:8`, directive hiện đang mở rất rộng:
    `img-src 'self' data: blob: https: http://127.0.0.1:5000 http://localhost:5000; connect-src 'self' http://127.0.0.1:5000 http://localhost:5000 http://127.0.0.1:5174 ws://127.0.0.1:5174 https:;`
    Sự xuất hiện của wildcard `https:` cho phép kết nối ra bất kỳ domain HTTPS bên ngoài nào nếu xảy ra XSS/injection, đồng thời mở sẵn các endpoint dev loopback (`127.0.0.1`, `localhost`, `ws://`) trong gói phát hành.
- **Khuyến nghị khắc phục:**
  - Đăng ký custom protocol chuẩn (ví dụ `app://kiosk`) với `protocol.registerSchemesAsPrivileged` (`standard: true`, `secure: true`, `supportFetchAPI: true`) và `protocol.handle` để phục vụ `dist/` trong bản packaged thay cho `loadFile` (`file://`), đảm bảo `onHeadersReceived` hoặc response trực tiếp trả về header `PACKAGED_CSP` có hiệu lực tuyệt đối.
  - Tách cấu hình `<meta>` CSP khi build production (qua Vite HTML transform hoặc template riêng) để **loại bỏ hoàn toàn** `https:` wildcard, `http://127.0.0.1:*`, `http://localhost:*`, `ws://127.0.0.1:5174`; chỉ cho phép đúng `https://oralexam.io.vn` và `https://*.r2.cloudflarestorage.com` khớp với `PACKAGED_CSP` (`electron/main.ts:46-47`).

---

#### SEC-03: CORS Bridge trong main process (`Origin` & `'null'`)

- **Hiện trạng (`electron/main.ts:557-613`):**
  - Do renderer chạy trên `file://` (có `origin` là `'null'`), `configureApiCorsBridge()` can thiệp vào mọi request tới `${normalizedApiPrefix}/*`:
    - Với non-OPTIONS: xóa header `Origin` (`deleteHeaderIgnoreCase(requestHeaders, 'origin')` tại `:590`).
    - Với response: xóa `Access-Control-Allow-Origin` gốc của server và ép thành `['null']` (`:570, 601-602`).
  - Cách làm này phụ thuộc hoàn toàn vào `file://` + origin `'null'`, đồng thời tự ghi đè chính sách CORS của Backend trên `defaultSession`.
- **Khuyến nghị khắc phục:**
  - Khi chuyển sang custom protocol (`SEC-02`) hoặc tốt hơn là proxy toàn bộ API calls của Kiosk qua IPC + `net.fetch` trong Electron Main (tương tự mô hình `upload-audio-to-r2` / `download-media-from-r2` tại `electron/main.ts:220-444`), Renderer không cần gọi trực tiếp cross-origin và không cần CORS bridge sửa header `Origin` / `Access-Control-Allow-Origin: 'null'`.

---

#### SEC-04: `isTrustedSender` thiếu kiểm tra `event.senderFrame?.url`

- **Hiện trạng (`electron/main.ts:55-57`):**
  - Hàm `isTrustedSender(sender: Electron.WebContents)` chỉ kiểm tra:
    `Boolean(mainWindow && !mainWindow.isDestroyed() && sender === mainWindow.webContents)`
  - Mặc dù đã có helper `isTrustedRendererUrl(candidate, electronDirectory)` trong `electron/config.ts:76-87` (được import ở `electron/main.ts:10`), `isTrustedSender` và mọi `ipcMain.handle(...)` (`:128-445, 478`) đều chưa truyền và xác thực `event.senderFrame?.url`. Nếu có bất kỳ iframe hoặc frame điều hướng nào xuất hiện trong `mainWindow.webContents`, kiểm tra chỉ theo `webContents` sẽ bỏ lọt nguồn frame.
- **Khuyến nghị khắc phục:**
  - Đổi chữ ký hoặc bổ sung `isTrustedIpcEvent(event: Electron.IpcMainInvokeEvent): boolean` kiểm tra **cả hai**:
    1. `isTrustedSender(event.sender)`
    2. `Boolean(event.senderFrame?.url && isTrustedRendererUrl(event.senderFrame.url, electronDirectory))` (parse qua `new URL(...)` như `electron/config.ts:78-84`).
  - Áp dụng đồng bộ trong tất cả handler ở `configureIpc()` và `check-api-health`.

---

#### SEC-05: Fallback plaintext `kiosk-device-id.txt` khi `safeStorage` không khả dụng

- **Hiện trạng (`electron/device.ts:69`):**
  - Trong `persistDeviceId` (`electron/device.ts:52-73`), nếu `adapter.isEncryptionAvailable()` (`safeStorage.isEncryptionAvailable()` tại `:156`) trả `false`, hàm rơi xuống dòng `:69`:
    `writeFileAtomically(fallbackFilePath, deviceId, 'utf8')` (ghi thẳng file `kiosk-device-id.txt` trong `userData`).
  - Khi lưu plaintext, thí sinh có thể tự mở tệp `kiosk-device-id.txt` để chỉnh sửa hoặc chép sang máy khác nhằm vượt qua kiểm tra binding `X-Device-Id`.
- **Khuyến nghị khắc phục:**
  - Trên Windows packaged production (`app.isPackaged === true`), **cấm fallback ghi plaintext** (`kiosk-device-id.txt`). Nếu `safeStorage.isEncryptionAvailable()` là `false` hoặc không giải mã được `kiosk-device-id.dat`:
    - Ưu tiên buộc sử dụng `windowsAgent?.deviceFingerprint` làm nguồn định danh phần cứng (không phụ thuộc file plaintext có thể sửa tay).
    - Nếu cả DPAPI `safeStorage` và `Oes.WindowsAgent` fingerprint đều không khả dụng trong bản đóng gói, trả trạng thái fail-closed (chặn vào thi, báo Giám thị) thay vì ghi file plaintext.
  - Ngoài ra, chỉ cho phép đọc chuyển tiếp từ `LEGACY_DEVICE_ID_FILENAME` khi chạy ở môi trường dev/migration có kiểm soát, không giữ plaintext tồn tại trên đĩa sau khi đã mã hóa.

---

#### SEC-06: Khóa AES-GCM WebCrypto lưu cùng chỗ IndexedDB với dữ liệu mã hóa

- **Hiện trạng (`src/services/offline-draft.ts:118`, `src/services/recording-journal.ts:156`):**
  - Cả `offline-draft.ts` (`databaseName = 'oral-exam-desktop-kiosk'`, store `'encryption-keys'`, key `'kiosk-journal-key'` tại `:18-19, 115-120`) và `recording-journal.ts` (`DATABASE_NAME = 'oral-exam-recording-journal'`, `KEY_ID = 'recording-key'` tại `:5, 8, 154-158`) đều sinh `CryptoKey` AES-GCM 256-bit bằng `crypto.subtle.generateKey(..., false, ['encrypt', 'decrypt'])` và lưu trực tiếp `CryptoKey` vào IndexedDB trong cùng thư mục Chromium `userData`.
  - Việc đặt `extractable = false` ngăn `crypto.subtle.exportKey`, nhưng do thiếu `@electron/fuses` (`SEC-01`) và CSP trên `file://` (`SEC-02`), nếu mã độc hoặc công cụ debug chạy trong cùng origin/profile của Electron thì có thể gọi trực tiếp `crypto.subtle.decrypt` bằng chính `CryptoKey` đọc từ IndexedDB, hoặc xóa/tráo toàn bộ store trên đĩa.
- **Khuyến nghị khắc phục:**
  - Tách vật liệu khóa khỏi IndexedDB: Electron Main sinh hoặc giữ khóa bí mật 256-bit được bảo vệ bằng OS DPAPI (`safeStorage.encryptString` / `safeStorage.decryptString`), cấp `CryptoKey` (hoặc master secret qua `contextBridge` chỉ tồn tại trong closure RAM / bọc khóa WebCrypto bằng `wrapKey`) sau khi đã bật đủ `@electron/fuses` (`SEC-01`) và custom protocol (`SEC-02`).

---

#### SEC-07: Khoảng trống Anti-Cheat lúc start, restart backoff của sidecar & giới hạn user-mode hook

1. **Khoảng trống trước `POST /start` (`src/App.tsx:2410-2533`):**
   - Trong `startExam()` (`:2410-2533`), Desktop kiểm tra `microphoneReady`, `supportsRequiredRecordingFormat()`, trạng thái ca và `endAt` (`:2412-2431`), nhưng **không gọi lại `window.kioskApi?.getSecuritySnapshot(true)`** ngay trước khi gọi `apiClient.startExam(ticket.id)` (`:2441`).
   - Do `useAntiCheatMonitor` (`src/hooks/useAntiCheatMonitor.ts:36, 196-310`) poll định kỳ mỗi `10_000`ms (và ở Lobby đặt `enforceEnvironment: screen === 'exam'` tại `App.tsx:1045`), thí sinh có thể kết nối màn hình phụ hoặc bật phần mềm điều khiển từ xa/VM trong khoảng thời gian giữa lần quét cuối ở `pre-check` và lúc bấm nút bắt đầu thi ở Lobby.
2. **Khoảng mù khi `Oes.WindowsAgent.exe` bị kill/crash (`electron/windows-agent.ts:103-160`):**
   - Khi sidecar process thoát hoặc lỗi, `electron/windows-agent.ts:118, 153, 162` xóa `latestWatchSnapshot = null` và hẹn khởi động lại bằng `scheduleWatchRestart` (`:180-190`) với backoff tăng dần `1s` $\to$ `2s` $\to$ ... $\to$ `30s` (`INITIAL_RESTART_BACKOFF_MS = 1_000`, `MAX_RESTART_BACKOFF_MS = 30_000` tại `:24-25, 52-55`).
   - Phía Renderer, `useAntiCheatMonitor` (`src/hooks/useAntiCheatMonitor.ts:36, 220-229, 240-258`) poll mỗi 10s (`agentPollIntervalMs`) và gọi `onAgentDisconnect` khi `snapshot === null` hoặc `snapshot.windowsAgent === null` hoặc `keyboardLockdownActive !== true`. Tuy nhiên nếu sidecar liên tục bị kill trong chu kỳ backoff tăng tới 30s hoặc tắt/bật lại trong khoảng giữa 2 lần poll 10s, vẫn tồn tại cửa sổ trễ trước khi khóa.
3. **Giới hạn kỹ thuật của `KeyboardLockdownService.cs` (`native/Oes.WindowsAgent/Services/KeyboardLockdownService.cs:1-168`):**
   - Dịch vụ dùng `SetWindowsHookEx(WhKeyboardLl = 13)` (user-mode low-level hook tại `:63`) để chặn `VkLWin`/`VkRWin`, `Alt+Tab`, `Alt+Esc`, `Alt+F4`, `Ctrl+Esc` (`:100-106`).
   - Theo kiến trúc bảo mật của Windows, **hook user-mode không thể chặn được `Ctrl+Alt+Del` (Secure Attention Sequence / SAS)** hay chuyển đổi session mức hệ điều hành.
- **Khuyến nghị khắc phục:**
  - Tại đầu `startExam()` (`src/App.tsx:2410`), bổ sung bước gọi bắt buộc `getSecuritySnapshot(true)` (khi chạy trên Windows / có `kioskApi`): chặn vào thi ngay nếu `displayCount > 1` (khi `!allowMultipleDisplays`), `vmDetected`, `remoteControlDetected`, `disallowedProcesses.length > 0`, hoặc mất kết nối `Oes.WindowsAgent`.
  - Trong `electron/windows-agent.ts`, đẩy sự kiện `agent-disconnected` chủ động về Renderer khi `watchChild` thoát bất thường lúc đang `authenticatedWindowMode` (không chờ poll 10s), và kích hoạt fail-closed/khóa phiên nếu restart liên tiếp thất bại quá ngưỡng (ví dụ 2–3 lần trong lúc thi).
  - Trong vận hành và tài liệu kỹ thuật, xác định rõ `KeyboardLockdownService` chỉ là lớp cản trở phím tắt thông thường; **chốt chặn chống thoát ứng dụng qua `Ctrl+Alt+Del` / Task Manager là bộ ba**: `mainWindow.setContentProtection(true)` (`electron/main.ts:192, 502`) + `enforceKioskWindow` (`electron/security.ts:26-34`) + `WINDOW_BLUR` với `WindowBlurLockThreshold = 4` (`blur > 3` $\to$ `LOCKED`, `OfficialExamRules.cs:21-22`, `App.tsx:1004-1039`) được đối soát và ghi log trên server.

---

#### SEC-08: Ghi nhận tích cực chính sách `certificate-error` ở bản đóng gói

- **Bằng chứng (`electron/main.ts:621-628`):**
  ```ts
  app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    if (!app.isPackaged && url.startsWith('https://host.docker.internal:9000/')) {
      event.preventDefault()
      callback(true)
      return
    }
    callback(false)
  })
  ```
- **Đánh giá:** Chính sách đã **fail-closed hoàn toàn** khi `app.isPackaged === true` (luôn gọi `callback(false)`, từ chối chứng chỉ không hợp lệ/tự ký ở production, chỉ nới riêng cho MinIO dev nội bộ `host.docker.internal:9000` khi `!app.isPackaged`). **Yêu cầu giữ nguyên nguyên trạng** và thêm test hồi quy tự động để ngăn sửa nhầm trong các PR tương lai.

---

#### SEC-09: Lỗi reset `exitAuthorized` và đăng ký trùng IPC handler `check-api-health`

1. **Biến `exitAuthorized` không được reset khi bắt đầu phiên mới (`electron/main.ts:37, 166-218`):**
   - `let exitAuthorized = false` (`:37`) được đặt `true` trong `authorize-exit-after-submit` (`:175-179`).
   - Giá trị này chỉ được đặt lại `false` trong `createMainWindow()` (`:449`), **không được đặt lại `false`** trong `enter-authenticated-mode` (`:181-200`) hay `enter-sign-in-mode` (`:202-218`).
   - **Hệ quả:** Sau khi thí sinh A nộp bài (`transitionToSubmitted` gọi `authorizeExitAfterSubmit()` tại `src/App.tsx:824`), nếu app quay lại màn hình đăng nhập trên cùng tiến trình (hoặc thí sinh khác đăng nhập tiếp mà không tắt app), `exitAuthorized` vẫn giữ `true`. Khi vào thi phiên mới (`authenticatedWindowMode = true`), điều kiện chặn trong `request-exit` (`:169`: `authenticatedWindowMode && isProductionLockdownEnabled() && !exitAuthorized`) và `mainWindow.on('close')` (`:519`) bị vô hiệu hóa, cho phép thoát Kiosk tự do trong lúc thi.
2. **Đăng ký `ipcMain.handle('check-api-health', ...)` bên trong `createMainWindow()` (`electron/main.ts:478-500, 655, 672-674`):**
   - Tất cả IPC handlers khác nằm trong `configureIpc()` (`:127-445`, chỉ gọi 1 lần trong `app.whenReady` tại `:655`).
   - Riêng `ipcMain.handle('check-api-health', ...)` lại đặt bên trong `createMainWindow()` (`:478`). Nếu cửa sổ bị đóng và mở lại qua `app.on('activate', ...)` (`:672-674`), `createMainWindow()` chạy lần 2 sẽ gọi lại `ipcMain.handle('check-api-health', ...)` và Electron ném lỗi runtime làm sập ứng dụng.
- **Khuyến nghị khắc phục:**
  - Đặt `exitAuthorized = false` trong cả `enter-authenticated-mode` (`electron/main.ts:183`) và `enter-sign-in-mode` (`electron/main.ts:204`).
  - Di chuyển toàn bộ `ipcMain.handle('check-api-health', ...)` (`electron/main.ts:478-500`) vào bên trong `configureIpc()` (và kiểm tra bằng `isTrustedIpcEvent(event)` theo `SEC-04`).

---

## Phần III — Ma trận ưu tiên triển khai (P0 / P1 / P2) & Checklist kiểm chứng

### 1. Ma trận ưu tiên triển khai

| Mức ưu tiên | Hạng mục | Phạm vi tệp dự kiến tác động | Tương thích Backend PR #101 (`05_Source_Code`) |
| --- | --- | --- | --- |
| **P0 — Bắt buộc trước thi chính thức** | **`ADL-01`** (Mất bài `VoiceOnly` đa lượt + `SLOT_TIMEOUT` race) | `src/App.tsx`, `src/services/turn-sync.ts`, `src/utils/recording-policy.ts` | Dùng trực tiếp `enableTakeSelection`, `recording_takes`, `POST .../recording-selection`, `localRecordingCount` + `confirmedTakeNumber` (không đổi Backend) |
| **P0 — Bắt buộc trước thi chính thức** | **`ADL-02`** (Thiếu `reviewCount` sau STT) | `src/App.tsx:2916` | Khớp `localRecordingCount` + `confirmedTakeNumber` |
| **P0 — Bắt buộc trước thi chính thức** | **`ADL-04`** (Thiếu `activeQuestionItemId` ở auto-save Writing 45s) | `src/screens/ExamScreen.tsx:436, 465` | Dùng nguyên `PUT .../writing-draft` kèm `questionItemId`, `draftVersion` |
| **P0 — Bắt buộc trước thi chính thức** | **`ADL-05`** (`loadTicketTurnDrafts` fail-closed) | `src/services/offline-draft.ts:207-209`, `src/App.tsx` | Không cần thay đổi Backend |
| **P0 — Bắt buộc trước thi chính thức** | **`SEC-01`** (Bật `@electron/fuses` lúc đóng gói) | `package.json`, `.github/workflows/release.yml`, `scripts/apply-electron-fuses.cjs` | Không ảnh hưởng API contract |
| **P0 — Bắt buộc trước thi chính thức** | **`SEC-02`** (Custom protocol + CSP production chặt) | `electron/main.ts`, `index.html`, `vite.config.ts` | Lưu ý khớp origin/API proxy và whitelist R2 `*.r2.cloudflarestorage.com` |
| **P0 — Bắt buộc trước thi chính thức** | **`SEC-04`** (`isTrustedSender` kiểm tra `senderFrame.url`) | `electron/main.ts`, `electron/config.ts` | Không ảnh hưởng Backend |
| **P0 — Bắt buộc trước thi chính thức** | **`SEC-09`** (Reset `exitAuthorized` & chuyển `check-api-health`) | `electron/main.ts` | Không ảnh hưởng Backend |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`ADL-03`** (Hoãn xin upload R2 auth đến lúc chốt ở `VoiceWithTranscriptEdit`) | `src/App.tsx:2834-2841`, `src/services/turn-sync.ts` | Giảm hết hạn URL 10 phút (`OfficialExamRules.cs:13`) & tránh fencing thừa |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`ADL-06`** (Persist metadata `pendingStart` qua restart) | `src/App.tsx`, `src/screens/LobbyScreen.tsx`, `src/services/offline-draft.ts` | Khớp `GetMyWorkstationTicket` (`examStartedAt != null`), không tự bù giờ |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`SEC-03`** (Loại bỏ CORS bridge `origin: 'null'`, gọi API qua Main/protocol chuẩn) | `electron/main.ts`, `electron/preload.ts`, `src/services/api.ts` | Giữ nguyên `X-Device-Id`, `X-Kiosk-Version`, `X-Kiosk-Session-Token` |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`SEC-05`** (Cấm fallback plaintext `kiosk-device-id.txt` ở production) | `electron/device.ts`, `electron/main.ts` | Không đổi format `X-Device-Id` |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`SEC-06`** (Tách/bọc khóa AES-GCM IndexedDB qua OS `safeStorage`) | `electron/main.ts`, `electron/preload.ts`, `src/services/offline-draft.ts`, `src/services/recording-journal.ts` | Không ảnh hưởng Backend |
| **P1 — Thực hiện ngay đợt kế tiếp** | **`SEC-07`** (Quét `getSecuritySnapshot(true)` ngay trước `startExam`, fail-closed sidecar) | `src/App.tsx:2410`, `electron/windows-agent.ts`, `src/hooks/useAntiCheatMonitor.ts` | Gửi log anti-cheat chuẩn hiện tại về Backend |
| **P2 — Kiểm soát hồi quy liên tục** | **`SEC-08`** (Giữ nguyên fail-closed `certificate-error` ở bản đóng gói) | `electron/main.ts:621-628`, `tests/` | Không ảnh hưởng Backend |

---

### 2. Checklist kiểm chứng lại cho team Desktop (sau khi triển khai R3)

#### A. Checklist Chống mất bài & Phục hồi (`ADL-01..ADL-06`)
- [ ] **VoiceOnly đa lượt + Crash/Reload (`ADL-01`):** Ghi âm Take 1 (và Take 2) trên câu `ORAL_CLOZE_READ_ALOUD` hoặc Reading/Listening có `maxReRecordings >= 1`. Tắt đột ngột app trước khi bấm *"Chốt và tiếp tục"*. Mở lại app, xác nhận dữ liệu không bị mất; kiểm tra `pendingTurnDraftsCount` cập nhật đúng trước khi rời câu.
- [ ] **VoiceOnly đa lượt + Đổi máy BYOD (`ADL-01`):** Nếu áp dụng đồng bộ `enableTakeSelection: true` lên `recording_takes`, sau khi ghi Take 1 & Take 2 ở máy A (chưa chốt), mở khóa thiết bị, đăng nhập trên máy B và xác nhận `GET /tickets/current` khôi phục đủ danh sách `takes` + `playbackUrl` để chọn và chốt trên máy B. Nếu giữ chọn local-first, xác nhận UI chặn/cảnh báo rõ khi `pendingTurnDraftsCount > 0` và nút đồng bộ tại Lobby hoạt động kể cả khi `requestFollowUp === true`.
- [ ] **Race `SLOT_TIMEOUT` (`ADL-01`):** Khi đồng hồ Slot còn 1–2s và đang giữ bản thu `VoiceOnly` chưa nộp, để `SLOT_TIMEOUT` kích hoạt: xác nhận bản thu được upload + nộp thành công trước khi `completeSlot` khóa Slot (không bị lỗi `409 SLOT_LOCKED` treo lại trên máy).
- [ ] **VoiceWithTranscriptEdit đa lượt + Crash sau STT (`ADL-02` & `ADL-03`):** Ghi Take 1, chờ STT xong (`transcriptReviewPending = true`), kiểm tra Network log xác nhận **chưa** gọi `createQuestionAudioUploadAuthorization`. Kill app, mở lại và xác nhận `reviewCount` được bảo toàn; khi bấm gửi/chốt mới xin upload authorization và nộp thành công kể cả sau > 10 phút từ lúc ghi thử.
- [ ] **Multi-item Writing 45s sync (`ADL-04`):** Mở câu `TEXT_WRITING` có $\ge 2$ `items`. Nhập liệu ở item 1, chuyển sang item 2, kiểm tra sau 45s interval tự đồng bộ đúng `questionItemId` của item 2 lên `PUT .../writing-draft`.
- [ ] **IndexedDB Corruption Fail-Closed (`ADL-05`):** Mô phỏng sửa hỏng 1 byte `audioCiphertext` trong `encrypted-turn-drafts`: xác nhận `loadTicketTurnDrafts` không nuốt lỗi im lặng, `submitExam` chặn nộp thiếu bài và hiện thông báo báo Giám thị.
- [ ] **`pendingStart` qua restart khi `503` kéo dài (`ADL-06`):** Giả lập `POST /start` trả 200, sau đó `GET /tickets/current` trả `503` liên tiếp. Khởi động lại app: xác nhận Lobby giữ trạng thái chờ tải đề (`awaitingPaper`), không gọi `POST /start` lần 2, không tự cộng bù giờ.

#### B. Checklist Bảo mật Kiosk & Đóng gói `.exe` (`SEC-01..SEC-09`)
- [ ] **Xác minh Electron Fuses trên `.exe` đã đóng gói (`SEC-01`):** Chạy bộ cài NSIS trên Windows sạch; thử khởi chạy với `ELECTRON_RUN_AS_NODE=1`, `NODE_OPTIONS=--inspect`, và cờ `--inspect=9229`. Xác nhận tất cả bị vô hiệu hóa; thử chỉnh 1 byte trong `resources/app.asar` và xác nhận app từ chối chạy (ASAR integrity validation).
- [ ] **Kiểm tra CSP & Custom Protocol (`SEC-02`, `SEC-03`):** Kiểm tra trong DevTools bản dev/staging hoặc HTTP sniffer: renderer tải qua protocol chuẩn (không dùng `file://`), response CSP chặn inline script lạ và domain ngoài `oralexam.io.vn` / `*.r2.cloudflarestorage.com`; không còn header `Access-Control-Allow-Origin: null` giả lập.
- [ ] **Kiểm tra IPC Sender & Frame URL (`SEC-04`):** Unit/integration test truyền `senderFrame.url` lạ (`https://evil.example`, `file:///tmp/other.html`, chuỗi rỗng) vào mọi IPC handler xác nhận đều bị từ chối.
- [ ] **Kiểm tra `deviceId` & Khóa IndexedDB (`SEC-05`, `SEC-06`):** Khi `app.isPackaged === true` và giả lập `safeStorage.isEncryptionAvailable() === false`, xác nhận không tạo tệp `kiosk-device-id.txt` plaintext. Kiểm tra khóa mã hóa IndexedDB không nằm dạng raw/dùng trực tiếp không qua Main DPAPI.
- [ ] **Anti-Cheat lúc `startExam()` & Kill Sidecar (`SEC-07`):** Cắm màn hình thứ 2 hoặc mở app cấm sau khi đã xong `pre-check`, bấm Bắt đầu ở Lobby: xác nhận `startExam()` gọi `getSecuritySnapshot(true)` và chặn ngay. Trong khi đang thi (`screen === 'exam'`), kill `Oes.WindowsAgent.exe` và xác nhận app phát hiện & khóa theo đúng chính sách fail-closed; xác nhận `Ctrl+Alt+Del` vẫn kích hoạt `blur` + `setContentProtection` và khóa sau lần 4 (`blur > 3`).
- [ ] **Hồi quy `certificate-error` (`SEC-08`):** Unit test cho `app.isPackaged = true` với URL bất kỳ (kể cả `https://host.docker.internal:9000/`) luôn gọi `callback(false)`.
- [ ] **Vòng đời `exitAuthorized` & `check-api-health` (`SEC-09`):** Mô phỏng luồng submit $\to$ `authorize-exit-after-submit` $\to$ `enter-sign-in-mode` $\to$ đăng nhập lại $\to$ `enter-authenticated-mode`: xác nhận `exitAuthorized` reset về `false` và `request-exit` bị từ chối trong phiên thi thứ 2. Thử gọi `createMainWindow()` lần 2 (sự kiện `activate`): xác nhận không văng lỗi đăng ký trùng `'check-api-health'`.
