# EXAM DATA LOSS PREVENTION PLAN

## V3 · H-09 và H-10 (1-B, 2-A, 3-A)

- Chỉ nghe lại khi khung đề cho phép. Khôi phục đúng lượt dở của phiên đã duyệt, giữ nguyên trần.
- Gửi và đối chiếu biên nhận từng phần theo thứ tự rồi mới xác nhận đóng phần. Chỉ tự nhận trong 120 giây nếu có bằng chứng hợp lệ trước hạn. Quá hạn chờ ALLOW_LATE đúng nội dung. Không mở quyền chỉnh sửa.
- 01–04 Writing nối lại sau 3, 30, 119, 121 giây. 05 audio chưa có URL. 06 mất phản hồi tải lên. 07 hai phần hết giờ liên tiếp. 08 khởi động lại trước khi đồng bộ. 09 mất phản hồi nộp. 10 đối chiếu ba màn hình.
- 11–14 gián đoạn lượt 1/1, 1/2, 2/2, 3/3. 15 gián đoạn lại khi ghi thay. 16 đã chốt rồi thoát. 17–18 tắt và bật nghe lại. 19 từ chối hoặc thu hồi. 20 đối chiếu lượt và audio máy chủ.

### Kết quả kiểm thử H-09 và H-10 ngày 21/12/2026

Ca PEN401 local sử dụng Electron chạy bản build, mic và camera mô phỏng, PostgreSQL, kho lưu trữ local và hai phiên web Giám thị, Khảo thí. Các ca chạy theo từng bản sửa, có chạy lại những ca thất bại. Phạm vi nghiệm thu là vận chuyển và khôi phục đáp án.

| Ca | Tình huống và kết quả quan sát |
|---|---|
| 01–03 | Nối lại sau 3, 30, 119 giây. Mỗi vé có đúng một bài viết nguyên văn, không phát sinh yêu cầu gửi trễ. |
| 04 | Sau 121 giây chưa nhận bài. SYNC_TIMEOUT mở. Khảo thí nhập lý do và duyệt, máy chủ nhận một bài, sự cố chuyển RESOLVED. |
| 05 | Chưa có URL khi mất mạng. Khi nối lại, cấp URL rồi nhận audio trước khi xác nhận hết Part. |
| 06 | Dùng bản sao preload kiểm thử để ngắt phản hồi sau khi tải lên thành công. Sau 30 giây xin URL mới, nhận một đáp án đã xác minh. |
| 07 | Hai Part liên tiếp hết giờ, mỗi Part có một audio. Cả hai tệp được xác minh, Part 3 đang làm, không còn mục chờ. |
| 08 | Tắt tiến trình sau khi hết Part 3, mở lại có mạng. Giám thị chuyển, Khảo thí duyệt, bài viết được nhận nguyên văn. Khi chạy lại với hai tiến trình API riêng, Giám thị hiện Đang thi sau khoảng 10 giây và Khảo thí sau khoảng 12 giây kể từ khi duyệt. Chưa xác nhận độ trễ SignalR khi dùng chung một tiến trình API. |
| 09 | Chặn phản hồi 200 sau khi gửi Writing. Gửi lại vẫn chỉ có một đáp án. |
| 10 | Sau khi đồng bộ Writing, Desktop ở Part 4, hàng đợi 0. Giám thị và Khảo thí cùng hiển thị một sinh viên đang thi, chưa nộp toàn bài. |
| 11–14 | Ghi thay lượt dở sau duyệt ở các mốc 1/1, 1/2, 2/2, 3/3. Số lượt máy chủ ghi nhận lần lượt là 1, 1, 2, 3. |
| 15–16 | Gián đoạn hai lần khi ghi thay hoặc thoát sau khi đã chốt. Mỗi vé chỉ có một đáp án. |
| 17–18 | Tắt nghe lại thì không có trình phát, bật thì phát được bản khôi phục. |
| 19 | Khảo thí từ chối, Desktop giữ khóa và báo giữ dữ liệu. Chưa chạy riêng nhánh thu hồi sau duyệt. |
| 20 | Đối chiếu số lượt đã chọn và SHA-256 gửi lên với PostgreSQL. Thử thêm ghi hai lượt rồi chọn lại lượt đầu, máy chủ lưu 2 lượt, chọn lượt 1. |

