# Báo Cáo Hiện Trạng & Kế Hoạch Hoàn Thiện Desktop Kiosk (MF-04 v3 — Bản Chốt Go-Live)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM (FA26SE166 — SEP490 FPTU TP.HCM)
> **Phân hệ:** `oral-exam-desktop-kiosk` (Electron 45 + React 19 + Vite 8 + TypeScript + `.NET 8 Oes.WindowsAgent`)
> **Ngày cập nhật:** 04/12/2026
> **Nhánh tích hợp chuẩn:** `develop` (mọi thành viên tách nhánh `feat/...` hoặc `fix/...` từ `develop` mới nhất và mở PR để Team Leader review)
> **Mức độ hoàn thiện hiện tại:** Phần lõi Desktop đã có đủ luồng v3/v4.1, quality gate local, E2E V4.1 và DK-11 trên Backend hiện hành. Trạng thái Go-Live còn **BLOCKED** ở bước đóng gói và nghiệm thu bộ cài trên máy Windows sạch.

> **Truy vết ngoại lệ Backend:** Mọi thay đổi Backend phục vụ DK-11/V4.1, điểm gọi từ Desktop và lý do nghiệp vụ được duy trì tại [`BACKEND_INTEGRATION_CHANGE_REPORT.md`](./BACKEND_INTEGRATION_CHANGE_REPORT.md). Contract member ban đầu cấm team Desktop sửa Backend; các thay đổi này chỉ được thực hiện sau khi chủ dự án cấp quyền riêng và vẫn cần Backend owner review trước khi merge.
> **Quyết định kiến trúc đã chốt cho đợt Go-Live MF-04 v3:**
> 1. **Nền tảng Production:** Chỉ hỗ trợ **Windows 10/11 x64** (không phát hành macOS cho luồng thi thật).
> 2. **Đăng nhập Kiosk:** Giữ nguyên **2 ô `username + password` $\to$ `GET /api/v1/official-exams/tickets/current`** khớp 100% Backend v3. Cụm `ExamCode` + `SemesterType` (`BE-OE-01..05` / `DK-00`) **hoãn sang đợt v3.1** (không làm blocker).
> 3. **Device Trust:** Kiến trúc bảo mật đích vẫn là **TPM-backed identity + Backend one-time challenge + MachineGuid + Windows Agent VM signals + fail-closed**. Đợt MF-04 v3 giữ BYOD hiện có (`MachineGuid` + `safeStorage` + `X-Kiosk-Session-Token` + Agent) cùng `setContentProtection(true)` và CSP; TPM/challenge được triển khai ở P2 qua feature flag do phụ thuộc Backend, không bị loại khỏi kiến trúc.

---

## 0. Ranh Giới Sở Hữu & Vùng Cấm Đụng (Hard Boundary)

| Phạm vi | Quyền hạn | Lưu ý bắt buộc |
| :--- | :---: | :--- |
| **`oral-exam-desktop-kiosk/**`** | **ĐƯỢC SỬA** *(trên nhánh `feat/...` / `fix/...`, mở PR vào `develop`)* | Bắt buộc pass `npm run verify` (`Exit Code 0`) trước khi mở PR. Không push thẳng lên `develop`/`main`. |
| **`05_Source_Code/backend/**` & `frontend/**`** | **CẤM ĐỤNG** | Do nhánh Backend v3 và Web SPA phụ trách. Mọi góp ý/lệch Contract báo lại Team Leader (Thành) xử lý 1 đầu mối. |
| **Vùng đã khóa Red-Team trong Desktop Kiosk** | **CẤM PHÁ LOGIC CỐT LÕI** | Không phá `electron/security.ts`, `electron/device.ts`, `electron/preload.ts` (sandbox & R2 IPC), `src/hooks/useAntiCheatMonitor.ts` (đếm `WINDOW_BLUR` 1/3–3/3 + queue offline chống bypass), `WaitingTicketScreen`, `LobbyScreen`, `BlockedScreen`, `SubmittedScreen` (`0%` lộ điểm), luồng `/auth/kiosk/*`, Zero Web Storage JWT và các route cũ của `src/services/api.ts`. |

> **Chi tiết hợp đồng API, DTO, sơ đồ luồng nhiều Phần và luật ca biên:** xem tài liệu đồng hành **`HUONG_DAN_TICH_HOP_MF04_V3_DESKTOP_KIOSK.md`**.

---

