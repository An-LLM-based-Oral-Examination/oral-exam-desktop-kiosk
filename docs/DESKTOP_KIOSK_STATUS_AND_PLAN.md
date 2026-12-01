# Báo Cáo Hiện Trạng & Kế Hoạch Hoàn Thiện Desktop Kiosk (MF-04)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM (FA26SE166 — SEP490)  
> **Phân hệ:** `oral-exam-desktop-kiosk` (Electron 45 + React 19 + Vite 8 + TypeScript + `.NET 8 Oes.WindowsAgent`)  
> **Ngày lập báo cáo:** 01/12/2026  
> **Nhánh tích hợp chuẩn:** `develop` (đã tích hợp gói gia cố bảo mật/anti-cheat mới nhất; các thành viên tạo nhánh `feat/...` hoặc `fix/...` từ nhánh mới nhất của repo)  
> **Mức độ hoàn thiện ước tính:** **~80–85% phần lõi nghiệp vụ** — đã chạy được luồng thi thật end-to-end với Backend, cần hoàn thiện UX phòng thi thực tế, siết bảo mật OS, đóng gói/test máy sạch Windows và chạy E2E thật để đạt chuẩn Go-Live 24–120 SV.

---

## 1. Kiến Trúc & Luồng Hoạt Động Hiện Tại

Desktop Kiosk được tách thành repo độc lập, tổ chức theo **kiến trúc 3 tầng** kết nối chung Backend `.NET 8` (`https://oralexam.io.vn/api/v1` ở bản production, `http://127.0.0.1:5000/api/v1` ở local):

```mermaid
flowchart LR
  SignIn["Đăng nhập SV (/auth/kiosk/*)"] --> Ticket["Lấy vé thi hiện tại"]
  Ticket --> PreCheck["PreCheck: Test mic 30s >= 60 dB + Quét Windows Agent"]
  PreCheck --> CheckIn["Điểm danh BYOD (khóa 1 máy + 1 phiên)"]
  CheckIn --> Lobby["Phòng chờ (auto-poll 5s chờ mở ca/phát đề)"]
  Lobby --> Exam["Làm bài từng câu + AI Follow-up + Đếm ngược server"]
  Exam --> Journal["Lưu nháp mã hóa AES-256-GCM (IndexedDB)"]
  Journal --> R2["Upload R2 qua Electron Main IPC + SHA-256"]
  R2 --> Submit["Nộp bài Persist-First -> SUBMITTED"]
  Submit --> Done["SubmittedScreen (0% lộ điểm, mở khóa nút thoát)"]
```

| Tầng | Thư mục / Tệp chính | Trách nhiệm |
| :--- | :--- | :--- |
| **Renderer (React 19)** | `src/App.tsx`, `src/screens/*`, `src/hooks/*`, `src/services/*`, `src/utils/*`, `src/styles/app.css` | UI 7 màn hình thí sinh, gọi REST API (giữ token trong RAM), ghi âm `.webm`, nhật ký offline mã hóa AES-GCM, đồng bộ lượt trả lời |
| **Electron Shell & Preload** | `electron/main.ts`, `electron/preload.ts`, `electron/config.ts`, `electron/device.ts`, `electron/security.ts`, `electron/windows-agent.ts` | Cửa sổ Kiosk sandboxed, khóa phím tắt, cầu nối `window.kioskApi`, quản lý `X-Device-Id`, upload R2 bằng `net.fetch` (không dính CORS trình duyệt) |
| **Native Windows Sidecar** | `native/Oes.WindowsAgent/` (`Program.cs`, `EnvironmentProbeService.cs`) | Tiến trình `.NET 8` chạy nền (`--watch 15000 --parent-pid`) không cần quyền Admin: lấy `MachineGuid`, đếm màn hình, dò VM, điều khiển từ xa và tiến trình cấm |
| **CI/CD & Kiểm thử** | `scripts/verify-kiosk.mjs`, `scripts/build-windows-agent.ps1`, `tests/*.test.mjs`, `.github/workflows/{ci,release}.yml` | TypeCheck, build Electron/Renderer/Native, chạy 60 unit/contract tests và đóng gói Windows NSIS `.exe` + `SHA256SUMS.txt` |

