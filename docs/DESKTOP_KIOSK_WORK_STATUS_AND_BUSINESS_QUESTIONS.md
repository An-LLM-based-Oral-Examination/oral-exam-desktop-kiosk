# Desktop Kiosk — Công việc đã hoàn thành, chưa hoàn thành và câu hỏi nghiệp vụ

> Cập nhật: 10/12/2026
> Phạm vi: `oral-exam-desktop-kiosk` và các hợp đồng Backend phục vụ MF-04
> Nguồn đối chiếu: source hiện tại, `npm run verify`, hợp đồng v2.2 và các checklist vận hành.
> Quy ước: `[x]` đã có trong source và có kiểm tra tự động; `[ ]` chưa hoàn thành, chưa kiểm tra đủ hoặc còn cần quyết định nghiệp vụ.

## 0. Thứ tự triển khai và nghiệm thu chính

Phần này là bảng điều phối công việc chính. Các mục ở phần 2–5 bên dưới là bằng chứng hiện trạng và đặc tả chi tiết. Không bắt đầu nhóm NFR/anti-cheat nếu luồng thi chính P0 chưa đạt, trừ sửa lỗi bảo mật trực tiếp chặn việc thi.

### 0.1. Quy tắc cập nhật checklist

- `[ ]` Chưa làm hoặc chưa đủ bằng chứng.
- `[ ]` Đang làm vẫn để trống checkbox và thêm nhãn **ĐANG LÀM**; phải ghi rõ phần đã xong và phần còn lại ngay trong task.
- `[x]` Đã triển khai và có bằng chứng kiểm tra tương ứng. Build hoặc unit test riêng lẻ không được coi là E2E.
- Mỗi task có thay đổi code phải ghi vào **Nhật ký phạm vi thay đổi**: repository, file/module, hành vi thay đổi và lý do.
- Thay đổi **Backend** phải nêu endpoint/handler/entity/migration/test bị ảnh hưởng và lý do Backend phải làm nguồn có thẩm quyền.
- Thay đổi **Web FE** phải nêu module, route/page và role sử dụng: `student`, `proctor`, `examination_officer`, `lecturer`, `department_head` hoặc `admin`.
- Từ A03 trở đi, phạm vi triển khai trực tiếp ưu tiên **Desktop App + Backend**. Nhu cầu Web FE được ghi thành handoff cho Frontend Developer, gồm màn hình/module, role, chức năng, API contract, acceptance criteria và file tham chiếu; chỉ sửa Web FE khi người dùng yêu cầu riêng.
- Task quan trọng phải được kiểm tra ngay sau khi hoàn thành; không dồn tất cả kiểm thử đến cuối.
- Task cần người dùng kiểm thử thủ công phải bàn giao theo mẫu: môi trường/ca thi, `username`, `password`, role, thao tác, kết quả mong đợi và trạng thái `PASS/FAIL`. Chỉ dùng tài khoản development seed đã xác minh ở lần chạy đó; không ghi mật khẩu production vào tài liệu.

### 0.2. P0-A — Đường thi chuẩn phải chạy mượt trước

- [x] **A01 — Chốt baseline và fixture E2E full-option.** Đã tạo và kiểm tra ca ENT full-option trên database disposable `oralexam_ent_ui_temp`: Speaking 4 phút/6 Bài/40 giây mỗi Bài, Writing 2 phút/1 Bài. API và Frontend healthy; đăng nhập Student/Giám thị/Khảo thí đạt. Người dùng xác nhận tổng quan có thể thi E2E. Các lỗi bên trong luồng không giữ A01 mở mà được chuyển thành tiêu chí bắt buộc của A02–A08.
  - **Kiểm tra ngay:** API health, đăng nhập Student, lấy vé, vào pre-check và Lobby.
  - **Bàn giao thủ công:** Student; thêm `examination_officer` nếu phải mở/reset ca.
- [ ] **A02 — Pre-check không chặn sai luồng thi.** Hoàn thiện kiểm tra Kiosk version, mic, camera, xác nhận “Dùng ảnh này”, upload ảnh và trường hợp không có camera phải chờ Giám thị xác nhận trực tiếp. Không còn nhánh sinh viên tự bỏ qua camera.
  - **Desktop:** module `PreCheckScreen`, runtime camera/mic và API client.
  - **BE:** contract phiên bản, ảnh check-in và xác nhận đối chiếu trực tiếp là nguồn có thẩm quyền.
  - **Web FE:** module giám sát ca/điểm danh của role `proctor`; cấu hình version của role `examination_officer`.
  - **Kiểm tra ngay:** camera thật → preview → xác nhận → upload → Giám thị xem được; camera lỗi → Giám thị xác nhận → Student mới được tiếp tục.
  - [x] **A02.1 — Đồng bộ contract sau merge `develop`.** Desktop parse `englishStt`, các trường ảnh, policy và trạng thái đối chiếu; `lang:en` chỉ được gửi khi Backend bật cờ cho câu hỏi.
  - [x] **A02.2 — Hoàn thiện happy path ảnh.** Xem trước → “Dùng ảnh này” → hộp xác nhận → upload thành công → ẩn ảnh/nút chụp lại → cho phép check-in; chống double-click và dừng toàn bộ video track.
  - [x] **A02.3 — Bổ sung trạng thái đối chiếu trực tiếp có thẩm quyền.** Desktop chỉ tạo yêu cầu và poll; Backend lưu trạng thái chờ/xác nhận, ID Giám thị, thời điểm, vé/ca, lý do, ghi chú và hai audit event; Student không thể tự bypass.
  - [x] **A02.4 — Bổ sung thao tác Web cho Giám thị.** Trang điểm danh của role `proctor` hiển thị yêu cầu đang chờ và chỉ Giám thị được gán cho ca mới xác nhận được.
  - [x] **A02.5 — Policy ảnh theo ca thi.** Đã triển khai ba chế độ `REQUIRED_WITH_PROCTOR_FALLBACK`, `REQUIRED_PHOTO_ONLY`, `DISABLED` xuyên suốt DB/BE/Desktop và Web cấu hình ca.
  - [x] **A02.6 — Hiển thị version rõ ràng.** Backend trả `minimumSupportedVersion` trong RFC 7807 cho mọi nhánh 426; Desktop hiển thị version hiện tại và version tối thiểu cần tải ở đăng nhập, đổi mật khẩu, upload ảnh/check-in và heartbeat. Hệ thống không tự tải/cập nhật ứng dụng. Đã kiểm tra Backend 54/54 test mục tiêu; Desktop 70/70 test, typecheck và production build PASS.
  - [x] **A02.6a — Tách pre-check, điểm danh và bắt đầu bài.** Check-in của Desktop chỉ khóa thiết bị/cấp Kiosk session và giữ vé `SCHEDULED`; Giám thị điểm danh mới chuyển vé sang `IN_PROGRESS`; sinh viên bấm **Bắt đầu làm bài** mới gọi API `/start`, ghi `examStartedAt` và khởi chạy đồng hồ Backend. Màn Giám thị hiển thị **Chưa điểm danh** → **Đang chờ bắt đầu** → **Đang làm bài** theo ba mốc này.
  - [x] **A02.6b — Đồng bộ trạng thái màn Giám thị.** Backend đã ghi đúng `examStartedAt`, nhưng Web từng giữ snapshot cũ nếu không có cảnh báo/thao tác. Màn điểm danh nay refresh nền mỗi 5 giây, không bật loading toàn trang và giữ dữ liệu hiện tại nếu một lần refresh lỗi. Popup native xác nhận đối chiếu cũng đã được thay bằng `FormDialog` chuẩn của hệ thống, có ghi chú tùy chọn và cảnh báo audit.
  - [x] **A02.6c — Sửa bước chuẩn hóa response trên Web Giám thị.** `proctor.service.ts` từng bỏ mất `examStartedAt` và `waitingToStartCount`, làm mọi vé `IN_PROGRESS` bị hiển thị là **Đang chờ bắt đầu** dù Backend đã ghi mốc bắt đầu. Web nay giữ đủ hai trường; ghế có yêu cầu đối chiếu `PENDING` hiển thị nhãn **Cần đối chiếu** ngay trên sơ đồ, còn nút xác nhận nằm trong chi tiết ghế và không xuất hiện khi vé đã có ảnh hoặc không có yêu cầu chờ.
  - [ ] **A02.7 — Nghiệm thu tự động và thủ công.** Test camera thật, camera bị từ chối/không tồn tại/khung đen, upload R2 lỗi, ảnh quá 1 MB/sai định dạng, double-click, Giám thị xác nhận, sai role/sai vé, version thấp và restart trong lúc chờ.
  - [x] **A02.7a — Khóa bắt đầu bài bằng điểm danh Giám thị.** Backend: `CheckInExamTicketCommandHandler` không còn tự chuyển `IN_PROGRESS`/khởi tạo clock; command `StartExamTicket` chỉ nhận vé đã được Giám thị điểm danh và đúng thiết bị/session; heartbeat không tự chạy clock trước mốc bắt đầu. Desktop: Lobby tiếp tục poll khi vé còn `SCHEDULED`, khóa nút bắt đầu và gọi `/start` sau khi vé thành `IN_PROGRESS`. Test tự động: Backend 26/26 mục tiêu và Desktop 117/117 PASS; còn kiểm thử thủ công đồng bộ hai màn hình.
    - **Nghiệm thu thủ công 09/12/2026: PASS.** Đã xác nhận tuần tự: Student hoàn tất pre-check và vào Lobby thì Giám thị vẫn thấy **Chưa điểm danh**; Student chưa thể bắt đầu; Giám thị điểm danh thì chuyển **Đang chờ bắt đầu**; Student bấm **Bắt đầu làm bài** mới chuyển **Đang làm bài** và đồng hồ Backend bắt đầu. Ca disposable dùng vé mới `SCHEDULED`, không có `examStartedAt`, deadline hay device binding trước khi chạy.
- [x] **A03 — Đồng hồ Backend và chuyển Bài/câu/Task đúng tuyệt đối.** Dùng deadline do Backend trả; thời gian dư chỉ carry-over giữa các Bài trong cùng Task, không chuyển sang Task khác. Khi hết thời gian câu/Bài, dừng input hiện tại và render ngay câu hợp lệ kế tiếp; upload/STT chạy nền không được giữ UI ở câu cũ.
  - **Desktop:** module `ExamScreen`, `section-runtime`, turn state và timer rendering.
  - **BE:** deadline Task/Section, `TimerPolicy`, state transition và response DTO.
  - **Web FE:** module tạo/cấu hình đề của `department_head`/`lecturer`; module theo dõi ca của `proctor` và `examination_officer`.
  - **Kiểm tra ngay:** hoàn thành sớm, ghi âm vượt mốc, hết giờ khi đang ghi, refresh/reconnect và chênh giờ máy.
  - [x] **A03.1 — Cô lập UI theo `activeSlotId`.** Khi slot hết giờ, Desktop dừng/seal bản ghi vào journal mã hóa trước, gọi chuyển slot mà không chờ STT/upload, rồi render câu hợp lệ của slot mới. Promise của câu cũ vẫn được phép hoàn tất lưu/đồng bộ dữ liệu nhưng mọi cập nhật spinner, transcript, thông báo, follow-up và điều hướng đều bị chặn nếu `activeSlotId` đã đổi. `SLOT_LOCKED` không còn xóa journal chưa được Backend xác nhận.
    - **File Desktop:** `src/App.tsx`, `src/services/turn-sync.ts`, `tests/mf04-v4-runtime.test.mjs`.
    - **BE đã bổ sung cho A03.1/B03:** authorization audio trả recording lease được mã hóa/xác thực, gắn vé, câu, item, lượt, slot và thiết bị. Lease chỉ được cấp khi slot còn hợp lệ và chỉ cho phép truyền payload đã seal trong tối đa 120 giây sau deadline; thiếu/sai/hết hạn vẫn bị `SLOT_LOCKED` hoặc `RECORDING_LEASE_INVALID_OR_EXPIRED`.
    - **Web FE handoff:** chưa cần thay đổi cho lát cắt này. Module giám sát của `proctor`/`examination_officer` về sau cần hiển thị incident reconcile theo ticket/slot/correlation ID, không hiển thị chi tiết provider cho Student.
    - **Bằng chứng tự động:** typecheck PASS; test hồi quy scope/timeout/local journal PASS. Kiểm thử thủ công STT chậm 60 giây ngày 2026-12-09 xác nhận UI chuyển ngay sang slot mới, mic mới dùng được và không có lớp đồng bộ che input. Banner màu xanh trong ảnh là thông báo khôi phục tiến độ từ server, không phải kết quả STT của slot cũ.
    - **Nghiệm thu thủ công 09/12/2026: PASS.** Người dùng xác nhận luồng A03.1 hoạt động ổn: hết giờ Bài thì giao diện chuyển đúng Bài/câu mới, microphone mới sử dụng được, không có trạng thái đồng bộ che input và tác vụ STT/đồng bộ của câu cũ không làm giật lùi giao diện. Phạm vi đã nghiệm thu là cửa sổ STT chậm 60 giây với recording lease 120 giây; recovery quá 120 giây vẫn thuộc B05/B06.
    - **Gap đã xử lý trong A03.1:** Desktop persist bản ghi mã hóa trước, xin lease trước khi gọi STT, lưu lease cùng journal và gửi lại khi replay. Vì vậy STT chậm có thể hoàn tất sau khi UI đã sang slot mới mà payload cũ vẫn được Backend xác minh/ghi nhận; journal chỉ xóa sau receipt. Modal nộp toàn bài vẫn chặn khi thật sự còn payload chưa receipt, không còn bế tắc do slot đã chuyển trong cửa sổ 120 giây.
  - [x] **A03.2 — Carry-over, reconnect và clock-skew.** Backend giữ `TicketSectionState.DeadlineUtc` làm trần cứng, chỉ cộng giây dư của Slot hoàn thành sớm vào Slot kế tiếp cùng Section khi `AllowSlotCarryOver=true`, và đặt carry-over về 0 khi mở Section kế tiếp. Ticket state/heartbeat/check-in phục hồi trả lại deadline đã lưu, không tạo deadline mới. Desktop đồng bộ epoch từ `serverUtcNow`/`serverTimeUtc`, sau đó đếm bằng monotonic clock độc lập với giờ Windows; mỗi heartbeat/reconnect hiệu chỉnh lại từ Backend.
    - **File Desktop:** `src/utils/server-clock.ts`, `src/App.tsx`, `scripts/run-tests.mjs`, `tests/server-clock.test.mjs`.
    - **File BE:** `TicketSlotClockHelper.cs`, `TicketSectionClockHelper.cs`, `CompleteTicketSlotCommandHandler.cs`, `CompleteTicketSectionCommandHandler.cs`, `KioskHeartbeatCommandHandler.cs`, `CheckInExamTicketCommandHandler.cs` và DTO ticket state. Reconnect chỉ fast-forward clock khi `ExamStartedAt` đã tồn tại; vé mới được Giám thị điểm danh nhưng Student chưa bấm `/start` không bị khởi chạy thời gian.
    - **Bằng chứng:** Desktop `typecheck`, production build, native Windows Agent build và quality gate tổng **124/124 PASS**. Hai test mới chứng minh chỉnh đồng hồ hệ điều hành không làm đổi countdown và reconnect hiệu chỉnh lại theo thời gian Backend. Bộ `Mf04V4KioskClockAudioAndWritingTests` đã được chuyển sang contract A02.6a và chạy **26/26 PASS**; fixture ảnh được tắt riêng vì suite này chỉ kiểm clock/audio/writing.
  - [x] **Sửa test runner `TS1343 import.meta`.** Các biến development delay được Vite inject qua hằng compile-time; CommonJS test runner không còn parse trực tiếp `import.meta.env`. Toàn bộ test Desktop đã chạy lại thành công.