## 1. Kiến Trúc Tổng Thể (3 Tầng — Windows 10/11 x64)

Desktop Kiosk là repo độc lập, kết nối chung Backend `.NET 8` (`https://oralexam.io.vn/api/v1` ở bản packaged production, `http://127.0.0.1:5000/api/v1` ở local):

```mermaid
flowchart LR
  SignIn["Đăng nhập SV 2 ô + nghe thử tai nghe 5s tùy chọn"] --> Ticket["Lấy vé thi (GET /tickets/current)"]
  Ticket --> PreCheck["PreCheck: Test mic 5s >= 60 dB + Quét Windows Agent"]
  PreCheck --> CheckIn["Điểm danh BYOD (khóa 1 máy + 1 phiên + mở Phần 1 / fast-forward)"]
  CheckIn --> Lobby["Phòng chờ (auto-poll 5s chờ mở ca/phát đề)"]
  Lobby --> Exam["Làm bài nhiều Phần (2 đồng hồ + Policy theo từng câu + Carry-Over)"]
  Exam --> Journal["Lưu nháp mã hóa AES-256-GCM (IndexedDB gắn sectionId/slotId)"]
  Journal --> R2["Upload R2 qua Electron Main IPC + SHA-256"]
  R2 --> Submit["Nộp bài Persist-First -> SUBMITTED"]
  Submit --> Done["SubmittedScreen (0% lộ điểm, mở khóa nút thoát)"]
```

| Tầng | Thư mục / Tệp chính | Trách nhiệm |
| :--- | :--- | :--- |
| **Renderer (React 19)** | `src/App.tsx`, `src/screens/*`, `src/hooks/*`, `src/services/*`, `src/types/*`, `src/utils/*`, `src/styles/app.css` | UI 7 màn hình thí sinh, gọi REST API (JWT giữ trong RAM), ghi âm `.webm`, nhật ký offline mã hóa AES-GCM, đồng bộ lượt trả lời & chuyển Phần |
| **Electron Shell & Preload** | `electron/main.ts`, `electron/preload.ts`, `electron/config.ts`, `electron/device.ts`, `electron/security.ts`, `electron/windows-agent.ts`, `electron/local-logger.ts` | Cửa sổ Kiosk sandboxed, khóa phím tắt, cầu nối `window.kioskApi`, quản lý `X-Device-Id`, upload R2 bằng `net.fetch` và local log JSONL có che dữ liệu nhạy cảm + xoay vòng giới hạn |
| **Native Windows Sidecar** | `native/Oes.WindowsAgent/` (`Program.cs`, `EnvironmentProbeService.cs`) | Tiến trình `.NET 8` chạy nền (`--watch 15000 --parent-pid`) không cần Admin: lấy `MachineGuid`, đếm màn hình, dò VM/RDP, phần mềm điều khiển từ xa, tiến trình cấm & mic ảo |
| **CI/CD & Kiểm thử** | `scripts/verify-kiosk.mjs`, `scripts/build-windows-agent.ps1`, `tests/*.test.mjs`, `.github/workflows/{ci,release}.yml` | TypeCheck, build Electron/Renderer/Native, chạy **`75/75`** unit/contract tests và đóng gói Windows NSIS `.exe` + `SHA256SUMS.txt` |

---

## 2. Báo Cáo Chi Tiết Những Gì ĐÃ LÀM XONG

### 2.1. Xác thực, Phiên & Định danh BYOD
- [x] Đăng nhập sinh viên 2 ô qua `/auth/kiosk/password-login`, chặn role khác ngoài `student`.
- [x] Bắt buộc đổi mật khẩu lần đầu (`mustChangePassword = true`) qua `/auth/kiosk/change-password`, có nút hủy quay về đăng nhập.
- [x] **Zero Web Storage cho JWT:** Access token, Refresh token và `X-Kiosk-Session-Token` chỉ nằm trong RAM `ApiClient`; tự động xoay vòng refresh token single-flight (chống đua 401 song song) và thu hồi phiên sạch khi dính `401`/`403`/`409`.
- [x] Khóa cứng API production (`https://oralexam.io.vn/api/v1`) khi app packaged (`app.isPackaged === true`).
- [x] Định danh thiết bị bền vững `X-Device-Id` (`electron/device.ts`) mã hóa bằng Electron `safeStorage` kết hợp `MachineGuid` từ `Oes.WindowsAgent`, ổn định qua cold-start/restart.
- [x] Phân loại và xử lý đủ 3 lỗi xung đột BYOD `HTTP 409`: `DEVICE_MISMATCH`, `DEVICE_IN_USE_OTHER_TICKET`, `ACTIVE_SESSION_CONFLICT`.

