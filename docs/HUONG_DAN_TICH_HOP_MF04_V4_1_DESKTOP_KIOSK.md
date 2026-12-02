# Hướng Dẫn Tích Hợp `MF-04 v3 + v4.1` Cho Team Desktop Kiosk (`oral-exam-desktop-kiosk`)

> **Phiên bản tài liệu:** `v2.0` (`2026-12-02` — Bổ sung Đợt 1 `MF-04 v4.1` Đa Ngành tiếp nối bản `v3` đã giao hôm qua)  
> **Đối tượng nhận:** Team phát triển **Desktop Kiosk** (`oral-exam-desktop-kiosk` — Electron + React + TypeScript + `Oes.WindowsAgent`, Windows 10/11 x64)  
> **Đồng bộ Backend Contract:** `MF04_V4_API_CONTRACT_HANDOFF.md` (`v2.0`, 100% additive trên nền `v1.1` / `52` bảng 3NF)  
> **Trạng thái tương thích ngược:** **0% breaking change** — toàn bộ phần `v3` team đang làm vẫn giữ nguyên để chạy Go-Live, không phải làm lại từ đầu.

> **[ĐỌC NHANH CHO TEAM ĐÃ NHẬN BẢN `v3` HÔM QUA]**
> 1. **Giữ nguyên 100% công việc `v3` đang làm** (Section Stepper, đồng hồ Section, cấu hình theo từng câu hỏi, BYOD, `Oes.WindowsAgent`).
> 2. **Chỉ điều chỉnh đúng 1 điểm ở `v3`:** Ở tầng `Section`, Backend `v4.1` chốt **đồng hồ cứng tuyệt đối (`unusedSecondsCarriedOut = 0`)** — không dồn giây dư sang Section kế tiếp (chỉ dồn giây dư giữa các **Slot trong cùng Section** khi bật `allowSlotCarryOver`). Vì app đọc `deadlineUtc` từ server nên chỉ cần bỏ hiển thị cộng dồn giờ dư lúc chuyển Section.
> 3. **Toàn bộ phần mới của `v4.1` là gói cộng thêm (Chặng 2):** 4 endpoint mới (`completeSlot`, `consume-audio-play`, `writing-draft`, `media-urls`), tải trước Audio R2 Private qua Electron Main IPC, giao diện `STIMULUS_MULTI_ORAL` (nhiều câu con + Notepad) và `TEXT_WRITING` (gõ văn bản, 0 Audio/0 R2).

---

## 0. Ranh Giới Sở Hữu Cứng (Hard Boundary) & Quyết Định Đã Chốt Của Team Leader

### 0.1. Phạm vi được sửa và phạm vi CẤM đụng
| Thành phần | Quyền hạn của Team Desktop Kiosk | Ghi chú bắt buộc |
| :--- | :--- | :--- |
| `oral-exam-desktop-kiosk/**` | **Toàn quyền thi công** (`electron/`, `src/`, tests) | Làm việc trên nhánh riêng từ `develop`, tự chạy build & test sạch trước khi PR |
| `05_Source_Code/backend/**` | **CẤM sửa** | Đã có nhánh BE (`Code`) phụ trách; mọi lệch DTO/route báo Team Leader đối chiếu Contract `v2.0` |
| `05_Source_Code/frontend/**` | **CẤM sửa** | Đã có nhánh Web SPA phụ trách |
| `Oes.WindowsAgent`, BYOD Lock (`X-Device-Id`, `X-Kiosk-Session-Token`), `setContentProtection` | **Giữ nguyên cơ chế bảo mật cốt lõi** | Không nới lỏng sandbox, `contextIsolation`, `nodeIntegration: false`, không lưu token ra plain disk |

### 0.2. Các quyết định sản phẩm đã chốt (không làm ngoài phạm vi)
1. **Hệ điều hành mục tiêu:** Chỉ hỗ trợ **Windows 10/11 x64** (không tốn công làm build/test macOS).
2. **Đăng nhập 2 trường giữ nguyên:** `username + password` $\to$ `POST /api/v1/auth/kiosk/password-login` $\to$ `GET /api/v1/official-exams/tickets/current`. Chưa làm `ExamCode` ở đợt này.
3. **Không chặn Go-Live bởi TPM 2.0 / Challenge / Code Signing:** Những hạng mục này ở Backlog P2 (feature flag tùy chọn).
4. **Thay đổi quan trọng nhất về Đồng hồ (`v4.1` chốt cuối):**
   - **Tầng `Section` (Phần thi) = ĐỒNG HỒ CỨNG TUYỆT ĐỐI (`carry-over = 0` giữa các Section).** Nộp sớm Phần 1 **KHÔNG** cộng thời gian dư sang Phần 2 (`unusedSecondsCarriedOut = 0`).
   - **Tầng `Slot` (trong cùng 1 Section):** Chỉ bật đồng hồ riêng từng Slot khi `section.hasStrictSlotTimers === true`. Chỉ cộng dồn giây dư sang Slot kế tiếp **trong cùng Section** khi `section.allowSlotCarryOver === true`, luôn bị chặn trần bởi `section.deadlineUtc`.
   - **Ân hạn nộp bài (`Grace`):** Server chấp nhận tối đa `+5 giây` cho cả Section và Slot; trễ hơn trả `409 SLOT_LOCKED` hoặc `409 SECTION_LOCKED`.
5. **Điểm và Phúc khảo:** Tuyệt đối **0% hiện điểm, 0% phúc khảo tại Desktop Kiosk** sau khi nộp bài.

---

## 1. Lộ Trình Triển Khai 2 Chặng Gọn Nhẹ (Không Gãy Bản Hiện Tại)

Team nên chia thành **2 chặng nối tiếp** để dễ test và luôn có bản chạy ổn định cho demo/Go-Live:

