# System Architecture — Oral Exam Desktop Kiosk

## 1. Phạm vi hệ thống

Desktop Kiosk là client dành riêng cho sinh viên tham gia kỳ thi chính thức. Ứng dụng không sở hữu nghiệp vụ tạo kỳ thi, chấm điểm, công bố điểm hoặc phúc khảo. Các quyết định nghiệp vụ và dữ liệu chính thức thuộc Backend `oral-exam-system`.

Production target hiện tại là Windows. Electron cung cấp giao diện và kiosk shell; `Oes.WindowsAgent` đọc tín hiệu hệ điều hành; Backend là nguồn sự thật cho tài khoản, vé thi, phiên thiết bị, bài nộp và anti-cheat.

## 2. Sơ đồ tổng thể

```mermaid
flowchart LR
  Student["Sinh viên"] --> Renderer

  subgraph Desktop["Oral Exam Desktop Kiosk — Windows"]
    Renderer["React Renderer<br/>UI, exam state, recording,<br/>encrypted offline journal"]
    Preload["Sandboxed Preload<br/>window.kioskApi"]
    Main["Electron Main<br/>window lockdown, IPC,<br/>R2 upload, device identity"]
    Agent["Oes.WindowsAgent .NET 8<br/>MachineGuid, VM, RDP,<br/>displays, forbidden processes"]

    Renderer -->|"typed IPC"| Preload
    Preload --> Main
    Main -->|"spawn/watch + JSON"| Agent
  end

  Renderer -->|"HTTPS REST + JWT + kiosk headers"| Api
  Main -->|"presigned HTTPS PUT"| R2

  subgraph OES["oral-exam-system"]
    Api["ASP.NET Core Web API"]
    Application["Application<br/>CQRS / OfficialExams"]
    Infrastructure["Infrastructure<br/>EF Core, storage, providers"]
    Domain["Domain<br/>exam entities and states"]
    Db[("PostgreSQL")]

    Api --> Application
    Application --> Domain
    Application --> Infrastructure
    Infrastructure --> Db
  end

  Infrastructure --> R2[("Cloudflare R2")]
  Infrastructure --> Stt["Speech-to-Text"]
  Infrastructure --> Ai["AI grading / follow-up"]
```

## 3. Thành phần Desktop

| Thành phần | Vị trí | Trách nhiệm |
| --- | --- | --- |
| React Renderer | `src/` | Màn hình sinh viên, state phiên thi, ghi âm, transcript, gọi REST API, persist-first và khôi phục draft |
| Contract types | `src/types/` | Contract tách theo domain: `auth`, `official-exam`, `anti-cheat`, `speech`, `offline-draft`, `kiosk`, `api` |
| Preload | `electron/preload.ts` | Công bố API IPC hẹp qua `window.kioskApi`; không cấp trực tiếp Node.js cho renderer |
| Electron Main | `electron/main.ts` | Vòng đời app, IPC, upload R2, quyền media, local audit log và điều phối Windows Agent |
| Local logger | `electron/local-logger.ts` | Ghi JSONL có xoay vòng giới hạn; che token, mật khẩu, nội dung bài thi, URL query, GUID và dữ liệu thiết bị trước khi ghi đĩa |
| Electron security | `electron/security.ts` | Kiosk/fullscreen, chặn navigation, cửa sổ mới, shortcut và theo dõi display |
| Device identity | `electron/device.ts` | Chọn fingerprint từ Agent, lưu bền vững bằng `safeStorage`, fallback sang installation UUID |
| Windows Agent bridge | `electron/windows-agent.ts` | Khởi động `Oes.WindowsAgent`, đọc snapshot và duy trì watch process |
| Native Windows Agent | `native/Oes.WindowsAgent/` | Đọc `MachineGuid`, màn hình, RDP, VM indicators và process vi phạm |

## 4. Quan hệ với Backend

Desktop sử dụng các API hiện có của `oral-exam-system`; không xây Backend riêng.

```mermaid
sequenceDiagram
  participant UI as React Renderer
  participant Main as Electron Main
  participant Agent as Windows Agent
  participant API as OES Web API
  participant R2 as Cloudflare R2

  UI->>Main: getRuntimeInfo / getSecuritySnapshot
  Main->>Agent: probe/watch
  Agent-->>Main: fingerprint + environment signals
  Main-->>UI: device and security snapshot

  UI->>API: POST /auth/kiosk/password-login
  API-->>UI: access token + refresh token
  UI->>API: GET ticket / POST check-in
  API-->>UI: ticket + kiosk session token

  loop Trong phiên thi
    UI->>API: heartbeat + anti-cheat events
    UI->>UI: encrypt and persist audio draft
    UI->>API: request upload authorization
    UI->>Main: uploadAudioToR2
    Main->>R2: presigned PUT
    UI->>API: submit question answer
  end

  UI->>API: submit exam
  API-->>UI: server-confirmed terminal status
  UI->>Main: authorize exit after submit
```

