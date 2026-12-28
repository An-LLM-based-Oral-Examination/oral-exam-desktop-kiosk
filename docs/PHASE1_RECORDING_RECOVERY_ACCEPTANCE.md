# Phase 1 — Recording, Recovery và Version Gate

**Phạm vi**

Tài liệu này là hợp đồng nghiệp vụ và tiêu chí nghiệm thu cho Phase 1 của Desktop Kiosk. Phạm vi gồm lựa chọn bản ghi, nộp lại, sự cố, khôi phục phiên và kiểm tra version trước khi vào thi.

## 1. Nguyên tắc nền

- Backend là nguồn sự thật về vé, danh sách bản trả lời bắt buộc, quyền khôi phục và version cấu hình.
- Desktop bảo toàn dữ liệu local, không tự cấp quyền, không tự bù giờ và không tự kết luận vi phạm.
- Bản đã khóa không được sửa hoặc chọn lại.
- Sinh viên chỉ thấy trạng thái nghiệp vụ ngắn gọn. Chi tiết kỹ thuật dành cho Giám thị, Khảo thí và audit.

## 2. Quy tắc chọn bản ghi

| Tình trạng | Kết quả |
| --- | --- |
| Đã Confirm | Giữ đúng take đã chọn và chỉ retry take đó |
| Chưa Confirm, có take hoàn chỉnh | Dùng take hoàn chỉnh mới nhất đã lưu trước hạn |
| Take mới nhất đang ghi dở | Không dùng take đó |
| Chưa từng bấm ghi | `NOT_ATTEMPTED`, tự chốt bỏ trống |
| Đã ghi nhưng không có take hoàn chỉnh | `NO_VALID_RECORDING`, tự tạo sự cố |
| Take mới nhất chưa upload | Giữ take mới nhất và retry, không quay về take cũ |

Áp dụng cho ghi âm một lần, ghi âm nhiều lần và từng lượt AI Roleplay.

## 3. Bản bắt buộc và evidence-only

- Backend phải trả danh sách các bản trả lời bắt buộc theo version cấu hình gắn với vé.
- Desktop không tự suy đoán bản bắt buộc từ tên Part, loại câu hoặc số lượt.
- Chỉ bản trả lời bắt buộc cần server xác nhận trước khi hiển thị `Đã nộp thành công`.
- `evidence-only` tiếp tục đồng bộ nền và không chặn trạng thái đã nộp.
- Nếu Backend thiếu danh sách bắt buộc hoặc trả sai version, Desktop chuyển sang cần đối soát.

## 4. Retry và trạng thái gửi

- Desktop retry bản trả lời bắt buộc trong 2 phút.
- Hết 2 phút vẫn giữ bản local, không xóa và không đánh dấu bỏ câu.
- Nếu chưa có server receipt, trạng thái là `PENDING_SERVER_CONFIRMATION`.
- Sau khi Khảo thí cho phép gửi, trạng thái là `APPROVED_PENDING_UPLOAD`.
- Khi máy chủ từ chối sau khi đã cho phép, trạng thái là `UPLOAD_REJECTED`, không retry vô hạn và không tự tạo submission mới.
- Chỉ báo đã nộp khi đã đối soát đủ bản bắt buộc và Backend xác nhận nộp toàn bài. Receipt của một câu không thay thế xác nhận toàn bài.

## 5. Sự cố tự tạo

Desktop tự tạo sự cố cho các nhóm sau:

- Bản hợp lệ chưa được máy chủ xác nhận sau 2 phút.
- Đã ghi nhưng không có bản ghi hoàn chỉnh.
- Crash, mất điện hoặc đóng ứng dụng bất thường khi đang làm bài.
- Vé yêu cầu khôi phục.
- Windows Agent mất kết nối vượt ngưỡng.
- Xung đột thiết bị hoặc phiên thi.

Không tạo sự cố khi sinh viên chưa từng ghi (`NOT_ATTEMPTED`) hoặc chỉ mất mạng ngắn nhưng vẫn lưu và tiếp tục offline an toàn.

Sự cố khác loại là các record riêng, cùng liên kết với sinh viên và vé. Cùng loại khi chưa đóng thì cập nhật record hiện tại. Chỉ tạo record mới sau khi record cũ đã đóng.

## 6. Phân quyền xử lý sự cố

### Sinh viên

- Chỉ thấy trạng thái chung như đang lưu, đang gửi, chưa thể gửi, đang chờ xử lý hoặc đã nộp.
- Không thấy câu, Part, take, receipt hoặc mã nội bộ.
- Không sửa hoặc chọn take khác sau khi bản đã khóa.

### Giám thị

- Kiểm tra đúng sinh viên, ghế, tình trạng máy và kết nối thực tế.
- Ghi chú ngắn và bấm chuyển Khảo thí.
- Không chọn take, phân loại lỗi hệ thống, quyết định bù giờ hoặc mở khóa bài.