### 2.2. Thiết Bị, Phòng Chờ, Làm Bài & Nền Tảng MF-04 v3 (Đã hoàn tất trên nhánh team)
- [x] **PreCheckScreen, Microphone & Tai nghe (`DK-08` — phần code + unit test đã xong):** Dropdown chọn mic (`enumerateDevices`) dùng chung cho test mic 5s (`≥ 60 dB`) và toàn bộ lượt ghi âm; nút phát âm thử tai nghe 5s nằm tại màn hình đăng nhập, không yêu cầu xác nhận và không chặn đăng nhập; đổi/ngắt thiết bị tự hủy trạng thái mic đạt; quay về đăng nhập hủy sạch `MediaStream`/`AudioContext`.
- [x] **Nền tảng MF-04 v3 Contract-First (`DK-V3-01`, `DK-V3-03` xong; `DK-V3-02` đã xong helper + test):** Đã tách types rõ ràng (`official-exam.types.ts`, `offline-draft.types.ts`), parser additive nhận `sections[]`/`sectionStates[]`/slot + fallback legacy, thêm `completeSection` + phân loại lỗi `409 SECTION_LOCKED`, và viết helper `resolveQuestionPolicy` kèm unit test policy hỗn hợp.
- [x] **WaitingTicketScreen & LobbyScreen:** Chờ cấp vé (`404`), check-in, auto-poll 5s, dừng polling khi ca `completed`/`cancelled`, khóa ngay khi vé `LOCKED`, chuyển màn nộp khi `SUBMITTED`.
- [x] **Persist-First, Offline AES-GCM & Upload R2:** Lưu bản nháp âm thanh + metadata mã hóa `AES-256-GCM` vào IndexedDB trước khi gọi STT/upload; upload R2 qua Electron Main IPC (`*.r2.cloudflarestorage.com`, ≤ 26 MiB, `redirect: 'error'`, SHA-256 hex + Base64, idempotent `412`); `SubmittedScreen` 0% lộ điểm và chỉ mở nút thoát sau khi Backend xác nhận `SUBMITTED`.

### 2.3. Chống Gian Lận & Đồng Bộ Backend (Red-Team Vòng 3 PASS)
- [x] **Lockdown cửa sổ:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `fullscreen`, `kiosk`, `alwaysOnTop`, `closable: false` (khi `KIOSK_MODE=1`), chặn cửa sổ mới/webview, khóa single-instance.
- [x] **Chặn thao tác gian lận:** Chặn chuột phải, bôi đen đề, kéo ảnh, `copy`/`cut`/`paste`, DevTools và các phím tắt hệ thống/điều hướng.
- [x] **Đếm `WINDOW_BLUR` chuẩn xác & chống bypass offline:** Tách banner cảnh báo `1/3`, `2/3`, `3/3`; chạm lần 4 dừng ghi âm & khóa tức thì; hàng đợi `pending-anti-cheat-logs` xả lên server trước khi kiểm tra mở khóa ở `BlockedScreen`.
- [x] **Heartbeat 20s & `Oes.WindowsAgent`:** Đồng bộ giờ server, báo mức micro/màn hình/fullscreen; tiến trình native tự thoát sạch theo Electron (`--watch 15000 --parent-pid`), dò đa màn hình, RDP, VM, remote control và tiến trình cấm.