---

## 2. Báo Cáo Chi Tiết Những Gì ĐÃ LÀM XONG

### 2.1. Xác thực, Phiên & Định danh BYOD
- [x] Đăng nhập sinh viên qua `/auth/kiosk/password-login`, chặn role khác ngoài `student`.
- [x] Bắt buộc đổi mật khẩu lần đầu (`mustChangePassword = true`) qua `/auth/kiosk/change-password`, có nút hủy quay về đăng nhập.
- [x] **Zero Web Storage cho JWT:** Access token, Refresh token và `X-Kiosk-Session-Token` chỉ nằm trong bộ nhớ `ApiClient`; tự động xoay vòng refresh token theo cơ chế single-flight (chống đua 401 song song) và thu hồi phiên sạch khi dính `401`/`403`/`409`.
- [x] Khóa cứng API production (`https://oralexam.io.vn/api/v1`) khi app ở chế độ packaged (`app.isPackaged === true`).
- [x] Định danh thiết bị bền vững `X-Device-Id` (`electron/device.ts`) mã hóa bằng Electron `safeStorage` kết hợp `MachineGuid` từ `Oes.WindowsAgent`, không bị lệch sau cold-start hoặc restart app.
- [x] Phân loại và xử lý đủ 3 lỗi xung đột BYOD `HTTP 409`: `DEVICE_MISMATCH`, `DEVICE_IN_USE_OTHER_TICKET`, `ACTIVE_SESSION_CONFLICT`.

### 2.2. Luồng Kiểm Tra Thiết Bị, Phòng Chờ & Làm Bài MF-04
- [x] **PreCheckScreen:** Kiểm tra micro 30 giây (`≥ 60 dB`), hiển thị trạng thái kết nối máy chủ, chế độ Kiosk, số màn hình và kết quả quét `Oes.WindowsAgent`; đã tách state `testingMic` + `micTestRunIdRef` cùng nút **`Quay về đăng nhập`** giúp thoát an toàn giữa lúc đo mà không treo nút đăng nhập và không rò rỉ `MediaStream`/`AudioContext`.
- [x] **WaitingTicketScreen & LobbyScreen:** Chờ cấp vé khi chưa có vé (`404`); điểm danh check-in; tự polling mỗi 5 giây khi ca chưa mở hoặc chưa phát đề; hiển thị đúng tên phòng (chống lỗi `Phòng Phòng 101`); dừng polling và hiện cảnh báo + nút thoát khi ca chuyển `completed`/`cancelled`, khóa ngay nếu vé `LOCKED` hoặc chuyển màn nộp nếu `SUBMITTED`.
- [x] **ExamScreen:**
  - Đồng hồ đếm ngược theo giờ máy chủ (`serverNowUtc`), tự động nộp bài (`submitExam(true)`) khi hết giờ ca thi.
  - Ghi âm từng câu `.webm` (nút bấm hoặc phím `Space`), hỗ trợ hiển thị ảnh minh họa câu hỏi (`draggable={false}`, chặn `javascript:`/`vbscript:`).
  - Hỗ trợ đủ 2 chế độ: `VoiceOnly` (bỏ qua STT client, cấm gõ) và `VoiceWithTranscriptEdit` (buffer hiệu đính 10–300 giây, tính tỷ lệ sửa Levenshtein khớp 100% Backend `≤ 35%`, tự hoàn nguyên bản hợp lệ gần nhất khi hết buffer).
  - Hỗ trợ câu hỏi đào sâu AI (`requestNextFollowUp`) và khôi phục câu hỏi phụ dang dở sau khi khởi động lại/crash.