- [~] **A04 — Render linh hoạt mọi dạng câu hỏi.** Phần code và quality gate tự động đã hoàn thành; còn nghiệm thu thủ công đề full-option. Câu có ảnh mới hiện ảnh; ảnh có `keepStimulusVisible=true` được giữ trong đúng Bài/Task; audio, speaking, listening-speaking, writing, rubric/text và multi-item dùng component tái sử dụng. Đã bỏ ghi chú nháp; Writing mặc định 5 dòng, kéo giãn dọc và tắt spellcheck/autocorrect/autocapitalize.
  - **Desktop:** module giao diện thi `ExamScreen` và `src/components/*`.
  - **BE:** không cần sửa trong A04 vì DTO hiện tại đã có `archetypeCode`, `gradingMode`, `items`, `imageUrl`, `keepStimulusVisible`, slot/section scope và `englishStt`.
  - **Contract sau merge:** Desktop đã đọc `englishStt=true` và gửi `lang:en` khi gọi STT cho câu ENT.
  - **Component mới:** `QuestionStimulusPanel` điều phối audio + multi-item; `WritingAnswerPanel` khóa input viết; `VoiceAnswerPanel` điều phối microphone; `QuestionMediaPanel` tiếp tục xử lý ảnh theo scope rõ ràng.
  - **UX trạng thái 10/12/2026:** Mic giữ nguyên vị trí khi xử lý và hiển thị thông điệp chung “Câu trả lời đang được xử lý”; khi chờ follow-up hiển thị “Đang chuẩn bị câu hỏi phụ”; thành công, hết thời gian và dịch vụ follow-up gián đoạn đều có kết quả/hành động rõ ràng. Lỗi provider, HTTP, circuit, kho lưu trữ và tên dịch vụ nội bộ không còn lộ cho Student. Lỗi micro/không thu được tiếng vẫn hướng Student kiểm tra thiết bị; lỗi hệ thống xác nhận bài còn được giữ và yêu cầu thử lại hoặc báo Giám thị.
  - **Nhãn điều hướng:** bỏ “nhóm câu” và thuật ngữ `Transcript` khỏi UI Student; dùng “Bài”, “Sang Bài kế tiếp”, “Hoàn thành Phần” và “Nội dung nhận diện”.
  - **Bằng chứng tự động:** Desktop typecheck PASS; production build PASS; quality gate **127/127 PASS**, gồm render thật Audio, multi-item, Writing, test composition A04, trạng thái chờ follow-up và kiểm tra không lộ chi tiết lỗi nội bộ. Không sửa Backend hoặc Web FE trong lát cắt UX này.
  - **Nghiệm thu thủ công còn lại:** đi tuần tự toàn bộ đề full-option, xác nhận đúng ảnh/audio/input của từng archetype và ảnh không rò sang Bài/Phần khác.
- [x] **A05 — Follow-up không làm mất thời gian trả lời.** Backend có tối đa 15 giây để tạo follow-up; thời gian chờ thực tế được bù đúng một lần vào deadline đang hoạt động. Timeout, 429, 5xx, circuit breaker, mất mạng hoặc payload không hợp lệ thì bỏ follow-up, giữ câu trả lời gốc và hoàn thành Bài; Student không bị kẹt.
  - [x] **Desktop — ngân sách chờ:** dùng ngân sách tối đa 15 giây hoặc thời gian còn lại của Bài nếu ngắn hơn; polling theo deadline thay cho 6 lần cố định. Khi hết ngân sách, hủy request, giữ câu gốc và mở hành động sang Bài tiếp theo; không để spinner che mic của scope mới.
  - [x] **BE — timeout trong một request:** `GenerateOfficialExamFollowUpCommandHandler` dùng linked cancellation token 15 giây, giải phóng lease GradingJob do request đang giữ và trả `HasMoreFollowUp=false` thay vì làm Student kẹt. Nhánh 429/5xx/provider lỗi hiện đã graceful-degrade về không có follow-up; prompt sinh thành công tiếp tục được replay idempotent từ `GeneratedFollowUpPrompt`.
  - [x] **BE — trạng thái bền và bù giờ:** persist `PROCESSING` rồi kết thúc bằng `GENERATED`, `SKIPPED_SYSTEM_ERROR` hoặc `SKIPPED_NO_FOLLOWUP`, kèm correlation ID, thời điểm bắt đầu/kết thúc và số giây bù. Claim nằm trong ticket decision lock nên request đồng thời chỉ có một owner; retry khi đang xử lý nhận `isProcessing`, retry terminal không gọi AI lần nữa. Backend cộng số giây chờ thực tế đúng một lần vào Ticket/Section/Slot đang active, tối đa 15 giây và không vượt cuối ca; Desktop không tự cộng giờ.
  - **Web FE:** module giám sát của `proctor`/`examination_officer` chỉ hiển thị sự cố hệ thống, không quy lỗi Student.
  - **File Desktop:** `src/App.tsx`, `tests/mf04-contract.test.mjs`, `tests/mf04-v4-runtime.test.mjs`.
  - **File BE/DB:** `GenerateOfficialExamFollowUpCommandHandler.cs`, `OfficialExamRules.cs`, `ExamQuestionSubmission.cs`, `OralExamDbContext.OfficialExamWave2.cs` và migration `20261210052744_AddShiftCheckInPhotoDirectVerificationAndFollowUpAttemptState`. Migration này hợp nhất schema A02 ảnh/đối chiếu trực tiếp và A05 follow-up vì cả hai migration trước đó chưa được đưa vào Git; cần áp dụng theo đúng lịch sử migration của môi trường khi triển khai.
  - **Kiểm tra tự động 10/12/2026:** Desktop typecheck PASS, production build PASS, **128/128 test PASS**. Backend follow-up/ticket-lock **16/16 PASS**; EF `has-pending-model-changes` xác nhận không còn model change ngoài migration. Bộ rộng hơn có **21 PASS / 2 FAIL** do fixture cũ chưa tắt chính sách ảnh bắt buộc (`CHECK_IN_PHOTO_REQUIRED`), không nằm trong logic A05 và vẫn được giữ làm gap test riêng.
  - **Kiểm tra thủ công còn lại:** success, timeout 15 giây, provider 429/5xx và mất kết nối; quan sát đồng hồ được bù không quá 15 giây, Student luôn sang Bài tiếp theo và không thấy chi tiết provider.
- [x] **A06 — Lưu từng câu không chặn câu kế tiếp.** Audio được persist vào journal mã hóa trước STT/upload, gắn ticket/question/item/follow-up/hash/recording lease và replay độc lập; Writing được lưu cục bộ theo debounce rồi đồng bộ phiên bản lên Backend. Chuyển Slot không chờ tác vụ câu cũ. Trước nộp toàn bài, Desktop đọc lại cả journal audio và Writing, giữ phiên thi nếu còn dữ liệu chưa có receipt thay vì xóa hoặc thay bằng câu trống.
  - **Desktop:** offline journal, turn-sync, API client và UI trạng thái lưu.
  - **BE:** receipt idempotent cho từng item, recording lease, upload authorization và kiểm tra hash/deadline.
  - **Web FE:** module theo dõi đồng bộ của `proctor`/`examination_officer`, không hiển thị nội dung bài vượt quyền.
  - **Kiểm tra ngay:** mạng chậm, timeout nhưng server đã nhận, retry trùng, chuyển câu trong lúc upload và local store lỗi.
- [x] **A07 — Writing finalize rõ ràng và idempotent.** Bấm hoàn thành có hộp xác nhận; thành công đổi thành “Đã nộp bài viết” và khóa nút/nội dung. Draft dùng version/hash; stale version được tải mốc Server và retry. Nếu request timeout sau commit trả `SUBMISSION_ALREADY_EXISTS`, Desktop đối soát ticket state; với Writing nhiều item chỉ đánh dấu item đã nhận và chuyển item kế tiếp, không hoàn thành nhầm toàn bộ câu.
  - **Kiểm tra ngay:** xác nhận/hủy, double-click, timeout sau commit, restart sau finalize.
- [x] **A08 — Kết thúc Task và nộp toàn bài an toàn trong phạm vi EXE demo Production.** Desktop flush câu đang làm, Writing và queue audio; đọc lại local journal; từ chối nộp nếu còn payload chưa được Server xác nhận; khóa thao tác trong lúc nộp; chỉ chuyển sang màn hình thành công và mở quyền đóng ứng dụng khi Backend trả trạng thái đã nộp. Nếu response submit bị mất sau khi Server commit, Desktop đối soát ticket state và nhận cùng kết quả idempotent. Escalation 60 giây/3 phút, `SubmissionIncident`, OTP recovery và dashboard xử lý sự cố thuộc B06/C05, không nằm trong phạm vi EXE demo này.
  - **Desktop:** màn submit/submitted, close policy, journal reconciliation.
  - **BE:** manifest toàn bài, submit idempotent, trạng thái `SUBMITTING`/`SUBMITTED`/`RECOVERY_REQUIRED` và incident.
  - **Web FE:** dashboard `proctor` theo dõi tại chỗ; hàng đợi xử lý của `examination_officer`.
  - **Kiểm tra ngay:** submit đủ/thiếu receipt, double-submit, mất mạng, Backend restart, app bị kill và mở lại.
- [ ] **A09 — E2E đường thi chuẩn đạt.** Chạy từ Student login → pre-check → check-in → Lobby → đủ Task/Bài/câu → follow-up → Writing → submit → màn thành công, dùng PostgreSQL/R2 thật của môi trường development và provider thật khi khả dụng.
  - **Điều kiện PASS:** không kẹt UI, không mất answer, timer đúng Backend, Backend có đủ receipt/manifest và Student chỉ thoát sau `SUBMITTED`.
  - **Bàn giao thủ công bắt buộc:** Student, `proctor`, `examination_officer`; cung cấp username/password development đã kiểm tra ngay trước khi bàn giao.

### 0.3. P0-B — Unhappy path và chống mất bài

- [ ] **B01 — Crash/restart tự phục hồi đúng thiết bị.** Resume đúng Task/Bài/câu với deadline cũ; không tạo attempt mới hoặc reset thời gian.
- [ ] **B02 — Offline giữa bài.** Chỉ tiếp tục nếu đã có start authorization và đủ cache; dùng deadline Backend đã pin; reconnect đối soát idempotent.
- [x] **B03 — Audio hoàn tất trước deadline nhưng upload muộn (lát cắt tự động A03.1).** Backend cấp lease có chữ ký theo vé/câu/item/lượt/slot/thiết bị; Desktop persist trước STT và replay payload đã khóa trong tối đa 2 phút. Luồng recovery có cán bộ phê duyệt khi quá 2 phút vẫn thuộc B05/B06.
- [ ] **B04 — Câu bỏ trống và hết giờ.** Phân biệt Student xác nhận bỏ qua, hệ thống đóng do deadline, dữ liệu đang reconcile và recovery required.
- [ ] **B05 — Backup local và gói phục hồi.** Mã hóa, manifest/hash/device binding, OTP một lần do Backend cấp cho `proctor`/`examination_officer`, audit đầy đủ và retention mỗi bài tối đa 30 ngày. Ảnh check-in cũng được giữ trong AppData Desktop tối đa 30 ngày dưới dạng mã hóa, gắn ticket/attempt/device và receipt do Server ký để đối chiếu khi có sự cố; bản local chỉ là bằng chứng hỗ trợ, ảnh/object key trên Server vẫn là nguồn có thẩm quyền.
- [ ] **B06 — Incident submit ba cấp.** Desktop tự phục hồi → Giám thị hỗ trợ tại chỗ → Khảo thí xử lý từ xa; mang máy đi chỉ là phương án cuối.
- [ ] **B07 — E2E fault matrix đạt.** Kiểm tra kill app, mất điện mô phỏng, mất mạng, R2 lỗi, Backend lỗi, provider lỗi, local store đầy/hỏng, request lặp và clock skew.

### 0.4. P1 — Vận hành học vụ cần cho ca thi

- [ ] **C01 — Pause/resume/bù giờ có phê duyệt.** `proctor` yêu cầu, `examination_officer` duyệt; Backend tính deadline và audit.
- [ ] **C02 — Hoàn lượt nghe audio do lỗi kỹ thuật.** Reserve/consume idempotent; Giám thị yêu cầu và Khảo thí duyệt.
- [ ] **C03 — NavigationPolicy.** Backend enforce `LINEAR_LOCKED`, `UNANSWERED_REVISIT` hoặc `FREE_WITHIN_SECTION`; Web FE cấu hình theo role học thuật; Desktop chỉ render đúng policy snapshot.
- [ ] **C04 — Phiên bản đề bất biến và cache đúng version/hash.** Không đổi đề giữa phiên; cache sai phải bị từ chối trước start.
- [ ] **C05 — Dashboard giám sát đủ bằng chứng tối thiểu.** Tách module `proctor` và `examination_officer`, giới hạn dữ liệu theo RBAC.

### 0.5. P2 — NFR, anti-cheat và hardening sau khi đường thi đã ổn định

- [ ] **D01 — Chính sách anti-cheat theo ca.** Bật/tắt mất focus, multiple display và kiểm tra trùng thiết bị; cấu hình được audit và snapshot khi bắt đầu thi.
- [ ] **D02 — Tái sử dụng máy cho demo.** Sau khi tài khoản A đã kết thúc/submitted và logout, tài khoản B được dùng cùng máy; vẫn chặn hai phiên active đồng thời.
- [ ] **D03 — Windows Agent fail-closed production, demo-mode có kiểm soát.** Phân biệt rõ development/demo với ca thi thật.
- [ ] **D04 — Bảo mật local backup và chống thay file.** Device binding, authenticated encryption, manifest chain/hash và kiểm tra import ở Backend.
- [ ] **D05 — Hiệu năng và độ mượt UI.** Không giật khi chuyển câu, không remount media không cần thiết, có `prefers-reduced-motion`, đo transition/render trên máy mục tiêu.
- [ ] **D06 — Accessibility và khả năng dùng bàn phím.** Focus hợp lệ, Space không kích hoạt sai khi nhập Writing, trạng thái lỗi đọc được nhưng không bật đọc chính tả nội dung bài.
- [ ] **D07 — Release gate.** `npm run verify`, installer/checksum, clean-machine test, camera/mic trên ít nhất ba cấu hình và diễn tập 5–10 máy trước khi mở rộng 24 máy/phòng.

### 0.6. Nhật ký phạm vi thay đổi

Mỗi task khi bắt đầu phải thêm một dòng; khi hoàn thành đổi trạng thái và bổ sung bằng chứng. Không ghi “sửa Backend/Frontend” chung chung.

