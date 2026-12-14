# P0 Manual Acceptance Checklist — Desktop Kiosk 0.1.1

> Ngày chuẩn bị: 06/12/2026
> Hiệu chỉnh kỳ vọng theo source: 13/12/2026. Các ô chưa ghi kết quả vẫn là **Pending**, không phải PASS của bản build mới.
> Phạm vi: Windows 10/11 x64, bộ cài NSIS self-contained
> Quy tắc ghi kết quả: mỗi ca phải ghi `PASS`, `FAIL` hoặc `BLOCKED`; nếu FAIL/BLOCKED, đính kèm thời điểm, máy thử, ảnh đã che dữ liệu nhạy cảm và log liên quan.

## 1. Artifact được bàn giao

Các đường dẫn và checksum dưới đây là **lịch sử lượt build 06/12/2026**. Không dùng hash này để xác nhận bản build mới, không bảo đảm artifact còn có trên máy hoặc trong fresh clone. Mỗi ứng viên release cần ghi lại commit, tên artifact và checksum mới trước khi kiểm thử. EXE `LOCAL ONLY` dùng fixture riêng không thay thế nghiệm thu installer production.

| Artifact | Giá trị kiểm tra |
| :--- | :--- |
| Installer | `release/OralExam-Desktop-Kiosk-0.1.1.exe` |
| Blockmap | `release/OralExam-Desktop-Kiosk-0.1.1.exe.blockmap` |
| Checksum manifest | `release/SHA256SUMS.txt` |
| SHA-256 installer của lượt build 06/12/2026 | `b73fa5bee473caaa2c48c66835411f46027b1dad29f1f6856f61de0a6eb910f9` |

Kiểm tra checksum trên máy nhận file:

```powershell
Get-FileHash .\OralExam-Desktop-Kiosk-0.1.1.exe -Algorithm SHA256
```

Kết quả phải trùng dòng tương ứng trong `SHA256SUMS.txt`. Nếu khác, không cài đặt.

## 2. Điều kiện trước khi thử

- Máy Windows 10/11 x64 chưa cài Node.js và không phụ thuộc .NET SDK.
- Backend mục tiêu healthy và có vé thi dùng một lần. Bản packaged khóa API production; không dùng biến môi trường để đổi sang API tùy ý.
- Có một tài khoản sinh viên với ca đang mở, một tài khoản Cán bộ Khảo thí và một Giám thị phụ trách ca.
- Có quyền thử khóa/mở khóa trên dữ liệu disposable; không dùng vé thi thật đang vận hành.
- Lưu tên model laptop, Windows build, microphone/tai nghe và loại mạng.

## 3. Cài đặt và khởi động

| ID | Input / thao tác | Kết quả mong đợi | Kết quả |
| :--- | :--- | :--- | :---: |
| P0-M01 | Cài `.exe` bằng tài khoản Windows tiêu chuẩn | Cài thành công; có shortcut Desktop/Start Menu; không yêu cầu Node hoặc .NET SDK | ☐ |
| P0-M02 | Khởi động từ shortcut | Chỉ xuất hiện một instance; màn đăng nhập là cửa sổ nhỏ, không fullscreen | ☐ |
| P0-M03 | Nhấn **Kiểm tra âm thanh (5s)** | Phát âm thanh đúng khoảng 5 giây; không bắt tích xác nhận | ☐ |
| P0-M04 | Đăng nhập sai hoặc dùng ca đã đóng | Hiện lỗi nghiệp vụ; cửa sổ vẫn nhỏ và có thể thử lại/thoát | ☐ |
| P0-M05 | Đăng nhập bằng vé hợp lệ ở hai ca bật/tắt giám sát mất focus | Tới pre-check: policy bật thì fullscreen/kiosk; policy tắt thì cửa sổ phóng lớn, có thể thu nhỏ/Alt+Tab. Không giữ kích thước nhỏ của login; không lộ API URL hoặc Device ID trên UI sinh viên | ☐ |

## 4. Pre-check, Windows Agent và microphone

| ID | Input / thao tác | Kết quả mong đợi | Kết quả |
| :--- | :--- | :--- | :---: |
| P0-M06 | Chọn microphone khác trong dropdown | Thiết bị được chọn dùng cho cả test mic và lúc làm bài | ☐ |
| P0-M07 | Bắt đầu test mic rồi nói bình thường | Ghi nhận tín hiệu âm thanh hợp lệ thì đạt, không bắt nói đủ 3 giây. Có thể tiếp tục sau khi các điều kiện pre-check khác đạt; im lặng không tự đạt | ☐ |
| P0-M08 | Mute/rút microphone rồi test lại | Trạng thái đạt bị hủy; không cho check-in | ☐ |
| P0-M09 | Chrome có cửa sổ mở/thu nhỏ; sau đó đóng hết cửa sổ nhưng giữ tiến trình nền và quét lại | Cửa sổ mở/thu nhỏ vẫn bị nhận diện theo danh sách cấm; Chrome chỉ chạy nền được bỏ qua. Quét lại phải dùng snapshot mới, không giữ kết quả cũ | ☐ |
| P0-M10 | UltraViewer chỉ còn service/tiến trình nền; sau đó mở cửa sổ UltraViewer. Kiểm riêng AnyDesk/RDP disposable | UltraViewer nền chỉ cảnh báo Giám thị, không tự khóa hoặc nâng mức do lặp lại; không khẳng định có phiên remote chỉ từ tên service. UltraViewer có cửa sổ và AnyDesk/RDP vẫn theo chính sách hiện tại | ☐ |
| P0-M11 | Cắm/rút màn hình khi policy cho phép nhiều màn hình bật/tắt; thử cả duplicate và extend | Khi cho phép, không bị chặn chỉ vì nhiều màn hình; khi không cho phép, chặn nếu Agent/Windows nhận diện nhiều màn hình. Ghi nhận topology thực tế từng chế độ, không suy diễn duplicate chỉ là một màn hình | ☐ |
| P0-M12 | Dừng `Oes.WindowsAgent` trong lúc pre-check | Fail-closed; không cho check-in | ☐ |
| P0-M13 | Đóng app sau pre-check rồi mở lại | Agent cũ tự thoát; app mới khởi động đúng một Agent, không còn process mồ côi | ☐ |