- [x] **Persist-First, Offline AES-GCM & Upload R2:**
  - Lưu bản nháp âm thanh + metadata mã hóa `AES-256-GCM` vào IndexedDB **trước** khi gọi STT/upload (`RECORDED` → `UPLOAD_AUTHORIZED` → `AUDIO_UPLOADED` → `ANSWER_SUBMITTED`).
  - Upload trực tiếp lên Cloudflare R2 qua Electron Main IPC `upload-audio-to-r2` (`net.fetch`, whitelist chặt `*.r2.cloudflarestorage.com` ở bản đóng gói, giới hạn 26 MiB, `redirect: 'error'`, gửi SHA-256 hex + Base64, xử lý idempotent HTTP `412`).
  - **SubmittedScreen:** 0% lộ điểm, không cho phúc khảo tại Kiosk, chỉ gọi `authorizeExitAfterSubmit()` mở nút đóng app sau khi Backend xác nhận `SUBMITTED`.

### 2.3. Chống Gian Lận & Đồng Bộ Với Backend (Đã hoàn thiện & Red-Team PASS)
- [x] **Lockdown cửa sổ:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `fullscreen`, `kiosk`, `alwaysOnTop`, `closable: false` (khi `KIOSK_MODE=1`), chặn mở cửa sổ mới/điều hướng ngoài origin tin cậy/webview, khóa single-instance.
- [x] **Chặn thao tác gian lận:** Chặn chuột phải, bôi đen nội dung đề (`user-select: none`), kéo ảnh, `copy`/`cut`/`paste`, và phân loại chuẩn tổ hợp phím trên cả Windows & macOS (`F12`, `Ctrl/Cmd+Shift+I/J/C`, `Cmd+Option+I/J/C`, `Ctrl/Cmd+P/S/U` → `DISALLOWED_PROCESS`; `Alt+Tab`/`Ctrl+Tab`/`F5`/`F11`/`Cmd+Q` → `TAB_SWITCH`; không chặn nhầm `Cmd+A/Z` khi sửa transcript trên macOS).
- [x] **Đếm mất tiêu điểm (`WINDOW_BLUR`) chuẩn xác:** Tách riêng banner cảnh báo vàng (`banner-warning`), tách hoàn toàn đếm blur (`1/3`, `2/3`, `3/3`) khỏi các cảnh báo hành vi khác (không còn lẫn số lượng), dừng ghi âm & khóa cục bộ ngay lập tức khi chạm lần thứ 4 (trước khi chờ mạng trả về) và giữ nguyên trạng thái `SERVER_LOCKED`.
- [x] **Chống bypass anti-cheat khi ngắt mạng:** Hàng đợi `pending-anti-cheat-logs` trong IndexedDB lưu kèm `clientEventId` (idempotent). Khi bấm `Kiểm tra lại trạng thái vé` trên `BlockedScreen`, app bắt buộc xả toàn bộ log offline lên server trước và chỉ xóa hàng đợi khi xác nhận Khảo thí thực sự đã mở khóa thiết bị (`deviceUnlockCount` tăng hoặc `deviceUnlockCount > 0 && !deviceId`).
- [x] **Heartbeat 20 giây (`useKioskHeartbeat`):** Đồng bộ giờ server, báo độ lớn micro, số màn hình, trạng thái fullscreen và xử lý lệnh khóa/kết thúc ca từ server.
- [x] **Native Windows Agent (`Oes.WindowsAgent`):** Chạy nền theo vòng đời Electron (`--watch 15000 --parent-pid`, tự thoát sạch khi Electron tắt), phát hiện đa màn hình (`SM_CMONITORS`), Remote Desktop (`SM_REMOTESESSION`), máy ảo (process + SMBIOS Registry), phần mềm điều khiển từ xa (TeamViewer, AnyDesk, UltraViewer, RustDesk, Parsec...) và 19 tiến trình cấm; tự báo lại nếu SV tắt rồi bật lại ứng dụng cấm giữa giờ thi.
- [x] **Đồng bộ phía Backend (`oral-exam-system`):** Backend cập nhật mốc tính `WINDOW_BLUR` theo `LastDeviceUnlockedAt` (căn chuẩn độ phân giải `1µs` PostgreSQL) giúp SV sau khi được Khảo thí mở khóa vé có thể vào thi tiếp bình thường với hạn mức blur mới, đồng thời giữ nguyên 100% log lịch sử kiểm toán.