### 2.4. Trạng Thái Kiểm Chứng Tự Động Hiện Tại
| Hạng mục kiểm chứng | Kết quả gần nhất | Ghi chú |
| :--- | :--- | :--- |
| TypeScript (`tsc` app + node) | **PASS (0 lỗi)** | Kiểm tra trên `tsconfig.app.json` & `tsconfig.node.json` |
| Build Electron + Renderer (`vite`) | **PASS** | Xuất `dist-electron/{main,preload}.cjs` & `dist/` |
| Build Native `Oes.WindowsAgent` (.NET 8 Release) | **PASS (0 warning, 0 error)** | Đã test `--probe` & `--watch --parent-pid` |
| Unit & Contract Tests (`npm run verify`) | **PASS (`91/91`, 0 fail, 0 skip)** | Chạy lại ngày 03/12/2026; TypeScript, Electron/Renderer, Windows Agent Release và toàn bộ test đều PASS |
| Red-Team Security Audit | **PASS (Vòng 3 — 0 🔴, 0 🟡)** | Đã thẩm định đối kháng chéo BE + Web + Desktop |
| E2E thật (Electron + BE v3 + PG16 + R2) | **PASS — STABILIZATION** | PASS health Main IPC → âm thử tai nghe 5s tùy chọn tại đăng nhập → đăng nhập → mic 5s → không POST anti-cheat trước check-in → R2/SHA-256 → câu chính + câu phụ #1 + câu phụ #2 → `SUBMITTED`; provider Gemini thật, STT dùng fixture xác định riêng cho bài test follow-up. Không có HTTP/CORS error và dữ liệu PG/R2/IndexedDB đã reset sạch |
| Cài thử `.exe` NSIS trên máy Windows sạch | **CHƯA CHẠY** | Cần nghiệm thu thực địa trên máy không cài Node/.NET SDK |

---

## 3. Kế Hoạch Thực Thi Go-Live `MF-04 v3` (4 Giai Đoạn — ~10–12 Ngày Làm Việc)

> **Nguyên tắc thực thi:** Tập trung 100% hoàn thành **Giai đoạn 1 → 4** để Go-Live/Demo mượt mà cùng Backend v3 & Web SPA. Các hạng mục `ExamCode` (v3.1) và `TPM 2.0 + Code Signing` nằm ở **Mục 5 (Backlog Phase Sau)**, tuyệt đối **không để chặn tiến độ 4 giai đoạn dưới đây**.

### Giai đoạn 1 — Hoàn Tất Runtime & UI `MF-04 v3` Contract-First (Ngày 1–4, làm ngay)
| Mã Task | Ưu tiên | Trạng thái | Hạng mục & Phạm vi | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :---: | :--- | :--- |
| **DK-V3-01** | `P0` | **DONE** | Types + parser additive + fallback legacy | Đã tách `official-exam.types.ts`, `offline-draft.types.ts` *(giữ re-export tại `mf04.types.ts`)*; contract test PASS |
| **DK-V3-02** | `P0` | **DONE** | Nối `resolveQuestionPolicy` xuyên suốt App, ExamScreen, recovery và turn-sync | Mọi câu hỏi đã đọc `inputMode`, `transcriptBufferSeconds`, `hasFollowUp`, `maxFollowUpQuestions` từ `currentQuestion` (fallback `ticket.*`); recovery và offline replay dùng cùng policy; `npm run verify` PASS |
| **DK-V3-03** | `P0` | **DONE** | API `completeSection` + phân loại lỗi `409 SECTION_LOCKED` | Route `POST /official-exams/tickets/{ticketId}/sections/{sectionId}/complete`, parser và `isSectionLockedError` PASS contract test |
| **DK-V3-04** | `P0` | **DONE** | Offline draft gắn `sectionId` / `structureSlotId` & xử lý `409 SECTION_LOCKED` (`offline-draft.ts`, `turn-sync.ts`) | Draft lưu metadata section/slot; draft quá hạn bị xóa và callback đồng bộ state được gọi; regression test chứng minh queue tiếp tục gửi draft hợp lệ; `npm run verify` PASS |
| **DK-V3-05** | `P0` | **DONE** | State machine nhiều Phần + 2 đồng hồ server (`App.tsx`) | Deadline Phần/Tổng dùng giờ server; chống gọi trùng `completeSection`; timeout dừng/niêm phong lượt hiện tại rồi chuyển Phần; `< 15s` cắt follow-up; check-in/state/heartbeat cập nhật fast-forward; `autoSubmittedOnTimeout` sang `SubmittedScreen`; legacy fallback PASS |
| **DK-V3-06** | `P0` | **DONE** | UI Section Stepper, 2 đồng hồ, nhãn loại câu/trọng số & modal chuyển Phần (`ExamScreen.tsx`, `app.css`) | Stepper chỉ hiển thị và khóa quay lại; 2 đồng hồ server-authoritative + carry-over; metadata không lộ điểm chấm; nút hoàn thành Phần gọi flow hiện có và bắt xác nhận khi còn câu trống; render contract test PASS |
| **DK-V3-07** | `P0` | **DONE** | 8 kịch bản test MF-04 v3 (`tests/mf04-v3-sections.test.mjs`) | Đã khóa parse/fallback, mixed policy, carry-over, modal câu trống, timeout khởi phát trong grace `5s`, cutoff follow-up biên `14/15s`, offline `409 SECTION_LOCKED`, fast-forward và auto-submit; toàn bộ `75/75` test PASS |