| Task | Trạng thái | Tầng | File/module đã sửa | Role/route Web FE | Vì sao cần sửa | Bằng chứng |
| --- | --- | --- | --- | --- | --- | --- |
| A01 | `[x]` E2E khả dụng, còn lỗi nội bộ đã tách backlog | Fixture/DB test | `oral-exam-system/tmp/prepare-ent-desktop-fixture.ps1` | Student Desktop; `proctor` và `examination_officer` Web | Rút ca full-option xuống 6 phút và giữ mọi archetype để kiểm tra nhanh các lỗi bên trong luồng thi | Fixture commit DB; API/Frontend healthy; login ba role PASS; người dùng xác nhận có thể thi E2E |
| A02 | `[~]` Code chính, version UI và cổng điểm danh đã xong; còn E2E camera/R2 thật | Desktop + BE + Web FE | Desktop `src/screens/PreCheckScreen.tsx`, `src/screens/LobbyScreen.tsx`, `src/App.tsx`, `src/services/api.ts`, `src/types/official-exam.types.ts`; BE entity/DTO/handlers/controllers/migration, `StartExamTicket` và test check-in; Web `ProctorAttendancePage`, `BatchShiftCreatorModal`, `ExaminationOfficerExamDetailPage` | `student` Desktop; `proctor` Web điểm danh; `examination_officer` Web tạo/sửa ca | Loại bỏ tự bypass camera; tách pre-check → điểm danh Giám thị → bắt đầu clock; bổ sung xác nhận trực tiếp có audit, policy ảnh theo ca, `englishStt` và thông báo version | Backend test mục tiêu và Desktop 117/117 test + build PASS; chưa E2E camera/R2 thật và đồng bộ hai màn hình |
| A03.1 | `[x]` Hoàn thành và PASS thủ công | Desktop + BE | Desktop `src/App.tsx`, `src/services/turn-sync.ts`, DTO journal/official exam và `tests/mf04-v4-runtime.test.mjs`; BE recording lease interface/protector, audio authorization và answer submission handler/DTO/controller | Không sửa Web FE; về sau `proctor`/`examination_officer` cần màn hình incident/reconcile thuộc B05/B06 | Cô lập UI bằng `activeSlotId`, persist audio trước STT và cho payload câu cũ đồng bộ bằng lease 120 giây mà không khóa câu mới | Typecheck PASS; production build PASS; test A03.1 11/11 PASS; Backend Docker Release build PASS; người dùng xác nhận kiểm thử STT chậm 60 giây PASS ngày 09/12/2026 |
| A04 | `[~]` Code xong, chờ PASS thủ công full-option | Desktop | `src/screens/ExamScreen.tsx`; `src/components/QuestionStimulusPanel.tsx`, `WritingAnswerPanel.tsx`, `VoiceAnswerPanel.tsx`; `tests/mf04-v4-runtime.test.mjs` | Không sửa Web FE | Tách renderer theo loại input/media, giữ ảnh đúng scope, bỏ notepad và khóa Writing 5 dòng không đọc chính tả | Typecheck PASS; production build PASS; Desktop test 125/125 PASS; chưa nghiệm thu thủ công toàn bộ archetype |
| A06–A08 | `[x]` Code lõi EXE demo hoàn thành; chờ E2E packaged | Desktop | `src/App.tsx`, `src/services/offline-draft.ts`, `src/services/turn-sync.ts`, `src/screens/ExamScreen.tsx`, `src/screens/SubmittedScreen.tsx`, `tests/mf04-v4-runtime.test.mjs` | Không sửa Web FE; dashboard incident/recovery được giữ ở B06/C05 | Không cho nộp/xóa journal khi audio hoặc Writing còn thiếu receipt; phục hồi đúng Writing nhiều item sau timeout-after-commit; chỉ mở quyền đóng app sau trạng thái Server đã nộp | Typecheck PASS; test mục tiêu 16/16 PASS; quality gate tổng và E2E packaged chạy lại trước khi xuất EXE |

#### A02 — Tham chiếu Web Frontend đã triển khai trong task này

- **Role `proctor`, màn hình điểm danh ca:** `oral-exam-system/frontend/src/pages/proctor/ProctorAttendancePage.tsx`. Hiển thị số/yêu cầu đối chiếu trực tiếp đang chờ theo đúng ca, cho nhập ghi chú tùy chọn và xác nhận. Service: `frontend/src/services/proctor.service.ts`. API: `POST /api/v1/proctor/tickets/{ticketId}/direct-check-in-verification/confirm`. Chỉ Giám thị được gán cho ca được Backend chấp nhận.
- **Role `proctor`, trạng thái thí sinh trên màn hình điểm danh:** `GET /api/v1/proctor/shifts/{shiftId}/attendance` trả trạng thái vé và `examStartedAt`. Sau pre-check, vé còn `SCHEDULED` nên hiển thị **Chưa điểm danh**; Giám thị điểm danh chuyển sang **Đang chờ bắt đầu**; chỉ khi sinh viên gọi `POST /api/v1/official-exams/tickets/{ticketId}/start` và Backend ghi `examStartedAt` mới hiển thị **Đang làm bài**.
- **Role `examination_officer`, màn hình chi tiết kỳ thi — tạo nhiều ca:** `frontend/src/components/examination-officer/BatchShiftCreatorModal.tsx`. Chọn một trong ba `checkInPhotoPolicy` và gửi cùng payload batch-open shift.
- **Role `examination_officer`, màn hình chi tiết kỳ thi — sửa ca:** `frontend/src/pages/examination-officer/ExaminationOfficerExamDetailPage.tsx`. Đọc policy hiện tại, cho đổi policy và gửi qua `officialExamService.updateShift`. Contract/service: `frontend/src/types/officialExam.types.ts`, `frontend/src/services/officialExam.service.ts`.
- **Acceptance đã tự động kiểm tra:** service/trang Giám thị 27/27 test mục tiêu; Web production build PASS. **Chưa thay thế kiểm thử thủ công:** Giám thị thật xác nhận đúng vé/ca và Cán bộ Khảo thí tạo/sửa ca rồi Desktop nhận đúng policy.
- **Quy tắc từ A03:** Agent chỉ ghi handoff Web FE theo cấu trúc trên để Frontend Developer thực hiện; phạm vi code chính là Desktop App và Backend.

### 0.7. Mẫu bàn giao kiểm thử thủ công

```text
Task/Build:
Môi trường và ca thi:

Tài khoản Student
- Username:
- Password:

Tài khoản Giám thị (nếu cần)
- Username:
- Password:
- Web module/route:

Tài khoản Cán bộ Khảo thí (nếu cần)
- Username:
- Password:
- Web module/route:

Các bước:
1.
2.

Kết quả mong đợi:
-

Kết quả thực tế: PASS / FAIL / BLOCKED
Bằng chứng: screenshot, ticket ID, correlation ID hoặc receipt ID; không chụp token/secret.
```

Nguồn tài khoản development hiện tại là `backend/src/Infrastructure/Persistence/DevelopmentDataSeeder.cs`. Trước mỗi lần bàn giao phải xác nhận seed đang bật, tài khoản còn hiệu lực, đúng ca/quyền và đăng nhập thử thành công; tài khoản trong source không tự chứng minh database đang chạy đã có cùng mật khẩu.

### 0.8. Kết quả và mong muốn từ lần test ENT full-option ngày 09/12/2026

#### Kết quả tổng quan

- [x] Student đăng nhập, vào ca, xem cấu trúc đề và làm lần lượt các Bài được.
- [x] Khi Bài hết giờ, Desktop tự chuyển sang Bài kế tiếp thay vì treo ở Bài cũ.
- [x] Audio của các câu đã trả lời được Backend nhận; kiểm tra DB có `audio_object_key` và `audio_hash_sha256`.
- [x] Tổng quan có thể đi hết luồng thi E2E trên fixture ngắn.
- [ ] Gemini STT và Cloudflare Whisper cùng trả `HTTP 429`; Gemini/Cloudflare grading cũng bị quota/circuit breaker.
- [ ] Desktop đang hiện toast đỏ “Chưa thể xử lý giọng nói… giữ trên máy” dù Backend đã nhận audio và hash. Nội dung này sai trạng thái và gây lo lắng cho Student.

#### Mong muốn rút ra từ lần test

- [ ] Hết giờ Bài phải chuyển ngay sang Bài/câu hợp lệ tiếp theo; không để upload, STT, grading hoặc follow-up che mic/input mới.
- [ ] Đồng bộ và xử lý AI chạy nền. Student chỉ thấy “Đã lưu trên máy” hoặc “Đã lưu an toàn”; không thấy thuật ngữ quota, circuit breaker, STT, DLQ hoặc grading.
- [ ] Nếu Backend đã có receipt/audio key/hash thì không hiện cảnh báo đỏ và không nói bài chỉ còn trên máy.
- [ ] Nếu STT lỗi ở Bài không cần follow-up, giữ audio để retry/chấm sau và cho thi tiếp.
- [ ] Nếu STT/follow-up lỗi ở Bài có follow-up, áp dụng timeout tối đa 15 giây rồi bỏ follow-up, hoàn thành Bài và không trừ thời gian/quy lỗi Student.
- [ ] Chi tiết provider lỗi phải xuất hiện ở module giám sát của `proctor`/`examination_officer`, kèm ticket/item/correlation ID nhưng không lộ nội dung trái quyền.
- [ ] Chỉ cảnh báo lớn và yêu cầu Giám thị khi không bảo đảm được cả local persist lẫn Backend receipt, hoặc state không thể reconcile.

### 0.9. Ma trận kiểm thử thủ công bao phủ luồng Desktop Kiosk

Mỗi case ghi `PASS`, `FAIL`, `BLOCKED` hoặc `NOT RUN`; không coi một lượt E2E happy path là đã bao phủ các nhánh lỗi.

#### Nhóm M01 — Đăng nhập, version và phiên

- [ ] **M01.1:** Student đúng tài khoản/version đăng nhập thành công.
- [ ] **M01.2:** Sai mật khẩu trả lỗi dễ hiểu, không lộ thông tin kỹ thuật.
- [ ] **M01.3:** Role không phải Student bị Desktop từ chối.
- [ ] **M01.4:** Version thấp hơn, cao hơn nhưng khác, thiếu hoặc sai định dạng đều bị chặn và hiện current/required version.
- [ ] **M01.5:** Một tài khoản không mở đồng thời hai active session.
- [ ] **M01.6:** Sau khi tài khoản A đã `SUBMITTED` và logout, tài khoản B dùng lại cùng máy theo chính sách ca.

#### Nhóm M02 — Pre-check, camera và microphone

- [ ] **M02.1:** Camera mở, preview đúng tỉ lệ và không bị khung đen.
- [ ] **M02.2:** Chụp ảnh → chọn “Dùng ảnh này” → popup xác nhận → xác nhận thành công thì ẩn ảnh/nút chụp lại.
- [ ] **M02.3:** Trong popup chọn “Chụp lại” → camera mở lại và có thể chụp ảnh mới.
- [ ] **M02.4:** Ảnh JPEG/WebP sau nén không quá 1 MB, upload thành công và Giám thị xem được trên Web.
- [ ] **M02.5:** Double-click chụp/xác nhận không tạo upload hoặc bản ghi trùng.
- [ ] **M02.6:** Camera thiếu/lỗi → Student không tự bỏ qua; Desktop chờ Giám thị xác nhận đối chiếu trực tiếp.
- [ ] **M02.7:** Sai role/sai ca/sai vé không thể xác nhận đối chiếu trực tiếp; audit không sửa/xóa.
- [ ] **M02.8:** Chọn đúng microphone, test đạt, đổi/ngắt mic làm mất trạng thái đạt.
- [ ] **M02.9:** Video track dừng sau chụp, khi chụp lại và khi rời màn hình; đèn camera tắt đúng lúc.

#### Nhóm M03 — Lobby, cache và bắt đầu thi

- [ ] **M03.1:** Chưa mở ca thì ở Lobby; Backend mở ca thì Desktop chuyển đúng trạng thái.
- [ ] **M03.2:** Media pre-cache đủ, URL hết hạn được refresh và cache sai hash bị từ chối.
- [ ] **M03.3:** Mất mạng trước start không được tự bắt đầu; reconnect lấy start authorization hợp lệ.
- [ ] **M03.4:** Đề/version thay đổi trước start buộc tải đúng version; sau start không đổi snapshot giữa bài.

#### Nhóm M04 — Cấu trúc đề, media và input

- [ ] **M04.1:** Thanh cấu trúc hiện đúng số Phần, số Bài, số câu, thời lượng và vị trí hiện tại.
- [ ] **M04.2:** Bài nhiều câu đánh dấu đúng câu đang làm/đã lưu/chưa trả lời.
- [ ] **M04.3:** Ảnh cấp câu chỉ hiện ở câu đó; ảnh cấp Bài/Task giữ xuyên suốt đúng phạm vi; không có ảnh thì không tạo vùng trống.
- [ ] **M04.4:** Audio stimulus phát đúng số lượt; double-click không tiêu thụ sai.
- [ ] **M04.5:** TTS syntax `**keyword**`, `||`, `<short pause>` render đúng và không lộ markup.
- [ ] **M04.6:** Writing không có ô ghi chú nháp/đọc chính tả, mặc định 4–5 dòng và kéo giãn được.
- [ ] **M04.7:** Mỗi archetype full-option render đúng prompt, media, input và nút hoàn thành.

#### Nhóm M05 — Timer và chuyển trạng thái

- [ ] **M05.1:** Đồng hồ lấy deadline Backend, không bị ảnh hưởng khi chỉnh giờ máy.
- [ ] **M05.2:** Hoàn thành sớm một Bài làm tăng thời gian khả dụng cho Bài khác trong cùng Task theo policy.
- [ ] **M05.3:** Thời gian dư không chuyển sang Task kế tiếp.
- [ ] **M05.4:** Hết giờ khi đang ghi âm: dừng/seal câu hiện tại, chuyển ngay Bài mới và mic mới dùng được.
- [ ] **M05.5:** Hết giờ Bài nhiều câu khi còn câu chưa làm: đóng đúng reason, không gán nhầm Student chủ động bỏ qua.
- [ ] **M05.6:** Hết giờ Task tự chuyển Task kế tiếp; Task cuối chuyển submit, không hiển thị state cũ.

#### Nhóm M06 — Audio, STT, follow-up và lưu nền

- [ ] **M06.1:** Dừng ghi → local persist có hash/journal trước upload → chuyển câu không bị chặn.
- [ ] **M06.2:** Backend nhận thành công → thông báo ngắn “Đã lưu an toàn”, không hiện toast kỹ thuật.
- [ ] **M06.3:** Mạng chậm/timeout nhưng Backend đã commit → retry idempotent, không tạo answer trùng.
- [ ] **M06.4:** Gemini STT lỗi nhưng Cloudflare thành công → tiếp tục bình thường.
- [ ] **M06.5:** Cả Gemini và Cloudflare trả `429` → audio vẫn giữ, thi tiếp; lỗi chỉ hiện cho role vận hành.
- [ ] **M06.6:** Follow-up tạo thành công trong 15 giây → câu phụ hiện đúng Bài và timer được bù/pause đúng policy.
- [ ] **M06.7:** Follow-up timeout/429/5xx/mất mạng/invalid payload → bỏ câu phụ, hoàn thành Bài, không phạt Student.
- [ ] **M06.8:** Local store ghi thất bại nhưng Backend nhận được → đối soát rồi mới cho tiếp tục.
- [ ] **M06.9:** Cả local store và Backend receipt thất bại → khóa tạo câu trả lời mới và gọi Giám thị.