### 2.4. Trạng Thái Kiểm Chứng Tự Động Hiện Tại
| Hạng mục kiểm chứng | Kết quả gần nhất | Ghi chú |
| :--- | :--- | :--- |
| TypeScript (`tsc` app + node) | **PASS (0 lỗi)** | Kiểm tra trên `tsconfig.app.json` & `tsconfig.node.json` |
| Build Electron + Renderer (`vite`) | **PASS** | Xuất `dist-electron/{main,preload}.cjs` & `dist/` |
| Build Native `Oes.WindowsAgent` (.NET 8 Release) | **PASS (0 warning, 0 error)** | Đã test `--probe` và stress test `--watch --parent-pid` |
| Unit & Contract Tests (`npm run verify`) | **PASS (`60/60`, 0 fail, 0 skip)** | Đã gồm test runtime anti-cheat, macOS shortcuts, hủy mic, chống bypass offline |
| Red-Team Security Audit | **PASS (Vòng 3 — 0 🔴, 0 🟡)** | Đã thẩm định đối kháng chéo BE + Web + Desktop |
| E2E thật (Electron + BE + PostgreSQL + R2) | **CHƯA CÓ** | Toàn bộ 60 test hiện tại là mock DOM/API |
| Cài thử `.exe` NSIS trên máy Windows sạch | **CHƯA CHẠY** | Mới có script & workflow CI, chưa nghiệm thu thực địa |

---

## 3. Những Phần CÒN THIẾU / CẦN LÀM Để Hoàn Chỉnh Go-Live

### Nhóm A — Trải Nghiệm Phòng Thi & Độ Tin Cậy Ghi Âm (`P0 — Bắt buộc`)
1. **Chọn thiết bị Microphone (`enumerateDevices`) trên `PreCheckScreen`:** Hiện `App.tsx` gọi `getUserMedia({ audio: true })` lấy mic mặc định của Windows. Khi SV cắm tai nghe USB/Bluetooth hoặc máy có mic ảo, không chọn được đúng mic sẽ rớt test hoặc thu tiếng rè. Cần dropdown chọn mic, hiển thị tên thiết bị đang dùng, lưu `selectedAudioDeviceId` cho toàn bộ phiên thi và nhắc chọn lại khi ngắt kết nối.
2. **Hiệu chỉnh ngưỡng test mic 30s (`≥ 60 dB`) trên laptop thật:** Công thức hiện tại đòi hỏi `averageDecibel >= 60 && passingRatio >= 0.6` suốt 30 giây liên tục — khi SV ngắt nhịp thở dễ bị rớt oan. Cần test thực tế trên 3–5 mẫu laptop (Windows 10/11, laptop văn phòng, laptop gaming, tai nghe Bluetooth) để tinh chỉnh công thức đo cho thực tế mà vẫn đảm bảo quy chuẩn ≥ 60 dB trong 30 giây.
3. **Chặn nộp đoạn thu âm im lặng / quá ngắn / nhại lại đề:** Bổ sung kiểm tra thời lượng thu âm tối thiểu (`>= 1–2s`), kiểm tra mức âm thanh/transcript rỗng và phát hiện nhại lại đề thi (tương tự `isLikelySilentOrInvalidTranscript` & `looksLikeQuestionEcho` bên Web) để nhắc SV thu lại trước khi niêm phong lên R2.
4. **Hiển thị trạng thái mạng & hàng đợi đồng bộ offline trên `ExamScreen`:** Đưa `pendingTurnDraftsCount` và trạng thái `Trực tuyến / Mất kết nối (đang lưu nháp mã hóa)` lên giao diện làm bài + thêm hộp thoại xác nhận trước khi bấm `Nộp bài và khóa kiosk` (tránh bấm nhầm) + danh sách nhanh tiến độ các câu `1..N`.
5. **Hiển thị chẩn đoán nhanh trên `SignInScreen`:** Kiểm tra kết nối API (`/health`), hiển thị mã thiết bị rút gọn (`DeviceId`) và phiên bản Kiosk ngay màn đăng nhập để Giám thị dễ hỗ trợ tại phòng thi.

