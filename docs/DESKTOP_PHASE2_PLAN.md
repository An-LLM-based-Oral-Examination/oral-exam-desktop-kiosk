# Desktop V3 · Kế hoạch sau review trải nghiệm sinh viên

## Bổ sung sau khi chốt với QuangThanh

1. Desktop và Agent nhận phần client của 5 P0. QuangThanh phụ trách riêng Web và BE. Giữ thay đổi có sẵn về ngân sách chờ AI.
2. Remote nền chỉ cảnh báo LOW. Cửa sổ remote hoặc phiên RDP chặn trước Start, tạm khóa trong bài, không tự đình chỉ. Bỏ qua Edge nền và thiết bị thu ảo đã tắt.
3. Giữ phiên sau lỗi nhập liệu đổi mật khẩu, tách lỗi tải vé. HOLD phải dừng thao tác và giữ bằng chứng V3. Đổi máy do Khảo thí xác nhận đối soát trên Web.
4. Khôi phục nhật ký chuyển Part trước khi gửi bù. Thử +119/+120/+121 giây với BE mới. Lobby đếm theo giờ server, không cho bắt đầu trước StartTime kể cả mở đề sớm.
5. Chạy test có sẵn và hồi quy mới. Đối chiếu riêng phần cần PR Backend và thiết bị thật.

Mốc đối chiếu Desktop 9f091c0, Web/API 5782c840. Giữ nguyên tiếng Anh ENT/PEN, tiếng Việt SE và màn hình thành công tối giản. Đợt bổ sung P0 bao gồm Windows Agent trong repo Desktop. Web/API và quyết định duyệt sự cố thuộc QuangThanh.

1. DESK-01/02. Giữ mic khi thiết bị phụ thay đổi, cho kiểm tra lại khi mất mic thật, bảo toàn lượt dở theo V3. Đồng nhất thông báo Lobby.
2. DESK-04/05. Cho tạm dừng khi đang xác nhận lượt nghe. Khôi phục ghi chú và highlight theo vé, phần, bài trong bộ nhớ cục bộ đã mã hóa. Không cấp lượt nghe mới nếu chưa có ủy quyền.
3. DESK-06/07/08. Giữ nguyên nội dung soạn thảo và lịch sử, đối chiếu trạng thái lưu, cộng thời gian thực mở từng bài Writing.
4. DESK-09/10/11. Khóa điều hướng từ khi bắt đầu thu Roleplay đến khi kết thúc. Thoát tạm sang Task khác sau 30 giây offline, không tự hoàn thành Part. Phân biệt chờ chuyển phần và nộp cuối.
5. Chạy kiểm thử logic, giao diện và tích hợp có thể chạy local. Đánh dấu riêng phần cần API mới hoặc máy thật. Rà diff, bàn giao phụ thuộc.

Các mốc phối hợp gồm bù giờ AI do server xác minh (không lấn ca), quyền nghe offline trước lần phát, đối soát mất phản hồi, hậu kiểm lỗi AI, xử lý phiên gián đoạn. Không tự sửa deadline hoặc cấp lượt từ Desktop.

## Kết quả triển khai độc lập