#### Nhóm M07 — Writing

- [ ] **M07.1:** Autosave local không gây giật khi gõ; refresh/restart khôi phục đúng draft chưa finalize.
- [ ] **M07.2:** “Hoàn thành bài viết” mở popup xác nhận; hủy popup giữ quyền sửa.
- [ ] **M07.3:** Xác nhận thành công → Backend nhận → nút thành “Đã nộp bài viết” và bị khóa.
- [ ] **M07.4:** Double-click/timeout sau server commit → cùng kết quả idempotent, không báo lỗi giả.
- [ ] **M07.5:** Hết giờ khi đang gõ → persist snapshot, tự đóng đúng reason và không mở popup chặn deadline.

#### Nhóm M08 — Offline, crash và phục hồi

- [ ] **M08.1:** Mất mạng sau start → tiếp tục bằng cache/deadline đã pin và hiển thị trạng thái tối giản.
- [ ] **M08.2:** Reconnect trước/sau deadline → chỉ upload dữ liệu đã seal hợp lệ, không mở lại thời gian trả lời.
- [ ] **M08.3:** Kill app khi ghi/upload/follow-up/Writing/chuyển Task → mở lại đúng thiết bị và resume deadline cũ.
- [ ] **M08.4:** Journal thiếu/hỏng hoặc sai device → fail-closed và chuyển luồng hỗ trợ.
- [ ] **M08.5:** Upload audio trong grace 2 phút chỉ truyền dữ liệu đã dừng trước deadline; không ghi nối.
- [ ] **M08.6:** Quá grace vẫn giữ backup local và tạo recovery có audit.

#### Nhóm M09 — Submit và rời Kiosk

- [ ] **M09.1:** Submit chỉ bắt đầu khi mọi item có final state hoặc đang reconcile theo policy.
- [ ] **M09.2:** Trong `SUBMITTING`, khóa sửa/logout/đóng thông thường và hiện progress dễ hiểu.
- [ ] **M09.3:** Submit timeout nhưng server đã commit → đối soát trả `SUBMITTED`, không submit trùng.
- [ ] **M09.4:** Sau 60 giây không tiến triển gọi Giám thị; sau 3 phút tạo/nâng incident cho Khảo thí.
- [ ] **M09.5:** Kill app/mất điện khi submit → mở lại chỉ reconcile, không cho sửa/làm lại bài.
- [ ] **M09.6:** Chỉ khi local backup đọc lại được và Backend xác nhận `SUBMITTED` mới hiện “Có thể đóng ứng dụng/tắt máy”.
- [ ] **M09.7:** Emergency exit có challenge đúng quyền/audit; không giả trạng thái `SUBMITTED`.

#### Nhóm M10 — Web vận hành và RBAC

- [ ] **M10.1:** `proctor` thấy đúng ca/phòng, ảnh check-in, trạng thái online/offline và incident cần xử lý.
- [ ] **M10.2:** `examination_officer` thấy hàng đợi recovery/submit/STT/DLQ và thao tác đúng quyền.
- [ ] **M10.3:** Giám thị không đọc nội dung answer hoặc thực hiện thao tác dành riêng cho Khảo thí.
- [ ] **M10.4:** Pause/bù giờ, hoàn lượt audio, OTP export và emergency exit đều có request/approve/audit đúng role.
- [ ] **M10.5:** Realtime mất kết nối dùng polling fallback; không bỏ sót incident hoặc hiển thị trạng thái cũ vô hạn.

#### Nhóm M11 — Anti-cheat và NFR, thực hiện sau P0/P1

- [ ] **M11.1:** Mất focus, multiple display và duplicate device bật/tắt đúng cấu hình ca.
- [ ] **M11.2:** Demo mode tắt được các kiểm tra đã cho phép nhưng vẫn audit cấu hình.
- [ ] **M11.3:** Production thiếu Windows Agent phải fail-closed; development hiển thị cảnh báo phù hợp.
- [ ] **M11.4:** Chuyển câu không giật, không remount media không cần thiết và không rò rỉ microphone/camera track.
- [ ] **M11.5:** Keyboard/focus/accessibility hoạt động; Space không kích hoạt mic khi đang nhập Writing.
- [ ] **M11.6:** Installer sạch, checksum đúng, camera/mic đạt trên ít nhất ba cấu hình và diễn tập nhiều máy.

## 1. Trạng thái kiểm chứng hiện tại

- [x] TypeScript typecheck đạt.
- [x] Electron Main, Preload và Renderer build đạt.
- [x] `Oes.WindowsAgent` Release build đạt, 0 warning và 0 error.
- [x] Bộ kiểm tra tự động đạt `116/116`.
- [x] `npm run verify` đạt trên working tree ngày 09/12/2026.
- [ ] Chưa chạy lại E2E thật toàn bộ đề full-option trên source hiện tại.
- [ ] Chưa xác nhận lại camera, microphone, R2, STT và AI provider trong cùng một luồng E2E.
- [ ] Chưa nghiệm thu installer tạo từ source hiện tại trên máy Windows sạch.
- [ ] Chưa diễn tập 5–10 máy và 24 sinh viên/phòng.
- [ ] STT thật đang bị gián đoạn do Gemini và Cloudflare cùng trả giới hạn `429`; automated test không chứng minh provider đã phục hồi.

## 2. Công việc đã hoàn thành

### 2.1. Xác thực, phiên và thiết bị

- [x] Đăng nhập Kiosk bằng username/password và chỉ chấp nhận sinh viên.
- [x] Bắt buộc đổi mật khẩu lần đầu.
- [x] Access token, refresh token và Kiosk session token chỉ giữ trong RAM.
- [x] Refresh token single-flight để tránh nhiều request `401` cùng xoay token.
- [x] Thu hồi phiên và quay về đăng nhập khi refresh thất bại.
- [x] Gửi `X-Device-Id`, `X-Kiosk-Version` và `X-Kiosk-Session-Token` theo hợp đồng.
- [x] Phân loại `DEVICE_MISMATCH`, `ACTIVE_SESSION_CONFLICT` và `DEVICE_IN_USE_OTHER_TICKET`.
- [x] Chặn phiên bản Kiosk cũ bằng `426 KIOSK_UPGRADE_REQUIRED`.
- [x] Định danh thiết bị bền vững bằng `safeStorage` và tín hiệu `MachineGuid` từ Windows Agent.
- [x] Bản packaged khóa API về HTTPS production.

### 2.2. Pre-check và ảnh điểm danh

- [x] Phát âm thử tai nghe.
- [x] Liệt kê và chọn microphone.
- [x] Microphone đã chọn được dùng cho cả pre-check và lúc làm bài.
- [x] Kiểm tra mic trong 3 giây với ngưỡng hiện hành trên 50 dB.
- [x] Đổi hoặc ngắt mic sẽ hủy trạng thái mic đã đạt.
- [x] Mở camera từ trusted Kiosk origin.
- [x] Chụp, xem trước, chụp lại và xác nhận ảnh.
- [x] Nén JPEG không vượt quá 1 MB.
- [x] Upload ảnh điểm danh qua Backend.
- [x] Sau khi xác nhận dùng ảnh, ẩn preview và nút chụp lại; vẫn có thao tác chủ động để chụp ảnh mới.
- [x] Dừng toàn bộ video track sau khi chụp và khi unmount.
- [x] Nếu ảnh bắt buộc thì không cho check-in khi chưa có ảnh.
- [x] Camera lỗi chuyển Desktop sang trạng thái chờ; chỉ cho check-in sau khi Backend trả xác nhận của Giám thị.
- [x] Backend có state/endpoint yêu cầu và xác nhận đối chiếu trực tiếp, kèm actor/time/reason/note/audit.
- [x] Web role `proctor` có yêu cầu đang chờ và thao tác xác nhận trên trang điểm danh.
- [x] `CAMERA_UNAVAILABLE_AT_CHECKIN` vẫn là log mức thấp và đồng thời tạo yêu cầu nghiệp vụ riêng.
- [x] Policy ảnh ba chế độ được lưu theo ca và trả trong contract cho Desktop.
- [x] Desktop parse `englishStt` và chỉ dùng `lang:en` khi Backend bật cờ.

### 2.3. Kiểm tra môi trường và chống gian lận

- [x] Electron bật `contextIsolation`, tắt `nodeIntegration` và dùng sandboxed preload.
- [x] Chặn DevTools, navigation ngoài, webview và cửa sổ mới.
- [x] Chặn copy, cut, paste, chuột phải, kéo ảnh và các phím tắt bị cấm.
- [x] Kiosk/fullscreen/always-on-top trong chế độ thi.
- [x] Bật content protection ở cấp Electron.
- [x] Chỉ cho chạy một instance.
- [x] Windows Agent phát hiện nhiều màn hình, RDP, VM, remote-control và tiến trình bị cấm.
- [x] Production fail-closed khi Windows Agent không hoạt động.
- [x] Heartbeat gửi trạng thái môi trường và nhận quyết định khóa từ Backend.
- [x] Anti-cheat log có hàng đợi offline và `clientEventId` idempotent.
- [x] Emergency exit chỉ mở sau khi Backend xác thực challenge một lần của Cán bộ Khảo thí.

### 2.4. Vé thi và phòng chờ

- [x] Lấy vé hiện tại và hiển thị màn chờ khi chưa có vé.
- [x] Vé `LOCKED` mở BlockedScreen; vé đã nộp mở SubmittedScreen.
- [x] Check-in gắn vé với thiết bị và Kiosk session.
- [x] Poll trạng thái ca thi trong Lobby.
- [x] Chỉ cho bắt đầu khi Backend đã mở và phát đề.
- [x] Dừng poll khi ca bị hủy hoặc kết thúc.
- [x] Pre-cache media R2 private tại Lobby.
- [x] Làm mới presigned URL hết hạn.
- [x] Mã hóa media cache bằng AES-GCM.

### 2.5. Cấu trúc đề và giao diện làm bài

- [x] Hiển thị tổng số Phần, vị trí Phần hiện tại và thời gian Phần.
- [x] Hiển thị các Bài theo thứ tự, số câu và thời gian của từng Bài khi có cấu hình.
- [x] Theo dõi Slot và question item đang làm theo state của Backend.
- [x] Không cho quay lại Section/Slot đã khóa.
- [x] Hiển thị ảnh khi câu hoặc ngữ liệu có ảnh; không tạo vùng ảnh khi không có dữ liệu.
- [x] Giữ ngữ liệu xuyên suốt các câu trong Bài khi `keepStimulusVisible` yêu cầu.
- [x] Hiển thị audio stimulus và giới hạn lượt nghe do Backend quản lý.
- [x] Render `**từ khóa**` thành chữ đậm và ẩn `||`/`<short pause>`.
- [x] Không hiển thị ô ghi chú nháp riêng trong màn thi.
- [x] Không hiển thị điểm, nhận xét AI hoặc chức năng phúc khảo tại Kiosk.

### 2.6. Các dạng đề được hỗ trợ trong contract

- [x] `ORAL_STANDARD`.
- [x] `STIMULUS_MULTI_ORAL`.
- [x] `ORAL_CLOZE_READ_ALOUD`.
- [x] `TEXT_WRITING`.
- [x] `ORAL_REPRODUCTION`.
- [x] `AI_ROLEPLAY` ở tầng type/contract và renderer.
- [x] `AUDIO_PROMPT_ORAL`.
- [x] `TRANSCRIPT_RUBRIC`.
- [x] `AUDIO_NATIVE_RUBRIC`.
- [x] `TEXT_RUBRIC`.
- [x] `CROSS_BLOCK_CHECK` ở tầng type/contract.

### 2.7. Bài nói, transcript và câu hỏi phụ

- [x] `VoiceOnly` ghi và nộp audio mà không gọi STT.
- [x] `VoiceWithTranscriptEdit` ghi audio, gọi STT và cho rà soát transcript.
- [x] Lưu audio và metadata cục bộ trước khi gọi STT hoặc upload.
- [x] Audio guard từ chối bản ghi quá ngắn, im lặng hoặc trùng nguyên văn đề.
- [x] Mỗi question item có journal riêng, không ghi đè audio của câu con khác.
- [x] Xin upload authorization, upload R2, kiểm tra SHA-256 và seal audio.
- [x] Khôi phục upload khi authorization cũ trả `412`.
- [x] Nộp answer kèm `questionItemId`, `followUpIndex` và idempotency metadata.
- [x] Backend quyết định có sinh follow-up hay không.
- [x] Follow-up gắn đúng câu cha, Slot và Section.
- [x] Poll hữu hạn khi follow-up đang được xử lý.
- [x] Không yêu cầu follow-up mới khi thời gian còn dưới 15 giây.
- [x] Hoạt động đồng bộ bình thường được chạy ngầm; chỉ lỗi mới được thông báo cho sinh viên.
- [x] Thông báo STT không làm lộ Gemini, Cloudflare, circuit breaker hoặc HTTP `429`.

### 2.8. Bài viết

- [x] Writing không tạo audio giả và không gọi STT.
- [x] Textarea mặc định khoảng 4–5 dòng và cho kéo giãn.
- [x] Đếm số từ.
- [x] Lưu local sau khoảng 3 giây khi nội dung thay đổi.
- [x] Đồng bộ Backend theo chu kỳ 45 giây khi online và có thay đổi.
- [x] Dùng content hash và draft version.
- [x] Phục hồi local draft và server draft.
- [x] Xử lý stale draft version.
- [x] Có hộp xác nhận trước khi hoàn thành bài viết.
- [x] Sau khi Backend xác nhận, nút đổi thành trạng thái đã nộp và bị khóa.

### 2.9. Đồng hồ, chuyển bài và nộp bài

- [x] Đồng bộ lệch giờ bằng `serverUtcNow`.
- [x] Deadline tổng bài, Section và Slot lấy từ Backend.
- [x] Section không carry-over thời gian dư.
- [x] Slot chỉ carry-over trong cùng Section khi Backend cho phép.
- [x] Hết giờ tự dừng lượt hiện tại và gọi complete Slot/Section.
- [x] Chống gọi complete hoặc submit trùng khi timer và heartbeat cùng kích hoạt.
- [x] Xác nhận khi chuyển phần còn câu chưa trả lời.
- [x] Fast-forward UI theo state Backend sau reconnect hoặc `409 SLOT_LOCKED/SECTION_LOCKED`.
- [x] Flush writing và lượt ghi âm đang hoàn tất trước khi submit.
- [x] Chỉ chuyển SubmittedScreen sau khi Backend xác nhận trạng thái đã nộp.
- [x] Chỉ xóa local journal sau khi Backend xác nhận.

## 3. Công việc chưa hoàn thành hoặc chưa kiểm tra đủ

### 3.1. E2E và thiết bị thật — P0

- [ ] Chạy E2E full-option trên source hiện tại với đủ Section, Slot, question item, ảnh, audio, writing và follow-up.
- [ ] Kiểm tra camera thật từ chụp ảnh đến upload R2 và Giám thị xem trên Web.
- [ ] Kiểm tra cả nhánh camera bắt buộc và camera tùy chọn.
- [ ] Chạy STT thật sau khi quota Gemini/Cloudflare phục hồi.
- [ ] Kiểm tra follow-up AI thật khi Slot gần deadline.
- [ ] Kiểm tra giới hạn lượt nghe audio bằng Backend thật.
- [ ] Kiểm tra toàn bộ bảy archetype bằng dữ liệu thi thật; type/contract test chưa đủ chứng minh hành vi runtime.
- [ ] Kiểm tra `AI_ROLEPLAY` nhiều lượt, timeout, provider outage và recovery.
- [ ] Kiểm tra `CROSS_BLOCK_CHECK` end-to-end.
- [ ] Kiểm tra `AUDIO_NATIVE_RUBRIC` end-to-end.
- [ ] Thử microphone và tai nghe trên ít nhất 3–5 cấu hình Windows.