Không dùng kết quả này để kết luận chấm giọng thật. Worker chấm một số tệp mô phỏng báo thiếu cấu hình Whisper. Cần nghiệm thu EXE trên máy thi thật và triển khai đồng bộ hợp đồng API trước khi phát hành.

## V3 · Chốt bản ghi tại Desktop (1A, 2A, 3A)

### Việc để sau đợt chuyển Part offline

Các mục sau đang chờ xử lý hoặc nghiệm thu. Chưa thay đổi quyền của Giám thị, Khảo thí hoặc chính sách lượt nghe.

| Ưu tiên | Phần còn mở | Điều kiện kiểm tra |
|---|---|---|
| P0 | Listening giới hạn lượt vẫn cần API dù đã tải audio | Chốt cách xác nhận lượt trước khi cho nghe khi mất mạng. Thử mất phản hồi, mở lại và đối soát số lượt. |
| P0 | Crash khi chưa có mạng | Hiển thị đúng trạng thái dữ liệu trên máy và chờ kết nối. Giữ quy trình xác minh và phê duyệt trước khi thi tiếp. |
| P0 | Đồng bộ bị từ chối kéo dài | Phân biệt lỗi mạng, máy chủ quá tải, hết quyền gửi và xung đột. Bảo toàn dữ liệu, không báo nộp thành công khi chưa có xác nhận. |
| P1 | Mất mạng trước khi nhận lịch chuyển Part | Kiểm tra khi vừa vào thi và ngay sau chuyển Part. Không mở Part khi chưa có quyền. |
| P1 | Vòng đời bằng chứng mã hóa | Xác định hạn lưu do máy chủ cấp và tích hợp dọn bản ghi gián đoạn, lượt chưa chọn. Bảo vệ vé còn chờ xử lý và kiểm tra nhiều môn trên cùng máy. |
| P1 | AI Roleplay phụ thuộc dịch vụ sinh câu hỏi | Ngắt mạng giữa hai lượt rồi khôi phục. Kiểm tra không nhân đôi câu phụ, bản ghi và điểm. |
| P2 | Xuất và nhập bằng chứng khi đồng bộ thất bại | Cần chốt nghiệp vụ phân quyền và nhật ký trước khi phát triển. |

Nghiệm thu bổ sung trên EXE mới với Writing offline, quá hạn toàn bài, nộp đồng thời với hết giờ, đổi hai laptop, ngắt mic USB/Bluetooth, gián đoạn Windows Agent, Azure bằng giọng thật, Windows sạch và nhiều máy nộp đồng thời. Kiểm tra hạn dọn dữ liệu thực tế. Không bao gồm thử làm đầy ổ đĩa vật lý.

### Chuyển Part khi mất mạng · 21/12/2026

- Desktop chỉ mở Part liền kề khi có lịch offline đúng vé, được phép chuyển thủ công, đã có dữ liệu đề và cả hai Part đều không tính giờ riêng từng câu. Thiếu điều kiện thì giữ bài trên máy và chờ kết nối.
- Khi xác nhận, lưu bản Writing đã khóa và mốc chuyển trên máy. Part mới tính giờ ngay từ mốc chuyển, không cộng thời gian dư và không vượt hạn thi. Nộp toàn bài vẫn chờ máy chủ xác nhận.
- Khi nối lại hoặc khôi phục sau sự cố, gửi đáp án theo từng Part trước khi gửi yêu cầu hoàn thành Part tương ứng. API kiểm tra thứ tự, mốc `offlineCompletedAtUtc` và thời gian bù từ sự cố đã xác minh. Lịch khôi phục cung cấp thêm `allowManualNext` và `allocatedSeconds`.
- Kiểm thử PEN401 local bằng Electron với mic và camera mô phỏng, API và PostgreSQL thật. Đã chuyển liên tiếp từ Part 1 đến Part 4 khi mất kết nối, đồng bộ audio và đối chiếu nguyên văn Writing. Trong lượt thử crash sau khi chuyển từ Writing, Giám thị chuyển yêu cầu và Khảo thí duyệt. Khi vào lại, Part 4 được 480 + 10 giây bù. Nộp cuối khi offline hiển thị chờ rồi nhận xác nhận sau kết nối lại.
- Chưa kiểm thử bằng giọng thật trên EXE mới hoặc mất mạng kéo dài qua hạn nộp toàn bài trong lượt này.

