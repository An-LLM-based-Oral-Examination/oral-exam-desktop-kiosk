# Bàn giao nghiệm thu Desktop V3

Tài liệu này cập nhật trạng thái các báo cáo Phase 1–5. Các bước chưa có bằng chứng trên đúng bản cài, API và dữ liệu cần kiểm tra được giữ ở trạng thái chờ. Không dùng kết quả mô phỏng để xác nhận nghiệm thu thực tế.

## Việc còn thiếu hoặc chủ động hoãn

- **Desktop và Web/API** — Đưa hợp đồng Recovery thay thế PR #122 vào cùng môi trường trước khi thử Kiosk. Xác minh phiên bản bắt buộc và danh sách câu trả lời theo vé. Cần kiểm chứng việc giữ nguyên cấu hình vé qua lần khởi động lại Backend và khi thay đổi cấu hình ca.
- **Desktop** — Tạm hoãn đổi Wi-Fi ngay trong Kiosk và thay đổi điều kiện chuyển Task giữa các lượt Roleplay. Xem [quyết định V3](V3_RECOVERY_7_PHASES.md). Kiểm tra riêng trường hợp chờ xác nhận quá hai phút và quyền gửi trễ do Khảo thí cấp.
- **Windows Agent** — Chưa xác nhận Giám thị nhận đủ chẩn đoán khi tác nhân lỗi ngay ở bước kiểm tra đầu vào. Kiểm tra thông báo chung cho sinh viên và thông tin có thể dùng để hỗ trợ ở màn Giám thị.
- **Chấm phát âm** — Chờ Thành cung cấp kết quả Azure Speech F0 và mẫu audit đã ẩn dữ liệu cá nhân. Chưa chốt hiển thị cho Giảng viên. Cùng Hoàng kiểm tra trường hợp trạng thái AVAILABLE nhưng thiếu điểm. Dữ liệu mô phỏng có thể hiển thị 0,0/100, chưa xác nhận trên dữ liệu thật.

## Các ca phải chạy trước nghiệm thu

| Nhóm | Người phối hợp | Thao tác và kết quả phải đối chiếu |
| --- | --- | --- |
| [Phase 1](PHASE1_INTEGRATION_REPORT.md) | Desktop, Giám thị, Khảo thí | Chạy lại 20 LOSS trên cùng bộ cài và API mới. Sai phiên bản dừng ở đăng nhập. Khôi phục đúng vé và máy. Sau 120 giây chưa có xác nhận, kiểm tra Giám thị xác minh rồi chuyển, Khảo thí cho gửi hoặc từ chối có lý do. Không mở lại bài đã khóa. Chỉ báo thành công khi máy chủ xác nhận đủ bản bắt buộc. |
| [Vòng đời dữ liệu](PHASE1_RECORDING_RECOVERY_ACCEPTANCE.md) | Desktop, API | Thử khởi động lại, đổi người dùng, sai máy, thiếu biên nhận và từ chối gửi. Đối chiếu dữ liệu trên đĩa và trình duyệt sau mốc 10 ngày tính từ khi xử lý xong. Không dọn vé còn chờ. |
| [Phase 2](PHASE2_PRONUNCIATION_REPORT.md) | Thành và Desktop | P2-E2E-01/02 với giọng thật. Kiểm tra thiếu âm cuối dù khớp từ, Whisper rỗng nhưng Azure nhận ra từ, sai từ, im lặng và lỗi dịch vụ. Đối chiếu từng từ, tránh trừ hai lần và phân biệt lỗi dịch vụ với điểm 0. |
| [Phase 3](PHASE3_GRADING_HANDOFF_REPORT.md) | Hoàng, Giảng viên và Khảo thí | P3-E2E-01/02/03. So bản đã chọn với bản nghe được, điểm từng từ, chấm tay khi dịch vụ lỗi, tải lại và công bố. Mở rộng từ mẫu đơn sang nhiều lượt, hết giờ và giọng thật. |
| [Phase 4](PHASE4_DESKTOP_RECOVERY_REPORT.md) | Desktop, API | Thử đề một và nhiều lượt, chọn lượt đầu hoặc sau, hết giờ chưa chọn, đang ghi dở, rút mic, tắt tiến trình, mất điện, mất mạng và máy chủ phản hồi chậm. So bản đã chọn hoặc bản hợp lệ cuối trước hạn sau khi gửi lại ở từng lượt Roleplay. |
| [Phase 5](PHASE5_E2E_REPORT.md) | Ba vai trò trên máy Windows sạch | Ghi phiên bản, mã băm bộ cài và app.asar. Thử cài NSIS, mở Agent, đăng nhập, camera, mic, điểm danh, ghi âm và nộp bài. So trạng thái và biên nhận ở ba màn hình với cùng một vé. |

## Giới hạn bằng chứng

Phase 5 đã dùng môi trường local và âm thanh tổng hợp. Lần thử production trước dừng ở bước kiểm tra đầu vào khi có ứng dụng khác đang chạy. Chưa xác minh bản 0.3.0 đã cài có cùng nội dung với bản vừa build, chưa đủ căn cứ kết luận thiếu Agent. Chưa xác nhận trọn luồng điểm danh, ghi âm và nộp trên production. Khi chạy lại, lưu mã ca thử, phiên bản hai repo, thời điểm, kết quả từng vai trò và bằng chứng đã ẩn thông tin cá nhân.