### Giai đoạn 2 — Độ Tin Cậy Phòng Thi & Hardening Windows (Ngày 4–7)
| Mã Task | Ưu tiên | Trạng thái | Hạng mục & Phạm vi | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :---: | :--- | :--- |
| **DK-08** | `P0` | **IN PROGRESS** | Hiệu chỉnh thực địa test mic 5s (`≥ 60 dB`) và âm thử tai nghe 5s | Code chọn mic và nút phát âm thử tùy chọn tại đăng nhập đã xong; còn test thực tế trên 3–5 laptop Windows + tai nghe để tinh chỉnh ngưỡng micro không rớt oan mà vẫn chặn mic tắt/im lặng |
| **DK-09** | `P0` | **DONE** | Audio guard, badge mạng/offline & xác nhận nộp bài (`App.tsx`, `ExamScreen.tsx`, `SignInScreen.tsx`) | Audio guard và nộp bài đã PASS E2E; health đã chuyển sang IPC hẹp qua Electron Main, runtime trả `200/online` và không còn lỗi CORS |
| **DK-10** | `P0` | **DONE** | Chống chụp màn hình OS, siết CSP production & mở rộng `Oes.WindowsAgent` (`electron/main.ts`, `index.html`, `native/Oes.WindowsAgent/**`) | Kiosk bật `setContentProtection(true)`; packaged CSP chỉ cho API production/R2; Agent bổ sung browser/chat/screenshot và quét Registry thiết bị audio ảo; Native Release build + test PASS |
| **DK-11** | `P1` | **DONE — E2E PASS** | Cổng kiểm tra version tối thiểu, lối thoát khẩn cấp Cán bộ Khảo thí & log xoay vòng (`electron/main.ts`, `electron/local-logger.ts`, `App.tsx`, Backend Official Exams) | `npm run test:e2e:dk11` PASS trên Electron + API + PG16: `426 KIOSK_UPGRADE_REQUIRED`, Main fail-closed, sai mã, sai thiết bị, hết hạn, consume hợp lệ và replay đều được kiểm tra. Artifact: `tmp/e2e-dk11-2026-12-03T02-46-20.755Z` |

### Giai đoạn 2.5 — Stabilization Gate trước khi triển khai `v4.1` (bắt buộc, làm ngay)

> **Quy tắc:** Không bắt đầu Slot/Writing/Media Cache của `v4.1` cho đến khi cả ba task dưới đây PASS unit/contract test, E2E thật và reset dữ liệu kiểm thử sạch. Không sửa Backend cho ba task này; nếu phát hiện hợp đồng Backend không đủ thì dừng đúng điểm phụ thuộc và báo phê duyệt riêng.

| Mã Task | Ưu tiên | Trạng thái | Phạm vi triển khai | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :---: | :--- | :--- |
| **DK-FIX-01** | `P0` | **DONE** | Tách quét môi trường pre-check khỏi gửi anti-cheat có session. Pre-check vẫn quét/fail-closed tại máy; chỉ gửi log Backend sau check-in khi có `X-Kiosk-Session-Token`. | Regression test PASS và E2E thật ghi nhận `antiCheatBeforeCheckIn=0`; vé chưa bind vẫn check-in được. Các nhánh BYOD conflict sau bind tiếp tục được khóa bởi contract/resilience tests hiện có |
| **DK-FIX-02** | `P1` | **DONE** | Chuyển `/health` từ `fetch` trong Renderer sang IPC hẹp `check-api-health`: Renderer → Preload → Electron Main `net.fetch`, timeout 3s, chỉ dùng API origin đã cấu hình. | Contract test PASS; runtime E2E trả `{ online: true, status: 200 }`; không có HTTP/CORS console error; không cung cấp generic URL fetch IPC |
| **DK-FIX-03** | `P0` | **DONE** | Runner `npm run test:e2e:followup` yêu cầu opt-in dữ liệu dùng một lần, transcript fixture theo từng lượt và số câu phụ tối thiểu; chờ provider hữu hạn, kiểm tra `followUpIndex`, parent, object key, SHA-256 rồi nộp bài. | Provider được ghim `gemini-2.5-flash`; E2E provider thật PASS chuỗi `0 → 1 → 2` (`followUpCount=2`). STT được stub có chủ đích trong fixture này để tách kiểm thử provider khỏi sai số audio giả; STT thật đã PASS ở luồng core riêng. PG/R2/IndexedDB được reset sạch sau test |

