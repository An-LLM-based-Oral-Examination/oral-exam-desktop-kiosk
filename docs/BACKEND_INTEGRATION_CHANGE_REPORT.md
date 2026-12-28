# Báo cáo thay đổi Backend phục vụ Desktop Kiosk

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