### 3.2. Chống mất bài và unhappy cases — P0

- [ ] Mất mạng dài khi đang ghi âm.
- [ ] Mất mạng khi Writing đang local-save/server-sync.
- [ ] Mất mạng đúng thời điểm submit toàn bài.
- [ ] Timeout trước và sau khi Backend đã commit để chứng minh không gửi trùng.
- [ ] Restart API tại từng bước của lượt trả lời.
- [ ] Restart PostgreSQL, deadlock và cạn connection pool.
- [ ] R2 outage, URL hết hạn và upload bị ngắt giữa chừng.
- [ ] Electron crash, kill process hoặc mất điện ở mọi trạng thái chính.
- [ ] IndexedDB đầy, hỏng dữ liệu hoặc mất khóa mã hóa.
- [ ] Sleep/resume, đổi timezone và chỉnh đồng hồ hệ điều hành.
- [ ] Rút USB mic, ngắt Bluetooth và reset driver khi đang ghi.
- [ ] Kill Windows Agent hoặc ngắt named pipe khi đang thi.
- [ ] Cắm/rút màn hình trong phiên thi.
- [ ] Race giữa hết giờ, heartbeat, follow-up, complete Section và submit.
- [ ] Khóa vé, Cán bộ mở khóa và sinh viên phục hồi lại đúng câu trên thiết bị thật.

### 3.3. Phát hành và vận hành — P0/P1

- [ ] Review và commit có kiểm soát working tree hiện tại.
- [ ] Tạo lại installer từ source đã review.
- [ ] Cài trên Windows sạch không có Node.js hoặc .NET SDK.
- [ ] Kiểm tra SmartScreen, checksum, shortcut, single instance và uninstall.
- [ ] Kiểm tra upgrade từ phiên bản cũ và rollback.
- [ ] Diễn tập 5–10 máy với Sinh viên, Giám thị và Cán bộ Khảo thí.
- [ ] Diễn tập mục tiêu 24 sinh viên/phòng.
- [ ] Load test Backend, R2, STT và grading worker trong lúc nhiều sinh viên thi.
- [ ] Ký số installer Windows trước khi phát hành rộng.

### 3.4. Năng lực Backend cần bổ sung

- [ ] Không để STT đồng bộ chặn sinh viên chuyển câu sau khi audio gốc đã upload và seal thành công.
- [ ] Chuyển transcript sang trạng thái xử lý bất đồng bộ hoặc có cơ chế retry server-side.
- [ ] Tách quota, rate limiter và circuit breaker của interactive STT khỏi grading background.
- [ ] Trả error code ổn định và `Retry-After`, không đưa thông báo provider thô cho client.
- [ ] Cung cấp biên nhận đồng bộ theo từng item: attempt ID, upload, hash, seal, answer accepted và finalized.
- [ ] Cung cấp thao tác pause/resume hoặc bù thời gian có audit khi xảy ra sự cố hệ thống.
- [ ] Có trạng thái Giám thị đã xác nhận đối chiếu trực tiếp khi thiếu camera.
- [ ] Có health/metric riêng cho STT, AI follow-up, R2 và grading queue.
- [ ] Có correlation ID xuyên suốt Kiosk → API → R2 → worker.
- [ ] Có cảnh báo quota provider trước khi mở ca thi.
- [ ] Hoàn thiện device trust mục tiêu bằng TPM-backed identity và Backend challenge khi chuyển sang giai đoạn tương ứng.

## 4. Luồng E2E chuẩn của một sinh viên

- [x] **Bước 1 — Khởi động:** Kiosk kiểm tra single instance, cấu hình API, Windows Agent, version và device identity.
- [x] **Bước 2 — Đăng nhập:** Backend kiểm tra tài khoản, role và phiên; sinh viên đổi mật khẩu nếu bắt buộc.
- [x] **Bước 3 — Lấy vé:** Không có vé thì chờ; vé khóa thì mở BlockedScreen; vé đã nộp thì mở SubmittedScreen.
- [x] **Bước 4 — Pre-check:** Chọn/test mic, test loa, quét môi trường và xử lý ảnh điểm danh.
- [x] **Bước 5 — Check-in:** Backend kiểm tra chủ vé, ca, thiết bị và trạng thái rồi cấp Kiosk session.
- [x] **Bước 6 — Lobby:** Poll ca thi, tải media riêng tư và chờ Backend mở đề.
- [x] **Bước 7 — Bắt đầu:** Backend trả Section, Slot, question/item hiện hành và deadline chuẩn server.
- [x] **Bước 8 — Câu nói:** Ghi âm → lưu local → STT nếu cần → upload → hash → seal → submit answer.
- [x] **Bước 9 — Follow-up:** Backend quyết định và sinh câu phụ; Desktop hiển thị đúng phạm vi rồi lặp lại lượt trả lời.
- [x] **Bước 10 — Writing:** Gõ → local-save → server-sync → xác nhận hoàn thành → Backend finalize.
- [x] **Bước 11 — Chuyển Slot/Section:** Backend quyết định phạm vi tiếp theo; client không tự cộng giờ hoặc quay lại phần khóa.
- [x] **Bước 12 — Sự cố:** Giữ journal khi offline; đồng bộ lại state server; khóa ngay khi Backend hoặc policy yêu cầu.
- [x] **Bước 13 — Nộp bài:** Flush dữ liệu chờ → submit exam → nhận trạng thái server → xóa journal → cho thoát.
- [ ] Chưa có một lần chạy E2E hiện hành chứng minh toàn bộ 13 bước cùng đạt trên source mới nhất và provider thật.

## 5. Câu hỏi và thắc mắc logic nghiệp vụ cần chốt

### 5.1. Các quyết định đã chốt

- [x] **STT thất bại:** Sau khi audio gốc đã được lưu local, upload và seal thành công, sinh viên nhận thông báo lưu thành công và được chuyển câu. Transcript được Backend xử lý bất đồng bộ, có retry server-side; lỗi STT không được làm mất hoặc vô hiệu câu trả lời audio gốc.
- [x] **Thời gian chờ follow-up:** Backend tạm dừng/gia hạn đồng hồ Task đúng thời gian hệ thống xử lý, tối đa 15 giây. Desktop không tự điều chỉnh thời gian.
- [x] **Không sinh được follow-up:** Nếu hết 15 giây hoặc gặp timeout, mất kết nối provider, HTTP 429/5xx, circuit breaker hay phản hồi không hợp lệ, Backend đánh dấu follow-up `SKIPPED_SYSTEM_ERROR`, giữ câu gốc hợp lệ, không trừ điểm vì lỗi hệ thống và hoàn thành Bài để chuyển tiếp. Đề thi thật hiện không có câu hỏi phụ dự phòng.
- [x] **Chính sách anti-cheat theo ca:** Backend cấu hình và chụp snapshot chính sách khi check-in, gồm bật/tắt mất focus, ngưỡng cảnh báo/khóa, phát hiện nhiều màn hình và kiểm tra trùng thiết bị. Production mặc định bật; chế độ demo phải có nhãn và audit người thay đổi.
- [x] **Tái sử dụng thiết bị khi demo:** Khi tài khoản/vé A đã nộp hoặc kết thúc phiên hợp lệ, Backend giải phóng trạng thái chiếm dụng để cùng máy có thể logout A rồi đăng nhập và thi bằng tài khoản B. Khi tắt kiểm tra trùng thiết bị vẫn không cho hai phiên thi hoạt động đồng thời trên cùng thiết bị; định danh máy không bị xóa khi logout.
- [x] **Ngân sách thời gian theo Task:** ENT mặc định dùng `SECTION_POOL`. `ExamStructureSection`/Task giữ deadline cứng; thời lượng từng Bài chỉ là thời lượng dự kiến. Thời gian làm sớm được dùng cho các câu/Bài còn lại trong cùng Task và không chuyển sang Task khác.
- [x] **Mô hình chính sách thời gian đề xuất:** Bổ sung `TimerPolicy` gồm `SECTION_POOL`, `SLOT_HARD`, `SLOT_CARRY_FORWARD`; tách `RecommendedSeconds` khỏi `HardLimitSeconds`. Trong `SECTION_POOL`, `TicketSectionState.DeadlineUtc` là deadline duy nhất, còn `TicketSlotState` quản lý tiến trình Bài mà không tạo deadline riêng.
- [x] **Audio hoàn tất trước deadline nhưng upload sau deadline:** Backend cho phép cửa sổ truyền dữ liệu tự động tối đa 2 phút sau deadline; đây không phải thời gian làm bài bổ sung. Desktop phải xin recording lease do Backend ký trước khi ghi, lưu audio mã hóa local, khóa nội dung bằng SHA-256 và journal ngay khi dừng. Sinh viên được chuyển Task trong khi upload chạy nền, không được ghi nối hoặc thay audio sau deadline. Quá 2 phút, audio vẫn được giữ local và chuyển sang luồng phục hồi có audit của Giám thị/Cán bộ Khảo thí.
- [x] **Writing finalize timeout hoặc tắt máy khi đang đối soát:** Mỗi lần finalize dùng một idempotency key cố định theo vé và Bài viết, được lưu cùng payload trong journal trước khi gửi. Nếu Backend đã commit thì mất response hoặc tắt máy không làm mất bài; lần mở lại Kiosk phải đọc trạng thái `FINALIZED` từ Backend, hiển thị “Đã nộp bài viết” và xóa journal sau đối soát. Nếu Backend chưa commit, journal mã hóa local phải tồn tại qua lần khởi động lại và được retry bằng đúng key; Backend trả cùng kết quả cho request trùng key. Khi chưa xác định được trạng thái, giữ bài local, không cho sửa payload đã yêu cầu finalize và không báo nộp thất bại sai.
- [x] **Không có ảnh check-in:** Sinh viên không được tự bỏ qua bước ảnh. Giám thị phải đối chiếu trực tiếp và xác nhận trước khi sinh viên được check-in. Bản xác nhận lưu ID Giám thị, thời điểm xác nhận, vé và ca thi, lý do không có ảnh, ghi chú tùy chọn và một audit event bất biến, không cho sửa/xóa. Desktop chỉ hiển thị trạng thái chờ xác nhận và tiếp tục sau khi nhận trạng thái hợp lệ từ Backend.
- [x] **AI_ROLEPLAY:** Chưa phát triển và không bật trong thi chính thức ở phiên bản hiện tại. Định hướng tương lai là AI đóng vai một nhân vật trong ngữ cảnh được xác định rõ, còn sinh viên được cung cấp và giao tiếp trong cùng ngữ cảnh. Hiện chỉ giữ khả năng mở rộng ở contract/renderer; không coi sự hiện diện của type là nghiệp vụ đã sẵn sàng. Trước khi bật phải đặc tả vai, ngữ cảnh, lượt hội thoại, giới hạn thời gian, bằng chứng chấm, fallback khi AI lỗi và kiểm thử công bằng/E2E.
- [x] **Pause, resume và bù giờ khi có sự cố hệ thống:** Giám thị gửi yêu cầu, Cán bộ Khảo thí xác nhận. Phạm vi có thể là một vé, một Task/Section hoặc cả ca. Backend là nguồn thời gian duy nhất và phải lưu thời điểm bắt đầu/kết thúc, số giây bù, lý do, phạm vi, người yêu cầu và người phê duyệt trong audit bất biến. Không bù giờ cho lỗi STT nếu audio đã được lưu hợp lệ và sinh viên vẫn chuyển câu được.
- [x] **Không thể ghi local store:** Desktop thử ghi lại và phục hồi kho local mã hóa trong khoảng ngắn. Nếu vẫn thất bại, Kiosk không cho bắt đầu câu trả lời mới, giữ dữ liệu hiện tại trong bộ nhớ, thử gửi Backend ngay và cảnh báo Giám thị. Chỉ tiếp tục khi Backend xác nhận đã nhận dữ liệu hiện tại hoặc local store hoạt động lại; không cho sinh viên làm nhiều câu khi không còn lớp persist-first chống mất bài.
- [x] **Trạng thái lưu và đồng bộ cho sinh viên:** Không hiển thị các bước kỹ thuật “Đang đồng bộ/Đang xử lý”, upload, hash, seal, STT, retry hoặc provider. Khi Backend cấp receipt hợp lệ, Desktop chỉ hiện ngắn gọn “Đã lưu an toàn” rồi tự ẩn. Khi payload đã persist local nhưng chưa được Backend xác nhận, chỉ hiện chỉ báo nhỏ “Đã lưu trên máy” và không chặn làm bài. Cảnh báo lớn chỉ xuất hiện khi lưu local/đồng bộ thật sự lỗi hoặc cần người can thiệp; chi tiết kỹ thuật dành cho Giám thị/Cán bộ Khảo thí.
- [x] **Audio phục hồi quá cửa sổ 2 phút và bản backup local:** Giám thị lập yêu cầu, Cán bộ Khảo thí phê duyệt. Backend chỉ nhận khi recording lease, thời điểm dừng, SHA-256, journal, vé, câu hỏi và thiết bị khớp; sau khi duyệt, bài được chấm bình thường, gắn cờ `RECOVERED_AFTER_DEADLINE` và không tự trừ điểm. Dữ liệu local là bản backup phục hồi cuối cùng: nếu đồng bộ tự động không xử lý được, sinh viên có thể cung cấp dữ liệu trên máy thi cho Khảo thí qua luồng xuất/tiếp nhận có kiểm soát, không dùng file thô do sinh viên tự lựa chọn.
- [x] **Quyền xuất gói phục hồi:** Sinh viên chỉ gửi yêu cầu, không tự xuất dữ liệu. Giám thị và Cán bộ Khảo thí đều có thể nhập mã dùng một lần do Backend cấp để mở thao tác xuất trên đúng máy thi. Mã phải gắn với yêu cầu phục hồi, vé, thiết bị, người được cấp, phạm vi thao tác và thời hạn; dùng xong hoặc hết hạn thì vô hiệu. Mọi lần cấp mã, nhập sai/đúng, xuất thành công/thất bại đều được audit.
- [x] **Thời hạn backup local:** Tính năng backup local tồn tại lâu dài như một năng lực của sản phẩm; dữ liệu của từng bài thi chỉ được giữ tối đa 30 ngày kể từ thời điểm Backend quy định cho attempt/ca thi, sau đó phải xóa an toàn. Trong thời gian giữ, sinh viên không được tự thêm, chọn hoặc thay file. Mọi payload phải gắn vé, thiết bị, attempt, item, recording lease, timestamp, SHA-256 và manifest có bằng chứng xác thực để Backend phát hiện file bị sửa, sao chép từ máy khác hoặc replay.
- [x] **Bắt đầu và tiếp tục thi khi mất Backend:** Không bắt đầu phiên thi mới nếu Desktop chưa nhận lệnh bắt đầu, session và deadline có thẩm quyền từ Backend. Nếu mất kết nối sau khi phiên đã chính thức bắt đầu, sinh viên được tiếp tục bằng đề/media đã cache, deadline Backend gần nhất và backup local; Desktop không tự cấp thêm giờ. Khi có mạng, client phải đối soát state/deadline và đồng bộ dữ liệu bằng cơ chế idempotent.
- [x] **Reconnect khi Backend xác nhận đã hết giờ:** Desktop dừng ghi âm/nhập liệu ngay, đóng băng và persist dữ liệu hiện có. Backend chỉ nhận phần có bằng chứng được tạo trước deadline có thẩm quyền; dữ liệu phát sinh sau deadline không được tính. Cửa sổ truyền dữ liệu 2 phút chỉ dùng upload payload đã khóa, không cho nói, viết hoặc sửa thêm.
- [x] **Crash hoặc khởi động lại giữa bài:** Trên đúng thiết bị đã check-in, Kiosk tự mở lại chế độ khóa, đối soát Backend và journal rồi resume đúng Task/Bài/câu với deadline cũ; thời gian không tự dừng hoặc được hoàn lại trong lúc crash. Giám thị nhận cảnh báo/audit nhưng không cần xác nhận nếu Ticket, Device, session, state và journal đều hợp lệ. Nếu có bất kỳ sai lệch nào, Desktop khóa và yêu cầu Giám thị/Cán bộ Khảo thí xử lý theo luồng sự cố.
- [x] **Giới hạn lượt nghe audio:** Desktop phải reserve/consume một lượt với Backend trước khi phát; khi offline chỉ được phát sau khi journal cục bộ ghi bền vững việc consume. Crash, reload, logout hoặc đổi tài khoản không làm mới số lượt. Nếu lỗi kỹ thuật xảy ra trước khi audio thực sự phát, Giám thị gửi yêu cầu hoàn lượt và Cán bộ Khảo thí phê duyệt; mọi thay đổi có audit, Desktop không tự hoàn lượt.
- [x] **Kết thúc bài và điều kiện rời Kiosk:** Sau khi sinh viên xác nhận nộp, Desktop khóa toàn bộ nội dung và hiển thị tiến trình “Đang nộp bài”. Chỉ cho rời màn hình thi bằng luồng bình thường khi (1) bản backup local đã được persist và kiểm tra đọc lại thành công; (2) Backend xác nhận receipt đầy đủ cho mọi item/attempt bắt buộc; và (3) thao tác submit toàn bài đã commit idempotent, Backend trả trạng thái `SUBMITTED`. Hiển thị ghi chú: “Vui lòng đợi kết quả nộp bài thành công trước khi tắt ứng dụng để tránh mất bài.” Không xóa backup local sau submit; tiếp tục giữ theo chính sách tối đa 30 ngày.
- [x] **Sự cố trong lúc nộp:** Kiosk chặn đóng ứng dụng, logout và thao tác quay lại sửa bài trong luồng thông thường, nhưng không tuyên bố ngăn được mất điện/tắt máy cưỡng bức. Nếu chờ kéo dài hoặc Backend trả lỗi, giao diện chuyển sang “Cần Giám thị hỗ trợ”, tiếp tục retry an toàn và giữ backup local. Chỉ Giám thị/Cán bộ Khảo thí mới được mở luồng thoát khẩn cấp bằng cơ chế có xác thực/audit; thoát khẩn cấp không được đổi trạng thái bài thành `SUBMITTED` nếu Backend chưa xác nhận.
- [x] **Xử lý submit bị treo theo ba cấp:** (1) Desktop tự retry/đối soát và tự đóng incident nếu thành công; (2) Giám thị kiểm tra tại chỗ, xem bằng chứng kỹ thuật tối thiểu và chuyển incident lên Khảo thí bằng Web; (3) Cán bộ Khảo thí đối soát receipt/manifest từ xa, yêu cầu retry item, duyệt recovery hoặc cấp OTP xuất gói tại phòng. Giữ sinh viên và máy tại vị trí thi; mang nguyên máy lên Khảo thí chỉ là phương án cuối khi không thể phục hồi từ xa hoặc xuất gói tại chỗ.
- [x] **Bàn giao thiết bị khi buộc phải di chuyển:** Sinh viên không tự mang máy rời khỏi khu vực giám sát. Giám thị lập biên bản/bàn giao hoặc đi cùng sinh viên; hệ thống lưu người giao, người nhận, thời điểm, lý do, tình trạng Kiosk và chuỗi bàn giao trong audit.
- [x] **Ngưỡng escalation khi submit:** Sau 60 giây liên tục không có tiến triển, Desktop chuyển sang thông báo gọi Giám thị nhưng vẫn retry nền. Sau tổng cộng 3 phút chưa hoàn tất, Backend/Desktop tạo hoặc nâng cấp `SubmissionIncident` để xuất hiện trên dashboard Khảo thí. Lỗi rõ ràng có thể cảnh báo sớm hơn; một item có tiến triển thật sự sẽ cập nhật mốc theo dõi nhưng không được dùng heartbeat giả để kéo dài vô hạn.
- [x] **Mốc giữ backup tối đa 30 ngày:** Tính từ `ExamEndedAtUtc` chính thức do Backend xác định. Nếu attempt không có mốc kết thúc hợp lệ do sự cố, dùng thời điểm kết thúc ca thi do Backend quản lý. Backend trả `localBackupExpiresAtUtc`; Desktop không tự tính từ giờ máy và không giữ vô hạn chỉ vì submit chưa thành công.
- [x] **Phân biệt câu bỏ trống, hết giờ và chờ đồng bộ:** Khi còn giờ, sinh viên chủ động xác nhận bỏ câu tạo kết quả `CONFIRMED_UNANSWERED` với lý do `STUDENT_SKIPPED`. Khi deadline đến và không có answer hoặc bằng chứng local, Backend tự tạo `SYSTEM_TIMED_OUT_UNANSWERED` với lý do `SECTION_DEADLINE_REACHED`, không chờ popup. Nếu Desktop báo journal/audio/Writing đã tạo trước deadline nhưng chưa có receipt, item chuyển `PENDING_RECONCILIATION`; sau xác minh chuyển `ANSWERED`, `SYSTEM_TIMED_OUT_UNANSWERED` hoặc `RECOVERY_REQUIRED`.
- [x] **Manifest khi tự động nộp:** `ANSWERED`, `CONFIRMED_UNANSWERED` và `SYSTEM_TIMED_OUT_UNANSWERED` là kết quả cuối hợp lệ. `PENDING_RECONCILIATION` và `RECOVERY_REQUIRED` chưa được coi là submit hoàn tất; Kiosk giữ màn hình nộp/incident cho đến khi Backend đối soát hoặc cán bộ xử lý theo luồng phục hồi.
- [x] **Chính sách quay lại câu trong Task:** Cấu hình `NavigationPolicy` theo từng Task/Section gồm `LINEAR_LOCKED`, `UNANSWERED_REVISIT`, `FREE_WITHIN_SECTION`. ENT Speaking/Listening mặc định `LINEAR_LOCKED`: đã nộp hoặc xác nhận bỏ qua thì không quay lại. Writing mặc định `FREE_WITHIN_SECTION`: được điều hướng/chỉnh sửa trong Task đến khi finalize. `UNANSWERED_REVISIT` cho phép quay lại câu bỏ trống nhưng không sửa câu đã nộp. Mọi policy vẫn dùng ngân sách thời gian chung của Task và không chuyển thời gian sang Task khác.
- [x] **Phiên bản đề đã cache:** Mỗi lần phát hành tạo `ExamVersionId` bất biến cùng manifest hash. Start authorization gắn đúng phiên bản; trước khi mở đề Desktop phải đối chiếu cache, xóa/thay bản không khớp và tải đúng phiên bản. Không tải/xác minh được thì không bắt đầu. Phiên đã bắt đầu giữ nguyên snapshot, không cập nhật đề giữa bài.
- [x] **Kiểm tra Kiosk version khi đăng nhập thi:** Dùng một `requiredKioskVersion` cho ca/luồng thi. Desktop gửi app version khi đăng nhập/lấy vé; Backend so sánh chính xác. Nếu khác, Backend từ chối vào thi và Desktop chỉ hiển thị version hiện tại, version bắt buộc cùng hướng dẫn kiểm tra/liên hệ Giám thị. Việc tìm, tải và cài đúng/sai installer là trách nhiệm con người/kỹ thuật; hệ thống không tải, xác minh, chạy hoặc quản lý cập nhật.
- [x] **Thiếu cấu hình Kiosk version:** `requiredKioskVersion` là điều kiện bắt buộc để ca chuyển sang trạng thái sẵn sàng/mở thi. Backend từ chối transition nếu thiếu hoặc sai định dạng; Web FE hiển thị lỗi và yêu cầu Khảo thí cấu hình trước. Không tự dùng version mặc định và không bỏ qua kiểm tra lúc sinh viên đăng nhập.

