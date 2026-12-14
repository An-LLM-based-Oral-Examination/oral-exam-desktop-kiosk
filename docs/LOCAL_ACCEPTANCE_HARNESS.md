# Local acceptance harness — Desktop Kiosk

> Phạm vi: runner hồi quy phát triển, được viết cho clone local riêng ngày 12–13/12/2026. Đây không phải bootstrap tự động, không phải portable CI và không phải chứng nhận production. Tài liệu này không ghi nhận lượt chạy mới; nghiệm thu EXE/thi thật còn **Pending** nếu chưa có bằng chứng tương ứng.

## Môi trường bắt buộc

Nhóm runner DB/API cùng import `scripts/local-recovery-fixture.mjs`. Guard kiểm tra trước mutation:

- `KIOSK_E2E_ALLOW_MUTATION=1` được đặt có chủ đích.
- Container API `oralexam-kiosk-b01-e2e` đang chạy, publish `127.0.0.1:5015` tới `5000/tcp`.
- Connection string của container trỏ host PostgreSQL `postgres` hoặc `oralexam-postgres`, DB **`oralexam_kiosk_b01_e2e_20261212`**.
- Container PostgreSQL `oralexam-postgres`, user `oralexam`; `SELECT current_database()` trả đúng tên clone.
- API tương ứng ở `http://127.0.0.1:5015/api/v1`, schema/migration phải khớp source đang kiểm thử.

Không đổi guard sang DB gốc/production chỉ để chạy được test. Guard xác nhận target, **không tạo bản sao lưu và không bảo đảm dữ liệu trong clone có thể xóa**. Dành clone riêng, sao lưu trước chạy và không dùng đồng thời với lượt manual của sinh viên khác: một số runner reset vé, xóa submission/job hoặc thay policy/structure trong clone.

Fresh clone repository chưa đủ để chạy nhóm này. Cần chuẩn bị dữ liệu thử ngoài runner:

| Dữ liệu phụ thuộc | Runner sử dụng |
| --- | --- |
| Session `00000000-0000-0000-0000-00000000002b`, shift `00000000-0000-0000-0000-000000000027`, proctor/examiner được phân công hợp lệ | Wizard, policy API, matrix, recovery |
| Vé mẫu `00000000-0000-0000-0000-000000000028`, set `PRN231-SET03`, các câu/item/section/slot tương ứng | Recovery tạo/reset ticket và kiểm thi |
| Bảng local `kiosk_e2e_ticket_template`, `kiosk_d01_shift_template`, quan hệ user/candidate/session/set đầy đủ | Matrix/focus/wizard và các runner nối tiếp |
| User mẫu `hoalvse170001`, tài khoản role fixture đủ quyền, mật khẩu khớp bản clone | Focus và kiểm RBAC |
| File `../tmp/desktop-kiosk-e2e-tone.wav` tính từ root Desktop, là WAV fixture hợp lệ | Recovery dùng microphone giả lập Chromium |
| Repo `../oral-exam-system/frontend`, dependencies và Vite config của Web đã sẵn sàng | Chrome wizard |

Các script tạo/reset ca riêng cho từng buổi demo được lưu ngoài source commit trong workspace `tmp`; không coi chúng là bootstrap chuẩn được phân phối cùng repository. Nếu thiếu template/UUID, dừng và dựng fixture riêng có kiểm soát; không tự chạy trên dữ liệu thật. Không commit dump, profile trình duyệt, ảnh khuôn mặt, audio thi, file môi trường hay credentials để bổ sung prerequisites.

## Credentials và cách chạy

Tất cả credentials phải truyền qua biến môi trường bằng cơ chế local an toàn, không lưu vào source hoặc paste log. Dùng tài khoản disposable, không dùng thông tin production.