### Chặng 1 — Hoàn thiện nền `v3` Nhiều Phần (Bắt buộc cho Go-Live các môn SE / `ORAL_STANDARD`)
1. Mở rộng DTO nhận `sections[]`, `sectionStates[]`, `activeSectionId`, `examDeadlineUtc`, `remainingExamSeconds` từ `GET /tickets/current`, `POST /check-in`, `GET /tickets/{id}`, `POST /heartbeat`.
2. Đọc cấu hình theo **từng câu hỏi (`question.*`)** thay vì chỉ đọc cấp vé (`ticket.*`): `inputMode`, `transcriptBufferSeconds`, `hasFollowUp`, `maxFollowUpQuestions`, `maxPoints`, `sectionId`, `structureSlotId`.
3. Hiển thị **Section Stepper** + **2 đồng hồ** (Đồng hồ Phần hiện tại + Đồng hồ Tổng bài thi), nút chuyển Phần (`POST /tickets/{ticketId}/sections/{sectionId}/complete`) kèm modal xác nhận khi còn câu chưa trả lời (`= 0đ`), tự khóa Phần khi hết giờ và xử lý `409 SECTION_LOCKED`.

### Chặng 2 — Nâng cấp Đa Ngành `v4.1` (Hỗ trợ `PEN401` / Đọc-Nghe nhiều câu con / Bài viết Writing / Đồng hồ Slot)
1. **Electron Main + Preload:** Thêm IPC cầu nối bảo mật `download-media-from-r2` (đối xứng `upload-audio-to-r2`) để tải Audio R2 Private từ Presigned GET URL mà không mở lỏng CSP hay đụng CORS; chỉnh `Ctrl+S` trong `electron/security.ts` thành chặn im lặng (không bắn strike gian lận `DISALLOWED_PROCESS` khi thí sinh gõ bài luận theo phản xạ bấm `Ctrl+S`).
2. **Pre-Cache Audio R2 Private tại Lobby (`AES-256-GCM` IndexedDB):** Tải trước toàn bộ `mediaPreCache[]` ở Lobby, mã hóa trong IndexedDB (`databaseVersion = 4`), giải mã tạm sang `blob:` URL khi bấm phát và `URL.revokeObjectURL` ngay sau khi phát xong; gọi `POST .../media-urls` nếu Presigned URL 5 phút hết hạn trước lúc tải.
3. **Đếm lượt nghe từ Server:** Khi bấm phát Audio của Slot có giới hạn `maxAudioPlays`, gọi `POST .../slots/{slotId}/consume-audio-play` (khóa nguyên tử trên DB, bắt `409 AUDIO_PLAY_LIMIT_EXCEEDED`).
4. **Đồng hồ tầng 2 (`Slot`):** Hiển thị thêm thanh đồng hồ Slot khi `activeSection.hasStrictSlotTimers === true`, đếm ngược thời gian chuẩn bị `prepSeconds` (nếu có), gọi `POST .../slots/{slotId}/complete` khi chuyển Slot hoặc hết giờ Slot, hiển thị banner giây dư chuyển sang Slot kế tiếp (nếu `unusedSecondsCarriedOver > 0`), bắt `409 SLOT_LOCKED`.
5. **Giao diện `STIMULUS_MULTI_ORAL` (Bài đọc/nghe + Nhiều câu hỏi con + Notepad):**
   - Bố cục 2 cột: Trái = Ngữ liệu (bài đọc / ảnh / trình phát Audio có đếm lượt) + khung **Notepad ghi chú nháp** (chỉ hiện khi `question.allowNotepad === true`, ẩn ngữ liệu lúc thu âm nếu `question.keepStimulusVisible === false`); Phải = Danh sách câu hỏi con `question.items[]` (chọn câu con nào trả lời câu đó, gửi kèm `questionItemId` khi xin upload audio và nộp câu trả lời).
6. **Giao diện `TEXT_WRITING` (`gradingMode === 'TEXT_RUBRIC'` — Gõ bài luận, 0 Audio/0 R2):**
   - Ẩn hoàn toàn nút ghi âm, ẩn cảnh báo `MICROPHONE_LOW_SIGNAL` lúc đang ở Slot Writing, vô hiệu phím tắt `Space` ghi âm.
   - Đếm số từ realtime (đọc `minWords` / `maxWords` từ `authoringConfigJson` nếu có).
   - **Auto-Save 2 tầng:** Lưu nháp mã hóa cục bộ vào IndexedDB mỗi **3 giây** khi gõ; đồng bộ lên Backend qua `PUT .../writing-draft` mỗi **45–60 giây** *chỉ khi nội dung thay đổi* (`contentHash` khác lần sync trước, tăng `draftVersion` đơn điệu) và sync ngay khi rời Slot / bấm Nộp câu (`PUT .../answers` với `audioObjectKey = null`, `audioHashSha256 = null`).

---

## 2. Hợp Đồng API Đầy Đủ Cho Desktop Kiosk (`v3 + v4.1`)

> **Header bắt buộc trên mọi endpoint `/official-exams/*`:**  
> `Authorization: Bearer <accessToken>` · `X-Device-Id: <deviceId>` · `X-Kiosk-Version: <kioskVersion>` · `X-Kiosk-Session-Token: <activeSessionToken>` *(sau khi `check-in`)*  
> **Quy ước JSON:** `camelCase`, thời gian ISO-8601 UTC (`timestamptz`), mã lỗi RFC 7807 nằm ở `ProblemDetails.errorCode` và `ProblemDetails.type`.

### 2.1. Tổng hợp toàn bộ Endpoints Kiosk (Cũ nâng cấp + 5 Endpoint mới)