### Nhóm B — Siết Bảo Mật & Chống Gian Lận Nâng Cao (`P0 — Bắt buộc`)
1. **Chống chụp / quay màn hình cấp hệ điều hành:** Bật `mainWindow.setContentProtection(true)` trong `electron/main.ts` khi `isWindowLockdownEnabled()` (Windows `WDA_EXCLUDEFROMCAPTURE` khiến PrintScreen, Snipping Tool, OBS, Discord/Zoom share chỉ thu ra màn hình đen).
2. **Mở rộng `Oes.WindowsAgent` (`EnvironmentProbeService.cs`):**
   - Bổ sung nhóm trình duyệt (`chrome`, `msedge`, `firefox`, `brave`, `coccoc`, `opera`), công cụ chat/họp/AI/macro (`teams`, `ms-teams`, `messenger`, `slack`, `cursor`, `code`, `perplexity`, `snippingtool`, `screenclippinghost`, `autohotkey`, `powertoys`).
   - Dò và cảnh báo thiết bị âm thanh ảo / loopback (`VB-Cable`, `VoiceMeeter`, `OBS Virtual Audio`) tránh phát giọng AI qua mic ảo.
3. **Siết Content-Security-Policy (CSP) riêng cho bản Production:** Hiện `index.html` vẫn mở `http://127.0.0.1:5000`, `localhost:5000`, `ws://127.0.0.1:5174` cho cả bản build release. Cần thiết lập CSP production qua `session.defaultSession.webRequest.onHeadersReceived` chỉ cho phép `https://oralexam.io.vn` và `https://*.r2.cloudflarestorage.com`.
4. **Cổng kiểm tra phiên bản tối thiểu (App Version Gate):** Khi khởi động, Kiosk kiểm tra version tối thiểu từ Backend (hoặc header `X-Kiosk-Version`), chặn bản cũ và hiển thị link tải bộ cài mới nhất từ GitHub Releases.
5. **Lối thoát khẩn cấp cho Giám thị (Proctor Emergency Exit):** Ở chế độ khóa thật (`KIOSK_MODE=1`, `closable: false`), cần lối thoát có kiểm soát tại màn `SignIn`/`PreCheck`/`Blocked` (không mở khi đang ở màn `exam`) để phòng thi xử lý máy lỗi/mất mạng mà không phải tắt nóng nguồn laptop SV.

### Nhóm C — Đóng Gói, Ghi Log Chẩn Đoán & Tương Thích (`P1`)
1. **Build & test thực tế bộ cài Windows NSIS (`.exe`) trên máy sạch:** Chạy `npm run package:win`, kiểm tra dung lượng bộ cài (cân nhắc tối ưu publish `Oes.WindowsAgent`), cài thử trên máy Windows chưa có Node & chưa có `.NET 8 SDK`, xác nhận `Oes.WindowsAgent.exe` chạy ổn định và kiểm tra luồng vượt cảnh báo Windows SmartScreen.
2. **File log chẩn đoán xoay vòng cục bộ (`userData/logs`):** Vì bản production khóa DevTools, cần ghi log lỗi mạng/IPC/STT/upload/mic ra file text xoay vòng theo ngày (lọc tuyệt đối không ghi JWT, mật khẩu, nội dung câu hỏi/bài làm) để kỹ thuật viên thu log khi có sự cố.
3. **Phạm vi macOS (Tùy quyết định Team Leader):** Nếu cho phép SV dùng MacBook thi thật thì bổ sung target `mac` (`.dmg`), khai báo `NSMicrophoneUsageDescription` trong `Info.plist` và cơ chế kiểm tra tiến trình nhẹ trên macOS. Nếu chốt chỉ dùng Windows thì ghi rõ quy định phòng thi.