### Khảo thí

- `Cho phép gửi bản đã khóa` để Desktop retry đúng bản đã khóa.
- `Từ chối` với lý do bắt buộc. Bản ghi bị khóa vĩnh viễn và không được gửi lại.
- Sự cố chỉ đóng sau khi máy chủ nhận thành công hoặc có quyết định từ chối cuối cùng.

## 7. Khôi phục phiên

- Đúng máy cũ và đúng vé thì bỏ qua camera, microphone và pre-check, chỉ hiện màn hình khôi phục.
- `HOLD` hoặc `RESUME_REQUIRES_REVIEW` chỉ hiện màn hình chờ.
- Sau khi được duyệt, hiển thị nút `Tiếp tục thi`, không tự chuyển màn hình.
- Ca đã hết giờ chỉ hiện bài đã khóa và trạng thái chờ gửi hoặc chờ duyệt.
- Vé đã nộp đủ bản bắt buộc chỉ hiện `Bài thi đã nộp thành công`.
- Vé bị từ chối, đình chỉ hoặc thu hồi không được tiếp tục.
- Emergency exit phải có xác nhận, giữ nguyên dữ liệu và sự cố local.

## 8. Lưu trữ local

- Giữ audio, journal và evidence 10 ngày sau khi bài đã được đối soát hoặc xử lý xong.
- Không dọn khi sự cố còn mở, còn retry hoặc chưa có quyết định cuối.
- Dọn bằng cơ chế có kiểm soát.
- Cập nhật EXE không được xóa thư mục dữ liệu thi.

### 8.1. Vòng đời dữ liệu trên Desktop

| Giai đoạn | Điều kiện và kết quả |
|---|---|
| Đang làm, offline, mất điện | Tiếp tục dùng IndexedDB mã hóa của V3 cho chunk ghi âm, bản nháp, lựa chọn take và lệnh chuyển Part. Chưa chạy đồng hồ dọn. |
| Backend nhận từng câu | Ghi nội dung đã chốt vào kho Electron, đọc lại để kiểm tra, lưu biên nhận mã hóa trong IndexedDB rồi mới bỏ đúng phiên bản khỏi hàng đợi. Một lần xác nhận xóa bản nháp Writing trống không phải biên nhận câu trả lời. |
| Crash sau khi Backend nhận | Khi đối soát vé, nếu còn bản nháp đúng ô và SHA-256 khớp, lưu lại bản đó mà không gửi lại câu trả lời. Bản chưa chọn, khác hash, ghi lỗi hoặc thay đổi trong khi chờ phải được giữ để xử lý. |
| Đối soát | GET `/official-exams/tickets/{ticketId}/submission` phải trả đúng vé, phiên bản, trạng thái nộp và danh sách bắt buộc hợp lệ. Đối chiếu mã submission và hash, kiểm tra hàng đợi rồi gắn mốc UTC máy chủ. Không dùng số bài chờ chấm làm số bài chờ gửi. |
| Đủ 10 × 24 giờ | Khi ứng dụng tải vé của cùng sinh viên, kiểm tra lại trạng thái Backend và danh sách đã đối soát. Bản đóng gói còn yêu cầu thời gian từ header Date của GET thành công. Chỉ dọn bản đã xác nhận khi không còn lệnh gửi hoặc chuyển Part, bản nháp chưa xử lý hay xung đột. |
| Gián đoạn khi dọn | Sau khi xác minh, Electron chuyển thư mục sang `<ticketId>.expired`. IndexedDB ghi cờ `expiryPrepared` vào biên nhận mã hóa trước khi Electron xóa tệp. Khi mở lại, Desktop phải kiểm tra lại chủ vé, phản hồi Backend và hạn lưu. Nếu thiếu thư mục mà chưa có cờ và không có thư mục chờ dọn hợp lệ, Desktop giữ nguyên biên nhận. |
| Không đủ bằng chứng | Giữ lại khi offline, từ chối quyền, thiếu danh sách, sự cố chặn đối soát, hash sai hoặc dữ liệu hỏng. Dữ liệu có thể tồn tại quá 10 ngày nếu sinh viên không quay lại máy. Bằng chứng chưa bàn giao và vé bị từ chối vẫn cần quyết định cuối của Backend. |