| Nhóm | Method & Route (`/api/v1/...`) | Vai trò trong `v3 + v4.1` |
| :--- | :--- | :--- |
| **Auth** | `POST /auth/kiosk/password-login` · `refresh-token` · `change-password` | Giữ nguyên 100% |
| **Ticket** | `GET /official-exams/tickets/current` | Bổ sung `sections[]`, `sectionStates[]`, `slotStates[]`, `activeSectionId`, `activeSlotId`, `examDeadlineUtc`, `mediaPreCache[]`, và các trường mới trên `questions[]` |
| **Ticket** | `POST /official-exams/tickets/{ticketId}/check-in` | Khởi tạo Phần 1 (+ Slot 1 nếu bật strict slot timer) hoặc **Fast-Forward 2 tầng `Section → Slot`** khi đổi máy BYOD; trả `sectionStates[]`, `slotStates[]`, `mediaPreCache[]`, `autoSubmittedOnTimeout` |
| **Ticket** | `GET /official-exams/tickets/{ticketId}` | Khôi phục trạng thái vé sau reload/reconnect: `sectionStates[]`, `slotStates[]`, `activeSectionId`, `activeSlotId`, `activeSlotDeadlineUtc`, `followUps[]` |
| **Ticket** | `POST /official-exams/tickets/{ticketId}/heartbeat` | Đồng bộ đồng hồ server 2 tầng (`activeSectionDeadlineUtc`, `activeSectionRemainingSeconds`, `activeSlotDeadlineUtc`, `activeSlotRemainingSeconds`, `sectionStates[]`, `slotStates[]`) |
| **MỚI #1 (`v3`)** | `POST /official-exams/tickets/{ticketId}/sections/{sectionId}/complete` | Chốt Section hiện tại (`MANUAL_NEXT` / `SECTION_TIMEOUT`), đóng toàn bộ Slot còn mở của Section cũ, mở Section kế tiếp (**`unusedSecondsCarriedOut = 0`**, không dồn dư giữa các Section) |
| **MỚI #2 (`v4.1`)** | `POST /official-exams/tickets/{ticketId}/slots/{slotId}/complete` | Chốt Slot hiện tại (`MANUAL_NEXT` / `SLOT_TIMEOUT`), mở Slot kế tiếp trong cùng Section, tính `unusedSecondsCarriedOver` (chỉ khi `allowSlotCarryOver = true` và chưa quá hạn, chặn trần tại `section.deadlineUtc`) |
| **MỚI #3 (`v4.1`)** | `POST /official-exams/tickets/{ticketId}/slots/{slotId}/consume-audio-play` | Ghi nhận tiêu thụ 1 lượt nghe Audio nguyên tử trên DB; vượt `maxAudioPlays` trả `409 AUDIO_PLAY_LIMIT_EXCEEDED` |
| **MỚI #4 (`v4.1`)** | `PUT /official-exams/tickets/{ticketId}/questions/{questionId}/writing-draft` | Lưu nháp bài viết `TEXT_WRITING` theo cơ chế optimistic concurrency (`draftVersion` tăng dần; trùng version $\to$ `200` idempotent; thấp hơn $\to$ `409 STALE_DRAFT_VERSION`) |
| **MỚI #5 (`v4.1`)** | `POST /official-exams/tickets/{ticketId}/media-urls` | Xin làm mới danh sách Presigned GET URL (`TTL = 5 phút`) cho `mediaPreCache[]` khi URL cũ hết hạn lúc ở Lobby / reconnect |
| **Submit** | `POST /official-exams/tickets/{ticketId}/questions/{questionId}/audio-upload-authorizations` | Bổ sung optional `questionItemId?: string \| null` trong body (tách file key R2 `..._Q{q}_I{item}_F{f}.webm` cho câu con) |
| **Submit** | `PUT /official-exams/tickets/{ticketId}/questions/{questionId}/answers` | Bổ sung optional `questionItemId`, `writtenAnswerText`, `draftVersion`. Nhánh `TEXT_RUBRIC` cho phép `audioObjectKey = null`, `audioHashSha256 = null`. Kiểm tra khóa 2 tầng (`409 SLOT_LOCKED` / `409 SECTION_LOCKED`) |
| **Follow-up** | `POST /official-exams/tickets/{ticketId}/submissions/{submissionId}/next-followup` | Tự trả `hasMoreFollowUp: false` nếu Slot tắt follow-up, là `TEXT_WRITING`, hoặc Section/Slot hiện tại còn `< 15 giây` |
| **Submit** | `PUT /official-exams/tickets/{ticketId}/submission` | Chốt toàn bộ bài làm (gồm cả các `writing-draft` chưa chốt sang `pending`), đóng mọi Section & Slot đang mở (`EXAM_SUBMITTED`) |
| **Anti-Cheat** | `POST /official-exams/anti-cheat/log` & `POST /speech/stt` | Giữ nguyên 100% |

---

### 2.2. Chi Tiết Payload Request / Response Của 5 Endpoint Mới & Endpoint Nộp Câu

#### (A) Hoàn thành Section — `POST /api/v1/official-exams/tickets/{ticketId}/sections/{sectionId}/complete`
- **Request:**
```json
{
  "reason": "MANUAL_NEXT",
  "confirmUnanswered": true
}
```
*(Giá trị `reason`: `"MANUAL_NEXT"` hoặc `"SECTION_TIMEOUT"`)*
- **Response `200 OK` (Idempotent 100% nếu gọi lặp lại):**
```json
{
  "ticketId": "uuid",
  "completedSection": { "...KioskSectionStateDto..." },
  "nextSection": { "...KioskSectionStateDto | null..." },
  "unusedSecondsCarriedOver": 0,
  "activeSectionId": "uuid | null",
  "activeSlotId": "uuid | null",
  "activeSlotDeadlineUtc": "2026-12-02T06:20:00Z",
  "activeSlotRemainingSeconds": 300,
  "allSectionsFinished": false,
  "serverUtcNow": "2026-12-02T06:15:00Z",
  "sectionStates": [],
  "slotStates": []
}
```
- **Mã lỗi `409` cần bắt:** `UNANSWERED_QUESTIONS_IN_SECTION` (nếu `confirmUnanswered = false` mà còn câu trống $\to$ mở modal xác nhận cho SV), `SECTION_NOT_STARTED`, `SECTION_NOT_TIMED_OUT`.