### Khôi phục sau crash · kiểm thử local 21/12/2026

Giám thị xác minh và chuyển sự cố phiên thi. Khảo thí duyệt một lần cho mỗi sự cố. Khi vào lại, Desktop dùng quyền ghi thay thế của phiên `SESSION_INTERRUPTED` đã `RESUMED` cho đúng bản bị ngắt. Đoạn lưu được có thể nghe và dùng nếu giải mã được và đạt điều kiện âm thanh. Câu đã chốt giữ nguyên. Các yêu cầu hoàn lượt cũ chỉ phục vụ tra cứu lịch sử.

Kiểm thử trên Electron với mic mô phỏng, tắt tiến trình chính đang ghi, mở lại cùng hồ sơ và thao tác qua hai cổng web với API và PostgreSQL local. Đề PEN401 có hai từ mỗi bài. Kết quả của lượt chạy cuối:

| Cấu hình | Sự cố và lựa chọn | Kết quả |
| --- | --- | --- |
| Một lượt | Crash, nghe đoạn dở rồi ghi thay thế | Tự chốt, chuyển từ tiếp theo |
| Một lượt | Crash, dùng đoạn khôi phục | Tự chốt bản khôi phục |
| Hai lượt | Crash lượt đầu, ghi thay thế | Còn một lần ghi lại |
| Hai lượt | Crash tiếp ở lượt hai của cùng từ | Nghe được cả hai bản, ghi thay thế rồi chọn trong hai bản, không có lượt thứ ba |
| Hai lượt | Crash lượt đầu ở từ khác, dùng đoạn khôi phục và xác nhận | Lưu một đáp án |

Đối chiếu 5 sự cố đã vào lại, 4 đáp án riêng biệt có mã băm audio, không phát sinh yêu cầu hoàn lượt. Phạm vi là khôi phục Part 1, chưa xác nhận trên máy thi thật.

V3 kế thừa quyền khôi phục và bù giờ V2. Giám thị chuyển yêu cầu, Khảo thí quyết định. Quy tắc bù giờ, chốt lượt và gửi trễ theo biên bản tích hợp dưới đây.

1. Kiểm kê điểm gọi, vé cũ, schema local. Chỉ thi chính thức trên Desktop. Web giữ luyện tập, tra cứu, giám sát và hậu kiểm.
2. Ghi từng lượt trong IndexedDB mã hóa. Một lượt tự chốt, nhiều lượt chỉ gửi đáp án đã chọn. Giữ journal, hàng đợi, bằng chứng và ACK. Không tự chọn lại bản gần nhất khi khởi động.
3. API dùng localRecordingCount và confirmedTakeNumber. localTakeTimesUtc tùy chọn, theo thứ tự lượt, null nếu không xác định. Nhật ký ghi nhận theo khai báo của máy khi server nhận đáp án, không chứng minh số lần bật mic. Không ghi âm, transcript hoặc token vào log. Retry cùng đáp án không nhân đôi nhật ký.
4. Không mở lựa chọn phía server cho đáp án mới. Vé có lượt cũ chưa chốt được nghe, chọn và hoàn tất theo quyền cũ. Giữ hàng đợi pending_recording_deletions và bảo vệ cả file được duyệt gửi muộn.
5. Kiểm thử LOSS 01–20 theo tiêu chí V2 bên dưới, phân biệt kiểm thử tự động từng lớp và E2E thiết bị. Kiểm tra hồi quy vé cũ, ACK thất lạc, gửi muộn, chốt một lần và chọn lượt trước.
6. Trước phát hành phải kiểm kê client, lượt chưa chốt, vé và nhật ký production, chuyển giữa các ca. Chỉ gỡ nhánh tương thích sau khi mọi phiên cũ đã đối soát, có sao lưu và hết thời gian rollback. Migration xóa recording_takes là đợt riêng, chưa được phép thực hiện trong V3.

### Tích hợp develop ngày 21/12/2026