## 5. Luồng thi, mất mạng và Anti-cheat

| ID | Input / thao tác | Kết quả mong đợi | Kết quả |
| :--- | :--- | :--- | :---: |
| P0-M14 | Check-in và chờ ca được mở/phát đề, Giám thị điểm danh | Lobby poll đúng; chưa điểm danh không được bắt đầu; đã điểm danh và Backend cho phép mới bật bắt đầu. Giám thị chỉ thấy đang làm bài sau khi sinh viên bắt đầu | ☐ |
| P0-M15 | Làm một câu nói, câu con và câu viết V4.1 | Đúng thứ tự slot/item; audio câu con không ghi đè; writing draft phục hồi được | ☐ |
| P0-M16 | Ngắt mạng trong lúc đang có bản nháp, sau đó mở lại mạng | Bản nháp mã hóa vẫn còn; retry không tạo câu trả lời/audio trùng | ☐ |
| P0-M17 | Alt+Tab hoặc mất focus ở hai ca bật/tắt policy; kiểm riêng policy khóa phím | Khi giám sát focus bật: cảnh báo/log theo Backend. Khi tắt: blur không cộng vi phạm/khóa vé. Khóa phím là policy độc lập; muốn demo Alt+Tab phải tắt khóa tổ hợp phím tương ứng | ☐ |
| P0-M18 | Mất focus đạt ngưỡng khóa Backend (hiện mặc định lần thứ 2) | Backend khóa vé; sinh viên không tự tiếp tục hoặc tự nộp; khi policy tắt không áp ngưỡng bật | ☐ |
| P0-M19 | Cán bộ mở khóa đúng vé và sinh viên check-in lại | Khôi phục theo state/deadline server; không phát lại/ghi đè câu đã hoàn thành trái luật | ☐ |
| P0-M20 | Nộp bài khi mọi dữ liệu đã đồng bộ | Backend xác nhận `SUBMITTED`; answer journal chỉ dọn sau receipt; kho recording evidence riêng vẫn giữ theo retention; Kiosk không hiển thị điểm | ☐ |
| P0-M21 | Emergency Exit: sai mã, hết hạn, sai thiết bị, mã đúng, dùng lại | Các ca sai/hết hạn/replay bị từ chối; mã đúng dùng một lần mới cho thoát | ☐ |

## 6. SmartScreen, checksum và gỡ cài đặt

| ID | Input / thao tác | Kết quả mong đợi | Kết quả |
| :--- | :--- | :--- | :---: |
| P0-M22 | Mở installer chưa ký trên máy sạch | Ghi lại SmartScreen thực tế và hướng dẫn hợp lệ của đơn vị; không tuyên bố publisher đã xác minh | ☐ |
| P0-M23 | So sánh SHA-256 sau khi copy qua USB/network | Hash không thay đổi | ☐ |
| P0-M24 | Gỡ ứng dụng từ Windows Settings | Gỡ thành công; shortcut biến mất; không còn Agent chạy | ☐ |

## 7. Ma trận hiệu chỉnh mic 3–5 máy

| Máy | Model / Windows | Mic / tai nghe | Phòng yên lặng | Nói bình thường | Mute | Ồn nền | Kết luận |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 |  |  |  |  |  |  |  |
| 2 |  |  |  |  |  |  |  |
| 3 |  |  |  |  |  |  |  |
| 4 |  |  |  |  |  |  |  |
| 5 |  |  |  |  |  |  |  |

Chỉ đề xuất đổi ngưỡng sau khi có số liệu trên ít nhất ba máy. Ghi riêng false-pass và false-fail; không điều chỉnh chỉ dựa trên một laptop phát triển.

## 8. Cổng kết thúc P0

P0 chỉ được đánh dấu hoàn tất khi:

Checklist này mô tả tiêu chí, chưa xác nhận các tiêu chí đã đạt. Runner fixture và giới hạn bằng chứng được ghi tại [Local acceptance harness](LOCAL_ACCEPTANCE_HARNESS.md).

1. GitHub CI và Release workflow xanh trên commit ứng viên.
2. E2E V4.1, follow-up và DK-11 cùng PASS trên Backend `develop` healthy với fixture disposable.
3. Toàn bộ P0-M01..P0-M24 có kết quả; không còn FAIL P0/P1 chưa xử lý.
4. Ít nhất ba cấu hình mic/tai nghe đã được đo.
5. Diễn tập 5–10 máy hoàn tất trước khi tăng lên mục tiêu 24 sinh viên/phòng.
