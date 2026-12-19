# EXAM DATA LOSS PREVENTION PLAN

## Kiểm thử V2 ngày 19/12/2026

- Backend đã cập nhật database riêng oes_loss_1219, migration TicketResumeApproval. Build API và dotnet test nhóm OfficialExam đạt 1.168/1.168. Có kiểm tra vé riêng được bù, trạng thái cấm thao tác, số đoạn, chỉ số và gợi ý sai.
- Web build thành công. Vitest 86 kiểm thử cấu trúc và soạn đề, 23 kiểm thử trang Giám thị và Khảo thí đạt. Trình soạn đã chạy trong Chrome với hai đoạn, chọn hai từ và độ dài gợi ý riêng. Lượt đầu chỉ kiểm thử component. Đã chạy xuyên suốt ở lượt bên dưới.
- Desktop npm run verify đạt 254/254. Đóng gói bản local không ký. Dùng Electron win-unpacked, mic WAV mô phỏng, Chrome và dịch vụ thật local. Tạo đề bằng fixture riêng. Không dùng ca thật hoặc gửi giọng sinh viên.
- E2E trên PEN401. Dừng tiến trình khi đang ghi. Sau mở lại bị giữ ở màn hình chờ, Giám thị chuyển, Khảo thí từ chối, không bù. Thử một vé khác hai lần gián đoạn được duyệt, bù lần lượt 15 và 24 giây. Lần đầu lấy lại bản dở rồi chốt. Lần sau crash lượt hai, còn bản đầu, ghi thay đúng một lần, chọn bản đầu và nộp thành công. Tắt mạng khi kết thúc, màn hình khóa chờ, có mạng nhận HTTP 202. Cả hai trang giám sát xác nhận đã nhận 1/1.
- Kiểm thử sau khi siết SYNC_ONLY. Với bài một lượt, tắt nghe lại thông thường, Kiosk trở về đúng Task 2, trình phát bản gián đoạn chạy, ghi thay một lần tự nộp và chuyển sang từ thứ hai. API nhận đáp án HTTP 200, Kiosk hiện 1/2 đã lưu.
- Cần nghiệm thu tiếp với giọng thật, ca SE, thiếu mốc khi offline lâu, gián đoạn qua giờ đóng ca và xử lý hành chính vé bị từ chối. Chưa chạy tải nhiều máy.

## Kiểm thử xuyên suốt PEN401 ngày 19/12/2026

- Dữ liệu chuẩn bị riêng trên oes_loss_1219 gồm tài khoản, môn ENT807, yêu cầu một bộ đề và thí sinh. Tạo phòng, xếp vé và điểm danh bằng API local. Không chèn khung, câu hỏi, đáp án sinh viên hay kết quả bằng SQL.
- Chrome với các phiên riêng. TBM tạo khung v1 gồm 4 phần, 8 bài, 60 phút và phân công. Giảng viên soạn theo mẫu PEN401, tải ba file audio, lưu, mở lại nháp và gửi duyệt. TBM xem 8 bài, duyệt và bàn giao. Khảo thí phân phối, phát đề và bắt đầu ca PEN-UI807.
- Khung 635e974d-6f6e-4a52-b8db-d406adffd8d3. Đề BANK-1444FBB237FDC972117B340D, ID 4e4580bd-1476-4251-a4f8-81c1fd8dc92f. Vé dff8d866-509b-45e6-a37a-e5aab0ca7e58 cùng ID đề khi vào Electron, SHARED_PER_SHIFT.
- Electron đóng gói với mic WAV mô phỏng. Part 1 hai đoạn, mỗi bài năm từ. Đã chọn lại Take 1 sau hai lần ghi và kiểm tra bài một lượt. Part 2 lưu 3 + 5 câu. Writing 152 từ, lưu local rồi đồng bộ và nộp. Speaking lưu 1 + 1 + 2 câu. Nhận HTTP 202 lúc 16:39:43 giờ Việt Nam, DB có 23 câu trả lời, Khảo thí nhận 1/1 và 0 chờ đồng bộ.
- Part 4B trả SKIPPED_NO_FOLLOWUP. Không tính là đã sinh câu phụ hay kiểm chứng điểm AI. Không nghiệm thu Azure Speech ở lượt này.
- Sau lượt chạy, ẩn tiêu đề gốc của bài khuyết từ khỏi API Kiosk để tránh lộ đáp án, bổ sung bản dịch thông báo chuyển phần. Kiểm thử hồi quy riêng, không chạy lại trọn ca sau hai sửa đổi.

## Thiết kế V2 đã chốt