Kiểm tra trên local với PEN401 mẫu, Electron dùng mic mô phỏng, Chromium chạy Giám thị và Khảo thí. Mỗi ca có một sinh viên. Các ca kiểm tra phần mềm dùng dữ liệu riêng. Các mục ghi “tự động” chỉ được kiểm tra ở lớp ghi trong bảng, chưa nghiệm thu trên thiết bị thật.

| LOSS | Phạm vi kiểm tra | Kết quả |
|---|---|---|
| 01 | E2E và Chromium | Tắt Electron khi đang ghi, mở lại có bản dở và lượt thay thế sau duyệt. |
| 02 | E2E | Gõ liên tục và dừng gõ tạo các phiên bản nháp riêng. |
| 03 | E2E | Hủy giao dịch IndexedDB sau khi ghi, UI báo lỗi, lưu lại thành công. |
| 04 | E2E | Chọn lượt 1 trong 2, một đáp án trên máy chủ. Lượt đơn tự chốt. |
| 05 | Tự động, section-journal | Lịch offline, cô lập và phát lại. E2E chuyển phần thủ công sau khi nối mạng. Chưa chạy xuyên màn hình khi phần tự hết giờ offline và còn phần tiếp theo. |
| 06 | E2E | Hai lượt chưa Confirm khi hết giờ chỉ còn bằng chứng mã hóa. Không có yêu cầu gửi audio hoặc file chấm. |
| 07 | E2E | Chưa nhận đủ thì giữ màn hình chờ. Hai trang quản lý chưa cho chốt ca. |
| 08 | E2E và Chromium | Khởi động lại vẫn còn bản Writing niêm phong. Kiểm thử tự động phát hiện dữ liệu hỏng. |
| 09 | E2E và API | Bản trùng máy chủ nộp được trong 120 giây. Bản 68 ký tự chưa đồng bộ chỉ nộp sau khi Khảo thí duyệt. |
| 10 | Tự động, API và journal | Ràng buộc thiết bị và vé. Chưa thử hai laptop. |
| 11 | E2E và tự động | Roleplay gửi sau xác nhận, next-followup trả HTTP 200. Chưa nghiệm thu nội dung AI thật. |
| 12 | E2E và giao dịch | Cắt phản hồi thành công lần đầu, hai HTTP 200 cùng một đáp án. |
| 13 | E2E và Web | Mất cập nhật sau 45 giây, hết chờ khi nhận đủ. Web hiển thị sau lần lấy trạng thái tiếp theo. 24 ghế bằng dữ liệu mô phỏng. |
| 14 | E2E và API | Giám thị chuyển, Khảo thí duyệt, ca thử bù 28 giây. Kiểm thử đồng hồ xác nhận 16 phút khi có bằng chứng và 15 phút khi tính từ lúc chuyển. Chặn lấn ca sau. |
| 15 | E2E mô phỏng | Ném QuotaExceededError, bản cũ còn nguyên, ghi lại thành công. |
| 16 | Tự động, API và Desktop | Đối soát khác nội dung cùng phiên bản và nháp cũ. |
| 17 | E2E và API | Đúng vai trò xử lý sự cố, kiểm thử quyền và nhật ký ở backend. |
| 18 | Tự động, Chromium | Dọn theo biên nhận, giữ bằng chứng chưa đối soát. Không chờ bảy ngày thực. |
| 19 | E2E và tự động | Xóa hết offline thành bản 5 rỗng, viết lại, bản cuối 7 dài 48 ký tự tới máy chủ. |
| 20 | Tự động, Desktop | Kết quả bất đồng bộ cũ không ghi sang vé, câu hoặc lượt khác. |

Sau khi mở lại, SEALED_SYNC chỉ chờ giao bài. SYNC_ONLY dành cho vé đã hoàn thành mọi phần. Hai màn hình quản lý chấp nhận cả hai trạng thái. Không dựa riêng vào header của Desktop để phê duyệt dữ liệu trễ. Không thay đổi bảng production.

### Kết quả hồi quy V3 ngày 20/12/2026

