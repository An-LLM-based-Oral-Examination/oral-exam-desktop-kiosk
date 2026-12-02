# Tài Liệu Hướng Dẫn Tích Hợp MF-04 v3 & Ranh Giới Thực Thi Cho Team Desktop Kiosk (`oral-exam-desktop-kiosk`)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM (FA26SE166 — SEP490 FPTU TP.HCM)
> **Đối tượng đọc:** Team phát triển Desktop App (`oral-exam-desktop-kiosk` — Electron 45 + React 19 + `Oes.WindowsAgent`)
> **Phiên bản đồng bộ:** `MF-04 Redesign v3` · `Contract v1.1 (khớp route thật)` · Ngày cập nhật: `01/12/2026`
> **Đồng bộ kèm theo:** Xem kế hoạch & danh sách ticket đã chốt tại `DESKTOP_KIOSK_STATUS_AND_PLAN.md`.

---

## 0. Ranh Giới Sở Hữu & Vùng Cấm Đụng (Hard Boundary — BẮT BUỘC TUÂN THỦ)

Để tránh sửa tràn gây vỡ phần đã kiểm định hoặc xung đột với nhánh Backend & Web SPA đang chạy song song, team Desktop **chỉ làm việc trong phạm vi được phép dưới đây**:

### 0.1. Tầng Hệ thống / Repository

| Phạm vi | Quyền của Team Desktop | Quy tắc phối hợp |
| :--- | :---: | :--- |
| **`oral-exam-desktop-kiosk/**`** | **ĐƯỢC PHÉP SỬA** *(tách nhánh `feat/...` hoặc `fix/...` từ `develop`, mở PR để Thành review)* | Cấm push trực tiếp lên `main` / `develop`. Luôn chạy `npm run verify` đạt `Exit Code 0` trước khi mở PR. |
| **`05_Source_Code/backend/**`** | **CẤM ĐỤNG** | Do nhánh Backend v3 phụ trách. Nếu thấy thiếu field JSON / mã lỗi RFC 7807 $\to$ báo Thành cập nhật 1 đầu mối. |
| **`05_Source_Code/frontend/**`** | **CẤM ĐỤNG** | Do nhánh Web SPA phụ trách. |
| **Database / EF Migrations / Contract API** | **CẤM ĐỤNG** | Không tự phát sinh yêu cầu bảng DB/endpoint mới ngoài Contract đã chốt khi chưa có đồng thuận của Team Leader. |

### 0.2. Tầng Nội Bộ Trong `oral-exam-desktop-kiosk` (Vùng Đã Khóa Red-Team vs Vùng Được Sửa)

