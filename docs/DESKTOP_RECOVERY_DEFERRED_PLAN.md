# Phục hồi sự cố Desktop — để thực hiện sau lượt nghiệm thu E2E chuẩn

> Cập nhật 13/12/2026. Tách theo yêu cầu người dùng; đây là backlog, không phải báo cáo đã nghiệm thu.
> Kế hoạch gốc: [Công việc và nghiệp vụ](DESKTOP_KIOSK_WORK_STATUS_AND_BUSINESS_QUESTIONS.md).

Lượt test hiện tại tập trung đăng nhập → mic/camera → điểm danh → làm bài → nộp thành công. Không chủ động kill app, ngắt mạng hay làm hỏng local storage trong lượt này. Nếu sự cố phát sinh tự nhiên, ghi lại thời điểm, Bài/câu, thông báo và kết quả; không coi thất bại kỹ thuật là sinh viên chủ động bỏ trống.

## Những cơ chế hiện có phải giữ

- [x] Đã có journal mã hóa cho câu trả lời/Writing, đồng bộ theo scope và xác nhận Server trước khi kết thúc nộp bài; không xóa bỏ trong đợt hoãn này.
- [x] B01.1 đã triển khai đối soát Writing local trước khi mở input; nghiệm thu crash/restart qua EXE vẫn còn mở.
- [x] B01.2 đã triển khai giữ chunk ghi âm gián đoạn làm bằng chứng. Không đưa bản ghi dở vào STT hoặc retry nộp; luồng evidence không tự khởi động thu mới.
- [ ] Giới hạn B01.3: Desktop chưa có gate ngăn sinh viên tự bấm Ghi âm lại sau crash/ngắt mic. Thông báo bằng chứng không phải quyền cấp lại lượt. Chưa nghiệm thu cam kết không thu lại sau sự cố; quy trình cấp lại có phê duyệt vẫn hoãn.
- [x] B03 đã có recording lease giới hạn cho audio hoàn tất hợp lệ; không coi đây là cơ chế phục hồi mọi sự cố hoặc cấp thêm thời gian làm bài.

## Thứ tự hoàn thiện sau

| Thứ tự | Task và trạng thái còn mở | Desktop | Backend | Web FE theo role |
| --- | --- | --- | --- | --- |
| 1 | [ ] B01: nghiệm thu crash/restart, journal thiếu/hỏng, đúng/sai thiết bị | `App`, `ExamScreen`, `WritingAnswerPanel`, `recording-journal`, `offline-draft`: bảo toàn scope và deadline; báo lỗi đọc/giải mã | Đối soát vé/session/thiết bị/deadline; không tự tạo attempt mới | Chưa cần màn mới để nghiệm thu cơ chế đang có |
| 2 | [ ] B02: khởi động lại khi offline, cache đề/media và resume | Phân biệt cache hợp lệ, hết hạn và chưa có; không mở đề sai phiên bản | Contract cache/thẩm quyền thời gian/quyền truy cập media cần chốt khi triển khai | `proctor`: xem trạng thái kết nối và hướng dẫn hỗ trợ |
| 3 | [ ] B04: kết quả từng câu khi bỏ trống, hết giờ, đang đối soát hoặc cần phục hồi | Hiển thị trạng thái rõ; không tự biến dữ liệu chờ đồng bộ thành bỏ trống | Trạng thái terminal/reconciliation theo câu, audit và quy tắc finalize | `proctor`/`examination_officer`: xem câu đang chờ đối soát |
| 4 | [ ] B05: retention tối đa 30 ngày và xuất/nhập bằng chứng được cấp quyền | Cleanup theo expiry Backend; ảnh check-in local mã hóa; gói manifest/hash/device binding | Cấp expiry có thẩm quyền, receipt, OTP một lần, kiểm tra integrity/replay và audit | `proctor` và `examination_officer`: nhập mã mở thao tác xuất; Khảo thí tiếp nhận/đối soát gói |
| 5 | [ ] B06: sự cố nộp bài ba cấp | Progress, retry/đối soát và mã sự cố; không cho sửa câu sau deadline | Incident, receipt, trạng thái xử lý, phân quyền và audit | `proctor`: hỗ trợ tại chỗ/chuyển Khảo thí; `examination_officer`: tiếp nhận và xử lý từ xa; mang máy đi là phương án cuối |
| 6 | [ ] C01/C02: pause/resume/bù giờ, hoàn lượt nghe do lỗi kỹ thuật | Nhận quyết định Server, không tự cộng giờ/lượt | Yêu cầu–phê duyệt, deadline có thẩm quyền; reserve/consume idempotent và audit | Giám thị yêu cầu, Khảo thí phê duyệt; màn giám sát ca |
| 7 | [ ] B07: fault matrix thực tế | Kill app khi đang thu/đang lưu/đang nộp; storage đầy/hỏng; clock skew | Mất response sau commit, request lặp, API/R2/provider lỗi, lease hết hạn | Kiểm chứng trạng thái nhất quán trên màn Giám thị/Khảo thí |

Các contract/API mới trong bảng là nhu cầu cần thiết kế, chưa phải endpoint đã tồn tại. Khi triển khai phải ghi endpoint, handler, migration, role, route và file sửa thực tế vào kế hoạch gốc.

## Quyết định đã chốt và việc phải hỏi lại

- [x] Bằng chứng ghi âm gián đoạn chỉ để đối chiếu, **không tự nộp**.
- [x] Tính năng backup tồn tại lâu dài; dữ liệu mỗi bài giữ **tối đa 30 ngày**, không giữ vĩnh viễn.
- [ ] Cleanup evidence chưa bật trong App vì thiếu expiry do Backend cấp; helper có sẵn không đồng nghĩa retention đã hoàn thiện.
- [ ] Ảnh check-in local 30 ngày, OTP xuất/nhập và quy trình đối soát chưa được coi là hoàn thành. OTP thoát khẩn cấp hiện có là nghiệp vụ khác.
- [ ] **B01.3 — Cấp lại lượt ghi sau cán bộ phê duyệt: phát triển sau.** Khi quay lại phải nhắc người dùng và hỏi rõ người duyệt, điều kiện, thời gian và audit trước khi code; không suy ra quyền thu lại từ việc có file bằng chứng.
- [ ] Nghiệm thu tổng phải dùng EXE và API/DB thật trên môi trường riêng; unit/component test không thay thế E2E.