- Desktop chạy `npm run verify` đạt 270/270, gồm build Electron, Renderer và Windows Agent cùng 10 ca phân loại tiến trình riêng. `npm run test:recording-journal` đạt 11/11 với Chromium và mic mô phỏng.
- Backend chạy `dotnet test` lọc OfficialExam, Features.Auth, Kiosk và Recording đạt 1.547/1.547. Dùng PostgreSQL 16 tạm cho các ca cần DB. Nhóm OfficialSubmissionTransactionTests riêng đạt 4/4 trên Testcontainers, gồm đồng thời, retry và rollback khi ghi job lỗi. Các ca LocalChoice và LegacyTicket dùng EF InMemory và storage mô phỏng.
- Web chạy Vitest 151/151 trên 13 bộ trước bổ sung lịch sử. Sau bổ sung, 44/44 trên 3 bộ liên quan, có trùng phạm vi. Build và lint file sửa đạt. Đã gỡ test chỉ render trang thi Web cũ cùng trang đó. Kiểm thử tương ứng trên Desktop nằm ở api-client, dk-v41-audit-fixes, recording-choice, follow-up-outcome, mf04-v3-sections, m4-resilience, section-clock, mf04-v4-runtime và loss-prevention. Chưa xác minh tương đương từng test cũ.
- Bảng dưới ghi bằng chứng tự động từng lớp. Đối chiếu thêm các lần chạy V3 bên dưới. Kết quả V2 chỉ là lịch sử.

#### Kiểm tra PEN401 V3 qua ba giao diện trên máy phát triển

Electron dùng mic WAV giả lập. Hai phiên Chromium đăng nhập Giám thị và Khảo thí. API, PostgreSQL và MinIO chạy local. Ca được tạo bằng dữ liệu kiểm thử biệt lập. Ngắt riêng kết nối của Desktop. Không dùng R2 thật hay production.

- Ca đủ 4 phần, kết thúc lúc 13:51. Dừng Electron ở lượt hai, Giám thị chuyển, Khảo thí duyệt, bù 48 giây. Giữ lượt một, ghi bù và chốt lượt một. Khảo thí thấy 1/2. Mất ACK rồi gửi lại vẫn chỉ có một đáp án. Sau khi sửa hộp thoại, câu 3 chờ đồng bộ tách riêng với câu 1 và 2 bỏ trống. Writing phiên bản 7 có 48 ký tự, phiên bản 8 rỗng và bản chốt có 74 ký tự. Roleplay nhận HTTP 200 từ next-followup, chưa xác minh AI sinh câu phụ. Khi mất mạng lúc nộp, cả hai màn hình báo 0/1, mất cập nhật sau 45 giây. Nối lại nhận HTTP 202, cả hai báo 1/1, vé SUBMITTED, không còn mục chờ. Đối soát 7 khóa audio khác nhau, 1 bài viết, 9 câu bỏ trống.
- Ca hết giờ lúc 13:54:06. Hủy giao dịch ghi nháp IndexedDB ngay sau khi put thành công. Bản 12 ký tự được bảo toàn, ô soạn vẫn giữ 33 ký tự, lưu lại thành công. Hai màn hình nhận sự cố. Gửi lại cùng phiên bản với nội dung khác bị HTTP 409. Khi hết giờ offline, máy chủ có 44 ký tự, Desktop niêm phong 71 ký tự. Không cho chốt ca. Lúc 13:56:06 có yêu cầu gửi trễ, chỉ Khảo thí có nút duyệt. Sau khi duyệt, so sánh toàn văn khớp, nháp local đã dọn, hai màn hình nhận 1/1.
- Ca thứ ba kết thúc lúc 14:02. Rút Part 1 còn 60 giây trong database thử rồi hoàn nguyên. Mất mạng khi đang ghi câu cuối, máy dừng mic và chuyển sang Part 2 theo lịch. Sau khi nối lại, server xác nhận hết giờ Part 1, chặn đổi máy khi còn bản ghi chờ. Khảo thí duyệt gửi trễ, API cấp URL 201 và nhận đáp án 200. Sau khi hết mục chờ, Khảo thí mở khóa máy, sinh viên vào lại bằng hồ sơ Electron khác và giữ hai đáp án. Windows Agent vẫn nhận diện cùng thiết bị. Ba vé đều SUBMITTED, pending_answer_count bằng 0. Màn hình giám sát cập nhật theo chu kỳ nên có thể lệch nhau vài giây.
- Khi giữ chậm PUT answers, số dòng recording_takes và pending_recording_deletions lần lượt là 0 và 1. Sau ACK là 0 và 0. Không suy ra có thể bỏ bảng từ số dòng sau chốt.
- Sau sửa chạy lại Desktop 271/271, typecheck, recording-journal 11/11. Backend 1.547/1.547 trên bộ lọc OfficialExam, Features.Auth, Kiosk, Recording với PostgreSQL thử riêng và 4/4 OfficialSubmissionTransactionTests.