### 5.2. Các câu hỏi còn cần chốt

- [ ] **Cross-block — CHỜ THAM KHẢO GIẢNG VIÊN:** Đề mẫu PEN401 xác nhận trường hợp thực tế: Part 3 yêu cầu viết về ưu/nhược điểm phát triển du lịch; sang Part 4A, hệ thống ẩn bài viết và yêu cầu sinh viên trình bày lại một ý đã viết. Hướng dẫn giảng viên chỉ nói gắn cờ khi phần nói không khớp bài viết, nhưng chưa quy định khi bài nguồn trống, mất do lỗi kỹ thuật hoặc chưa đồng bộ. Chưa tự quyết định khóa/mở bài phụ thuộc hoặc cách tính điểm. Cần hỏi giảng viên: (1) Part 4A có được mở khi Part 3 trống; (2) tách điểm năng lực nói và độ nhất quán thế nào; (3) xử lý khác biệt giữa sinh viên bỏ trống và lỗi hệ thống. Nhắc lại tại các checkpoint review nghiệp vụ, tạo đề, E2E và nghiệm thu.

### 5.3. Đối chiếu thay đổi cần bổ sung theo từng tầng

Đối chiếu source ngày 09/12/2026. Các ô chưa đánh dấu là công việc cần triển khai; đây không phải xác nhận tính năng đã tồn tại.

#### STT bất đồng bộ và biên nhận chống mất audio

- [ ] **BE:** Nhận, hash, seal audio trước; trả biên nhận bền vững theo item và đưa transcript vào hàng đợi retry bất đồng bộ. Chuẩn hóa trạng thái/error code, không trả lỗi provider thô cho sinh viên.
- [ ] **Desktop:** Đổi thứ tự pipeline `persist local → upload → seal → submit/receipt → STT nền`; cho chuyển câu ngay khi audio đã được Backend nhận hợp lệ; chỉ hiện lỗi khi lưu/đồng bộ thật sự thất bại.
- [ ] **FE Web:** Cho Giám thị/Cán bộ Khảo thí xem trạng thái audio đã nhận, transcript đang chờ/thất bại và thao tác phục hồi có audit.

#### Follow-up tối đa 15 giây

- [x] **BE:** Là nguồn thời gian, ghi nhận khoảng tạm dừng/bù giờ tối đa 15 giây; timeout kết thúc bằng `SKIPPED_SYSTEM_ERROR`, giữ câu gốc và chuyển Bài. Attempt có trạng thái bền, correlation ID và số giây bù idempotent.
- [x] **Desktop:** Không tự cộng giờ, không che mic/câu tiếp theo bằng trạng thái xử lý; chờ tối đa 15 giây theo deadline và nhận câu phụ hoặc lệnh bỏ qua từ Backend.
- [ ] **FE Web:** Hiển thị cho Giám thị các lượt follow-up timeout/lỗi hệ thống mà không coi là lỗi của sinh viên.

#### Chính sách anti-cheat theo ca và tái sử dụng thiết bị

- [x] **BE một phần:** Đã có cấu hình `AllowMultipleDisplays` theo ca và heartbeat dùng cấu hình này.
- [ ] **BE:** Bổ sung/củng cố cấu hình mất focus, ngưỡng cảnh báo/khóa và kiểm tra trùng thiết bị; snapshot policy vào vé/phiên lúc check-in; tự giải phóng occupancy khi vé A đã kết thúc hợp lệ.
- [ ] **FE Web:** Màn hình cấu hình ca cho các toggle, nhãn demo rõ ràng, người thay đổi và audit lịch sử.
- [ ] **Desktop:** Chỉ thi hành policy snapshot do Backend trả; logout không xóa device identity; không cho hai phiên active đồng thời trên cùng máy.

#### Ngân sách thời gian Task/Section

- [x] **BE một phần:** Mô hình hiện tại có thời lượng Section, thời lượng Slot, strict slot timer và carry-over.
- [ ] **BE/DB:** Bổ sung `TimerPolicy`, `RecommendedSeconds`, `HardLimitSeconds`; với `SECTION_POOL`, chỉ deadline Section là cứng và thời gian dư dùng được cho Bài sau trong cùng Task.
- [ ] **FE Web:** Form tạo đề/ca phải cấu hình và kiểm tra tổng ngân sách thời gian, diễn giải rõ thời lượng dự kiến với giới hạn cứng.
- [ ] **Desktop:** Hiển thị đồng hồ hoàn toàn từ deadline Backend; không tạo deadline theo Bài khi policy là `SECTION_POOL`; không chuyển thời gian sang Task khác.

#### Recording lease và cửa sổ truyền audio 2 phút

- [x] **BE/API (A03.1):** Cấp recording lease khi bản ghi dừng trong slot hợp lệ, trước STT; token gắn scope và thời hạn 120 giây. Submit dùng lease chỉ bỏ qua khóa thời gian của đúng audio/scope, vẫn kiểm tra thiết bị, object key và SHA-256. Lease trước khi bắt đầu ghi và recovery phê duyệt quá hạn sẽ được tăng cứng ở B05/B06.
- [x] **Desktop (A03.1):** Lưu audio mã hóa và journal trước khi xin lease/upload; lưu token cùng draft; chuyển slot trong khi STT/upload cũ tiếp tục và chỉ xóa journal sau receipt.
- [ ] **FE Web:** Cho người có quyền xem và xử lý các bản ghi chờ phục hồi, kèm bằng chứng thời gian/hash/audit.

#### Writing finalize idempotent và phục hồi sau tắt máy

- [ ] **BE/API:** Hỗ trợ idempotency key cố định theo vé và Bài viết; request trùng payload trả cùng kết quả; expose trạng thái `FINALIZED` để đối soát sau reconnect/restart.
- [ ] **Desktop:** Ghi payload/key vào journal mã hóa trước request; khóa payload khi finalize; khi mở lại phải đối soát Backend rồi mới xóa journal.
- [ ] **FE Web:** Hiển thị trạng thái draft/finalized và luồng hỗ trợ khi journal với server không khớp, không cho sửa bài đã finalized.

#### Đối chiếu trực tiếp khi không có ảnh

- [x] **BE/DB/API:** Có policy theo ca, trạng thái đối chiếu trên vé, Proctor ID, thời điểm, Ticket/Shift, lý do, ghi chú và audit; check-in chỉ thành công khi có ảnh hợp lệ hoặc xác nhận trực tiếp hợp lệ.
- [x] **FE Web:** Trang điểm danh role `proctor` hiển thị yêu cầu chờ và xác nhận với ghi chú tùy chọn; trang chi tiết kỳ thi role `examination_officer` cấu hình policy khi tạo hàng loạt hoặc sửa ca.
- [x] **Desktop:** Đã xóa nhánh tự tiếp tục; gửi yêu cầu, chuyển sang chờ và poll trạng thái Backend trước khi bật check-in.
- [ ] **Kiểm thử:** Bao phủ ảnh bắt buộc, ảnh tùy chọn nhưng chưa xác nhận, Giám thị xác nhận thành công, sai ca/vé, người không có quyền, request lặp, audit bất biến và reconnect trong lúc chờ.