**Cổng thoát Giai đoạn 2.5 — PASS ngày 02/12/2026:** `npm run verify` xanh; E2E core và E2E follow-up 2 lượt xanh; không còn CORS console error; `antiCheatBeforeCheckIn=0`; dữ liệu vé test trở lại `SCHEDULED/PENDING`, không còn submission/log/object R2/draft cục bộ. Được phép bắt đầu `v4.1`.

### Thứ tự triển khai sau Stabilization Gate

1. Sửa **DK-FIX-01** trước vì đang có khả năng chặn nhầm sinh viên hợp lệ.
2. Sửa **DK-FIX-02** để trạng thái kết nối phản ánh đúng Backend và loại bỏ CORS.
3. Hoàn thiện **DK-FIX-03** trên hợp đồng v3 hiện tại, gồm cả success và graceful degradation.
4. Chạy lại `npm run verify` và E2E thật; lưu report/screenshots đã che dữ liệu nhạy cảm.
5. Chỉ sau đó mới bắt đầu Chặng 2 `v4.1`: Section carry-over = 0 → Slot contracts/timer → private media cache → audio play counter → `STIMULUS_MULTI_ORAL` → `TEXT_WRITING`.

### Chặng 2 — MF-04 v4.1 đa ngành

| Hạng mục | Trạng thái | Bằng chứng hiện tại |
| :--- | :---: | :--- |
| Contract Slot/Writing/Media và lỗi `409` mới | **DONE** | DTO/parser/API client additive, vẫn tương thích vé v3 |
| IndexedDB V4 | **DONE** | Kho AES-256-GCM riêng cho Writing Draft và Media Cache; khóa audio gồm `questionItemId`; dọn toàn bộ theo ticket |
| R2 private media IPC và Lobby pre-cache | **DONE — E2E PASS** | R2 private stimulus được tải, mã hóa cache và tiêu thụ lượt nghe thành công trong Electron thật |
| Slot timer, chuyển Slot và audio play counter | **DONE — E2E PASS** | Oral không tự vượt Slot; complete Oral/Writing Slot và Section đi tới `SUBMITTED` thành công |
| `STIMULUS_MULTI_ORAL` | **DONE — E2E PASS** | Ba câu con tuần tự dùng object key có `questionItemId`, không ghi đè audio của nhau |
| `TEXT_WRITING` | **DONE — E2E PASS** | Ctrl+S đồng bộ server, finalize không audio, complete Slot cuối và auto-submit thành công |
| Quality gate local | **PASS** | TypeScript, Electron/Renderer build, Windows Agent Release và **91/91 tests PASS** ngày 03/12/2026 |
| Runner E2E V4.1 | **DONE — E2E PASS** | `npm run test:e2e:v41` PASS toàn tuyến trên Backend hiện hành ngày 05/12/2026; artifact `tmp/e2e-v41-2026-12-05T00-59-12.206Z`, không có HTTP/CORS error |

V4.1 đã nghiệm thu runtime với tài khoản/vé development dùng một lần, audio capture fixture và object R2 private. Khi chạy lại phải bật `DATABASE_ENABLE_DEVELOPMENT_SEED=true` và dọn đúng prefix R2 của vé fixture; nếu không, object key xác định có thể va chạm audio cũ hoặc runtime Slot cũ làm sai kết quả.

### Đối soát lại với Backend `develop` ngày 04/12/2026

| Cổng | Kết quả hiện tại | Việc cần hoàn tất |
| :--- | :---: | :--- |
| Desktop unit/contract/runtime | **PASS** | `npm test` PASS **95/95** sau khi thêm cổng WebM fail-closed và quan sát RFC 7807 trong runner E2E |
| Ghi âm WebM | **DONE** | Pre-check, bắt đầu thi và tạo `MediaRecorder` đều chặn nếu Chromium không xác nhận `audio/webm`; không còn fallback rồi gắn nhãn sai MIME |
| E2E V4.1 | **PASS** | Electron + API source + PostgreSQL 16 + R2 private đã PASS đủ 3 Oral items, media play counter, Writing draft/finalize, Slot/Section và submit |
| E2E follow-up | **BLOCKED — R2 fixture lifecycle** | Submit answer nhận `409`; cần dùng prefix/object key dùng một lần hoặc dọn object R2 cũ trước mỗi lượt để tránh `AudioHashMismatch` |
| DK-11 Emergency Exit | **PASS** | Backend local có persistence/migration và hai endpoint issue/consume; E2E đã PASS version 426, fail-closed, sai mã/device, expiry, success và replay |
| Đóng gói | **CHƯA NGHIỆM THU** | Chỉ chạy sau khi ba E2E trên xanh; sau đó cài NSIS trên máy Windows sạch và kiểm tra Agent, mic, R2, SmartScreen/checksum |