### Nhóm D — Kiểm Thử E2E Thật & Diễn Tập Phòng Lab (`P0 — Bắt buộc trước Go-Live`)
1. **Bộ E2E tự động với Electron thật (`Playwright _electron.launch`):** Nối trực tiếp Backend + PostgreSQL + Whisper + Gemini + Cloudflare R2 cho 5 kịch bản:
   - Luồng chuẩn `VoiceOnly` + `VoiceWithTranscriptEdit` (có follow-up) → xác nhận file `STT_MSSV.webm` + SHA-256 trên R2 và Giám khảo nghe lại được trên Waveform.
   - Rớt mạng giữa bài → lưu AES-GCM → có mạng lại → tự flush không mất câu.
   - Mất tiêu điểm 4 lần (cả online & offline) → `LOCKED` → Khảo thí mở khóa → SV điểm danh lại và thi tiếp thành công.
   - Xung đột thiết bị BYOD (`DEVICE_MISMATCH`, `DEVICE_IN_USE_OTHER_TICKET`, `ACTIVE_SESSION_CONFLICT`).
   - Môi trường vi phạm (2 màn hình, mở OBS/Discord/AnyDesk) → chặn tại `PreCheck` & ghi log khi mở trong giờ thi.
2. **Diễn tập phòng Lab thực tế:** Chạy pilot 5–10 máy BYOD thật (tiến tới bài test tải 24 SV/phòng) phối hợp đủ 4 vai trò: Khảo thí ↔ Giám thị ↔ Sinh viên (Desktop App) ↔ Giám khảo.

### Nhóm E — Tài Liệu & Bàn Giao (`P2`)
1. Cập nhật `docs/ARCHITECTURE.md` & `docs/WALKTHROUGH.md` cho khớp cấu trúc code hiện tại (bỏ `WelcomeScreen` cũ, cập nhật `--watch 15000 --parent-pid`, `turn-sync.ts`, `useAntiCheatMonitor`, `useKioskHeartbeat`, R2 IPC).
2. Soạn **Hướng dẫn cài đặt & kiểm tra máy cho Sinh viên** (kèm hướng dẫn vượt SmartScreen, chọn mic, xử lý mất Wi-Fi) và **Runbook xử lý sự cố cho Giám thị / Khảo thí**.

---

## 4. Kế Hoạch Thực Thi Theo Ticket / PR Cho Team (4 Giai Đoạn — ~10–12 Ngày)

> **Lưu ý đầu vào:** Các thành viên `git pull` nhánh mới nhất của repo `oral-exam-desktop-kiosk`, chạy `npm install && npm run verify` đạt `Exit Code 0`, sau đó tách nhánh mới theo từng mã task (`feat/dk-01-...`, `fix/...`) rồi mở PR vào `develop`.

### Giai đoạn 1 — Hoàn thiện UX Phòng Thi & Độ Tin Cậy Audio (Ngày 1–3)
| Mã Task | Ưu tiên | Hạng mục & File tác động | Người làm đề xuất | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :---: | :--- |
| **DK-01** | `P0` | **Chọn Microphone & giữ thiết bị thu âm xuyên suốt** (`src/screens/PreCheckScreen.tsx`, `src/App.tsx`, `src/styles/app.css`) | Hoàng | Dropdown liệt kê đủ mic từ `enumerateDevices`, chọn mic nào đo & ghi âm đúng mic đó; rút tai nghe giữa bài báo lỗi rõ và cho kết nối lại |
| **DK-02** | `P0` | **Hiệu chỉnh thuật toán đo mic 30s ≥ 60 dB trên máy thật** (`src/App.tsx`, `src/screens/PreCheckScreen.tsx`) | Hoàng + Hải | Đo thực nghiệm trên 3–5 laptop thật (Windows 10/11 + tai nghe); SV nói bình thường đạt ổn định, không nói/mic tắt vẫn bị chặn cứng |
| **DK-03** | `P0` | **Chặn nộp audio quá ngắn / im lặng / nhại đề** (`src/App.tsx`, `src/utils/transcript-diff.ts` hoặc `src/utils/audio-guard.ts`) | Hoàng | Thu âm `< 1.5s`, audio im lặng hoặc STT lặp nguyên văn đề bị chặn và yêu cầu thu lại; có unit test đầy đủ |
| **DK-04** | `P0` | **Badge trạng thái mạng, số nháp offline & xác nhận nộp bài trên `ExamScreen`** (`src/screens/ExamScreen.tsx`, `src/App.tsx`, `src/styles/app.css`) | Hải + Hoàng | Hiển thị trực quan `Online/Offline`, số lượt `pendingTurnDraftsCount`, tiến độ từng câu `1..N`, hộp thoại xác nhận trước khi nộp |
| **DK-05** | `P1` | **Hiển thị ping API, `DeviceId` rút gọn & version ở `SignInScreen`** (`src/screens/SignInScreen.tsx`, `src/App.tsx`) | Hải | Mở app thấy ngay trạng thái kết nối máy chủ (`Sẵn sàng` / `Không kết nối được API`), `DeviceId` rút gọn & phiên bản |