#### Kiểm thử bổ sung sáu mục LOSS và hướng dẫn nghiệm thu ngày 20/12/2026

Phạm vi là V3 đang sửa trên máy phát triển trước tích hợp PR Web #104 và Desktop #16. Chạy Electron với PostgreSQL riêng, hai phiên web Giám thị và Khảo thí. Không dùng dữ liệu thi thật. Chỉ gây lỗi trên hồ sơ thử. Không sửa AppData của sinh viên.

| Mục | Kết quả tự kiểm | Cần nghiệm thu bổ sung |
|---|---|---|
|08|Đảo một byte nháp mã hóa trong IndexedDB của hồ sơ thử. Chặn hoàn thành phần, giữ nguyên server, sau sửa cả hai vai trò thấy sự cố và một mục chờ. Hoàn nguyên byte đã thay để đọc lại, đối chiếu và nộp thành công. Đây là hoàn nguyên dữ liệu thử, không chứng minh cứu được bản hỏng vĩnh viễn.|Dùng hồ sơ thử có nháp không đọc được, khởi động lại. Xác nhận không ghi đè, báo Giám thị và giữ chứng cứ. Không tự xóa nháp.|
|10|Bộ backend kiểm tra giới hạn mở khóa, nhật ký đổi máy, giữ số lượt nghe và nháp. Ca trước đã chặn đổi máy khi còn pending, mở khóa và đổi hồ sơ trên cùng thiết bị.|Dùng hai laptop A/B. Tạo nháp và ghi âm trên A. Khi còn mục chờ, xác nhận Khảo thí không thể mở khóa. Đồng bộ xong, mở khóa kèm lý do, đăng nhập B và làm thủ tục duyệt. So số lượt, giờ còn lại, nháp server, đáp án đã chốt và nhật ký. A không được tiếp tục gửi. B không có dữ liệu chỉ tồn tại trên A.|
|11|Kiểm thử backend với AI giả lập cho luồng cũ và V3. Gửi lặp câu chính, tạo lại câu phụ và gửi lặp câu phụ, kiểm tra đúng quan hệ cha con, chỉ gọi AI một lần. Bộ BYOD và FollowUp đạt 70/70.|Part 4B với AI thật, trả lời đúng vai, xác minh hệ thống thực sự sinh câu phụ. Ngắt mạng sau khi gửi, mở lại, duyệt và trả lời tiếp. Kiểm tra không phát sinh hai câu phụ hay hai điểm cho cùng lượt. SKIPPED_NO_FOLLOWUP không chứng minh luồng này.|
|15|Giới hạn quota qua CDP vẫn cho ghi. Sau đó tiêm QuotaExceededError vào thao tác put đúng kho nháp. Giữ 31 ký tự cũ, 46 ký tự mới trong ô viết, báo cả hai màn hình. Bỏ lỗi, lưu lại thành công.|Trên profile thử có quota thực sự hạn chế, lưu bản A rồi sửa thành B, xác nhận cảnh báo và không báo lưu thành công. Khôi phục quota và bấm lưu trước khi đóng. Không làm đầy ổ đĩa vật lý.|
|16|Cùng phiên bản, hai nội dung khác nhau. Đã chọn cả hai phía trong các lần mở lại. Sau sửa chọn bản server tạo phiên bản 9, Desktop và PostgreSQL cùng 27 ký tự, hết pending. Kiểm tra nguyên văn sau nộp khớp, vé SUBMITTED, hai màn hình nhận 1/1.|Đã thử trên UI với xung đột tạo có kiểm soát. Khi nghiệm thu có thể thử thêm bản rỗng, văn bản dài và thao tác trở về sau khi đã khóa phần.|
|18|Chromium và IndexedDB thật, khởi động lại, dùng mốc giờ server mô phỏng trước hạn 1 ms, đúng hạn 7 ngày và sau hạn 1 ms. Chỉ xóa biên nhận đủ điều kiện. Đã chuyển bước tạo mốc hết hạn sau khi đối soát thành công. Bộ journal đạt 12/12.|Giữ một vé đã đối soát và một vé còn chứng cứ trên profile thử. Kiểm tra lại trước và sau 7 ngày theo giờ server khi mở vé mới. Không đổi đồng hồ Windows. Chưa xác minh hồi tố biên nhận do bản cũ tạo.|