**Thứ tự tiếp theo:** chuẩn hóa cleanup R2 cho runner follow-up → Backend owner review migration/API → đóng gói NSIS và nghiệm thu trên máy Windows sạch.

### Giai đoạn 3 — Đóng Gói `.exe` Máy Sạch & E2E Thật Với Backend v3 (Ngày 7–10)
| Mã Task | Ưu tiên | Hạng mục | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :--- |
| **DK-12** | `P0` | **PARTIAL — Build & cài thử Windows NSIS `.exe` trên máy sạch** (`package.json`, `scripts/build-windows-agent.ps1`, `scripts/generate-release-checksums.ps1`, `.github/workflows/release.yml`) | Đã build thành công `OralExam-Desktop-Kiosk-0.1.1.exe` kèm Agent self-contained và xác minh `SHA256SUMS.txt` trên máy phát triển. Còn cài trên máy Windows chưa có Node/`.NET 8 SDK`, xác nhận Agent chạy sạch và ghi quy trình vượt cảnh báo SmartScreen |
| **DK-13** | `P0` | **E2E Electron (`Playwright _electron.launch`) nối Backend v3 thật** (`tests/e2e/`) | PASS trọn luồng MF-04 v3 (nhiều Phần, carry-over, timeout grace `5s`, `409 SECTION_LOCKED`, fast-forward đổi máy, offline recovery, blur 4 lần + EO mở khóa, xung đột BYOD, môi trường cấm) |
| **DK-14** | `P0` | **Staging smoke với dịch vụ thật (Whisper + Gemini + Cloudflare R2)** | Xác nhận 1 bài thi thật tải đủ `STT_MSSV.webm` + SHA-256 lên R2, Giám khảo nghe lại được trên Waveform và chấm trọng số `10.00` chính xác (không dùng dịch vụ thật làm CI gate gây nhiễu) |

### Giai đoạn 4 — Diễn Tập Phòng Lab & Bàn Giao WAVE-02 (Ngày 10–12)
| Mã Task | Ưu tiên | Hạng mục | Tiêu chí hoàn thành (DoD) |
| :--- | :---: | :--- | :--- |
| **DK-15** | `P0` | **Diễn tập thực địa 5–10 máy Windows BYOD $\to$ tải 24 SV/phòng** | Phối hợp đủ 4 vai trò (EO ↔ Giám thị ↔ SV Desktop ↔ Giám khảo); ghi nhận & vá toàn bộ lỗi P0/P1 trước Go-Live |
| **DK-16** | `P1` | **Cập nhật tài liệu kỹ thuật, Hướng dẫn SV & Runbook Giám thị** (`docs/ARCHITECTURE.md`, `docs/WALKTHROUGH.md`, `docs/STUDENT_GUIDE.md`, `docs/PROCTOR_RUNBOOK.md`) | Tài liệu khớp 100% bản phát hành (gồm xử lý SmartScreen, chọn mic, mất Wi-Fi, đổi máy/mở khóa thiết bị) |

---

## 4. Hướng Dẫn Setup & 7 Bất Biến Cấm Vi Phạm

### 4.1. Lệnh chạy local trên Windows (dùng **PowerShell**)
```powershell
git clone https://github.com/An-LLM-based-Oral-Examination/oral-exam-desktop-kiosk.git
cd oral-exam-desktop-kiosk
git checkout develop
npm ci

# Cổng kiểm chứng bắt buộc (TypeCheck + Build + Windows Agent + 65+ Tests)
npm run verify

# Chạy cửa sổ debug (KIOSK_MODE=0 — hiện taskbar và cảnh báo FULLSCREEN_EXIT là bình thường)
npm run dev

# Chạy dev chế độ fullscreen/kiosk thật với API local để test lockdown
npm run dev:kiosk

# Đóng gói bộ cài đặt Windows (.exe) trong thư mục release/
npm run package:win
```