V2 áp dụng thi chính thức ENT và SE. Giám thị chuyển, Khảo thí duyệt từng sự cố, không giới hạn số lần. Tự bù tới lúc máy nhận lại quyền, cho vượt giờ ca riêng vé đó. Không bù nếu chỉ mất mạng. Từ chối giữ khóa và bằng chứng. Chỉ được nghe ngoại lệ bản gián đoạn. Ghi thay thì loại bản dở khỏi danh sách chọn. Part 1 ẩn từ ở cả đoạn và danh sách. TBM quy định số đoạn và tổng từ mỗi bài. Giảng viên tự phân bổ và chọn số ký tự gợi ý từng từ.

[Xem trạng thái, hợp đồng API và Part 1](EXAM_RECOVERY_V2_CONTRACT.md). Đã triển khai V2 trên local, xem biên bản V2 ngay dưới. Phần kế hoạch LOSS trước đây thuộc V1. Khi triển khai V2, thay quy tắc không bù giờ, Giám thị trực tiếp cấp lượt, hạn mức cấp cũ và yêu cầu hoàn lượt riêng ở LOSS 01, 05–07, 09–11, 13–14, 17–18. Tiếp tục giữ dữ liệu chưa đối soát và không mở lại câu đã chốt.

- [x] P0. Đối chiếu code, ghi quyết định, mô hình trạng thái và hợp đồng dự kiến.
- [ ] P1. Đã chốt 7 quyết định. Viết kiểm thử chuyển trạng thái, thời gian và quyền trước khi đổi backend.
- [ ] P2. Backend thêm migration, nhật ký quyết định, khóa theo vé, phiên phục hồi giới hạn, bù giờ và tính lượt. Chặn cả API cũ cấp trực tiếp. Kiểm thử PostgreSQL, yêu cầu trùng, hai quyết định đồng thời, quá hạn và sai thiết bị.
- [ ] P3. Web Giám thị chỉ chuyển yêu cầu. Khảo thí duyệt hoặc từ chối, hiển thị bằng chứng, số giây bù tự tính, hạn mới và lịch sử. Kiosk chờ, khôi phục đúng phiên và tương thích nháp cũ. Kiểm tra đồng bộ ba màn hình.
- [ ] P4. Part 1 từ khung TBM đến soạn đề, phát đề, ghi âm từng từ và hậu kiểm. Kiểm tra cả đề cũ. Không phụ thuộc thay đổi Azure Speech.
- [ ] P5. E2E từ đề mới, thử crash và mất mạng riêng biệt, xác minh log, biên nhận và thời gian trên cả ba màn hình. Chỉ chuyển phiên bản giữa các ca. Chạy lại regression của 20 mục LOSS và đóng gói sau khi đạt.

## Phạm vi và bằng chứng V1

Phạm vi gồm lỗi ứng dụng, mic, mạng, API, lưu trữ. Không bù giờ, không xử lý phá dữ liệu chủ động hoặc sự cố nguồn và hệ điều hành. Giữ nguyên chấm Azure. Kế hoạch này tiếp nối DESKTOP_RECOVERY_DEFERRED_PLAN.md. Các mục dưới đây là tiêu chí nghiệm thu, trạng thái thực hiện ghi ở cuối.

| Phase | LOSS | Hành vi và kiểm thử bắt buộc |
|---|---|---|
|1|02|Writing lưu trên máy sau 500 ms nghỉ hoặc tối đa 2 s gõ liên tục. Đồng bộ bản thay đổi theo nhịp 15 s lệch pha, một yêu cầu mỗi khóa.|
|1|03|Chỉ báo lưu sau commit IndexedDB mã hóa, thử abort và ghi chồng.|
|1|08|Không xóa dữ liệu thiếu xác nhận dù vé đã SUBMITTED, phần đã khóa hoặc lỗi giải mã.|
|1|15|Kiểm tra hạn mức IndexedDB, thử ghi, báo lỗi rõ khi hết chỗ, giữ dữ liệu chưa gửi.|
|1|16|Cùng phiên bản khác nội dung phải đối soát, thử gửi lặp và phiên bản cũ.|
|1|19|Xóa hết văn bản vẫn lưu bản rỗng mới, không phục hồi nhầm bản cũ.|
|2|04|Chờ commit local trước chuyển câu, tách gửi nền, chỉ tích xanh sau ACK.|
|2|11|Câu phụ phụ thuộc trả lời chính, không chặn câu độc lập.|
|2|12|Thử lại sau online, khởi động và khi lỗi tạm thời, không gửi trùng.|
|2|20|Kết quả muộn chỉ cập nhật đúng vé, bài, ý và lượt.|
|3|01|A một lượt dở có thể dùng bản hợp lệ hoặc yêu cầu trợ giúp. B nhiều lượt giữ bản thành công trước. C đã STOPPED khôi phục theo lựa chọn, không tự cấp lượt.|
|3|14|Ngắt mic và crash không tự cấp lượt. Giám thị đúng phòng cấp tối đa 1/câu và 2/sinh viên/kỳ thi, vượt mức chuyển Khảo thí.|
|4|05|Chuyển phần offline theo lịch chỉ khi có quyền từ API, khóa phần cũ.|
|4|06|Hết giờ khóa sửa, giữ văn bản mới nhất.|
|4|09|120 s chỉ nhận dữ liệu đã niêm phong hợp lệ, sau đó cần Khảo thí duyệt gửi trễ.|
|5|07|Tách hết giờ khỏi nhận đủ, chặn đóng ca khi chưa nhận đủ và nêu lý do.|
|5|10|Đổi thiết bị phải đối soát dữ liệu máy cũ.|
|5|13|Giám thị xem trạng thái nhận bài và độ mới, sinh viên chờ đến khi thành công. Không thêm thủ tục cho về.|
|5|17|Sự cố có bằng chứng, người xử lý, lý do, thời điểm, lịch sử cho Khảo thí.|
|6|18|Sau đối soát ACK từng đáp án mới xóa, giữ biên nhận 7 ngày, bảo toàn dữ liệu sự cố.|