#### AI_ROLEPLAY — phạm vi tương lai

- [x] **Phạm vi phiên bản hiện tại:** Không triển khai nghiệp vụ và không bật cho thi chính thức; type/renderer hiện có chỉ là điểm mở rộng kỹ thuật.
- [ ] **Đặc tả tương lai:** Xác định schema ngữ cảnh chung, nhân vật/vai AI, mục tiêu của sinh viên, luật chuyển lượt, thời gian, tiêu chí kết thúc, dữ liệu được chấm và nội dung phải lưu làm bằng chứng.
- [ ] **BE/AI:** Khi phát triển phải quản lý state hội thoại phía server, bảo đảm prompt/version cố định theo lượt thi, có timeout/idempotency/audit và fallback xác định khi provider lỗi.
- [ ] **FE Web:** Công cụ tạo đề phải cho tác giả cấu hình và preview ngữ cảnh, vai, giới hạn lượt và fallback trước khi duyệt đề.
- [ ] **Desktop:** Chỉ render state do Backend cấp, lưu bền vững từng lượt và phục hồi đúng cuộc hội thoại sau reconnect; không tự sinh hoặc tự quyết định lượt tiếp theo.

#### Pause, resume và bù giờ do sự cố hệ thống

- [ ] **BE/DB/API:** Bổ sung yêu cầu điều chỉnh thời gian với phạm vi `TICKET`, `SECTION` hoặc `SHIFT`, trạng thái chờ duyệt/đã duyệt/từ chối/đã áp dụng; lưu Giám thị yêu cầu, Cán bộ Khảo thí phê duyệt, lý do, khoảng sự cố và số giây bù. Mọi deadline mới phải do Backend tính và audit append-only.
- [ ] **BE:** Phân biệt sự cố làm gián đoạn bài thi với lỗi xử lý nền. STT lỗi sau khi audio đã nhận hợp lệ không được tự tạo yêu cầu bù giờ.
- [ ] **FE Web:** Giám thị có form gửi yêu cầu và xem trạng thái; Cán bộ Khảo thí có màn hình duyệt/từ chối, chọn phạm vi, xem sinh viên bị ảnh hưởng và cảnh báo thao tác diện rộng.
- [ ] **Desktop:** Chỉ nhận trạng thái pause/resume cùng deadline mới từ Backend; khi pause phải khóa thao tác tạo câu trả lời mới nhưng tiếp tục giữ journal và retry dữ liệu đã phát sinh; hiển thị thông báo nghiệp vụ ngắn gọn cho sinh viên.
- [ ] **Kiểm thử:** Bao phủ một vé, một Section, cả ca, request lặp, hai người duyệt đồng thời, reconnect trong lúc pause, từ chối yêu cầu và xác minh không bù giờ cho STT nền.

#### Không thể ghi local store mã hóa

- [ ] **Desktop:** Chuẩn hóa health check và retry ngắn cho IndexedDB/local journal; giữ payload hiện tại trong bộ nhớ; chặn bắt đầu lượt mới sau khi local persist thất bại; thử flush payload hiện tại lên Backend và chỉ mở khóa khi có receipt hợp lệ hoặc local store phục hồi.
- [ ] **Desktop:** Không xóa hoặc ghi đè journal cũ trong quá trình tự sửa; hiển thị thông báo ngắn cho sinh viên và gửi sự kiện kỹ thuật có correlation ID.
- [ ] **BE/API:** Có endpoint/receipt idempotent để Desktop xác minh payload hiện tại đã được nhận bền vững, tránh việc chỉ dựa vào HTTP thành công nhưng chưa có trạng thái item rõ ràng.
- [ ] **FE Web:** Giám thị thấy vé nào bị lỗi lưu local, câu/item bị ảnh hưởng, trạng thái Backend đã nhận hay chưa và hướng dẫn phục hồi; không hiển thị nội dung câu trả lời nếu vai trò không được phép.
- [ ] **Kiểm thử:** Bao phủ quota đầy, transaction abort, database corrupted/unavailable, reload ứng dụng, Backend online/offline, request trùng và phục hồi mà không tạo hai câu trả lời.

#### Trạng thái lưu và đồng bộ trên giao diện

- [ ] **BE/API:** Trả receipt và trạng thái item ổn định như `LOCAL_ONLY` không được Backend tự suy đoán, `RECEIVED`, `SEALED`, `FINALIZED`, `RECOVERY_REQUIRED`; kèm attempt/idempotency ID và correlation ID để client đối soát mà không phụ thuộc thông báo provider.
- [ ] **Desktop:** Loại bỏ trạng thái kỹ thuật chặn mic/câu hỏi; hiển thị toast “Đã lưu an toàn” sau receipt, chỉ báo nhỏ “Đã lưu trên máy” khi journal an toàn nhưng server chưa xác nhận, và cảnh báo có hành động khi lỗi thật sự xảy ra.
- [ ] **FE Web:** Dashboard cho Giám thị/Cán bộ Khảo thí hiển thị trạng thái receipt, hàng đợi retry, thời điểm lưu gần nhất, item cần phục hồi và correlation ID; giới hạn nội dung theo quyền.
- [ ] **Kiểm thử:** Xác minh success tự ẩn, local-only không chặn chuyển câu, lỗi persist/upload hiển thị đúng, reconnect đổi trạng thái chính xác và không lộ lỗi/provider kỹ thuật cho sinh viên.

#### Phục hồi bài từ backup local trên máy thi

- [ ] **Desktop:** Giữ journal/audio/writing mã hóa cho đến khi Backend có receipt/finalized hoặc hết thời hạn lưu theo chính sách. Cung cấp chức năng tạo gói phục hồi gồm payload mã hóa, manifest, Ticket/Shift/Section/Slot/Item/Attempt ID, recording lease, timestamp, SHA-256, device ID và phiên bản ứng dụng; không yêu cầu sinh viên duyệt/chọn file dữ liệu thô.
- [ ] **Desktop/Security:** Gói phục hồi phải chống sửa, chống ghép dữ liệu giữa vé và chống replay; khóa giải mã/kiểm tra không được đặt công khai trong gói. Việc xuất gói phải có audit local và không xóa bản gốc sau khi xuất.
- [ ] **BE/API:** Có endpoint kiểm tra và nhập gói phục hồi idempotent; xác minh lease, hash, chữ ký/bằng chứng thiết bị, deadline và quyền phê duyệt trước khi gắn payload vào attempt. Kết quả trả receipt rõ ràng và gắn cờ `RECOVERED_AFTER_DEADLINE`.
- [ ] **FE Web:** Cán bộ Khảo thí có màn hình tiếp nhận gói, xem manifest/bằng chứng không chứa nội dung nhạy cảm vượt quyền, đối chiếu yêu cầu của Giám thị, phê duyệt/từ chối và theo dõi audit; Giám khảo thấy cờ phục hồi khi chấm.
- [ ] **Vận hành:** Quy định cách bàn giao máy/gói, thời hạn lưu local, người chịu trách nhiệm, nơi lưu tạm và thời điểm xóa an toàn sau khi Backend xác nhận.
- [ ] **Kiểm thử:** Bao phủ gói hợp lệ, sai hash, sai vé/thiết bị, file bị sửa, replay, nhập hai lần, quá hạn, mất điện khi xuất và Backend đã có attempt hợp lệ trước đó.

#### Mã một lần mở thao tác xuất gói phục hồi

- [ ] **BE/DB/API:** Tạo recovery request và OTP/challenge một lần gắn với Ticket ID, Device ID, người được cấp, quyền `PROCTOR` hoặc `EXAMINATION_OFFICER`, phạm vi export, thời điểm hết hạn và trạng thái đã dùng. Chỉ lưu hash của mã; chống replay/rate-limit; audit cấp, xác minh, từ chối, hết hạn và sử dụng.
- [ ] **FE Web:** Giám thị và Cán bộ Khảo thí có màn hình tạo/xem yêu cầu phù hợp quyền, xin mã dùng một lần và theo dõi kết quả xuất; mã phải hiển thị có thời hạn, không xuất hiện trong log hoặc URL.
- [ ] **Desktop:** Sinh viên chỉ tạo yêu cầu/hướng dẫn gọi người có quyền. Form nhập mã chỉ mở trong trạng thái recovery; Desktop gửi mã cùng device/ticket context cho Backend xác minh, mở đúng một lần xuất và tự khóa lại sau thành công, hết hạn hoặc vượt số lần sai.
- [ ] **Kiểm thử:** Bao phủ hai vai trò hợp lệ, sinh viên tự nhập, mã sai/hết hạn/đã dùng, mã của vé hoặc máy khác, brute force, mất mạng sau xác minh và thao tác xuất lặp.

#### Thời hạn 30 ngày và chống thay thế backup local

- [ ] **BE/API:** Trả mốc `localBackupExpiresAtUtc` có thẩm quyền cho từng attempt/ca; lưu fingerprint khóa thiết bị và xác minh manifest/chữ ký, lease, hash, sequence, Ticket/Device/Attempt/Item ID khi nhập phục hồi. Từ chối file sửa đổi, file từ máy/vé khác, rollback và replay.
- [ ] **Desktop:** Không cho duyệt/chọn file thô vào journal. Ghi dữ liệu theo append/atomic transaction, tạo manifest bất biến và bằng chứng bằng khóa thiết bị được bảo vệ bởi OS; quét và xóa an toàn dữ liệu quá 30 ngày ngay khi khởi động và theo lịch, nhưng không xóa sớm chỉ vì logout/đổi tài khoản.
- [ ] **FE Web:** Hiển thị ngày hết hạn backup, cảnh báo yêu cầu phục hồi sắp quá hạn và kết quả kiểm tra tính toàn vẹn; Cán bộ Khảo thí không thể gia hạn vượt chính sách 30 ngày nếu chưa có một quyết định nghiệp vụ mới.
- [ ] **Vận hành/Privacy:** Nêu rõ mốc bắt đầu tính 30 ngày, cách xử lý máy không được mở trong thời gian dài, log chứng minh xóa và quy trình xử lý yêu cầu phục hồi chưa giải quyết khi gần hết hạn.
- [ ] **Kiểm thử:** Bao phủ sửa ciphertext/manifest, thay file khác cùng tên, sao chép profile từ máy khác, rollback bản cũ, replay gói đã nhập, chỉnh đồng hồ máy, máy tắt quá 30 ngày và xóa không ảnh hưởng dữ liệu vé khác.

#### Bắt đầu và tiếp tục thi khi mất kết nối Backend

- [ ] **BE/API:** Cấp start authorization/session có Ticket, Device, Section, issued/expiry time, authoritative deadline, policy/version và chữ ký hoặc bằng chứng chống sửa; cung cấp endpoint đối soát state/deadline idempotent khi reconnect.
- [ ] **Desktop:** Không dùng giờ máy để tự mở đề. Chỉ bắt đầu sau start authorization hợp lệ; cache đề/media có kiểm tra integrity. Khi phiên đã bắt đầu mà offline, dùng deadline Backend gần nhất kết hợp monotonic clock, persist mọi lượt local và không tự cộng giờ.
- [ ] **FE Web:** Giám thị thấy vé đang online/offline, thời điểm heartbeat cuối, start authorization đã cấp và dữ liệu còn chờ đồng bộ; có hướng dẫn xử lý nhưng không tự sửa deadline ngoài luồng pause/bù giờ đã duyệt.
- [ ] **Security:** Start authorization phải gắn thiết bị/vé, hết hạn, không replay sang ca khác và không cho rollback về state/deadline cũ.
- [ ] **Kiểm thử:** Bao phủ mất mạng trước start, sau start, restart app khi offline, chỉnh giờ Windows, cache bị sửa, token hết hạn/replay, reconnect với state tiến/lùi và đồng bộ attempt trùng.

#### Khóa dữ liệu khi reconnect sau deadline

- [ ] **BE/API:** Khi đối soát phải trả state/deadline có thẩm quyền và quyết định chấp nhận/từ chối theo attempt. Chỉ nhận payload chứng minh được thời điểm tạo trước deadline bằng lease, sequence, monotonic evidence và hash; cửa sổ 2 phút chỉ mở upload cho payload đã khóa.
- [ ] **Desktop:** Khi nhận state hết giờ phải dừng MediaRecorder/input, tạo snapshot bất biến, persist local và vô hiệu chỉnh sửa ngay. Không mở grace UI cho sinh viên; tiếp tục retry upload nền trong giới hạn kỹ thuật.
- [ ] **FE Web:** Giám thị/Cán bộ Khảo thí thấy thời điểm client offline/reconnect, deadline, payload nào được nhận/từ chối và lý do; trường hợp bằng chứng không đủ đi vào recovery/audit, không tự sửa bài.
- [ ] **Kiểm thử:** Bao phủ đang ghi audio, đang gõ Writing, deadline xảy ra lúc offline, reconnect trễ, payload chứa dữ liệu sau hạn, upload trong/sau 2 phút và đồng hồ máy bị chỉnh.

#### Tự khôi phục sau crash hoặc khởi động lại

- [ ] **BE/API:** Cung cấp resume state có thẩm quyền theo Ticket/Device/session, current Section/Slot/Item, deadline và receipt của từng attempt; phát hiện session/device/state mismatch và trả mã lỗi ổn định để chuyển luồng cán bộ xử lý.
- [ ] **Desktop:** Khi khởi động phải vào kiosk lock trước khi khôi phục UI; đọc journal, đối soát Backend, replay idempotent dữ liệu chờ và resume đúng vị trí với deadline cũ. Không tạo attempt mới, reset thời gian hoặc xóa journal khi app crash/logout bất thường.
- [ ] **FE Web:** Giám thị nhận cảnh báo crash/restart, thời điểm heartbeat mất/khôi phục và kết quả đối soát; chỉ hiển thị thao tác can thiệp khi có mismatch hoặc yêu cầu bù giờ riêng.
- [ ] **Audit/Security:** Ghi nguyên nhân restart nếu xác định được, app/device/version, state trước/sau và mọi quyết định resume/khóa; không cho sao chép journal sang thiết bị khác để resume.
- [ ] **Kiểm thử:** Bao phủ crash tại ghi audio, upload, follow-up, Writing, finalize và chuyển Section; restart online/offline; journal thiếu/hỏng; session hết hạn; đúng/sai thiết bị; không reset deadline.

#### Reserve lượt nghe audio và hoàn lượt do lỗi kỹ thuật

