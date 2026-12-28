# Phase 4 — Chọn, gửi và khôi phục bản ghi trên Desktop

**Kết luận** — Kiểm thử tự động trên Desktop và Chromium đã đạt. Nghiệm thu với EXE, mic thật, API, DB và các màn Web vẫn **Pending**. Phạm vi thay đổi nằm trong Desktop Kiosk. Giữ nguyên API, quyền chấm của giảng viên và cách Backend quyết định quyền nhận bài.

## Kết quả theo kế hoạch

| Mã | Tình huống | Điều đã kiểm chứng | Bằng chứng |
| --- | --- | --- | --- |
| P4-01 | Một lượt | Tệp WebM gửi lên có mã băm trùng với bản đã lưu. | Chromium, A |
| P4-02 | Hai lượt, chọn bản 1 | Sau Confirm và thử gửi lại vẫn gửi bản 1. | Chromium, A và B |
| P4-03 | Hai lượt, chọn bản 2 | Gửi đúng bản 2. Phản hồi cho từ khác không xác nhận được từ hiện tại. | Chromium, A |
| P4-04 | Mất mạng trước Confirm | Chọn nghe thử vẫn làm được trên máy. Chưa Confirm thì không gửi trong thời gian còn chọn. | Chromium, A |
| P4-05 | Mất mạng sau Confirm | Giữ lựa chọn đã khóa. Cập nhật transcript đến muộn không ghi đè lựa chọn hoặc tạo lại bản đã được xác nhận. | Chromium và Node, A và C |
| P4-06 | Ứng dụng bị dừng sau khi lưu | Buộc dừng renderer, mở lại cùng hồ sơ Chromium. Giữ bản 1 đã Confirm và bằng chứng niêm phong ban đầu. | Chromium, B |
| P4-07 | Hết giờ khi chưa Confirm | Dù đang chọn nghe bản 1, lấy bản 2 nếu bản này hợp lệ và đã lưu xong trước hạn. Nếu đang thu dở, chỉ lấy bản hoàn chỉnh trước đó. Nếu không có bản hợp lệ thì giữ bằng chứng và ghi nhận NO_VALID_RECORDING. | Chromium và Node, B, C và D |
| P4-08 | Khôi phục đúng vé, máy | Kiểm tra vé, sinh viên, ca và thiết bị. Từ chối dùng bản niêm phong trên máy khác hoặc ghép bản ghi khác lượt hội thoại. | Chromium và Node, B và C |
| P4-09 | Ngắt mic, hết lượt | Không tự tăng số lượt. Khi thử gửi lại, lỗi khóa vé 409 dừng thao tác. | Node với màn ứng dụng và API mô phỏng, D |
| P4-10 | Thông báo cho sinh viên | Kiểm tra thông báo khi bản ghi sai, thiếu hoặc chưa xác nhận. Rà soát đường hiển thị trong ExamScreen, VoiceAnswerPanel và RecordingReview không thấy hiển thị điểm. Cần xác nhận trực quan trên EXE. | Node và rà soát mã, C |

### Địa chỉ kiểm thử