| Mục | Hành vi Desktop | Giới hạn cần kiểm tra |
| --- | --- | --- |
| DESK-01/02 | Kiểm tra lại mic ở Lobby hoặc trong bài khi track kết thúc. Thay đổi thiết bị phụ không tự ngắt thu. Giữ lượt dở theo V3. | Đồng hồ vẫn chạy. Cần rút mic USB thật, kiểm tra driver chỉ phát im lặng. |
| DESK-03/04 | Giữ bước xác nhận lượt sau khi trình duyệt bắt đầu phát. Tạm dừng được ngay cả khi đang gửi xác nhận. Tiếp tục cùng audio đã xác nhận khi mất mạng. | Trình duyệt phát thành công chưa chứng minh tai nghe có tiếng. Không cấp lượt offline mới. |
| DESK-05 | Ghi chú và highlight mã hóa trong cache theo vé, phần và bài, tách khỏi đáp án, dùng quy tắc dọn cache hiện có. | Lần ghi chưa hoàn thành khi tắt tiến trình có thể mất. |
| DESK-06/07/08 | Giữ khoảng trắng trong lịch sử khi đổi bài, phân biệt lưu máy và đồng bộ, cộng thời gian mở riêng từng bài Writing, khôi phục từ bản local. | Thời gian này chỉ là dữ liệu bài viết, không gia hạn ca. |
| DESK-09/10 | Roleplay khóa từ lúc thu. Với phần cho chọn bài, sau 30 giây offline cho đổi Task khi đã dừng thu và lưu an toàn. Nút quay lại thay cho kết thúc thủ công khi còn hội thoại. Đếm lượt theo câu hỏi, bỏ qua phản hồi lượt cũ. | Hết hạn vẫn theo máy chủ. Khi AI lỗi sau khi đã nhận bài, hiển thị tình trạng và cho đi tiếp. |
| DESK-11 | Phân biệt chờ sang phần tiếp theo và chờ xác nhận nộp cuối. | Giữ màn hình nộp thành công tối giản và quy tắc ngôn ngữ cũ. |

## Phối hợp khi ghép develop của QuangThanh

- Đối chiếu REVIEW_5_P0_QUANG_THANH.md bên Web/API. Khi ghép, lấy các thay đổi client P0 từ repo Desktop. Không ghép đè bằng bản sửa trùng của Web/API.
- Remote có cửa sổ hoặc phiên RDP phát REMOTE_CONTROL mức CRITICAL. Dịch vụ nền chỉ gửi REMOTE_TOOL_BACKGROUND mức LOW. BE không tự đình chỉ. Xác nhận Giám thị nhìn thấy cả hai mức và chỉ sự kiện nghiêm trọng mới tạm khóa trong hai tình huống này.
- Sau 409 SESSION_RESUME_REQUIRED, GET /tickets/{id} cần đọc được trạng thái, kể cả HOLD. Desktop gọi recovery không tạo sự cố mới, sau đó resume theo incident đã được duyệt. Kiểm tra cả BLOCKED và quyền bị thu hồi khi đổi máy.
- Web/BE tách APPROVE_RESUME và UnlockExamTicketDevice. Với vé đã bắt đầu thi, yêu cầu lý do và dataReconciliationConfirmed, ghi AuditLog. Kiểm tra lại hàng đợi, độ mới của báo cáo máy cũ và SYNC_TIMEOUT tại lúc duyệt. Máy cũ không được tự nhận lại vé sau khi xóa liên kết.
- Quá hạn có bằng chứng từng đáp án nhưng chưa có dấu nộp toàn bài, Desktop gửi X-Kiosk-Sealed. BE xác minh vé, máy, chữ ký và giờ. Cần trả đủ sectionStates và định danh câu cho SYNC_ONLY/SEALED_SYNC. Nhận replay theo thứ tự, cho gửi đúng +120 giây, quá mốc cần ALLOW_LATE. Giữ tính lặp an toàn nếu mất phản hồi.
- Ảnh, xác nhận trực tiếp và Lobby từ StartTime trừ 15 phút. Start và nội dung đề bị chặn trước StartTime hoặc khi chưa mở đề. Sau giờ bắt đầu vẫn cần đủ điểm danh và điều kiện an toàn.
- Khi ghép src/App.tsx kiểm tra lại đoạn vào Lobby, phục hồi phiên, gửi hàng đợi, hết giờ và màn hình chờ. Khi phiên bị chặn, không để phản hồi AI cũ mở lại bài. Khi hết giờ, ưu tiên nộp đáp án đã khóa. Chạy lại H09/H10 và kiểm tra lượt ghi chưa chốt. Giữ phần cache ghi chú riêng trong src/services/offline-draft.ts.
- Cần thống nhất thêm với Backend về mã quyền nghe cấp trước theo vé và bài, xác nhận cùng mã nhiều lần chỉ trừ một lần, truy vấn kết quả nếu mất phản hồi. Kiểm thử mất mạng trước phát, sau phát trước xác nhận và sau xác nhận.
- Backend đã bổ sung giới hạn bù theo ca kế tiếp và lưu lỗi hệ thống để giảng viên hậu kiểm. Desktop đọc lại hạn từ máy chủ. Cần nghiệm thu với dịch vụ thật khi AI chậm, mất mạng sát giờ và kết nối lại.