| Runner | Biến môi trường ngoài opt-in mutation | Lệnh từ root Desktop |
| --- | --- | --- |
| API policy defaults/isolation/audit/RBAC | `KIOSK_E2E_OFFICER_USERNAME`, `KIOSK_E2E_OFFICER_PASSWORD`, `KIOSK_E2E_USERNAME`, `KIOSK_E2E_PASSWORD` | `npm.cmd run test:api:shift-policies` |
| D01 matrix validation/guard/race/RBAC | Cặp `_USERNAME`/`_PASSWORD` cho `KIOSK_E2E_OFFICER`, `KIOSK_E2E_PROCTOR`, `KIOSK_E2E_LECTURER`, `KIOSK_E2E_HEAD`; thêm `KIOSK_E2E_USERNAME`, `KIOSK_E2E_PASSWORD` cho student | `node scripts/e2e-d01-matrix.mjs` |
| Focus API/state | Cặp `_USERNAME`/`_PASSWORD` cho `KIOSK_E2E_OFFICER`, `KIOSK_E2E_PROCTOR`; `KIOSK_E2E_PASSWORD` phải khớp user mẫu được clone | `node scripts/e2e-focus-policy.mjs` |
| Chrome wizard | `KIOSK_E2E_OFFICER_USERNAME`, `KIOSK_E2E_OFFICER_PASSWORD` | `npm.cmd run test:e2e:shift-policy-wizard` |
| Electron recovery/policy/camera | `KIOSK_E2E_USERNAME`, `KIOSK_E2E_PASSWORD`, cặp `_USERNAME`/`_PASSWORD` cho `KIOSK_E2E_PROCTOR`, `KIOSK_E2E_SECOND` | `npm.cmd run test:e2e:recovery` |

Recovery có thể chọn `KIOSK_E2E_FLOW=policies` hoặc `camera` để chạy nhánh mục tiêu. Không đặt biến này thì chạy nhánh recovery chính; đọc runner trước khi chạy để biết các mutation và các fixture cần dùng. Windows cần Node/npm theo `package.json`, Docker CLI; development Electron và renderer/native phải phù hợp mục tiêu kiểm thử. Wizard dùng Chrome/Edge cài sẵn và mở Web riêng cổng **5186**; cổng phải trống. Cổng **5185** của buổi manual không do wizard này cung cấp.

Runner độc lập không đụng API/DB: `npm.cmd run test:recording-journal`. Script dùng Vite cổng loopback ngẫu nhiên và Chromium thực để kiểm IndexedDB/crash/restart bằng audio tổng hợp. Có thể đặt `RECORDING_TEST_CHROMIUM_PATH` tới Chrome/Edge đã cài. Native classification chạy qua `npm.cmd run verify`; cần .NET SDK nếu muốn chạy phần native trên máy phát triển.

## Bằng chứng và giới hạn

- Report JSON, screenshot và profile sinh dưới `../tmp/` ở workspace parent, không phải deliverable nguồn. Những link `../../tmp/...` trong plan là bằng chứng lịch sử local, có thể không tồn tại ở fresh clone.
- Một số runner giữ tài nguyên trong clone để đối soát, một số tự xóa tài nguyên của lượt chạy. Không giả định toàn bộ DB trở về nguyên trạng sau mỗi lệnh; không chạy nhiều runner cùng clone song song.
- Recovery dùng media giả lập và route STT fixture. PASS chứng minh các nhánh được kiểm, không chứng minh mic/camera vật lý, STT provider thật, quota AI hoặc nộp bài production.
- API matrix có inject trạng thái bằng SQL; wizard dùng Web/API/DB thật trên clone. Không chuyển kết quả này thành PASS full E2E EXE.
- Test Windows key, khóa phím thật, duplicate/extend và cắm/rút màn hình cần nghiệm thu riêng trên EXE/native. Các mục chưa có kết quả giữ **Pending**.
- Khi bàn giao báo cáo, ghi commit của hai repo, phiên bản API/schema, runner, thời điểm, phạm vi mock và kết quả thực tế; che token, connection string và dữ liệu cá nhân.