#### (B) Hoàn thành Slot — `POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/complete`
- **Request:**
```json
{
  "reason": "MANUAL_NEXT",
  "confirmUnanswered": false
}
```
*(Giá trị `reason`: `"MANUAL_NEXT"` hoặc `"SLOT_TIMEOUT"`)*
- **Response `200 OK` (Idempotent 100%):**
```json
{
  "ticketId": "uuid",
  "completedSlot": { "...KioskSlotStateDto..." },
  "nextSlot": { "...KioskSlotStateDto | null..." },
  "unusedSecondsCarriedOver": 35,
  "activeSlotId": "uuid | null",
  "activeSectionId": "uuid | null",
  "allSlotsInSectionFinished": false,
  "serverUtcNow": "2026-12-02T06:10:00Z",
  "sectionStates": [],
  "slotStates": []
}
```
- **Ghi chú hành vi:** Khi `allSlotsInSectionFinished === true`, Desktop App tự động gọi tiếp `completeSection` (hoặc hiển thị nút *"Hoàn tất Phần này và chuyển sang Phần kế tiếp"*).
- **Mã lỗi `409` cần bắt:** `UNANSWERED_QUESTIONS_IN_SLOT`, `SLOT_NOT_STARTED`, `SLOT_NOT_TIMED_OUT`, `SECTION_LOCKED`.

#### (C) Tiêu thụ 1 lượt nghe Audio nguyên tử — `POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/consume-audio-play`
- **Request (optional):**
```json
{
  "clientAttemptId": "uuid-ngau-nhien-cho-lan-bam-play"
}
```
- **Response `200 OK`:**
```json
{
  "ticketId": "uuid",
  "slotId": "uuid",
  "audioPlayCount": 1,
  "maxAudioPlays": 2,
  "remainingAudioPlays": 1,
  "lastAudioPlayedAt": "2026-12-02T06:02:11Z"
}
```
- **Nguyên tắc chống mất lượt nghe oan:**
  - **Bước 1:** Chỉ bật nút Play sau khi file Audio đã nằm sẵn trong `AES-GCM` cache cục bộ (hoặc đã tải xong `Blob` vào RAM) $\to$ **không gọi `consume-audio-play` khi file chưa tải xong**.
  - **Bước 2:** Khi SV bấm Play, disable nút Play ngay lập tức, gọi `POST .../consume-audio-play` $\to$ nhận `200 OK` mới gọi `audioEl.play()`.
  - **Bước 3:** Nếu trả `409 AUDIO_PLAY_LIMIT_EXCEEDED`, khóa hẳn nút Play và hiện trạng thái *"Đã hết lượt nghe (2/2)"*.
  - Nếu đang phát dở giữa chừng thì không cho tua ngược (seek) và không tính thêm lượt khi SV chỉ nghe nốt đoạn đang phát; khi sự kiện `ended` kết thúc thì giải phóng `ObjectURL` và cập nhật lại số lượt còn lại.

#### (D) Lưu nháp bài viết — `PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/writing-draft`
- **Request:**
```json
{
  "questionItemId": null,
  "writtenAnswerText": "In modern software engineering...",
  "draftVersion": 4,
  "timeSpentSeconds": 620,
  "contentHash": "sha256-hex-cua-writtenAnswerText"
}
```
- **Response `200 OK`:**
```json
{
  "submissionId": "uuid",
  "ticketId": "uuid",
  "questionId": "uuid",
  "questionItemId": null,
  "draftVersion": 4,
  "wordCount": 248,
  "savedAt": "2026-12-02T06:12:00Z",
  "idempotentReplay": false
}
```
- **Xử lý `409 STALE_DRAFT_VERSION`:** Server trả `extensions.currentDraftVersion` (ví dụ `5`). Client nâng `localDraftVersion = currentDraftVersion + 1` (tránh ghi đè bản mới hơn nếu đổi máy) hoặc tải lại `GET /tickets/{ticketId}` để kiểm tra trước khi sync lại.

#### (E) Làm mới Presigned GET URL Media — `POST /api/v1/official-exams/tickets/{ticketId}/media-urls`
- **Request:** rỗng (`{}`).
- **Response `200 OK`:**
```json
{
  "ticketId": "uuid",
  "serverUtcNow": "2026-12-02T06:00:00Z",
  "mediaPreCache": [
    {
      "questionId": "uuid",
      "questionItemId": null,
      "mediaKind": "STIMULUS_AUDIO",
      "objectKey": "exam-media/questions/.../track01.mp3",
      "downloadUrl": "https://...presigned-get...",
      "expiresAt": "2026-12-02T06:05:00Z"
    }
  ]
}
```