- **🔒 VÙNG ĐÃ KHÓA CỨNG (CẤM tự ý sửa logic cốt lõi — đã qua Red-Team Security Audit Vòng 3):**
  1. `electron/security.ts`, `electron/device.ts`, `electron/preload.ts` *(sandbox `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; chặn phím tắt; `X-Device-Id` mã hóa `safeStorage`; whitelist upload R2 qua `net.fetch`; cấm thêm runtime relative import vào `preload.ts`)*.
  2. `src/hooks/useAntiCheatMonitor.ts` *(luật đếm `WINDOW_BLUR` tách riêng 1/3–3/3, chạm lần 4 khóa tức thì, hàng đợi `pending-anti-cheat-logs` chống bypass offline)*.
  3. `src/screens/WaitingTicketScreen.tsx`, `src/screens/LobbyScreen.tsx`, `src/screens/BlockedScreen.tsx`, `src/screens/SubmittedScreen.tsx` *(chống bypass mở khóa khi ngắt mạng, `0%` lộ điểm / không phúc khảo tại Kiosk)*.
  4. **Luồng Auth & Route nền:** Giữ nguyên `/auth/kiosk/password-login`, `/auth/kiosk/refresh-token`, `/auth/kiosk/change-password`, Zero Web Storage (chỉ giữ JWT/session token trong RAM `ApiClient`), Upload R2 + SHA-256 + idempotent `412`, và **giữ nguyên toàn bộ route đang gọi trong `src/services/api.ts`** *(chỉ thêm đúng 1 endpoint `POST /official-exams/tickets/{ticketId}/sections/{sectionId}/complete`)*.
  5. `src/hooks/useKioskHeartbeat.ts`: nếu cần truyền `sectionStates` / `examDeadlineUtc` ra `App.tsx` thì chỉ pass-through dữ liệu từ response, **không sửa** logic chu kỳ 20s, chống overlap hay cơ chế nhận lệnh khóa từ server.

- **✅ VÙNG ĐƯỢC PHÉP SỬA (khóa chặt theo 2 làn công việc):**
  - **Làn A — Tích hợp `MF-04 v3` (`DK-V3-01..DK-V3-07`):** `src/types/*` *(giữ re-export tại `src/types/mf04.types.ts` nếu tách sang `official-exam.types.ts` / `offline-draft.types.ts` để không vỡ import cũ)*, `src/services/api.ts`, `src/services/offline-draft.ts`, `src/services/turn-sync.ts`, `src/utils/*`, `src/App.tsx`, `src/screens/ExamScreen.tsx`, `src/styles/app.css`, và `tests/*`.
  - **Làn B — Hoàn thiện Go-Live Windows (`DK-08..DK-14`):** `src/screens/PreCheckScreen.tsx`, `src/screens/SignInScreen.tsx`, `electron/main.ts`, `electron/config.ts`, `index.html`, `native/Oes.WindowsAgent/**`, `scripts/*`, `docs/*`, và `tests/*`.

### 0.3. Ba Quyết Định Chốt Của Team Leader (Đã Đồng Bộ Với Backend v3)
1. **Nền tảng Production:** **Chỉ hỗ trợ Windows 10/11 x64** (không phát hành macOS cho luồng thi thật).
2. **Đăng nhập Kiosk (`ExamCode` & `SemesterType` — `BE-OE-01..05` / `DK-00`):** **HOÃN sang đợt sau (`v3.1`)**. Đợt Go-Live `MF-04 v3` hiện tại **giữ nguyên đăng nhập 2 ô (`username + password`) $\to$ tự lấy vé qua `GET /api/v1/official-exams/tickets/current`**, không đổi `ExamSet.SetCode` phía GV/TBM.
3. **Device Trust:** Kiến trúc đích đã chốt vẫn là **TPM-backed identity + Backend one-time challenge + MachineGuid + Windows Agent VM signals + fail-closed**. Đợt này giữ BYOD hiện có (`MachineGuid` + `safeStorage` + `X-Kiosk-Session-Token` + Agent) kết hợp `setContentProtection(true)` và CSP production; TPM/challenge hoàn thiện ở P2 qua feature flag vì cần Backend, không bị loại khỏi kiến trúc.

---

## 1. Bối Cảnh Thay Đổi Ở Backend & Web (`MF-04 v3`)

Backend và Web SPA đang hoàn thiện kiến trúc **MF-04 v3** (CSDL 50 bảng 3NF mới sạch, chịu tải toàn trường FPT). Team Desktop **chỉ cần tập trung đúng 4 thay đổi ảnh hưởng trực tiếp tới màn thi của thí sinh**:

| # | Trước đây (Bản cũ) | Bản mới (`MF-04 v3`) | Tác động lên Desktop App |
| :-: | :--- | :--- | :--- |
| **1** | Đề thi là **1 danh sách phẳng** `questions[]`, **1 đồng hồ** theo `shift.endTime`. | Đề thi chia thành **nhiều Phần (`sections[]`)**, mỗi Phần có **đồng hồ riêng** (`durationMinutes`) + **1 đồng hồ Tổng bài thi** (`examDeadlineUtc`). | Thêm **Section Stepper** + **2 đồng hồ** (Phần hiện tại + Tổng đề), khóa cứng Phần đã xong/hết giờ. |
| **2** | Cấu hình thu âm (`examInputMode`, `transcriptBufferSeconds`) và câu hỏi phụ (`hasFollowUp`, `maxFollowUpQuestions`) áp **chung cho cả vé** (`ticket.*`). | Cấu hình thu âm & câu hỏi phụ gán **riêng cho từng Câu / Slot** (`question.inputMode`, `question.transcriptBufferSeconds`, `question.hasFollowUp`, `question.maxFollowUpQuestions`). | Dùng chung helper `resolveQuestionPolicy(currentQuestion, ticket)` ở mọi nơi (`App.tsx`, `ExamScreen.tsx`, `turn-sync.ts`, recovery); chỉ dùng `ticket.*` làm fallback cho đề cũ. |
| **3** | Thí sinh làm tuần tự hết mọi câu rồi nộp bài. | **Luật Strict Section Timer + Carry-Over:**<br>• Xong Phần sớm $\to$ chuyển Phần, **cộng dồn giây dư** sang Phần kế tiếp.<br>• Hết giờ Phần $\to$ tự dừng ghi âm, niêm phong trong **grace `5 giây`**, khóa vĩnh viễn Phần đó (`0` giây dư), mở Phần kế tiếp.<br>• Phần còn `< 15 giây` $\to$ **không sinh thêm AI follow-up**. | Gọi `completeSection`, bật modal cảnh báo nếu chuyển Phần sớm còn câu chưa trả lời (`= 0đ`), xử lý lỗi mới **`409 SECTION_LOCKED`**, auto-seal trong grace `5s`. |
| **4** | Các câu cùng trọng số ngầm. | Mỗi câu có **loại câu (`questionTypeName`)** và **trọng số (`maxPoints`, tổng toàn đề = `10.00`)**. | **CHỈ hiển thị nhãn** loại câu & trọng số (VD: `Đọc hiểu code · 2.5 điểm`) để SV phân bổ thời gian — **TUYỆT ĐỐI 0% LỘ ĐIỂM CHẤM / NHẬN XÉT AI**. |

### Cam kết tương thích ngược từ Backend
- Backend **GIỮ NGUYÊN 100% các route hiện tại** trong `src/services/api.ts` và **GIỮ NGUYÊN toàn bộ trường JSON cũ** (`examSetId`, `examSetCode`, `examInputMode`, `transcriptBufferSeconds`, `hasFollowUp`, `maxFollowUpQuestions`, `remainingShiftSeconds`, `followUps[]`, `deviceId`, `activeSessionToken`...).
- Mọi trường nhiều Phần đều là **bổ sung (additive)**. Vé không có `sections[]` (hoặc rỗng) phải tự fallback mượt về chế độ 1 Phần duy nhất.

---

## 2. Hợp Đồng API Chính Xác Cho Desktop App (`src/services/api.ts`)

> Toàn bộ request `/official-exams/*` tiếp tục gửi đủ headers: `Authorization: Bearer ...`, `X-Device-Id`, `X-Kiosk-Version`, và `X-Kiosk-Session-Token` (sau check-in).

### 2.1. Bảng tổng hợp 9 Endpoint Desktop Kiosk dùng

| # | Mục đích | Method & Route **CHÍNH THỨC** (giữ đúng đường dẫn này) | Thay đổi ở v3 |
| :-: | :--- | :--- | :--- |
| 1 | Lấy vé thi hiện tại | `GET /api/v1/official-exams/tickets/current` *(alias BE: `/my-workstation-ticket`)* | Bổ sung `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `sections[]`, `sectionStates[]` + trường slot trên `questions[]`. |
| 2 | Điểm danh & khóa BYOD | `POST /api/v1/official-exams/tickets/{ticketId}/check-in` | Khởi tạo Phần 1 `IN_PROGRESS` (hoặc chạy **fast-forward** đóng `TIMED_OUT` các Phần quá hạn khi đổi máy/khôi phục). Trả thêm `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `activeSectionId`, `sectionStates[]`, `autoSubmittedOnTimeout`. |
| 3 | Đồng bộ trạng thái vé | `GET /api/v1/official-exams/tickets/{ticketId}` *(alias BE: `/tickets/{ticketId}/state`)* | Trả thêm `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `activeSectionDeadlineUtc`, `activeSectionRemainingSeconds`, `sectionStates[]`. |
| 4 | Heartbeat 20s | `POST /api/v1/official-exams/tickets/{ticketId}/heartbeat` | Trả thêm `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `activeSectionDeadlineUtc`, `activeSectionRemainingSeconds`, `sectionStates[]`. |
| 5 | **Hoàn thành Phần & Carry-Over** | **`POST /api/v1/official-exams/tickets/{ticketId}/sections/{sectionId}/complete`** | **ENDPOINT MỚI DUY NHẤT CẦN THÊM** vào `api.ts` *(team đã hoàn tất `DK-V3-03`)*. |
| 6 | Xin URL upload R2 | `POST /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/audio-upload-authorizations` | Giữ nguyên route & payload (`followUpIndex`, `expectedSha256Base64`). |
| 7 | Nộp câu trả lời từng lượt | `PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/answers` | Giữ nguyên route & payload. BE áp **grace `5s`** từ `section.deadlineUtc`; quá hạn hoặc Phần đã đóng trả **`409 SECTION_LOCKED`**. |
| 8 | Xin câu hỏi phụ AI | `POST /api/v1/official-exams/tickets/{ticketId}/submissions/{submissionId}/next-followup` | Giữ nguyên route. BE đọc `slot.hasFollowUp` & `slot.maxFollowUpQuestions`; nếu `hasFollowUp = false` **hoặc Phần hiện tại còn `< 15s`** $\to$ trả `200 OK { hasMoreFollowUp: false, ... }`. |
| 9 | Nộp bài thi & khóa Kiosk | `PUT /api/v1/official-exams/tickets/{ticketId}/submission` *(alias BE: `POST .../submit`)* | Giữ nguyên route & payload (`{ answers, finalizePerTurn }`). BE tự đóng mọi Phần đang mở (`EXAM_SUBMITTED`). |

### 2.2. Chi Tiết TypeScript Interface & Payload

```ts
export type TicketSectionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'

export type SectionCompletionReason =
  | 'MANUAL_NEXT'
  | 'SECTION_TIMEOUT'
  | 'EXAM_SUBMITTED'
  | 'TICKET_LOCKED'

export interface KioskExamSection {
  sectionId: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  questionIds: string[]
}

export interface KioskSectionState {
  sectionStateId: string
  sectionId: string
  sectionOrderIndex: number
  status: TicketSectionStatus
  allocatedSeconds: number
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SectionCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
}

export interface CompleteTicketSectionRequest {
  reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT'
  confirmUnanswered: boolean
}

export interface CompleteTicketSectionResponse {
  ticketId: string
  completedSection: KioskSectionState
  nextSection: KioskSectionState | null
  unusedSecondsCarriedOver: number
  activeSectionId: string | null
  allSectionsFinished: boolean
  serverUtcNow: string
  sectionStates: KioskSectionState[]
}
```

- **Trường bổ sung (optional) trên `WorkstationExamQuestion`:** `structureSlotId`, `sectionId`, `sectionOrderIndex`, `slotOrderInSection`, `questionTypeName`, `maxPoints`, `inputMode`, `transcriptBufferSeconds`, `hasFollowUp`, `maxFollowUpQuestions`.
- **Trường bổ sung (optional) trên `StudentWorkstationTicket`:** `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `sections`, `sectionStates`.
- **Trường bổ sung (optional) trên `ExamTicketResponse` (Check-in):** `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `activeSectionId`, `sectionStates`, `autoSubmittedOnTimeout`.
- **Trường bổ sung (optional) trên `OfficialExamTicketStateResponse` & `KioskHeartbeatResponse`:** `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `activeSectionDeadlineUtc`, `activeSectionRemainingSeconds`, `sectionStates`.
- **Mã lỗi RFC 7807 mới:** `409 SECTION_LOCKED` (`type: "https://oralexam.fpt.edu.vn/errors/section-locked"`) — bắt qua `isSectionLockedError(error)`.

---

## 3. Luật Vận Hành Bắt Buộc Trên Màn Thi (`App.tsx`, `ExamScreen.tsx`, `turn-sync.ts`)

```mermaid
flowchart TD
    CheckIn["POST /check-in<br>Nhận sections[] + sectionStates[] + examDeadlineUtc"] --> AutoSub{"autoSubmittedOnTimeout == true?"}
    AutoSub -- Có --> Submitted["SubmittedScreen<br>(0% lộ điểm, mở nút thoát)"]
    AutoSub -- Không --> ActiveSec["Mở đúng Phần status == IN_PROGRESS<br>(2 đồng hồ: Phần + Tổng)"]

    ActiveSec --> ResolveSlot["resolveQuestionPolicy(currentQuestion, ticket)<br>inputMode · bufferSeconds · hasFollowUp · maxFollowUp"]
    ResolveSlot --> Record["Ghi âm + Lưu nháp AES-GCM (gắn sectionId/slotId)<br>+ Rà soát STT nếu slot cho phép"]
    Record --> Upload["Upload R2 qua Electron IPC + PUT /answers"]
    Upload --> Err409{"Dính 409 SECTION_LOCKED?"}
    Err409 -- Có --> SyncServer["Xóa draft quá hạn, gọi GET /tickets/{id}<br>đồng bộ và nhảy sang Phần đang IN_PROGRESS"]
    Err409 -- Không --> FollowUp{"policy.hasFollowUp && canRequestFollowUp<br>&& sectionRemaining >= 15s?"}
    FollowUp -- Có --> ReqFU["POST /next-followup<br>(BE tự trả false nếu còn < 15s)"]
    FollowUp -- Không --> NextQ["Chuyển câu tiếp trong Phần hiện tại"]

    ActiveSec --> ManualNext["SV bấm 'Chuyển sang Phần tiếp theo'"]
    ManualNext --> HasUnanswered{"Còn câu chưa trả lời<br>trong Phần hiện tại?"}
    HasUnanswered -- Có --> ConfirmModal["Modal cảnh báo:<br>'Còn X câu chưa trả lời sẽ bị 0 điểm và không thể quay lại'"]
    HasUnanswered -- Không --> CallCompleteManual["POST /sections/{id}/complete<br>{ reason: 'MANUAL_NEXT', confirmUnanswered: false }"]
    ConfirmModal -- Xác nhận --> CallCompleteManual

    ActiveSec --> SecTimeout["Đồng hồ Phần về 00:00"]
    SecTimeout --> AutoSeal["Dừng ghi âm / chốt buffer trong grace 5s<br>→ Lưu nháp & nộp lượt dở"]
    AutoSeal --> CallCompleteTimeout["POST /sections/{id}/complete<br>{ reason: 'SECTION_TIMEOUT', confirmUnanswered: true }"]

    CallCompleteManual --> MoreSec{"allSectionsFinished == true?"}
    CallCompleteTimeout --> MoreSec
    MoreSec -- Không --> ActiveSec
    MoreSec -- Có --> SubmitExam["Card Hoàn thành → PUT /submission"]
```

### 6 Quy Tắc Ca Biên Bắt Buộc Đúng 100% Với Backend v3
1. **Policy theo từng câu (`resolveQuestionPolicy`):** Phải áp đồng bộ tại cả 4 nơi: `App.tsx`, `ExamScreen.tsx`, `resolvePendingFollowUpFromState` (khôi phục sau crash/F5), và `turn-sync.ts` (replay offline). Không dùng cứng `ticket.examInputMode` hay `ticket.hasFollowUp`.
2. **Parse an toàn `transcriptBufferSeconds`:** Với đề v3 có các câu `VoiceOnly`, trường cấp vé có thể là `0` hoặc `null` $\to$ không dùng `requiredNumber` cứng làm vỡ parse vé.
3. **2 đồng hồ theo giờ server (`serverClockOffsetRef`):**
   - Đồng hồ Phần: tính từ `activeSectionState.deadlineUtc` (đổi vàng $\le 60\text{s}$, đỏ $\le 15\text{s}$, hiển thị phụ `(+MM:SS dư)` nếu `carryOverSeconds > 0`).
   - Đồng hồ Tổng: tính từ `min(ticket.examDeadlineUtc, ticket.endTime)` (đổi vàng $\le 5\text{p}$, đỏ $\le 60\text{s}$).
   - Đồng bộ lại từ `serverUtcNow` và `sectionStates[]` mỗi lần `check-in`, `getTicketState`, `heartbeat`, `completeSection`.
4. **Chuyển Phần sớm (`MANUAL_NEXT`) vs Hết giờ Phần (`SECTION_TIMEOUT`):**
   - Chuyển sớm còn câu chưa trả lời $\to$ bắt buộc mở modal cảnh báo (`= 0đ`, không quay lại được), chỉ gọi API khi SV bấm xác nhận (`confirmUnanswered: true`).
   - Hết giờ Phần $\to$ dừng ghi âm / chốt bản hiệu đính hợp lệ gần nhất ngay trong **grace `5s`**, gửi nộp, rồi gọi `completeSection` với `SECTION_TIMEOUT` (chặn gọi trùng lặp bằng ref).
   - Phần còn `< 15s` $\to$ không gọi `requestNextFollowUp`, chuyển câu tiếp ngay.
5. **Khôi phục sau đổi máy / khóa tạm BYOD (`fast-forward`):**
   - Khi vé tạm bị `LOCKED` chờ Khảo thí mở khóa thiết bị, **Backend giữ nguyên `IN_PROGRESS` & `deadline_utc` (không dừng đồng hồ)**. Lúc SV check-in lại máy mới, Backend tự fast-forward đóng `TIMED_OUT` các Phần quá hạn và mở đúng Phần còn hạn (hoặc trả `autoSubmittedOnTimeout = true` $\to$ chuyển thẳng `SubmittedScreen`). Client luôn render theo `sectionStates[]` + `activeSectionId` của server, không tự đoán Phần 1.
6. **Xả hàng đợi offline (`turn-sync.ts`) khi gặp `409 SECTION_LOCKED`:**
   - Lưu kèm `sectionId` và `structureSlotId` trong `TurnDraftMetadata`.
   - Khi flush queue gặp `isSectionLockedError(err)`: **xóa draft của Phần đã đóng khỏi IndexedDB**, gọi callback `onSectionLocked` để đồng bộ `getTicketState` + nhảy sang Phần đang mở, và tiếp tục xử lý các draft hợp lệ còn lại. **Tuyệt đối không** xử lý nhầm thành `TICKET_LOCKED` và không để kẹt vòng lặp retry.

---

## 4. Chuẩn UI *Calm Academic Depth* & 8 Kịch Bản Test Bắt Buộc

- **Giao diện (`ExamScreen.tsx` & `app.css`):** Giữ Deep Navy header + nền sáng sạch, **cấm 3D/Three.js hay animation gây rối** trên màn thi/đồng hồ; Stepper khóa cứng click với Phần `COMPLETED`, `TIMED_OUT`, `NOT_STARTED`; hiển thị pill `questionTypeName` + `maxPoints` (VD: `2.5 điểm`) và trạng thái `Trực tuyến / Ngoại tuyến + số nháp offline`; giữ nguyên **0% lộ điểm chấm / nhận xét AI / nút phúc khảo**.
- **8 kịch bản unit/contract test bắt buộc (`DK-V3-07`):**
  1. Parse vé nhiều Phần + fallback an toàn khi vé không có `sections[]`.
  2. Đề hỗn hợp: Câu 1 `VoiceOnly` không follow-up $\to$ Câu 2 `VoiceWithTranscriptEdit` (`60s`) có follow-up.
  3. Chuyển Phần sớm (`MANUAL_NEXT`) cộng dồn `unusedSecondsCarriedOver` sang Phần 2.
  4. Chuyển Phần sớm khi còn câu trống $\to$ bật modal cảnh báo xác nhận.
  5. Hết giờ Phần (`SECTION_TIMEOUT`) $\to$ tự dừng/niêm phong trong grace `5s`, khóa Phần 1 (`0` giây dư), mở Phần 2.
  6. Phần còn `< 15s` $\to$ bỏ qua `requestNextFollowUp`.
  7. Offline draft thuộc Phần đã hết giờ nhận `409 SECTION_LOCKED` $\to$ xóa draft quá hạn, đồng bộ Phần đang mở, không treo queue.
  8. Check-in lại sau đổi máy: `fast-forward` đóng Phần 1 mở Phần 2, và `autoSubmittedOnTimeout = true` $\to$ `SubmittedScreen`.

---

## 5. Checklist Trước Khi Mở PR Vào `develop`

- [ ] `npm run verify` đạt **`Exit Code 0`** (TypeCheck + Electron/Renderer/WindowsAgent Build + toàn bộ unit/contract tests PASS, 0 fail, 0 skip).
- [ ] Không chạm vào bất kỳ tệp nào thuộc vùng Cấm đụng (Mục 0.1 & 0.2).
- [ ] Nếu tách `src/types/mf04.types.ts` sang các file nhỏ (`official-exam.types.ts`, `offline-draft.types.ts`), giữ đủ re-export tương thích tại `mf04.types.ts`.
- [ ] Tuân thủ Conventional Commits (`feat(mf-04): ...`, `feat(kiosk): ...`, `fix(kiosk): ...`, `test(mf-04): ...`, chữ thường, không dấu chấm cuối dòng, $\le 100$ ký tự).