### Giai đoạn 2 — Siết Bảo Mật Electron & Nâng Cấp `Oes.WindowsAgent` (Ngày 3–6)
| Mã Task | Ưu tiên | Hạng mục & File tác động | Người làm đề xuất | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :---: | :--- |
| **DK-06** | `P0` | **Bật chống chụp/quay màn hình OS `setContentProtection(true)` & siết CSP production** (`electron/main.ts`, `index.html`) | Hoàng | Khi `KIOSK_MODE=1`, Snipping Tool / PrintScreen / OBS thu ra màn hình đen; bản packaged không còn cho phép `127.0.0.1` trong CSP |
| **DK-07** | `P0` | **Mở rộng danh sách tiến trình cấm & phát hiện mic ảo trên `Oes.WindowsAgent`** (`native/Oes.WindowsAgent/Services/EnvironmentProbeService.cs`) | Tốt | Bắt đủ trình duyệt phổ biến, app chat/AI overlay, công cụ chụp màn hình và thiết bị audio ảo; bổ sung test tự động cho probe |
| **DK-08** | `P1` | **Cổng kiểm tra phiên bản Kiosk tối thiểu (Version Gate)** (`electron/config.ts`, `src/services/api.ts`, `src/App.tsx` + endpoint nhỏ ở BE nếu cần) | Thành + Tốt | Bản Kiosk thấp hơn ngưỡng tối thiểu bị chặn ở màn khởi động kèm thông báo & đường dẫn tải bản mới |
| **DK-09** | `P1` | **Lối thoát khẩn cấp cho Giám thị & Log chẩn đoán xoay vòng cục bộ** (`electron/main.ts`, `electron/preload.ts`, `src/App.tsx`) | Hoàng | Giám thị có thể thoát sạch ở `SignIn`/`PreCheck`/`Blocked` (cấm ở `exam`); log lỗi lưu xoay vòng trong `userData/logs`, 0 rò rỉ token/mật khẩu/đề |

### Giai đoạn 3 — Đóng Gói `.exe`, Nghiệm Thu Máy Sạch & E2E Thật (Ngày 6–9)
| Mã Task | Ưu tiên | Hạng mục & File tác động | Người làm đề xuất | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :---: | :--- |
| **DK-10** | `P0` | **Build & cài thử bộ cài Windows NSIS (`.exe`) trên máy sạch** (`package.json`, `scripts/build-windows-agent.ps1`, `.github/workflows/release.yml`) | Thành + Hoàng | Cài `.exe` trên máy Windows chưa có Node/.NET 8, chạy thi thành công từ đầu đến cuối với VPS `https://oralexam.io.vn`, kiểm khớp `SHA256SUMS.txt` |
| **DK-11** | `P0` | **Viết bộ E2E Playwright (`_electron.launch`) 5 kịch bản vàng** (`tests/e2e/` + script `npm run test:e2e`) | Tốt | Chạy tự động 5/5 kịch bản (happy path + follow-up + R2, offline recovery, blur 4 lần + EO mở khóa, BYOD conflict, môi trường bẩn) nối BE/DB/R2 thật |
| **DK-12** | `P2` | ***(Tùy chọn nếu hỗ trợ MacBook)*** **Đóng gói macOS `.dmg` & quyền `NSMicrophoneUsageDescription`** (`package.json`, `build/`, `.github/workflows/release.yml`) | Hoàng | Cài và cấp quyền mic bình thường trên macOS không bị crash/chặn |