**Cấu trúc lưu trên Windows** — `%APPDATA%\oral-exam-desktop-kiosk\exam-recovery\<ticketId>\` với hồ sơ mặc định.

- Mỗi tệp `<SHA-256 của khóa câu trả lời>.enc` chứa thông tin biên nhận và nội dung audio đã chọn hoặc Writing UTF-8. Khóa câu gồm vé, câu hỏi, mục con và chỉ số lượt nếu là audio. Các take dự phòng trong IndexedDB vẫn tuân theo chính sách V3.
- `manifest.enc` chứa phiên bản, mốc đối soát và danh mục bản lưu trên chính máy này. Câu từ thiết bị khác không thể được tái tạo từ hash. Biên nhận từ bản cũ thiếu dữ liệu xác minh không được tự động coi là có bản sao.
- Electron dùng AES-256-GCM với khóa ngẫu nhiên riêng từng tệp, bảo vệ khóa bằng safeStorage. Ghi tệp tạm đã mã hóa, đồng bộ xuống đĩa, đổi tên và đọc lại. Không có API cho renderer đọc nội dung kho hoặc xóa đường dẫn tùy ý. Thư mục `.expired` là bước trung gian khi dọn, có thể kiểm tra lại sau gián đoạn.
- Không xóa hồ sơ Windows hoặc sao chép thư mục sang máy khác để thử khôi phục. Khả năng đọc khóa phụ thuộc tài khoản Windows. Kho này không tự cấp quyền nộp lại hay sửa bài.

**Tham chiếu triển khai**

- [Nộp và khôi phục Writing](../src/App.tsx), [audio và retry](../src/services/turn-sync.ts), [kiểm tra bản nháp trước khi xóa](../src/services/offline-draft.ts).
- [Biên nhận, đối soát và dọn](../src/services/submission-receipts.ts), [lệnh chờ](../src/services/section-journal.ts), [nhật ký ghi âm](../src/services/recording-journal.ts).
- [Hợp đồng IPC](../electron/archive-contract.d.ts), [preload](../electron/preload.ts), [kiểm tra bên gửi và giờ máy chủ](../electron/main.ts), [kho mã hóa](../electron/recovery-archive.ts).
- [Kiểm thử tệp và sự cố](../tests/recovery-archive.test.mjs), [Chromium](../scripts/verify-recording-journal-browser.mjs), [Electron Windows](../scripts/verify-recovery-archive.cjs). Chạy `npm run verify`, `npm run test:recording-journal` rồi `.\node_modules\electron\dist\electron.exe .\scripts\verify-recovery-archive.cjs`. Kiểm thử Electron dùng hồ sơ riêng và thời gian giả lập, không truy cập Backend.

## 9. Version gate

Kiểm tra ngay sau đăng nhập cả:

- Version Desktop App.
- Version cấu hình đề thi.

Nếu sai version:

- Chỉ thông báo ngắn rằng ứng dụng không phù hợp và nêu version đúng.
- Có nút `Đóng ứng dụng`.
- Không vào camera, microphone, pre-check hoặc bài thi.
- Sinh viên tự đóng EXE cũ, tự tải EXE mới và tự đăng nhập lại.
- Desktop không tự tải, không tự cập nhật và không tự đăng nhập.

Nếu Backend không kết nối hoặc không trả đủ version, không cho vào thi và chỉ hiển thị thông báo không thể xác minh version cùng thao tác thử lại.

## 10. Acceptance criteria

Phase 1 chỉ đạt khi:

1. Take được chọn đúng theo Confirm hoặc take hoàn chỉnh mới nhất.
2. Take đang ghi dở không bao giờ trở thành bản chính.
3. `NOT_ATTEMPTED` tự chốt bỏ trống và không tạo sự cố.
4. `NO_VALID_RECORDING` tự tạo sự cố.
5. Retry bản bắt buộc tối đa 2 phút và không xóa dữ liệu local.
6. Evidence-only không chặn nộp.
7. Giám thị chỉ xác minh và chuyển yêu cầu.
8. Khảo thí cho phép gửi hoặc từ chối có lý do.
9. Cho phép gửi thì retry đúng bản đã khóa.
10. Từ chối thì không được sửa hoặc gửi lại.
11. Nhiều sự cố được tách và chống tạo record trùng.
12. Khôi phục đúng máy, đúng vé không chạy lại pre-check.
13. Vé `HOLD` không mở bài cho tới khi được duyệt.
14. Chỉ hiển thị `SUBMITTED` khi tất cả bản bắt buộc đã có receipt.
15. Version sai bị chặn ngay sau login.
16. Thiếu version hoặc mất Backend cũng bị chặn.
17. Dữ liệu local được giữ 10 ngày sau khi xử lý xong.

## 11. Kế hoạch triển khai và kiểm thử

### Bước 1 — State model và contract

Chuẩn hóa type, trạng thái take, incident và danh sách bản bắt buộc từ Backend.

### Bước 2 — Recording selection

Implement Confirm, latest valid take, `NOT_ATTEMPTED` và `NO_VALID_RECORDING`.

### Bước 3 — Retry và incident

Implement timeout 2 phút, tạo sự cố, cập nhật sự cố cùng loại và phân biệt evidence-only.

### Bước 4 — Recovery UI

Implement màn hình chờ, `Tiếp tục thi`, gửi bản đã khóa, từ chối có lý do và các trạng thái hết hạn.

### Bước 5 — Version gate

Chặn trước camera/microphone/pre-check khi version Desktop hoặc exam config không đúng.

### Bước 6 — Regression và E2E

Kiểm thử một take, nhiều take, Confirm, chưa Confirm, crash, offline, retry, Roleplay, Writing và khôi phục đúng máy. Sau đó chạy lại toàn bộ LOSS trên Desktop cùng Giám thị và Khảo thí.

## 12. Giới hạn phạm vi

Tài liệu này không thay đổi logic Backend, giao diện Giám thị/Khảo thí hoặc cơ chế cập nhật EXE. Các phần đó chỉ được tích hợp theo contract đã chốt và phải kiểm thử riêng.

## 13. Bàn giao triển khai từ Desktop adfd08e

Các mục phía trên mô tả yêu cầu nghiệm thu. Bảng này phân biệt thay đổi local với phần chưa tích hợp.

| Nhóm | Đã có trong Desktop | Cần xác minh hoặc triển khai tiếp |
| --- | --- | --- |
| Chốt audio | [offline-draft.ts](../src/services/offline-draft.ts) ghi mốc sau giao dịch lưu bản dự phòng. [App.tsx](../src/App.tsx) xét hạn Slot, Part, toàn bài. Confirm đã vào hàng đợi được ưu tiên. | Kiểm tra API nhận đúng audio khi offline, khi đóng ứng dụng giữa hai giao dịch và khi journal cũ chưa có mốc lưu. Không tự suy ra mốc lưu từ giờ bắt đầu thu. |
| Khôi phục | [session-resume.ts](../src/services/session-resume.ts) chờ thao tác sinh viên tại RESUME_READY. Đúng thiết bị đã bắt đầu thi thì bỏ qua màn hình kiểm tra, vẫn xác thực với máy chủ. | Chạy EXE với máy cũ, máy khác, mất quyền khi đang chờ và nhiều sự cố chặn. Kiểm tra mic thật khi quay lại. |
| Lưu trữ | [submission-receipts.ts](../src/services/submission-receipts.ts) tính 10 ngày từ lần đối soát, kiểm tra hàng đợi và các biên nhận mới trước khi dọn bản dự phòng và capture đã bàn giao. | Evidence chưa bàn giao và yêu cầu từ chối cần mốc xử lý cuối từ Backend. Không suy ra hết hạn từ đồng hồ Windows. |
| Phiên bản | Xử lý HTTP 426 yêu cầu nâng phiên bản trước Pre-check, cho đóng ứng dụng. | Hợp đồng kiểm tra cấu hình đề và kiểm tra thiếu phiên bản còn thiếu. |
| Sự cố | Giữ luồng báo cáo Recovery hiện có. | Mốc chờ 120 giây từ khi gửi khác với hạn nộp trễ tính từ deadline. Cần bổ sung API trước khi tự chuyển các trạng thái mới. |

### Hợp đồng cần phối hợp với Web/API

1. GET /official-exams/tickets/current cần cung cấp phiên bản ứng dụng được chấp nhận, phiên bản cấu hình cố định theo vé và thông tin để đối chiếu. Phân biệt lỗi EXE với lỗi cấu hình phía máy chủ. Không dùng PolicyVersion của phòng thay cho phiên bản đề.
2. Trả danh sách bắt buộc theo vé, câu, mục con và lượt Roleplay thực tế. Khi đối soát cần nhận biết bản đã nhận theo mã nộp và hash, bản bỏ trống hợp lệ và dữ liệu chỉ làm bằng chứng. Danh sách thiếu khác danh sách rỗng.
3. POST /recovery cần phân biệt chưa có bản hợp lệ, chờ xác nhận quá 120 giây và quá hạn gửi. Backend hiện kiểm tra hạn của SYNC_TIMEOUT theo deadline. Không gửi mã giả để vượt kiểm tra đó. Khi ngoại tuyến, lưu yêu cầu trên máy rồi chuyển khi có mạng.
4. Web hiển thị sự cố tại ghế. Giám thị ghi chú, xác minh và chuyển. Khảo thí cho gửi đúng bản khóa hoặc từ chối có lý do. Trả về quyết định cuối, mốc xử lý, quyền gửi và sự cố chặn còn mở. Quyền gửi không cấp quyền sửa. Báo cáo lặp phải cập nhật sự cố đang mở và giữ riêng từng hash bị ảnh hưởng.
5. Chạy E2E riêng với ba vai trò và đối chiếu hash, receipt, quyết định và lịch sử trên DB test. Chưa nghiệm thu các mục này bằng unit test Desktop.