## PEN401 V3 – kiểm thử Roleplay ngày 22/12/2026

- Một lần ghi mỗi lượt thì gửi bản duy nhất. Nhiều lần thì chọn trên máy và chỉ gửi bản đã chốt. Khi mất mạng, kiểm tra máy giữ nguyên bản này và gửi lại khi kết nối phục hồi.
- Backend dùng chung tối đa hai lần thử lại cho nhận dạng giọng nói và sinh câu phụ khi gặp lỗi tạm thời. Không phát sinh lượt ghi mới. Với audio cần nhận dạng, giới hạn xử lý là 12 giây nhận dạng và 15 giây sinh câu. Thời gian chờ mạng của máy thi không tính vào thời gian xử lý AI.
- Đối chiếu hai trường hợp riêng. Nếu máy chủ xác nhận lỗi hệ thống, giao diện báo lưu để hậu kiểm. Nếu máy thi chưa nhận được kết quả, giao diện hướng dẫn báo Giám thị. Sinh viên có thể tiếp tục ở cả hai trường hợp.
- Đã qua 1.363 kiểm thử backend có lọc, 291 kiểm thử Desktop trên bản đóng gói thử và kịch bản trình duyệt mô phỏng AI. Đã mở hai ca riêng trên môi trường local. Chưa nghiệm thu giọng thật, thời gian bù thực tế và điểm hậu kiểm.

## Bằng chứng kiểm thử local

Đợt bổ sung P0 chạy trên bản sao mã đang làm ở Project/tmp/desk-p0-local-91 với scripts lấy từ HEAD 9f091c0 do 14 file scripts đang bị xóa ở working tree. Không đưa các file đã xóa trở lại repo. Kết quả npm run verify đạt 294/294, gồm mô phỏng đổi mật khẩu lỗi 400/422 rồi thành công, HOLD giữa lúc thu, chặn tạo sự cố trùng, mốc thời gian và lỗi thiết bị. Native đạt 14 tình huống phân loại tiến trình và kiểm tra trạng thái đầu vào. npm run test:recording-journal đạt 12/12. Chưa nghiệm thu với PR Web/BE mới, máy thứ hai, công cụ remote hoặc ca thi thật.

Kết quả Phase 2 trước khi bổ sung P0

- `npm.cmd run verify` đạt typecheck, build Electron, renderer, Windows Agent, phân loại tiến trình và 291/291 kiểm thử. Có cảnh báo kích thước bundle, React act và MockTimers.
- `npm.cmd run test:recording-journal` đạt 12/12 trên Chromium, gồm crash, restart, kiểm tra dữ liệu và dọn cache.
- `node tests/study-cache-browser.mjs` đạt kiểm tra IndexedDB, mã hóa, tải lại, tách vé và dọn cache.
- `node tests/roleplay-browser.mjs` đạt kiểm tra giao diện Chrome với ExamScreen và hook thật, mô phỏng phản hồi AI, đồng hồ và kết nối. Bao gồm trước và sau 30 giây, quay lại Task, lượt 3/3, phản hồi cũ, đổi phần và lỗi AI.
- Chưa chạy xuyên suốt EXE với vé thi dùng riêng, mic vật lý, Backend, AI thật và hai cổng giám sát. Cần đối chiếu điểm và thời gian trên máy chủ sau khi ghép.
