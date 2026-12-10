# Hợp Đồng Tích Hợp Backend ↔ Team Desktop Kiosk (`Contract v2.2` — Bổ Sung Trên Nền `MF-04 v4.1`)

> **Dự án:** Oral Examination System — **FA26SE166**
> **Bên phát hành:** Team Backend (`05_Source_Code/backend`)
> **Bên tiếp nhận:** Team Desktop Kiosk (`oral-exam-desktop-kiosk` — Windows 10/11 x64 BYOD, Electron 45 + React 19 + `Oes.WindowsAgent`)
> **Phiên bản:** `v2.2` (`2026-12-07`) — **100% Additive / 0% Breaking Change** trên nền `MF-04 v4.1` (`Contract v2.1`).
> **Tương thích ngược:** Toàn bộ route `v3` & `v4.1` (Auth Kiosk, Heartbeat, Đồng hồ 2 tầng, Pre-Cache Audio `AES-256-GCM`, Writing Auto-Save, Emergency Exit Challenge, mã `426 KIOSK_UPGRADE_REQUIRED`) giữ nguyên không thay đổi.

---

## 1. Tóm Tắt Phạm Vi Team Desktop Kiosk Cần Làm

| # | Hạng mục | Mức độ yêu cầu | Tóm tắt công việc phía Desktop Kiosk |
| :-: | :--- | :---: | :--- |
| **1** | **Chụp & lưu ảnh thí sinh trước khi vào thi (`Check-in Photo`)** | **Bắt buộc** | Thêm bước chụp ảnh webcam tại `PreCheckScreen.tsx`, nén JPEG `<= 1 MB`, gọi `POST .../check-in-photo`, tắt camera ngay sau khi chụp, xử lý fallback thiếu camera |
| **2** | **Audio ngữ liệu môn ENT (`ENT001..ENT503`)** | **Smoke test** | **Không cần sửa code mới** (đã hỗ trợ qua `media-cache.ts` + `consumeSlotAudioPlay` ở PR #3) — chỉ test lại với đề mẫu ENT có `maxAudioPlays` |
| **3** | **Hiển thị câu hỏi có cú pháp TTS nhấn nhá (`**từ**` & `||`)** | **Khuyến nghị** | Render `**từ khóa**` thành `<strong>` (không dùng `dangerouslySetInnerHTML`) và ẩn ký tự `||` trên `ExamScreen.tsx`; thêm 2 field optional nếu gọi `/speech/tts` |

### Quy ước chung
* **JSON:** `camelCase`; thời gian ISO-8601 UTC (`...Z`).
* **Lỗi:** Chuẩn **RFC 7807 `ProblemDetails`** (`errorCode` cho máy, `detail` tiếng Việt hiển thị cho thí sinh).
* **Headers Kiosk:**
  * `Authorization: Bearer <accessToken>`
  * `X-Device-Id: <deviceId>` (regex `^[A-Za-z0-9._:-]{16,128}$`)
  * `X-Kiosk-Version: <version>` (regex `^[A-Za-z0-9._+-]{2,64}$`)
  * `X-Kiosk-Session-Token: <sessionToken>` *(bắt buộc sau khi `check-in`; **không bắt buộc** khi chụp ảnh tại `PreCheckScreen` trước lúc gọi `check-in`)*.

---

## 2. Đặc Tả Chi Tiết: Chụp & Lưu Ảnh Thí Sinh Trước Khi Vào Thi

### 2.1. Luồng thao tác chuẩn (Pre-Check $\to$ Check-in $\to$ Lobby $\to$ Exam)
1. Sau khi đăng nhập và lấy vé (`GET /api/v1/official-exams/tickets/current`), Kiosk đọc 3 trường mới trên vé: `hasCheckInPhoto`, `checkInPhotoCapturedAtUtc`, `requireCheckInPhoto`.
2. Tại màn **`PreCheckScreen.tsx`** (cạnh bước kiểm tra micro $\ge 60$dB & quét môi trường `Oes.WindowsAgent`), thêm bước **Chụp ảnh xác thực khuôn mặt**:
   * Nếu máy **có camera**: bật preview `640×480` $\to$ thí sinh bấm **Chụp ảnh** (hỗ trợ **Chụp lại**) $\to$ nén sang JPEG (quality `0.80–0.85`, dung lượng thực tế ~120–350 KB, bắt buộc `<= 1 MB`) $\to$ upload lên `POST /api/v1/official-exams/tickets/{ticketId}/check-in-photo`.
   * Ngay sau khi upload thành công hoặc khi rời màn `PreCheckScreen`: **bắt buộc tắt toàn bộ track camera** (`stream.getTracks().forEach(t => t.stop())`) để tắt đèn webcam và không chiếm tài nguyên trong lúc thi.
   * Nếu `hasCheckInPhoto === true` (thí sinh mở lại app trên cùng máy): hiển thị trạng thái đã có ảnh (có thể gọi `GET .../check-in-photo-url` để hiện thumbnail) và cho phép dùng lại hoặc bấm "Chụp lại".
3. **Xử lý máy không có / lỗi camera (`NotFoundError`, `NotReadableError`, `NotAllowedError`):**
   * Nếu `requireCheckInPhoto === true`: **khóa nút vào thi**, báo rõ thí sinh cần máy có webcam hoặc liên hệ Giám thị.
   * Nếu `requireCheckInPhoto === false` *(mặc định)*: hiện cảnh báo rõ và nút **"Tiếp tục không có camera (Báo Giám thị đối chiếu thẻ SV trực tiếp)"**. Khi thí sinh bấm, Kiosk gọi `POST /api/v1/official-exams/anti-cheat/log` ghi sự kiện `CAMERA_UNAVAILABLE_AT_CHECKIN` (`severity: "low"`) rồi mở bước `check-in`.
4. Sau khi xong Micro + Môi trường + Ảnh (hoặc ghi nhận thiếu camera hợp lệ), Kiosk mới gọi `POST /api/v1/official-exams/tickets/{ticketId}/check-in` như hiện tại.

---

### 2.2. Trường Bổ Sung (Additive) Trên DTO Vé Thi Sẵn Có

Áp dụng cho response của `GET /api/v1/official-exams/tickets/current` (và các alias), `POST /api/v1/official-exams/tickets/{ticketId}/check-in`, `GET /api/v1/official-exams/tickets/{ticketId}`:

```ts
export interface TicketCheckInPhotoFields {
  hasCheckInPhoto: boolean                 // mặc định: false
  checkInPhotoCapturedAtUtc: string | null // ISO-8601 UTC hoặc null
  requireCheckInPhoto: boolean             // mặc định: false
}
```

---

### 2.3. Endpoint 1 — Upload Ảnh Check-in (MỚI)

* **Endpoint:** `POST /api/v1/official-exams/tickets/{ticketId}/check-in-photo`
* **Auth:** JWT role `student` (đúng chủ sở hữu `ticketId`) + `X-Device-Id` + `X-Kiosk-Version` *(+ `X-Kiosk-Session-Token` nếu gọi sau khi đã check-in)*
* **Content-Type:** `multipart/form-data`
* **Form Field:** `photo` *(bắt buộc, binary file)*
* **Ràng buộc file:**
  * Chỉ chấp nhận **`image/jpeg`** hoặc **`image/webp`** (Backend kiểm tra Magic Bytes thực tế).
  * Dung lượng tối đa: **`1 MB` (`1,048,576` bytes)**.
  * Chỉ được upload khi vé ở trạng thái **`SCHEDULED`** hoặc **`IN_PROGRESS`** (trước lúc nộp bài).

#### Response `200 OK`
```json
{
  "ticketId": "550e8400-e29b-41d4-a716-446655440000",
  "hasCheckInPhoto": true,
  "capturedAtUtc": "2026-12-07T07:15:30Z",
  "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "previewUrl": "https://...r2.cloudflarestorage.com/...presigned-get...",
  "previewExpiresAtUtc": "2026-12-07T07:20:30Z",
  "contentType": "image/jpeg",
  "sizeBytes": 184320
}
```

#### Mã lỗi RFC 7807 (`ProblemDetails`)
| HTTP | `errorCode` | Xử lý phía Desktop Kiosk |
| :---: | :--- | :--- |
| `400` | `CHECK_IN_PHOTO_REQUIRED` | Báo thí sinh chụp lại ảnh |
| `401` | — | Tự động refresh token qua luồng sẵn có |
| `403` | `TICKET_ACCESS_DENIED` | Vé không thuộc tài khoản đang đăng nhập |
| `404` | `TICKET_NOT_FOUND` | Không tìm thấy vé |
| `409` | `TICKET_CHECK_IN_PHOTO_LOCKED` | Vé đã nộp/chấm/khóa (`SUBMITTED`..`LOCKED`) $\to$ đồng bộ lại trạng thái vé |
| `409` | `DEVICE_MISMATCH` / `ACTIVE_SESSION_CONFLICT` / `DEVICE_IN_USE_OTHER_TICKET` | Xử lý qua `classifyByodConflict()` $\to$ màn `BlockedScreen` |
| `413` | `PAYLOAD_TOO_LARGE` | Nén lại ảnh với JPEG quality thấp hơn (`0.7`) rồi upload lại |
| `415` | `UNSUPPORTED_IMAGE_MEDIA_TYPE` | Đảm bảo xuất từ canvas đúng `image/jpeg` hoặc `image/webp` |
| `426` | `KIOSK_UPGRADE_REQUIRED` | Hiện màn yêu cầu cập nhật phiên bản Desktop Kiosk |

---

### 2.4. Endpoint 2 — Lấy Presigned URL Xem Lại Ảnh (MỚI)

* **Endpoint:** `GET /api/v1/official-exams/tickets/{ticketId}/check-in-photo-url`
* **Auth:** JWT role `student` (chỉ vé của chính mình)
* **Response `200 OK`:**
  ```json
  {
    "ticketId": "550e8400-e29b-41d4-a716-446655440000",
    "previewUrl": "https://...r2.cloudflarestorage.com/...presigned-get...",
    "expiresAtUtc": "2026-12-07T07:20:30Z",
    "capturedAtUtc": "2026-12-07T07:15:30Z",
    "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  }
  ```
* **Lỗi:** `404 CHECK_IN_PHOTO_NOT_FOUND` nếu vé chưa có ảnh.
* **Lưu ý bảo mật:** Không cache lâu dài `previewUrl` (link hết hạn sau 5 phút) và không lưu ảnh chụp thô xuống ổ đĩa local của thí sinh.

---

### 2.5. Ghi Log Khi Thiếu Camera (Dùng Lại Endpoint Sẵn Có)

Gọi **`POST /api/v1/official-exams/anti-cheat/log`** (đã có `api.logAntiCheat()`):
```json
{
  "ticketId": "550e8400-e29b-41d4-a716-446655440000",
  "eventType": "CAMERA_UNAVAILABLE_AT_CHECKIN",
  "severity": "low",
  "details": "NotFoundError: Không phát hiện webcam trên thiết bị lúc PreCheck."
}
```
> Sự kiện này chỉ ghi cảnh báo mức `low` cho Giám thị/Khảo thí đối chiếu trực tiếp, **không tính vào lỗi chuyển cửa sổ (`blur > 3`) và không khóa vé**.

---

### 2.6. Ghi Chú Bảo Mật Electron (`electron/main.ts`)
* `isAllowedKioskMediaPermission()` hiện tại **đã cho phép `audio` và `video`** từ origin tin cậy của Kiosk.
* `PACKAGED_CSP` hiện tại **đã cho phép `img-src 'self' data: blob: https://oralexam.io.vn https://*.r2.cloudflarestorage.com`**.
* **Yêu cầu:** Giữ nguyên cấu hình sandbox (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`), không mở thêm IPC thừa.

---

## 3. Hạng Mục Audio Môn ENT & Cú Pháp TTS Nhấn Nhá

### 3.1. Audio ngữ liệu ENT (Không đổi API)
* Toàn bộ file nghe của các môn `ENT001..ENT503` đi qua `mediaPreCache[]` (`mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'`), `consume-audio-play` và `media-urls` như bản `v4.1` hiện hành.
* Team Desktop chỉ cần chạy 1 lượt smoke test trên đề mẫu ENT bật `maxAudioPlays = 2` (nghe lượt 1 $\to$ lượt 2 $\to$ khóa nút ở lượt 3).

### 3.2. Hiển thị đề bài có cú pháp nhấn giọng TTS (`ExamScreen.tsx`)
Đề thi có thể chứa cú pháp nhấn giọng cho TTS: `**từ khóa**` (nhấn trọng âm) và `||` (ngắt nghỉ ngắn).
* **Yêu cầu hiển thị:** Render `**từ khóa**` thành `<strong>từ khóa</strong>` bằng React elements thuần (tuyệt đối **không dùng `dangerouslySetInnerHTML`**), đồng thời ẩn ký hiệu `||` (thay bằng khoảng trắng đơn) khi hiển thị câu hỏi cho thí sinh.
* Nếu Kiosk gọi trực tiếp `POST /api/v1/speech/tts`, có thể truyền thêm 2 trường optional:
  ```ts
  preferExpressive?: boolean  // true = ưu tiên Gemini 3.8 TTS nhấn nhá
  stylePrompt?: string | null // max 200 ký tự (optional)
  ```

---

## 4. Checklist Nghiệm Thu Phía Team Desktop Kiosk

- [ ] `src/types/official-exam.types.ts`: thêm `hasCheckInPhoto`, `checkInPhotoCapturedAtUtc`, `requireCheckInPhoto` + response types `TicketCheckInPhotoResponse`, `CheckInPhotoUrlResponse`.
- [ ] `src/services/api.ts`: thêm `uploadCheckInPhoto(ticketId, blob)` và `getCheckInPhotoUrl(ticketId)` với chuẩn headers + RFC 7807.
- [ ] `src/screens/PreCheckScreen.tsx` & `src/hooks/useKioskRuntime.ts`: chụp ảnh webcam, nén JPEG `<= 1 MB`, tắt đèn webcam ngay sau khi chụp/unmount, fallback `CAMERA_UNAVAILABLE_AT_CHECKIN` khi `requireCheckInPhoto === false`, khóa cứng khi `requireCheckInPhoto === true`.
- [ ] `src/screens/ExamScreen.tsx`: format `**từ khóa**` thành `<strong>` an toàn & ẩn `||`.
- [ ] `npm run lint`, `npm test`, `npm run build` đạt Exit Code `0` và smoke test end-to-end với Backend local (`:5000`) xác nhận Giám thị & Khảo thí xem được ảnh check-in trên Web SPA.