Backend chịu trách nhiệm cuối cùng về:

- xác thực tài khoản sinh viên và rotation refresh token;
- vé thi, thời gian ca thi và bộ đề được phân;
- ràng buộc `student + ticket + device + active kiosk session`;
- cấp quyền upload, niêm phong audio và lưu submission;
- follow-up, STT, AI grading và trạng thái bài thi;
- lưu anti-cheat log, khóa và mở khóa vé.

## 5. Device identity và phát hiện máy ảo

`Device ID` chỉ trả lời câu hỏi “cài đặt hoặc thiết bị nào đang giữ phiên thi”. Bản thân Device ID không chứng minh máy vật lý và không phát hiện máy ảo.

Kiến trúc hiện tại dùng hai cơ chế riêng:

1. `Oes.WindowsAgent` tạo fingerprint từ `MachineGuid` và thông tin máy; Electron lưu fingerprint bằng `safeStorage` để giữ ổn định qua restart.
2. Agent kiểm tra VM/RDP/process/display độc lập và PreCheck chặn check-in khi môi trường Windows không xác minh được hoặc có vi phạm.

Không nên dùng riêng một “OS ID” làm cơ chế chống VM. Máy ảo cũng có `MachineGuid`, và giá trị hệ điều hành có thể thay đổi khi cài lại Windows hoặc bị sao chép trong image/clone. Thiết kế mạnh hơn cho tương lai là khóa riêng không xuất được do TPM bảo vệ, kết hợp challenge một lần từ Backend và chữ ký thiết bị. VM detection vẫn là một tín hiệu bổ sung, không phải bằng chứng tuyệt đối.

## 6. Version gate và thoát Kiosk khẩn cấp

- Backend cấu hình `KioskSecurity:MinimumSupportedVersion` và trả `426 KIOSK_UPGRADE_REQUIRED` tại đăng nhập Kiosk, check-in hoặc heartbeat khi client quá cũ. Heartbeat khiến một phiên đang chạy cũng chuyển sang trạng thái khóa nếu chính sách version thay đổi.
- Cán bộ Khảo thí có role `examination_officer` cấp challenge thoát khẩn cấp cho đúng ticket đang gắn thiết bị. Backend chỉ lưu SHA-256, thu hồi challenge cũ còn hiệu lực và giới hạn thời gian sử dụng.
- Sinh viên gửi challenge cùng `Authorization`, `X-Device-Id`, `X-Kiosk-Version` và `X-Kiosk-Session-Token`. Backend kiểm tra chủ vé, thiết bị, phiên Kiosk, hạn dùng và trạng thái dùng một lần trong transaction khóa ticket.
- Renderer chỉ gọi IPC mở khóa và yêu cầu thoát sau khi Backend trả `exitAuthorized=true`. Challenge sai, hết hạn, bị thu hồi, dùng lại hoặc từ thiết bị khác đều fail-closed.

## 7. Ranh giới dữ liệu và bảo mật

- Backend là nguồn sự thật; client không tự quyết định trạng thái chính thức, điểm hoặc quyền mở khóa.
- Token không được ghi vào `localStorage`/`sessionStorage` hoặc log.
- Local log chỉ ghi sự kiện vận hành tối thiểu, tối đa 5 MiB/file và 5 file; không ghi audio, câu hỏi, transcript, token hoặc raw MachineGuid.
- Renderer không có Node integration; mọi quyền hệ điều hành đi qua preload IPC hẹp.
- Audio và metadata phải được mã hóa và lưu local trước khi upload.
- Draft chỉ được xóa sau khi Backend xác nhận trạng thái tương ứng.
- Device ID, VM detection và process scanning là các tín hiệu khác nhau; không thay thế lẫn nhau.
- Anti-cheat cung cấp chặn, bằng chứng và phục hồi; không bảo đảm loại bỏ hoàn toàn gian lận.

## 8. Luồng dữ liệu bài thi

```text
record audio
  -> encrypt and persist draft (RECORDED)
  -> request upload authorization (UPLOAD_AUTHORIZED)
  -> Electron Main uploads to R2 (AUDIO_UPLOADED)
  -> Backend records question answer (ANSWER_SUBMITTED)
  -> Backend confirms final exam submission
  -> Desktop clears confirmed local evidence
```

## 9. Ranh giới build và triển khai

- Renderer được build bằng Vite.
- Electron Main/Preload được build riêng thành CommonJS.
- Windows Agent được publish từ .NET 8 và đóng gói cùng ứng dụng.
- Electron Builder tạo Windows NSIS installer `.exe`.
- `npm run verify` là quality gate tĩnh/unit/contract; nghiệm thu Go-Live vẫn cần E2E với Backend và cài đặt trên máy Windows sạch.