Chạy lại npm run typecheck, npm test (271/271). Một lần tải lại khi môi trường dev đang chạy phát sinh HTTP 401 ở recovery sau resume. Vào lại và duyệt lại được. Chưa xác định nguyên nhân, cần theo dõi trên bản đóng gói.

#### Mức kiểm chứng LOSS qua các ca V3 ban đầu

- Đã quan sát tình huống chính trên ca thật tại local cho 01, 02, 03, 04, 05, 06, 07, 09, 12, 13, 14, 17, 19 và 20. Với 07 quan sát giao diện chặn kết thúc ca. Với 20 giữ phản hồi chậm và quan sát câu tiếp theo. Các nhánh phụ xem bảng hồi quy.
- Kiểm chứng một phần cho 08 (khôi phục nháp và bản niêm phong, hỏng dữ liệu chỉ thử riêng), 10 (chưa đổi sang máy vật lý khác), 11 (chưa có câu phụ thật), 15 (hủy giao dịch, chưa thử quota ngay trong ca), 16 (gửi bản cùng phiên bản khác nội dung bị 409 qua API, chưa chọn nháp xung đột trên UI), 18 (đã kiểm tra dọn nháp và hàng đợi, chưa chờ đủ 7 ngày).
- Trong khi chờ được duyệt, máy tiếp tục thử đồng bộ và có thể nhận SECTION_LOCKED nhiều lần. Bản niêm phong chưa đồng bộ trước hạn cần Khảo thí duyệt. Không tự chấp nhận nội dung mới chỉ vì kết nối lại trong 120 giây.

| LOSS | Đã kiểm tra | Bằng chứng hoặc giới hạn |
|---|---|---|
|01|Dữ liệu đang ghi, lượt trước, bản đã dừng, khởi động lại|Chromium recording-journal, session-resume, recording-choice|
|02|Gõ liên tục, lưu sau khi nghỉ, hủy hẹn giờ khi chuyển phạm vi|loss-prevention, bộ đếm thời gian mô phỏng|
|03|Ghi thành công nhưng transaction abort không được nhận ACK|loss-prevention, recording-journal|
|04|Lượt chưa chốt không tự gửi, chỉ chuyển audio đã chọn, không ghi trùng|m4-resilience, LocalChoice, chưa đo thời điểm tích xanh trên thiết bị|
|05|Chuyển offline có quyền, giới hạn thời gian và chống phát lại journal|section-journal, loss-prevention|
|06|Khóa khi timeout, bản nháp và lượt ghi đang dở|mf04-v4-runtime, recording-choice, có kiểm tra hợp đồng mã nguồn|
|07|Hết giờ chưa nhận đủ, chặn đóng ca|Recovery_TimeoutWaitsForDelivery, ExamRecoveryPanel|
|08|Giữ nháp, bằng chứng không giải mã được, phần đã khóa|loss-prevention, m4-resilience|
|09|Ân hạn 120 giây cho bản đã lưu, phê duyệt theo hash, cấp URL muộn|Recovery_GraceCanOnlyFinalizeExactSavedWritingWithin120Seconds, LocalChoice|
|10|Đổi thiết bị, cô lập journal, giữ lượt và nháp|TwoTierFastForward_ByodRebindAndHeartbeat, recording-journal. Chưa dùng hai laptop|
|11|Trạng thái câu phụ, câu chính và phạm vi trả lời|follow-up-outcome, evidence-audio-recorder, m4-resilience. Chưa thử nhà cung cấp AI thật|
|12|Kết nối lại, ACK mất, replay đúng file sau khi quyền upload hết hạn, từ chối hash khác|api-connectivity, LocalChoice, OfficialSubmissionTransactionTests|
|13|Máy thiếu cập nhật, chờ đồng bộ, chưa báo nhận đủ khi còn pending|ExamRecoveryPanel mô phỏng 24 ghế, loss-prevention. Chưa đo độ trễ ba máy|
|14|Gián đoạn và cấp lượt theo V2, từ chối, không bù lặp|session-resume, SessionRecovery_OnlyOfficerCanDecide, loss-prevention|
|15|Hạn mức IndexedDB thấp, abort, bảo toàn nháp và thử ghi lại|loss-prevention, quota mô phỏng. Không can thiệp ổ đĩa vật lý|
|16|Xung đột cùng phiên bản, nháp cũ, gửi lặp|loss-prevention, SaveWritingDraft_OptimisticConcurrency|
|17|Phân quyền, bằng chứng, quyết định và nhật ký nhận file theo vé|Recovery_BindsDeviceAndRoom, RecordingHistoryHandler trong LocalChoice, ExamRecoveryPanel|
|18|Đối soát trước dọn, biên nhận 7 ngày, không xóa file đang tham chiếu|loss-prevention, RecordingLocksAndShiftCloseTests, LegacyTicket|
|19|Bản rỗng có phiên bản cao hơn thắng, không lấy lại bài cũ|loss-prevention, Recovery_TimeoutWaitsForDelivery|
|20|Giới hạn kết quả trễ theo khóa và phạm vi câu, vé, lượt|loss-prevention, evidence-audio-recorder, m4-resilience|

