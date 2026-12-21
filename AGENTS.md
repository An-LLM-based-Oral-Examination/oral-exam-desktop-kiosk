# AGENTS.md — Quy Chuẩn Phát Triển Desktop Kiosk (`desktop-kiosk/`)

## Quyền thao tác Git và production

- Mặc định lấy code từ `origin/develop` và đồng bộ vào nhánh tính năng đang làm. Chỉ commit, push và merge khi người dùng yêu cầu rõ ràng. Khi được phép push, dùng nhánh tính năng và tạo PR vào `develop` theo yêu cầu.
- **Tuyệt đối không push lên `main`, tạo PR nhắm vào `main`, merge vào `main` hoặc deploy production nếu chưa có sự cho phép rõ ràng của người dùng cho đúng repo, thao tác và đích.** Áp dụng cả với Git, GitHub CLI, API, auto-merge, workflow, tag và các cách kích hoạt gián tiếp.
- Quyền merge vào `main` và quyền triển khai production phải được xác nhận riêng. Nếu merge hoặc push sẽ tự kích hoạt triển khai, phải có phép cho cả hai trước khi thực hiện. Quy tắc này cũng áp dụng cho migration, rollback và thay đổi dữ liệu production.
- “Đồng ý với đề xuất”, “tiếp tục”, “đồng bộ code”, “build EXE kết nối production”, yêu cầu kiểm tra kết nối hoặc CI đã đạt đều không thay thế chỉ định rõ thao tác với `main` hoặc production. Nếu chưa rõ, dừng bước đó và hỏi lại.
- Trước khi ghi lên remote, kiểm tra repo, remote, nhánh nguồn, đích của refspec hoặc base của PR và workflow có thể được kích hoạt. Không tự ý đổi đích, force-push hay viết lại lịch sử.

> **Phạm vi sở hữu:** Thư mục `desktop-kiosk/` là phân hệ Desktop Client độc lập cho luồng thi chính thức **MF-04** (BYOD phòng Lab có Giám thị). Mọi chỉnh sửa Desktop Kiosk chỉ nằm trong `desktop-kiosk/` và không được can thiệp vào `frontend/` hay `backend/`.

---

## 1. Cấu Trúc Thư Mục 3 Tầng

```text
desktop-kiosk/
├── build/                      # Tài nguyên đóng gói (icon.png)
├── docs/                       # Tài liệu kiến trúc & walkthrough MF-04
├── electron/                   # Electron Main & Preload Shell (bundle qua vite.electron.config.ts)
│   ├── main.ts                 # Vòng đời ứng dụng, cửa sổ chính & đăng ký IPC
│   ├── preload.ts              # ContextBridge sandbox (tuyệt đối KHÔNG import file nội bộ lúc runtime)
│   ├── config.ts               # Cấu hình runtime, URL API, cờ lockdown & trusted origins
│   ├── device.ts               # Quản lý X-Device-Id bền vững (^[A-Za-z0-9._:-]{16,128}$)
│   ├── security.ts             # Lockdown cửa sổ, chặn phím tắt, theo dõi màn hình & đẩy sự kiện an ninh
│   └── windows-agent.ts        # Cầu nối tới Oes.WindowsAgent; fallback chỉ dành cho development
├── native/
│   └── Oes.WindowsAgent/       # Sidecar .NET 8 trên Windows (dò đa màn hình, VM, remote control, tiến trình cấm)
├── scripts/                    # Script build sidecar & kiểm chứng tự động
├── src/                        # Renderer React 19 + TypeScript (bundle qua vite.config.ts)
│   ├── types/                  # Hợp đồng DTO MF-04
│   ├── services/               # ApiClient (RAM token), IndexedDB AES-GCM offline-draft
│   ├── utils/                  # Formatters, crypto SHA-256, retry
│   ├── hooks/                  # React hooks giao tiếp window.kioskApi
│   ├── screens/                # Các màn hình tách biệt theo bước MF-04
│   └── styles/                 # CSS chuẩn Calm Academic Depth
└── tests/                      # Bộ kiểm thử hợp đồng & đơn vị
```

---

## 2. Bất Biến Bảo Mật & Nghiệp Vụ MF-04 Bắt Buộc

1. **Cách ly Electron tuyệt đối:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, chặn `setWindowOpenHandler`, `will-navigate`, `will-attach-webview`.
2. **Preload tự chứa (Self-contained):** `electron/preload.ts` chỉ dùng `import { contextBridge, ipcRenderer } from 'electron'` và `import type`; không dùng relative runtime imports để đảm bảo an toàn dưới chế độ `sandbox: true`.
3. **Không lưu JWT ra storage:** Tuyệt đối cấm `localStorage`/`sessionStorage` cho token; chỉ giữ JWT trong bộ nhớ `ApiClient`.
4. **Không lộ điểm tại Kiosk:** Không hiển thị điểm số, nhận xét AI hay nút phúc khảo tại Desktop Kiosk.
5. **Trạng thái vé chữ HOA:** Chỉ dùng 7 trạng thái `SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, `AI_GRADED`, `AUDITED`, `PUBLISHED`, `LOCKED`.
6. **Persist-First & Offline Journal mã hóa:** Audio và metadata cục bộ bắt buộc mã hóa `AES-256-GCM` trong IndexedDB; chỉ xóa journal sau khi Backend xác nhận bài đã nộp.
7. **Windows-only & Fail-Closed ở production:** Bản thi thật chỉ hỗ trợ Windows 10/11 x64. Kiến trúc bảo mật đích vẫn là **TPM-backed identity + Backend one-time challenge + MachineGuid + Windows Agent VM signals + fail-closed**. Đợt MF-04 v3 tiếp tục dùng BYOD hiện có trong khi chờ Backend challenge; thiếu Agent hoặc không xác minh được môi trường thì phải chặn. TPM/challenge triển khai tăng dần qua feature flag nhưng không được xóa khỏi kiến trúc đích.

---

## 3. Lệnh Kiểm Chứng Cứng

```powershell
npm run typecheck
npm run build
npm test
npm run verify
```