Khóa ổn định theo vé, câu, ý và lượt phụ. Thông tin kỳ, môn, ngày, ca chỉ dùng hiển thị. Không ghi token hay nội dung bài vào log. Development có trạng thái chi tiết, bản thi dùng thông báo dễ hiểu. Kiểm thử mỗi phase bằng kiểm thử hành vi, build tích hợp và phân biệt với nghiệm thu thiết bị thật.

## Nhật ký kiểm chứng

### Phạm vi triển khai ngày 19/12/2026

| Phase | Đã triển khai | Kiểm tra và giới hạn |
|---|---|---|
| 1 | Desktop dùng IndexedDB mã hóa, chờ giao dịch hoàn tất, thử ghi và kiểm tra dung lượng. Writing dùng khóa vé + câu + ý, giữ bản rỗng mới nhất. Backend từ chối hai nội dung khác nhau cùng phiên bản. | Kiểm thử đồng hồ giả, xung đột, xóa hết chữ, giao dịch bị hủy sau khi ghi. Không đọc dung lượng ổ vật lý. |
| 2 | Các câu độc lập theo Part dùng hàng đợi sau khi lưu cục bộ. Khi có mạng, gửi lại dữ liệu còn chờ. Gắn kết quả vào đúng câu và ý. | Kiểm thử thứ tự, chuyển câu và nộp lúc hết giờ. Các bước cần transcript, câu phụ hoặc khóa theo slot vẫn phụ thuộc máy chủ. Nút kết thúc phần thủ công vẫn đợi đối soát và API chuyển phần. |
| 3 | Khôi phục đoạn ghi âm đọc được từ nhật ký, yêu cầu sinh viên chọn, kiểm tra lượt còn lại và quyền cấp lại. | Chromium dùng âm tạo bằng phần mềm, crash tiến trình và mở lại. Không bảo đảm lấy được âm thanh chưa phát thành chunk hoặc chưa commit. Chưa thử giọng thật. |
| 4 | Khóa chỉnh sửa khi hết giờ, dừng mic trước khi đợi gửi Writing. Chỉ chuyển offline theo lịch đã nhận và khi có sẵn đề. | Kiểm tra trước và sau hạn, sai vé, thiếu lịch. Danh sách phần chờ và yêu cầu nộp cuối được mã hóa trong IndexedDB. Cần thử đóng mở app trong lúc chuyển phần offline. |
| 5 | Giám thị xem số bài đã nhận, thời điểm máy báo, sự cố, cấp lại lượt có lý do. Khảo thí xem lịch sử và duyệt gửi trễ. API chặn chốt khi còn dữ liệu chờ hoặc sự cố mở. | Kiểm thử phân quyền, hạn mức, sai thiết bị, trạng thái nhận bài và dữ liệu giám sát lỗi. Đã kiểm tra trên một máy với các phiên độc lập. Còn thử nhiều máy. |
| 6 | Biên nhận mã hóa theo vé. Đối soát trước dọn bản sao, giữ bằng chứng gián đoạn. | Test biên nhận trước và sau 7 ngày. Dọn khi ứng dụng chạy lại với thời gian máy chủ, không có dịch vụ nền xóa đúng thời điểm hết hạn. |

### Quy tắc đối soát