- A — [verify-word-audio.mjs](../scripts/verify-word-audio.mjs#L90) và [harness Chromium](../scripts/verify-recording-journal-browser.mjs#L383). Tạo WebM bằng MediaRecorder, dùng IndexedDB và mô phỏng API nhận bài.
- B — [Chuẩn bị dữ liệu trước khi dừng](../scripts/verify-word-audio.mjs#L124), [mở lại và đối chiếu](../scripts/verify-word-audio.mjs#L170), [chạy lại trình duyệt](../scripts/verify-recording-journal-browser.mjs#L391).
- C — [Lựa chọn, dữ liệu đến trễ, xác nhận, thông báo và niêm phong](../tests/recording-choice.test.mjs#L431), [hạn bài, phần và nhiệm vụ](../tests/session-resume.test.mjs#L91).
- D — [Ngắt mic](../tests/m4-resilience.test.mjs#L2704), [gửi lại và khóa vé](../tests/m4-resilience.test.mjs#L3236), [hết giờ khi chưa ghi xong](../tests/m4-resilience.test.mjs#L3937).

## Các thay đổi cần lưu ý khi tích hợp

- [offline-draft.ts](../src/services/offline-draft.ts#L161) lưu bản mã hóa, sau đó chốt thông tin hoàn tất và lựa chọn trong cùng giao dịch. Kiểm tra phiên bản dữ liệu trước khi ghi để tránh tác vụ cũ ghi đè Confirm. [Chọn bản](../src/services/offline-draft.ts#L308) đọc lại tệp, kiểm tra đúng lượt và mã băm. Hết giờ chỉ xét bản có thời điểm lưu nhỏ hơn hạn. Khi chỉ được gửi bài đã khóa, nếu bản cần gửi thiếu bằng chứng niêm phong thì giữ lại để xử lý, không đổi sang bản cũ.
- [offline-draft.types.ts](../src/types/offline-draft.types.ts#L13) bổ sung mã thiết bị vào dữ liệu mới. Bản cũ có thể thiếu trường này. Khi khôi phục vẫn cần Backend xác minh thiết bị gắn với vé. [App.tsx](../src/App.tsx#L2333) lấy thiết bị từ trạng thái vé sau điểm danh và [kiểm tra bản đã niêm phong](../src/App.tsx#L2735) khi xin gửi lại.
- [App.tsx](../src/App.tsx#L3514) tách chọn nghe khỏi [Confirm](../src/App.tsx#L3808). [Khi hết giờ](../src/App.tsx#L5152) tách phần thu dở khỏi câu trả lời hợp lệ. [Khi nộp](../src/App.tsx#L5670) xử lý bản đủ điều kiện trước khi lưu trữ phần còn lại, kể cả khi chỉ được gửi bài đã khóa. [section-runtime.ts](../src/utils/section-runtime.ts#L41) dùng hạn sớm nhất có hiệu lực.
- [turn-sync.ts](../src/services/turn-sync.ts#L231) kiểm tra thiết bị và mã băm trước khi gửi lại, giữ ngữ cảnh khi chỉ được đồng bộ. [Đối chiếu xác nhận](../src/services/turn-sync.ts#L397) trước khi ghi nhận thành công. [student-message.ts](../src/utils/student-message.ts#L17) chuyển lỗi nội bộ thành hướng dẫn ngắn.

## Kiểm thử và lỗi đã sửa

| Lệnh trong repo Desktop | Kết quả cuối |
| --- | --- |
| `npm.cmd run verify` | Đạt kiểm tra TypeScript, build Electron và renderer, build Windows Agent, kiểm tra tiến trình và 319/319 test. Không bỏ qua test nào. Vite còn cảnh báo bundle lớn hơn 500 kB. |
| `npm.cmd run test:recording-journal` | 14/14 đạt. Chromium dùng hồ sơ riêng, âm thanh tổng hợp, Web Audio để giải mã, mô phỏng API và cầu nối Electron. |
| `node --check scripts/verify-word-audio.mjs` và `node --check scripts/verify-recording-journal-browser.mjs` | Cả hai hợp lệ. |
| `git diff --check` | Đạt. Có cảnh báo chuyển LF sang CRLF. |

Đã tái hiện lỗi test ngắt mic khi phản hồi chậm 100 ms. Test bấm gửi trước khi giao diện sẵn sàng. Đã thay chờ theo thời gian bằng chờ trạng thái và điều khiển phản hồi. Khi siết kiểm tra thiết bị, 5 test từng thất bại do vé cũ thiếu mã thiết bị sau điểm danh. Sau khi lấy trạng thái vé mới và cập nhật kiểm tra mã nguồn, toàn bộ bộ kiểm thử đã đạt.

## Phase 5 — Pending

- [ ] Dùng vé PEN401 mới cho từng cấu hình một và nhiều lượt. Ghi giọng thật, lần lượt Confirm bản 1 và bản 2. Đối chiếu tệp thực nhận, từ đích, mã vé, mã băm và âm thanh giảng viên nghe lại.
- [ ] Thử mất mạng trước và sau Confirm, rút mic, tắt đột ngột sau khi lưu, hết hạn giữa lúc ghi và khi đang chọn. Mở lại trên đúng máy, thử máy khác, kiểm tra quyền gửi trễ và đối soát với Backend. Xác minh không ghi trùng, không cấp thêm lượt và không xóa dữ liệu khi chưa nhận đúng xác nhận.
- [ ] Kiểm tra trên EXE nội dung thông báo, việc ẩn điểm và dữ liệu kỹ thuật. Đối chiếu trạng thái Sinh viên, Giám thị, Khảo thí và quyền xử lý của từng vai trò.
- [ ] Chạy [P3-E2E-01 đến P3-E2E-03](PHASE3_GRADING_HANDOFF_REPORT.md#việc-còn-mở) với Web và DB thật. Cần bằng chứng Azure Speech F0 đã ẩn danh để nghiệm thu phát âm. Chỉ lưu bằng chứng đã loại thông tin cá nhân, token và URL có chữ ký.