### Vận hành V3

- Chỉ cập nhật giữa các ca. Yêu cầu đăng nhập mới ở Kiosk. Token Web và refresh token cũ không cấp quyền thi V3. Không xóa AppData khi đăng nhập lại. Claim desktop_kiosk phân biệt kênh đăng nhập, không chứng thực phần cứng. Bản cũ gửi enableTakeSelection cho đáp án mới phải nâng cấp.
- Khảo thí mở ghế trong Nhận bài và sự cố, chọn Lịch sử ghi âm. GET /api/v1/official-exams/shifts/{shiftId}/tickets/{ticketId}/recording-history chỉ đọc audit_logs của vé thuộc ca đã chọn. Không gọi kèm mỗi nhịp làm mới phòng. Thiếu giờ máy khách hiển thị là chưa có giờ. Không suy ra sinh viên chưa ghi khi chưa có biên nhận.
- EF hiện có 57 bảng ứng dụng, bao gồm cả recording_takes và pending_recording_deletions. PostgreSQL tạm sau migration có thêm __EFMigrationsHistory. Không tạo migration trong V3. Chưa kiểm kê production, chưa đạt điều kiện xóa bảng.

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

### Lịch sử V1 đã ngừng áp dụng · Hoàn lượt sau khi ghi thay thế (LOSS 01, 14, 17)

Dùng lượt thường ngay hoặc dùng bản khôi phục. Trước khi chốt, sinh viên đã ghi thay thế có thể xin hoàn lượt theo mã bản ghi gián đoạn. Giám thị kiểm tra và cấp có lý do, dùng chung hạn mức. Khảo thí tra lịch sử. Kiểm tra số lượt trước và sau duyệt, chống cấp trùng, chốt câu và nộp offline.

### Kiểm thử thủ công PEN401 V3 ngày 21/12/2026

- Người kiểm thử xác nhận các case 1–6 và 8 thành công. Case 5 chuyển sang Writing bình thường. Case 8 nộp thành công, nhưng hộp chờ bị dịch chuyển khi thử lại.
- Desktop giữ cố định khung chờ và tiêu đề, tránh lặp thông báo mất kết nối. Cần xác nhận lại trên EXE khi ngắt và nối mạng.
- Case 7 đã có lượt nộp bằng giọng thật. Người kiểm thử đã thấy lượt 2 và 3 của hội thoại Part 4B. Khi nghiệm thu, đối chiếu bản đã chọn ở Part 1 với kết quả Azure từng từ và kiểm tra từ bỏ trống. Đối chiếu riêng transcript và câu phụ Part 4B. Kiểm tra dịch vụ độc lập bằng dữ liệu mô phỏng không thay thế nghiệm thu bài thi thật.