- Sinh viên chờ xác nhận nộp. Giám thị kiểm tra **Đã nhận bài** đúng vé trước khi cho về. Hết giờ hoặc số câu chờ bằng 0 chưa đủ. Không bù giờ.
- API nhận X-Kiosk-Recovery ngay khi bắt đầu. Dưới /api/v1/official-exams, Kiosk báo POST tickets/{ticketId}/recovery, Web đọc GET shifts/{shiftId}/recovery và POST recovery/{incidentId}/decision kèm lý do.
- Giám thị đúng phòng cấp tối đa một lần mỗi câu và hai lần mỗi sinh viên trong kỳ, tính cả các vé cùng kỳ. Ngoài quyền chuyển Khảo thí.
- Cửa sổ 120 giây chỉ áp dụng với dữ liệu hợp lệ, gồm audio có quyền truyền và Writing khớp nháp đã lưu trên máy chủ. Gửi trễ cần đối soát đúng mã băm. Khi còn quyền sửa, sinh viên có thể chọn giữa hai nháp cùng phiên bản khác nội dung.
- Khi sinh viên đã xác nhận nộp cuối mà mất mạng, khóa sửa và thử gửi lại. Lỗi nghiệp vụ cần giải quyết trước khi máy chủ nhận bài.

### AppData

Dùng IndexedDB tại sessionData của Electron. Profile portable thử nghiệm ở %APPDATA%\OES Loss Test Local, tách khỏi ứng dụng thi. Không tách thư mục theo tên sinh viên hoặc môn. Mỗi vé có khóa độc lập, câu, ý và lượt phụ phân biệt đáp án. Không xóa cả profile khi còn chờ đồng bộ.

| Database | Nội dung |
|---|---|
| oral-exam-desktop-kiosk | Nháp Writing, câu trả lời, media mã hóa, khóa và hàng đợi sự kiện |
| oral-exam-recording-journal | Các đoạn ghi âm mã hóa theo thứ tự và thông tin khôi phục |
| oral-exam-recovery | Phần chờ và yêu cầu nộp, kiểm tra định danh phiên khi mở lại |
| oral-exam-submission-receipts | Biên nhận mã hóa sau xác nhận, giữ 7 ngày |

### Kiểm chứng ngày 19/12/2026

- Sao lưu oralexam_v22_dev, chạy dotnet ef database update đến 20261219061907_ExamRecovery. E2E dùng oes_loss_1219 riêng, API local 5093, PostgreSQL, MinIO, Web 5187, Electron và hai phiên Chromium. Giọng từ WAV mô phỏng qua mic.
- dotnet test lọc OfficialExam qua 1.154 unit và 5 integration. Web Vitest 28/28 và build thành công, có cảnh báo kích thước. Desktop npm run verify 250/250, kiểm tra journal Chromium 10/10.
- Ngắt renderer khi đang ghi, mở lại cùng profile, yêu cầu trợ giúp. Hai vai trò thấy sự cố. Giám thị cấp lại có lý do. Mất mạng khi dừng ghi, kết nối lại gửi audio và lưu đáp án thành công.
- Writing xóa nội dung cũ, nhập mới offline rồi khởi động lại. So khớp 287 ký tự sau chuẩn hóa, máy chủ nhận nháp và đáp án.
- Giới hạn dung lượng Chromium 1 MiB, chặn ghi và nộp khi còn sự cố (409). Khôi phục dung lượng, Khảo thí xử lý có lý do, Kiosk tự nộp (202).
- Chạy lại với bản đóng gói win-unpacked, gửi bản ghi (201, 200), đi qua 4 phần, xác nhận nộp offline. Kết nối lại nhận 202, sinh viên thấy Exam submitted, hai trang Web thấy Đã nhận bài. File portable đã mở được cửa sổ với profile riêng. Đây là bản thử local không ký, không khóa máy.

### Còn cần nghiệm thu

- Mic thật, thiết bị khác, nhiều máy đồng thời. Thử restart khi chuyển Part offline và lúc nộp chờ xác nhận.
- Kiểm tra E2E chọn nháp xung đột, duyệt gửi sau 120 giây, chuyển thiết bị và thu hồi dữ liệu sau 7 ngày. Chưa kết luận đủ mọi tình huống của 20 mục LOSS.

### Hoàn lượt sau khi ghi thay thế (LOSS 01, 14, 17)

Dùng lượt thường ngay hoặc dùng bản khôi phục. Trước khi chốt, sinh viên đã ghi thay thế có thể xin hoàn lượt theo mã bản ghi gián đoạn. Giám thị kiểm tra và cấp có lý do, dùng chung hạn mức. Khảo thí tra lịch sử. Kiểm tra số lượt trước và sau duyệt, chống cấp trùng, chốt câu và nộp offline.