#### (F) Nộp câu trả lời từng lượt (`Oral`, `Sub-Item Oral`, và `TEXT_WRITING`)
- **Xin upload audio (`POST .../questions/{questionId}/audio-upload-authorizations`):**
```json
{
  "followUpIndex": 0,
  "questionItemId": "uuid-cua-cau-con-hoac-null",
  "expectedSha256Base64": "..."
}
```
- **Nộp câu trả lời (`PUT .../questions/{questionId}/answers`):**
  - **Nếu câu Oral / Sub-Item Oral (`gradingMode !== 'TEXT_RUBRIC'`):** giữ nguyên `audioObjectKey`, `audioHashSha256`, `transcriptWhisper`, `initialVoiceTranscript`, `timestampsWhisper`, `isManuallyEdited`, `timeSpentSeconds`, thêm `questionItemId: item.id` (nếu câu có `items.length > 0`).
  - **Nếu câu `TEXT_WRITING` (`gradingMode === 'TEXT_RUBRIC'`):**
    ```json
    {
      "followUpIndex": 0,
      "parentSubmissionId": null,
      "questionItemId": null,
      "audioObjectKey": null,
      "audioHashSha256": null,
      "initialVoiceTranscript": null,
      "transcriptWhisper": "",
      "timestampsWhisper": null,
      "writtenAnswerText": "Nội dung bài viết đầy đủ của thí sinh...",
      "draftVersion": 5,
      "timeSpentSeconds": 740,
      "isManuallyEdited": false
    }
    ```
  - **Response `200 OK`:** `audioObjectKey` và `audioHashSha256` sẽ là **`null`** ở nhánh `TEXT_WRITING` (xem **Bẫy #1** ở Mục 4!).

---

## 3. Bộ TypeScript Types Chuẩn Sẵn Dán Vào `src/types/mf04.types.ts`

```ts
export type QuestionArchetype =
  | 'ORAL_STANDARD'
  | 'STIMULUS_MULTI_ORAL'
  | 'ORAL_CLOZE_READ_ALOUD'
  | 'TEXT_WRITING'
  | 'ORAL_REPRODUCTION'
  | 'AI_ROLEPLAY'
  | 'AUDIO_PROMPT_ORAL'

export type SlotGradingMode =
  | 'TRANSCRIPT_RUBRIC'
  | 'AUDIO_NATIVE_RUBRIC'
  | 'TEXT_RUBRIC'
  | 'CROSS_BLOCK_CHECK'

export type TicketSectionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'
export type SectionCompletionReason = 'MANUAL_NEXT' | 'SECTION_TIMEOUT' | 'EXAM_SUBMITTED' | 'TICKET_LOCKED'

export type TicketSlotStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'
export type SlotCompletionReason = 'MANUAL_NEXT' | 'SLOT_TIMEOUT' | 'SECTION_TIMEOUT' | 'EXAM_SUBMITTED' | 'TICKET_LOCKED'

export interface KioskExamSectionDto {
  sectionId: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  hasStrictSlotTimers: boolean
  allowSlotCarryOver: boolean
  questionIds: string[]
  slotIds: string[]
}

export interface KioskSectionStateDto {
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
  unusedSecondsCarriedOut: number // Luôn 0 ở v4.1 (Section đồng hồ cứng)
  remainingSeconds: number
}

export interface KioskSlotStateDto {
  slotStateId: string
  sectionStateId: string
  slotId: string
  sectionId: string
  slotOrderInSection: number
  status: TicketSlotStatus
  allocatedSeconds: number | null // null = không đồng hồ cứng, chỉ đếm lượt nghe Audio
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SlotCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string | null
}

export interface KioskQuestionItemDto {
  id: string
  orderIndex: number
  promptText: string
  internalWeight: number
  promptTtsAudioKey: string | null
  promptTtsPresignedUrl: string | null
  promptTtsPresignedExpiresAt: string | null
}

export interface KioskWritingDraftStateDto {
  submissionId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  savedAt: string
}

export interface KioskMediaPreCacheItemDto {
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  downloadUrl: string
  expiresAt: string
}

// Bổ sung additive vào WorkstationExamQuestion hiện có:
export interface WorkstationExamQuestionV4Extension {
  structureSlotId?: string | null
  sectionId?: string | null
  sectionOrderIndex?: number
  slotOrderInSection?: number
  questionTypeName?: string | null
  maxPoints?: number
  inputMode?: 'VoiceOnly' | 'VoiceWithTranscriptEdit'
  transcriptBufferSeconds?: number | null
  hasFollowUp?: boolean
  maxFollowUpQuestions?: number
  archetypeCode?: QuestionArchetype
  gradingMode?: SlotGradingMode
  durationSeconds?: number | null
  prepSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  contextSourceSlotId?: string | null
  maxAudioPlays?: number | null
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  audioObjectKey?: string | null
  audioPresignedUrl?: string | null
  audioPresignedExpiresAt?: string | null
  authoringConfigJson?: string | null
  items?: KioskQuestionItemDto[]
  savedWritingDraft?: KioskWritingDraftStateDto | null
}

// Bổ sung additive vào StudentWorkstationTicket / ExamTicketResponse / OfficialExamTicketStateResponse / KioskHeartbeatResponse:
export interface KioskClockV4Extension {
  sessionSetId?: string | null
  examStartedAt?: string | null
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number
  activeSectionId?: string | null
  activeSectionDeadlineUtc?: string | null
  activeSectionRemainingSeconds?: number
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number
  sections?: KioskExamSectionDto[]
  sectionStates?: KioskSectionStateDto[]
  slotStates?: KioskSlotStateDto[]
  mediaPreCache?: KioskMediaPreCacheItemDto[]
  autoSubmittedOnTimeout?: boolean
}
```

---

## 4. Bản Đồ Tệp Cần Sửa & 7 Bẫy Kỹ Thuật Thực Tế Trong Code `oral-exam-desktop-kiosk` Hiện Tại

> Phần này được soi trực tiếp trên mã nguồn nhánh `develop` của `oral-exam-desktop-kiosk` để team tránh ngay 7 lỗi ngầm tốn thời gian debug nhất.

| # | Tệp trong `oral-exam-desktop-kiosk` | Vấn đề / Bẫy kỹ thuật hiện tại | Cách xử lý chuẩn cần làm |
| :---: | :--- | :--- | :--- |
| **1** | `src/services/api.ts` (dòng `550–551`) | `submitQuestionAnswer()` đang gọi `requiredString(record, 'audioObjectKey', ...)` và `requiredString(record, 'audioHashSha256', ...)`. Với `TEXT_WRITING`, server trả 2 trường này là **`null`** $\to$ **ném exception dù HTTP 200 OK!** | Đổi thành `nullableString(record, 'audioObjectKey')` và `nullableString(record, 'audioHashSha256')`; cập nhật `SubmitQuestionAnswerRequest` & `SubmitQuestionAnswerResponse` cho phép `string \| null`, bổ sung `questionItemId`, `writtenAnswerText`, `draftVersion`. Thêm 5 hàm API mới (`completeSection`, `completeSlot`, `consumeSlotAudioPlay`, `saveWritingDraft`, `refreshMediaUrls`) và normalize đầy đủ `sections`, `sectionStates`, `slotStates`, `mediaPreCache`, `items`, `savedWritingDraft`. |
| **2** | `src/services/offline-draft.ts` (dòng `32–34`) & `src/services/turn-sync.ts` (dòng `175, 308, 346`) | `buildTurnDraftKey(ticketId, questionId, followUpIndex)` chỉ ghép `${ticketId}:${questionId}:${followUpIndex}`. Ở dạng **`STIMULUS_MULTI_ORAL`** (VD 8 câu hỏi con cùng 1 `questionId`), **câu con sau sẽ GHI ĐÈ mất audio của câu con trước**! Ngoài ra `turn-sync.ts:308` xóa nháp nếu `audio.size === 0`. | 1. Nâng `buildTurnDraftKey(ticketId, questionId, followUpIndex, questionItemId)` thành `${ticketId}:${questionId}:${questionItemId ?? 'root'}:${followUpIndex}` (vẫn tương thích cũ khi `questionItemId == null`).<br>2. Truyền `questionItemId` xuyên suốt `TurnDraftMetadata`, `executeTurnUploadAndSubmit`, `createQuestionAudioUploadAuthorization`, `submitQuestionAnswer`, và điều kiện kiểm tra follow-up (`turn-sync.ts:346`).<br>3. Nâng `databaseVersion = 4` trong `offline-draft.ts`, thêm **2 object store mã hóa `AES-256-GCM` tách biệt**: `encrypted-writing-drafts` (key `${ticketId}:${questionId}:${questionItemId ?? 'root'}`) và `encrypted-media-cache` (key `${ticketId}:${objectKey}`), dọn sạch cả 2 store trong `clearTicketDrafts(ticketId)`. |
| **3** | `electron/main.ts` (dòng `149–293`) & `electron/preload.ts` (dòng `62–98`) | Renderer `fetch(presignedGetUrl)` trực tiếp lên R2 dễ đụng **CORS** hoặc buộc mở rộng CSP `connect-src`. Trong khi `electron/main.ts` đã có cầu nối `upload-audio-to-r2` cực kỳ an toàn (`isAllowedR2UploadHostname`, HTTPS:443, `redirect: 'error'`, `isTrustedSender`). | Tạo thêm IPC đối xứng **`download-media-from-r2`** trong `electron/main.ts` + expose `window.kioskApi.downloadMediaFromR2({ downloadUrl })` trong `electron/preload.ts`: kiểm tra y hệt `isTrustedSender`, `isAllowedR2UploadHostname`, HTTPS:443, `redirect: 'error'`, giới hạn `MAX_R2_DOWNLOAD_BYTES = 26 MiB`, dùng `net.fetch(..., { method: 'GET' })` trả `{ ok, status, contentType, data: ArrayBuffer }`. Renderer nhận `ArrayBuffer`, mã hóa ngay vào `encrypted-media-cache` (không bao giờ ghi file audio thô ra ổ đĩa!). |
| **4** | `electron/security.ts` (dòng `59`) | Dòng `59` đang xếp `Ctrl+S` chung nhóm `isDeveloperOrInspectShortcut` (`['p', 's', 'u']`) $\to$ **bắn sự kiện gian lận `DISALLOWED_PROCESS`**. Ở màn gõ bài luận `TEXT_WRITING`, sinh viên có phản xạ gõ `Ctrl+S` để lưu bài — bấm 4 lần sẽ bị **khóa oan vé thi**! | Tách riêng `Ctrl+S`: vẫn gọi `event.preventDefault()` để chặn hộp thoại Save Page của Electron, **KHÔNG gọi `emitSecurityEvent('DISALLOWED_PROCESS')`** cho `Ctrl+S` (vẫn giữ nguyên chặn + phạt nghiêm cho `F12`, `Ctrl+Shift+I/J/C`, `Ctrl+P`, `Ctrl+U`, `Alt+Tab`, `Win`). |
| **5** | `src/screens/ExamScreen.tsx` (dòng `73, 90, 93`) & `src/App.tsx` | Đang đọc `ticket.examInputMode` và `ticket.transcriptBufferSeconds` ở cấp vé; chưa phân biệt `ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `TEXT_WRITING`. | Đọc cấu hình theo **câu hỏi hiện tại**: `const effectiveInputMode = question.inputMode ?? ticket.examInputMode`, `const effectiveBuffer = question.transcriptBufferSeconds ?? ticket.transcriptBufferSeconds`, `const effectiveHasFollowUp = question.hasFollowUp ?? ticket.hasFollowUp`. Khi `question.gradingMode === 'TEXT_RUBRIC'`: tắt phím tắt `Space` ghi âm, ẩn nút micro, hiển thị trình soạn Writing + đếm từ + trạng thái *"Đã lưu cục bộ / Đã đồng bộ máy chủ"*. |
| **6** | `src/App.tsx` (dòng `70–102` & heartbeat) | Khi thí sinh làm bài `TEXT_WRITING` (gõ phím im lặng 10–15 phút), heartbeat gửi `audioLevelDb` thấp có thể làm hiện banner cảnh báo `MICROPHONE_LOW_SIGNAL` gây rối mắt dù câu hiện tại không dùng micro. | Khi câu/Slot đang mở có `gradingMode === 'TEXT_RUBRIC'`, **không gửi `audioLevelDb` lỗi thấp** (truyền `audioLevelDb: null`) và ẩn cảnh báo `MICROPHONE_LOW_SIGNAL` trong suốt thời gian làm câu Writing; bật lại ngay khi sang Slot Oral. |
| **7** | `src/services/api.ts` (dòng `51–80` — Phân loại lỗi `409`) | Hiện mới có `classifyByodConflict`, `isTicketLockedError`, `isTicketNotInProgressError`. Nếu không phân loại các mã `409` mới của `v3 + v4.1`, app có thể hiểu nhầm thành lỗi chung hoặc khóa nhầm màn hình. | Thêm helper phân loại rõ cho 6 mã `409` nghiệp vụ mới:<br>- `SECTION_LOCKED` $\to$ khóa thao tác Phần cũ, đồng bộ lại state & chuyển sang Phần hiện hành.<br>- `SLOT_LOCKED` $\to$ khóa thao tác Slot cũ, đồng bộ lại state & chuyển sang Slot kế tiếp.<br>- `AUDIO_PLAY_LIMIT_EXCEEDED` $\to$ khóa nút Play, hiển thị hết lượt nghe.<br>- `STALE_DRAFT_VERSION` $\to$ đọc `currentDraftVersion` / gọi `GET /tickets/{id}` đồng bộ lại bản nháp.<br>- `UNANSWERED_QUESTIONS_IN_SECTION` / `UNANSWERED_QUESTIONS_IN_SLOT` $\to$ mở modal xác nhận nộp sớm câu trống `= 0đ`. |

---

## 5. Ma Trận Xử Lý 10 Tình Huống Xấu & Bất Khả Kháng Trên Desktop Kiosk

| # | Sự cố thực tế phòng thi | Hành vi bắt buộc của Desktop Kiosk |
| :---: | :--- | :--- |
| **1** | **Rớt Wi-Fi lúc đang gõ `TEXT_WRITING`** | Nháp vẫn lưu mã hóa vào `encrypted-writing-drafts` mỗi `3s` không mất 1 chữ. Hiện badge vàng *"Đang lưu cục bộ — chờ kết nối lại"*. Có mạng lại tự sync `PUT .../writing-draft` với `draftVersion` kế tiếp. |
| **2** | **Sập nguồn / tắt máy giữa bài Writing hoặc Multi-Item Oral, mở máy dự phòng BYOD** | Khảo thí mở khóa thiết bị $\to$ SV đăng nhập trên máy mới $\to$ `POST /check-in` chạy Fast-Forward 2 tầng `Section → Slot` trên server, trả lại `slotStates[]` (giữ nguyên `audioPlayCount`), `savedWritingDraft` (nội dung đã sync gần nhất), và `mediaPreCache[]` mới để máy mới tải tiếp Audio còn lại. |
| **3** | **Presigned GET URL (TTL 5 phút) hết hạn lúc SV ngồi chờ ở Lobby quá 5 phút** | Nếu `downloadMediaFromR2` gặp HTTP `403` (hoặc `Date.parse(item.expiresAt) - serverNow < 30_000`), tự gọi `POST /tickets/{ticketId}/media-urls` 1 lần để lấy URL mới rồi tải lại vào IndexedDB. |
| **4** | **Rớt mạng khi SV đang làm bài có Audio ngữ liệu** | Vì file Audio đã được Pre-Cache trong `encrypted-media-cache` ở Lobby nên không cần tải lại từ R2. Khi SV bấm Play, cần gọi `consume-audio-play` khi có mạng; nếu mất mạng tức thời thì báo rõ *"Mất kết nối máy chủ để xác nhận lượt nghe — vui lòng thử lại sau vài giây"* (tuyệt đối không phát lậu miễn phí vượt `maxAudioPlays`). |
| **5** | **SV bấm đúp liên tục (double-click) nút Play Audio hoặc nút Chuyển Slot/Section** | Disable nút ngay từ lần click đầu bằng ref in-flight (`inFlightRef.current = true`), kèm `clientAttemptId` UUID cho `consume-audio-play`. Trên server cũng đã khóa nguyên tử DB nên không thể ăn gian lượt nghe hay đóng nhầm 2 Slot. |
| **6** | **SV chỉnh đồng hồ Windows lùi lại 30 phút để câu giờ** | App **chỉ** tính đếm ngược dựa trên `serverClockOffsetRef` (lệch giữa `serverUtcNow` và `Date.now()` cập nhật ở mọi response + Heartbeat) so với `deadlineUtc` từ server. Dù chỉnh client clock, server vẫn chặn cứng sau `deadlineUtc + 5s` bằng `409 SLOT_LOCKED` / `409 SECTION_LOCKED`. |
| **7** | **Đang gõ Writing hoặc đang ghi âm thì chạm `00:00` của Slot / Section** | Tại `00:00`, dừng ngay `MediaRecorder` / khóa `textarea`, lập tức flush bài viết (`PUT .../answers`) hoặc âm thanh trong cửa sổ ân hạn `+5 giây`, sau đó gọi `completeSlot` (`SLOT_TIMEOUT`) hoặc `completeSection` (`SECTION_TIMEOUT`). Nếu trượt quá `5s` bị trả `409 SLOT_LOCKED`/`SECTION_LOCKED`, không treo UI — tự đồng bộ `GET /tickets/{id}` và chuyển ngay sang Slot/Section kế tiếp. |
| **8** | **File âm thanh lớn hoặc upload R2 chậm ở câu con `STIMULUS_MULTI_ORAL`** | Giữ nguyên quy trình `executeTurnUploadAndSubmit` + `412 Precondition Failed` idempotent đã có trong `turn-sync.ts`, chỉ gắn thêm `questionItemId` vào `draftKey` và payload. SV trả lời xong câu con #1 có thể chuyển sang câu con #2 ngay khi bản nháp mã hóa câu #1 đã chốt an toàn. |
| **9** | **SV bấm nhầm `Ctrl+S` khi gõ bài luận `TEXT_WRITING`** | `electron/security.ts` chặn hộp thoại lưu file của trình duyệt mà **không cộng điểm vi phạm `blur/DISALLOWED_PROCESS`**, đồng thời có thể kích hoạt lưu nháp local tức thì kèm toast nhẹ *"Bài làm đã được tự động lưu"*. |
| **10** | **Kỳ thi cũ (`v3` / `ORAL_STANDARD`, không có `sections`/`slotStates`/`items`)** | Toàn bộ trường mới đều optional (`?.`, mặc định `[]` / `'ORAL_STANDARD'` / `'TRANSCRIPT_RUBRIC'`). Khi `sections` rỗng hoặc chỉ có 1 Section với `hasStrictSlotTimers = false`, giữ nguyên giao diện thi vấn đáp gọn gàng quen thuộc. |

---

## 6. Checklist Kiểm Chứng Bắt Buộc Trước Khi Báo Hoàn Thành (`Exit Code = 0`)

Team Desktop chạy đủ các lệnh kiểm thử tự động trong `oral-exam-desktop-kiosk`:
```powershell
npm run typecheck
npm test
npm run build
```

Và bổ sung **ít nhất 10 ca test đơn vị / tích hợp (`vitest`)** khóa cứng các điểm mới:
1. `api.test.ts`: `submitQuestionAnswer` parse thành công `200 OK` khi `audioObjectKey = null` và `audioHashSha256 = null` (`TEXT_WRITING`).
2. `api.test.ts`: phân loại đúng 6 mã `409` mới (`SECTION_LOCKED`, `SLOT_LOCKED`, `AUDIO_PLAY_LIMIT_EXCEEDED`, `STALE_DRAFT_VERSION`, `UNANSWERED_QUESTIONS_IN_SECTION`, `UNANSWERED_QUESTIONS_IN_SLOT`) không nhầm với `TICKET_LOCKED` / `BYOD_CONFLICT`.
3. `offline-draft.test.ts`: 2 câu con khác `questionItemId` trong cùng 1 `questionId` tạo 2 `draftKey` độc lập, lưu/đọc không ghi đè nhau.
4. `offline-draft.test.ts`: lưu/đọc/xóa `encrypted-writing-drafts` và `encrypted-media-cache` mã hóa `AES-GCM` thành công và được dọn sạch bởi `clearTicketDrafts`.
5. `turn-sync.test.ts`: flush queue nhiều câu con gửi đúng `questionItemId` lên cả `createQuestionAudioUploadAuthorization` lẫn `submitQuestionAnswer`.
6. `security.test.ts`: `Ctrl+S` bị `preventDefault()` nhưng **không** phát `DISALLOWED_PROCESS`; `F12` và `Ctrl+Shift+I` vẫn chặn và phát `DISALLOWED_PROCESS`.
7. `main-r2-download.test.ts`: `download-media-from-r2` từ chối URL không phải `*.r2.cloudflarestorage.com`, từ chối HTTP thường ở bản packaged, từ chối sender không tin cậy, giới hạn `26 MiB`.
8. `ExamScreen.test.tsx`: hiển thị đúng bố cục `STIMULUS_MULTI_ORAL` (ngữ liệu + Notepad + chọn câu con + nút phát Audio đếm lượt) và ẩn ngữ liệu khi `keepStimulusVisible = false`.
9. `ExamScreen.test.tsx`: hiển thị đúng `TEXT_WRITING` (ẩn ghi âm, đếm từ, auto-save 3s local + 45–60s DB khi thay đổi, dừng gọi khi nội dung không đổi).
10. `clock-2-tier.test.ts`: đồng hồ `Section` cứng (`carry-over = 0` giữa các Section) + đồng hồ `Slot` có carry-over nội bộ bị chặn trần tại `section.deadlineUtc` + xử lý `SLOT_TIMEOUT` tự chuyển Slot kế tiếp.

### Kịch bản Smoke Test E2E với Backend thật (`http://127.0.0.1:5000/api/v1`)
1. **Ca SE chuẩn (`ORAL_STANDARD`, 2 Section):** Đổi Section 1 sớm $\to$ xác nhận Section 2 **không** cộng thêm giây dư từ Section 1; ghi âm + upload R2 + nộp bài thành công, không hiện điểm.
2. **Ca Đa Ngành (`PEN401` mẫu):**
   - Lobby tải & mã hóa xong Audio ngữ liệu (`mediaPreCache`).
   - Slot `STIMULUS_MULTI_ORAL`: nghe Audio đúng giới hạn `maxAudioPlays`, bấm thêm bị `409 AUDIO_PLAY_LIMIT_EXCEEDED`; mở Notepad; trả lời lần lượt các câu con `items[]` có `questionItemId`.
   - Slot `TEXT_WRITING`: gõ bài luận, thử bấm `Ctrl+S` không bị phạt; kiểm tra auto-save gọi `PUT .../writing-draft`; ngắt mạng gõ tiếp rồi bật mạng lại xác nhận sync đủ; nộp câu với `audioObjectKey = null`.
   - Kiểm tra đổi máy BYOD sau khi Khảo thí mở khóa thiết bị: máy mới nhận lại đúng `audioPlayCount`, đúng `savedWritingDraft` và đúng Slot/Section hiện tại.