### Giai đoạn 4 — Diễn Tập Phòng Lab & Bàn Giao WAVE-02 (Ngày 10–12)
| Mã Task | Ưu tiên | Hạng mục & File tác động | Người làm đề xuất | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :---: | :--- |
| **DK-13** | `P0` | **Diễn tập thực địa 5–10 máy BYOD (4 vai trò đồng thời)** | Cả team 4 người | Khảo thí mở ca → Giám thị điểm danh → 5–10 SV thi đồng loạt trên Desktop App → Giám khảo nghe đủ 100% audio trên Waveform & hậu kiểm; chốt và vá toàn bộ lỗi phát sinh |
| **DK-14** | `P2` | **Cập nhật tài liệu kỹ thuật, Hướng dẫn SV & Runbook Giám thị** (`docs/ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, `docs/STUDENT_GUIDE.md`, `docs/PROCTOR_RUNBOOK.md`) | Hải + Thành | Tài liệu khớp 100% code hiện tại, sẵn sàng phát cho SV/Giám thị và nộp hồ sơ bảo vệ |

---

## 5. Hướng Dẫn Setup & Quy Chuẩn Bắt Buộc Khi Team Code

### 5.1. Lệnh chạy local trên Windows (dùng **PowerShell**, không dùng CMD)
```powershell
git clone https://github.com/An-LLM-based-Oral-Examination/oral-exam-desktop-kiosk.git
cd oral-exam-desktop-kiosk
git checkout develop
npm install

# Chạy cổng kiểm chứng đầy đủ (TypeCheck + Build + Windows Agent + 60 Tests)
npm run verify

# Chạy Desktop App chế độ cửa sổ để debug (có thể đóng cửa sổ tự do)
$env:KIOSK_MODE = '0'
npm run dev

# Chạy chế độ thử nghiệm tắt phạt Alt-Tab (khi cần chuyển qua lại Web EO để bấm mở ca)
$env:KIOSK_MODE = '0'
$env:KIOSK_DISABLE_ALT_TAB = '1'
npm run dev

# Đóng gói bộ cài đặt Windows (.exe) trong thư mục release/
npm run package:win
```

### 5.2. 7 Bất Biến Cấm Vi Phạm (theo `AGENTS.md`)
1. **Cách ly Electron tuyệt đối:** Giữ nguyên `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; không mở quyền mở cửa sổ mới/webview.
2. **Preload tự chứa:** `electron/preload.ts` tuyệt đối không thêm runtime relative import (`import ... from './...'`) để đảm bảo chạy dưới `sandbox: true`.
3. **Không lưu JWT ra Web Storage:** Cấm lưu token vào `localStorage`/`sessionStorage`; chỉ giữ trong RAM của `ApiClient`.
4. **0% lộ điểm tại Kiosk:** Không hiển thị điểm, nhận xét AI hay nút phúc khảo trong Desktop App.
5. **Trạng thái vé viết HOA:** Chỉ dùng đúng 7 trạng thái `SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, `AI_GRADED`, `AUDITED`, `PUBLISHED`, `LOCKED`.
6. **Persist-First & mã hóa cục bộ:** Luôn lưu audio/metadata mã hóa `AES-256-GCM` vào IndexedDB trước khi gửi STT/upload; chỉ xóa nháp sau khi server xác nhận `SUBMITTED`.
7. **Cổng trước khi mở PR:** Bắt buộc chạy `npm run verify` đạt `Exit Code 0`, viết test cho mọi tính năng/lỗi mới, và tuân thủ Conventional Commits (`feat(kiosk): ...`, `fix(kiosk): ...`, `test(kiosk): ...`).

---

## 6. Hai Quyết Định Cần Team Leader (Thành) Chốt Trước Khi Chia Task
1. **Phạm vi hệ điều hành phòng thi:** Chốt **chỉ phát hành Windows (`.exe`)** hay làm thêm **macOS (`.dmg`)** (Task `DK-12`)?
2. **Mức độ siết tiến trình & tính năng TTS:**
   - Có **chặn cứng trình duyệt** (`chrome`, `msedge`, `coccoc`, `firefox`) ngay tại `PreCheckScreen` không?
   - Có cần bổ sung nút **nghe đọc câu hỏi (TTS)** trên `ExamScreen` hay giữ nguyên chỉ hiển thị chữ + hình minh họa như hiện tại?