- [ ] **BE/API:** `consume-audio-play` phải idempotent theo play-attempt ID, kiểm tra Ticket/Device/Slot/Item/deadline và trả số lượt còn lại. Bổ sung yêu cầu hoàn lượt với Giám thị tạo, Cán bộ Khảo thí duyệt và audit bất biến; không cho số lượt vượt cấu hình đề.
- [ ] **Desktop:** Ghi play-attempt/consume vào journal trước khi gọi play; chỉ phát sau receipt Backend hoặc local journal hợp lệ trong chế độ offline đã được phép. Restore/restart phải nạp lại số lượt đã consume; không tự rollback khi audio error.
- [ ] **FE Web:** Giám thị xem lỗi playback và gửi yêu cầu hoàn lượt; Cán bộ Khảo thí xem bằng chứng, duyệt/từ chối; hiển thị lịch sử lượt nghe nhưng không phát lộ media trái quyền.
- [ ] **Offline/Reconcile:** Khi reconnect, Backend đối soát sequence các lượt offline, chống replay/rollback và xử lý xung đột theo dữ liệu đã consume nhiều hơn; sai lệch phải đưa vào review thay vì cấp thêm lượt tự động.
- [ ] **Kiểm thử:** Bao phủ double-click, request timeout nhưng Backend đã consume, crash trước/sau `play()`, media decode/output-device error, offline nhiều lượt, chỉnh journal, hoàn lượt lặp và giới hạn tối đa.

#### Nộp toàn bài và khóa rời Kiosk cho đến khi Backend xác nhận

- [ ] **BE/API:** Cung cấp manifest/receipt tổng hợp theo Ticket gồm mọi Section/Slot/Item/Attempt bắt buộc và trạng thái `RECEIVED`/`SEALED`/`FINALIZED`. Submit toàn bài phải idempotent, chỉ commit `SUBMITTED` khi manifest đầy đủ hoặc trả danh sách item thiếu ổn định để Desktop tiếp tục đồng bộ.
- [ ] **BE/API:** Tách rõ `SUBMITTING`, `SUBMITTED` và `RECOVERY_REQUIRED`; request timeout nhưng transaction đã commit phải trả lại cùng kết quả khi retry bằng idempotency key.
- [ ] **Desktop:** Trước submit phải flush journal, kiểm tra đọc lại backup local và khóa payload. Màn hình progress không che lỗi thật, chặn close/logout/navigation thông thường, tiếp tục retry từng item rồi retry submit. Chỉ mở màn hình hoàn tất/thoát khi nhận `SUBMITTED` có receipt hợp lệ.
- [ ] **Desktop:** Nếu app bị kill hoặc máy mất điện trong lúc submit, lần khởi động sau tự vào chế độ đối soát, không cho làm lại/sửa payload; đọc journal và hỏi Backend xem đã `SUBMITTED`, còn thiếu item hay cần recovery.
- [ ] **FE Web:** Giám thị/Cán bộ Khảo thí thấy tiến độ nộp theo vé, item còn thiếu, heartbeat cuối, lỗi gần nhất và trạng thái local backup do Desktop báo; có thao tác hỗ trợ/thoát khẩn cấp theo quyền và audit, không được đánh dấu nộp thành công thủ công khi receipt chưa đủ.
- [ ] **UX:** Hiển thị “Đang nộp bài” với tiến độ nghiệp vụ dễ hiểu, ghi chú yêu cầu chờ; khi thành công hiển thị rõ “Nộp bài thành công — Có thể đóng ứng dụng/tắt máy”. Khi kéo dài, chuyển thông điệp gọi Giám thị nhưng vẫn giữ Kiosk khóa và retry nền.
- [ ] **Kiểm thử:** Bao phủ đủ/thiếu receipt, local persist/read-back thất bại, submit timeout nhưng server đã commit, mất mạng, Backend restart, app bị kill, mất điện/mở lại, double-submit, item trùng và thoát khẩn cấp có/không có quyền.

#### Incident submit bị treo và hỗ trợ ba cấp

- [ ] **BE/DB/API:** Tạo `SubmissionIncident` idempotent, gắn Ticket/Shift/Device/Attempt, trạng thái, mức escalation, item thiếu, receipt/manifest snapshot, heartbeat cuối, correlation ID, lỗi chuẩn hóa và lịch sử xử lý. Hỗ trợ tự đóng khi submit thành công và chống tạo incident trùng.
- [ ] **BE/RBAC:** Giám thị được xác nhận tình trạng, yêu cầu retry và chuyển Khảo thí; Cán bộ Khảo thí được đối soát, duyệt/từ chối recovery, cấp OTP và cho phép thoát khẩn cấp. Không vai trò nào được giả lập `SUBMITTED` khi receipt chưa đầy đủ.
- [ ] **BE/Realtime:** Đẩy cảnh báo incident và cập nhật tiến độ cho đúng ca/phòng qua SignalR hoặc polling dự phòng; nếu Backend toàn hệ thống mất, nhận incident local khi reconnect bằng idempotency key.
- [ ] **FE Web Giám thị:** Dashboard hiển thị sinh viên, vé, thiết bị, thời điểm nộp, local backup reported, số item đã nhận/còn thiếu, bước đang lỗi, heartbeat và correlation ID. Có thao tác kiểm tra tại chỗ, retry và “Chuyển Khảo thí” kèm dữ liệu tự động.
- [ ] **FE Web Khảo thí:** Hàng đợi incident theo mức độ/ca/phòng; xem bằng chứng lease/hash/deadline/receipt phù hợp quyền; yêu cầu retry item, duyệt recovery, cấp OTP, cho thoát khẩn cấp và ghi nhận bàn giao thiết bị.
- [ ] **Desktop:** Sau ngưỡng không tiến triển, hiển thị thông điệp bảo toàn bài và gọi Giám thị; tiếp tục retry/heartbeat, nhận lệnh retry/recovery/exit có chữ ký từ Backend. Không để sinh viên tự đóng incident, tự xuất gói hoặc tự thoát.
- [ ] **Chuỗi bàn giao:** Khi cần di chuyển máy, Web ghi người giao/nhận, thời gian, lý do, tình trạng seal/Kiosk và các bước bàn giao; thiết bị vẫn giữ kiosk lock nếu kỹ thuật cho phép.
- [ ] **Kiểm thử:** Bao phủ tự phục hồi trước/sau escalation, incident trùng, Web mất kết nối, Backend outage toàn hệ thống, sai RBAC, retry item cụ thể, OTP recovery, thoát khẩn cấp và chuỗi bàn giao thiếu/sai người.

#### Mốc hết hạn backup local 30 ngày

- [ ] **BE/DB/API:** Lưu `ExamEndedAtUtc` có thẩm quyền cho attempt; fallback xác định về `Shift.EndAtUtc` khi attempt không kết thúc đúng luồng. Tính và trả `localBackupExpiresAtUtc = retentionStart + 30 ngày`, không nhận thời gian do client gửi làm nguồn quyết định.
- [ ] **BE/Jobs:** Có job theo dõi backup/recovery sắp hết hạn, đóng hoặc escalation incident đúng chính sách; không gia hạn ngầm vì submit/recovery còn mở.
- [ ] **FE Web:** Hiển thị mốc hết hạn theo múi giờ rõ ràng, cảnh báo Khảo thí các incident còn 7 ngày/3 ngày/1 ngày và trạng thái xử lý; không có thao tác sửa mốc tùy ý.
- [ ] **Desktop:** Lưu mốc UTC do Backend ký/trả, dùng monotonic/last-known server time khi offline và xóa an toàn khi quá hạn. Nếu máy tắt qua mốc 30 ngày, thực hiện cleanup ngay lần khởi động kế tiếp trước khi cho dùng profile mới.
- [ ] **Kiểm thử:** Bao phủ attempt kết thúc bình thường, không có `ExamEndedAtUtc`, submit treo, chỉnh giờ máy, đổi múi giờ, máy tắt quá hạn, reconnect nhận mốc mới không hợp lệ và cleanup chỉ đúng dữ liệu đã hết hạn.

#### Kết quả item bỏ trống và tự động đóng khi hết giờ

- [ ] **BE/DB:** Mô hình hóa trạng thái item cuối cùng `ANSWERED`, `CONFIRMED_UNANSWERED`, `SYSTEM_TIMED_OUT_UNANSWERED`, cùng trạng thái trung gian `PENDING_RECONCILIATION`, `RECOVERY_REQUIRED`; lưu reason, actor, deadline và audit transition bất biến.
- [ ] **BE/API:** Endpoint xác nhận bỏ trống phải idempotent. Worker/deadline transition tự đóng item không có dữ liệu; nhưng nếu client đã báo local evidence hợp lệ trước/đúng lúc đối soát thì không được kết luận bỏ trống cho đến khi hết cửa sổ upload/recovery theo policy.
- [ ] **BE/Manifest:** Trả danh sách item dự kiến và trạng thái từng item. Chỉ commit `SUBMITTED` khi mọi item có kết quả cuối; item đang reconcile/recovery giữ vé ở `SUBMITTING` hoặc `RECOVERY_REQUIRED`.
- [ ] **Desktop:** Khi còn giờ, hiển thị xác nhận nếu sinh viên chủ động bỏ qua. Khi deadline đến, không mở popup; dừng input, persist snapshot và gửi local-evidence manifest. Không tự gán `STUDENT_SKIPPED` cho câu chưa được xác nhận.
- [ ] **FE Web:** Giám thị/Khảo thí phân biệt rõ sinh viên chủ động bỏ, hệ thống đóng do hết giờ, dữ liệu đang đối soát và cần recovery; cung cấp bằng chứng thời gian/hash theo quyền, không cho sửa reason thủ công.
- [ ] **Kiểm thử:** Bao phủ hết giờ khi đang ở câu khác, audio đã lưu local chưa upload, Writing đang gõ, client offline tại deadline, tombstone/request lặp, evidence đến trong/sau grace và tự động nộp với nhiều trạng thái item.

#### Chính sách điều hướng và quay lại câu

- [ ] **BE/DB/API:** Bổ sung `NavigationPolicy` vào Section/Task và snapshot vào ticket/session khi bắt đầu; Backend kiểm tra mọi thao tác mở lại, submit hoặc sửa answer theo policy, không tin việc ẩn nút ở client.
- [ ] **FE Web tạo đề:** Cho tác giả chọn policy với mô tả dễ hiểu, đặt mặc định theo archetype và cảnh báo tổ hợp không phù hợp như Speaking có follow-up nhưng cho quay lại tự do.
- [ ] **Desktop:** Render điều hướng theo policy; không hiện nút quay lại khi `LINEAR_LOCKED`; với `UNANSWERED_REVISIT` chỉ mở item chưa có answer cuối; với Writing cho sửa đến finalize. Đồng hồ luôn dùng deadline Task từ Backend.
- [ ] **FE Web giám sát:** Hiển thị policy snapshot và lịch sử item được mở lại để Giám thị/Khảo thí phân biệt hành vi hợp lệ với lỗi client.
- [ ] **Kiểm thử:** Bao phủ cả ba policy, reconnect/restart, dùng URL/state cũ để mở câu khóa, follow-up, item đã skip/answered/finalized và thay đổi policy sau khi phiên đã bắt đầu.

#### Phiên bản đề bất biến và cache đúng phiên bản

- [ ] **BE/DB/API:** Phát hành đề theo version bất biến; manifest gồm version, cấu trúc, media object/version/hash và contract yêu cầu. Start authorization chỉ tham chiếu version đã duyệt/gán cho ticket; không sửa in-place version có phiên đang chạy.
- [ ] **FE Web tạo đề:** Sửa đề đã phát hành phải tạo version mới, hiển thị ticket/ca bị ảnh hưởng và yêu cầu thao tác gán/chuyển version có chủ đích trước khi check-in.
- [ ] **Desktop:** Cache theo `ExamVersionId`, xác minh manifest/media hash, dọn cache stale an toàn và không mở đề nếu thiếu/sai version. Sau start phải pin snapshot đến hết phiên.
- [ ] **Kiểm thử:** Bao phủ sửa/thu hồi trước start, cache cũ, media cùng tên khác hash, download gián đoạn, đổi version khi ticket đã check-in và Backend cố trả version khác giữa bài.

#### Cổng kiểm tra chính xác Kiosk version khi đăng nhập thi

- [ ] **BE/DB/API:** Cấu hình `requiredKioskVersion` cho ca hoặc cấu hình thi đang hiệu lực; endpoint login/lấy vé nhận `kioskVersion`, so sánh chính xác và trả lỗi ổn định `KIOSK_VERSION_MISMATCH` kèm `currentVersion` và `requiredVersion`. Backend enforce, không chỉ để Desktop tự so sánh.
- [ ] **BE/Validation:** Khi chuyển ca sang `READY_TO_TEST`/trạng thái mở tương ứng, từ chối nếu `requiredKioskVersion` trống hoặc sai định dạng; trả mã lỗi nghiệp vụ ổn định. Migration/schema cần ràng buộc phù hợp nhưng vẫn có đường nâng cấp dữ liệu ca cũ có kiểm soát.
- [ ] **FE Web:** Cho Khảo thí cấu hình/xem version Kiosk bắt buộc của ca, validate trước khi lưu/mở ca và thấy máy/tài khoản bị từ chối do mismatch. Hiển thị lỗi “Chưa cấu hình phiên bản Kiosk bắt buộc”; không quản lý installer hoặc luồng cập nhật.
- [ ] **Desktop:** Gửi app version khi đăng nhập thi; nếu mismatch thì khóa trước pre-check/check-in và hiển thị “Phiên bản hiện tại …; phiên bản yêu cầu …; vui lòng kiểm tra phiên bản hoặc liên hệ Giám thị.” Không có nút tải/cài tự động.
- [ ] **Kiểm thử:** Bao phủ version khớp, thấp hơn, cao hơn nhưng vẫn khác, thiếu version, chuỗi version không hợp lệ, ca cũ sau migration, không thể mở ca khi thiếu cấu hình và client cố bỏ qua kiểm tra UI.

## 6. Điều kiện để đánh dấu Desktop Kiosk hoàn thành

- [ ] Tất cả mục P0 trong tài liệu này có kết quả PASS hoặc quyết định chấp nhận rủi ro được ghi rõ.
- [ ] E2E full-option đạt trên Backend, PostgreSQL, R2 và provider thật.
- [ ] Không còn lỗi P0/P1 mở trong camera, đồng hồ, chuyển câu, sync hoặc submit.
- [ ] Installer mới được kiểm tra trên máy Windows sạch.
- [ ] Có kết quả mic trên ít nhất ba cấu hình thiết bị.
- [ ] Diễn tập phòng lab hoàn thành và có runbook xử lý sự cố.
- [ ] Backend và Desktop dùng cùng contract/version đã review.
- [ ] Source, tài liệu, test và artifact phát hành cùng trỏ về một commit xác định.

## 7. Các tài liệu còn hiệu lực

- `ARCHITECTURE.md`: kiến trúc và trust boundary.
- `HUONG_DAN_TICH_HOP_MF04_V4_1_DESKTOP_KIOSK.md`: nền contract v3 + v4.1.
- `DESKTOP_KIOSK_CONTRACT_V2_2_HANDOFF.md`: phần bổ sung camera/TTS của contract v2.2.
- `BACKEND_INTEGRATION_CHANGE_REPORT.md`: lịch sử các thay đổi Backend phục vụ Kiosk.
- `KIOSK_ENVIRONMENT_VIOLATION_POLICY.md`: chính sách quét môi trường.
- `P0_MANUAL_ACCEPTANCE_CHECKLIST.md`: nghiệm thu thủ công bản packaged.
- `PROCTOR_RUNBOOK.md`: xử lý sự cố tại phòng thi.
- `SYSTEM_UNHAPPY_CASE_BACKLOG.md`: backlog các lỗi hạ tầng và recovery.