### 4.2. 7 Bất Biến Kỹ Thuật Cấm Vi Phạm
1. **Cách ly Electron tuyệt đối:** Giữ nguyên `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; không mở cửa sổ mới/webview.
2. **Preload tự chứa:** `electron/preload.ts` tuyệt đối không thêm runtime relative import (`import ... from './...'`).
3. **Zero Web Storage cho JWT:** Cấm lưu token vào `localStorage`/`sessionStorage`; chỉ giữ trong RAM `ApiClient`.
4. **0% lộ điểm tại Kiosk:** Không hiển thị điểm chấm, nhận xét AI hay nút phúc khảo trong Desktop App.
5. **Trạng thái vé viết HOA:** Chỉ dùng đúng 7 trạng thái `SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, `AI_GRADED`, `AUDITED`, `PUBLISHED`, `LOCKED`.
6. **Persist-First & mã hóa cục bộ:** Luôn lưu audio/metadata mã hóa `AES-256-GCM` vào IndexedDB trước khi gọi STT/upload; chỉ xóa toàn bộ nháp vé sau khi server xác nhận `SUBMITTED` *(ngoại trừ nháp của Phần đã `409 SECTION_LOCKED`)*.
7. **Windows-only & Cổng PR:** Production chỉ phát hành Windows 10/11 x64; mọi PR bắt buộc `npm run verify` đạt `Exit Code 0` và đúng Conventional Commits (`feat(mf-04): ...`, `feat(kiosk): ...`, `fix(kiosk): ...`).

---

## 5. Backlog Phase Sau (`P2 / Sau Khi Go-Live MF-04 v3` — KHÔNG CHẶN ĐỢT NÀY)

Các đề xuất nâng cao từ team rất có giá trị về mặt bảo mật & vận hành sản phẩm thật, được lưu lại rõ ràng để triển khai ở các đợt kế tiếp sau khi hoàn tất Go-Live & Demo `MF-04 v3`:

1. **Đợt `v3.1` — Mã kỳ thi công khai (`ExamCode` — `DK-00`):**
   - Nếu mở rộng cho thi diện rộng nhiều môn đồng thời trong cùng ngày, cân nhắc thêm `OfficialExamSession.ExamCode` (`COURSE_SEMESTER_ATTEMPT_######`) + endpoint `POST /official-exams/kiosk/resolve-ticket` (rate-limit, không lộ thông tin session ngoài roster) để màn đăng nhập nhận thêm `ExamCode`.
   - Không vội sửa `SemesterType` hay khóa nhập tay `ExamSet.SetCode` để giữ ổn định luồng TBM/GV hiện tại.
2. **Đợt `P2` — Hoàn thiện kiến trúc Device Trust đã chốt (`TPM 2.0 + Backend One-Time Challenge + Code Signing`):**
   - Chỉ triển khai sau khi có ngân sách/chứng chỉ Code Signing và mở rộng Backend thêm bảng đăng ký public key + challenge dùng 1 lần (CSPRNG, hash-at-rest, atomic consume, canonical payload test vector C# ↔ TS).
   - Bắt buộc rollout theo **feature flag phía server (`requireTpmDeviceProof = false` mặc định)** cùng quy trình revoke/re-enroll của Khảo thí để không làm tắc phòng thi khi laptop thiếu TPM hoặc cài lại Windows.
   - Ghi đúng bản chất bảo mật: TPM chứng minh proof-of-possession (không thay thế attestation tuyệt đối) và VM signals là lớp giảm/phát hiện rủi ro độc lập.

---

## 6. Các quyết định đã chốt cho đợt E2E
1. `PreCheckScreen` áp dụng fail-closed đối với tiến trình trình duyệt, công cụ điều khiển/ghi màn hình và virtual audio mà Windows Agent phát hiện trong Kiosk production.
2. Chưa bổ sung TTS trong phạm vi Go-Live hiện tại; câu hỏi tiếp tục hiển thị bằng chữ và hình theo contract Backend v3 để tránh mở thêm nguồn phát âm thanh trong phòng thi.
3. E2E thật phải dùng Backend v3 đã áp dụng migration `AddKioskVersionPolicyAndEmergencyExitChallenge` và dữ liệu ca thi hợp lệ; cần kiểm tra cả `426 KIOSK_UPGRADE_REQUIRED`, challenge hết hạn/dùng lại/sai thiết bị và luồng thoát được cấp quyền.
