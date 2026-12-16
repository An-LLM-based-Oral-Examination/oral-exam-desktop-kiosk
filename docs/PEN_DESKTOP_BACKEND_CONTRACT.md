# PEN · Hợp đồng tích hợp Desktop và Backend

Bản tích hợp local v1, 16/12/2026. Backend và Web đọc mục 6 về phân nhóm và thẻ vai trước khi nối màn soạn đề. Backend đọc mục 1–3 trước khi sửa DTO hoặc seed, sau đó chạy mục 4 cùng Desktop. Đây là yêu cầu tích hợp, chưa xác nhận API đã phát hành. Markdown dùng số mục thay cho số trang.

## 1. Dữ liệu vé thi

Trong mọi phản hồi cấp hoặc thay thế vé có questions[] (vào thi, bắt đầu, khôi phục, chuyển bài/phần), trả questionTypeCode từ mã loại câu của môn, bên cạnh archetypeCode. Giữ nguyên DTO hiện hành và các ID ổn định. Không suy từ tên bài, vị trí hay tiêu đề. Bản cũ thiếu mã dùng UI chung, riêng ORAL_CLOZE_READ_ALOUD vẫn bật đọc miệng. Không phát hành đề PEN mới cho client thiếu hỗ trợ.

Ví dụ phần bổ sung của một câu, không phải toàn bộ DTO:

~~~json
{
  "questionTypeCode": "AUDIO_QA",
  "archetypeCode": "AUDIO_PROMPT_ORAL",
  "hasFollowUp": false,
  "items": [
    {"id":"11111111-1111-4111-8111-111111111111","orderIndex":1,"internalWeight":0.5,"promptTtsAudioKey":"clip-a"},
    {"id":"22222222-2222-4222-8222-222222222222","orderIndex":2,"internalWeight":0.5,"promptTtsAudioKey":"clip-b"}
  ]
}
~~~

Backend giữ đề, đáp án, rubric riêng và kiểm tra quyền vé, thời hạn, số lượt. Không đưa đáp án vào authoringConfigJson. Trả prepSeconds theo giây và slotStates[].startedAt UTC ổn định khi đăng nhập lại, đồng bộ serverUtcNow. Desktop khóa bắt đầu ghi âm và phát audio trong thời gian chuẩn bị, không cộng thêm giờ. Thiếu mốc thì không khóa. Backend phải kiểm tra độc lập và cho phép bỏ qua theo quy định ca.

## 2. Ma trận 4 phần, 8 vị trí

| Vị trí | questionTypeCode / archetypeCode | Desktop đã triển khai | Backend cần cung cấp |
|---|---|---|---|
| 1, 2 | READ_ALOUD_CLOZE / ORAL_CLOZE_READ_ALOUD | Đánh số và tô các từ khuyết, VoiceOnly, không sửa hoặc hỏi phụ | content văn bản thuần, 5 vị trí dạng l____ (ít nhất hai dấu gạch dưới), chấp nhận cả số có sẵn như (1) l____. Kiểm soát một lần ghi hợp lệ và chấm audio |
| 3 | READING_MULTI_ORAL / STIMULUS_MULTI_ORAL | Giữ đoạn văn hoặc hội thoại khi đổi câu, hiện danh sách từ lúc chuẩn bị | content chứa bài đọc, keepStimulusVisible=true, 3 items có promptText |
| 4 | LISTENING_SPEAKING / STIMULUS_MULTI_ORAL | Thông báo, audio chung, câu hỏi theo nhóm hiện ngay, ghi chú khi allowNotepad=true | audioObjectKey, maxAudioPlays theo đề, 5 items theo thứ tự 3 nghe + 2 tích hợp, sửa giới hạn cũ 2–4 |
| 5 | ENGLISH_WRITING / TEXT_WRITING | Dùng trình soạn thảo và lưu nháp hiện có | TEXT_RUBRIC, không hỏi phụ, trả savedWritingDraft khi có |
| 6 | ORAL_REPRODUCTION / ORAL_REPRODUCTION | Hiện đề nói, không đưa bài viết vào màn trả lời | contextSourceSlotId trỏ vị trí 5, giữ đề cố định kể cả khi bỏ Writing. Tách lỗi đồng bộ khỏi bỏ trắng |
| 7 | AI_ROLEPLAY / AI_ROLEPLAY | Thẻ hai vai, tình huống, gợi ý và lượt hỏi phụ hiện tại | content chứa tình huống, presentation chứa vai và gợi ý, hasFollowUp=true, maxFollowUpQuestions=2, duy trì ngữ cảnh AI theo vé và lượt |
| 8 | AUDIO_QA / AUDIO_PROMPT_ORAL | Chỉ phát clip của câu đang chọn, ẩn chữ, báo thiếu clip | 2 items theo thứ tự, mỗi item có promptTtsAudioKey riêng. Không gửi đề chữ trong title, content, promptText hay metadata. Không hỏi phụ |

Ghi chú chỉ nằm trong RAM theo vé, vị trí và câu trong lúc màn thi còn mở. Không gửi lên API, không khôi phục sau khi đóng. Desktop chưa có lịch sử hội thoại nhiều lượt hoặc phát giọng AI theo thời gian thực. Part 2.1 và 2.2 cho xem câu trong thời gian chuẩn bị. Mic và phát audio mở khi hết chuẩn bị. Part 2.2 chưa bắt buộc nghe hết mới được trả lời.

## 3. Media và lượt nghe

- Mỗi key phải có trong mediaPreCache của vé và POST /official-exams/tickets/{ticketId}/media-urls. Trả URL còn hiệu lực đúng môn, đúng vé. Không chỉ gửi URL trong item.
- POST /official-exams/tickets/{ticketId}/slots/{slotId}/consume-audio-play nhận clientAttemptId. Giữ tính lặp an toàn khi mất phản hồi. Trả audioPlayCount, remainingAudioPlays, maxAudioPlays theo hợp đồng hiện hành.
- Hiện bộ đếm dùng chung cho slot. Nếu giới hạn riêng từng clip Part 4C, hai bên cần bổ sung questionItemId và bộ đếm riêng trước nghiệm thu. Không giả định mỗi clip đã có hạn mức riêng. Lỗi phát sau khi trừ lượt chưa có cơ chế hoàn lượt.

## 4. Nghiệm thu tích hợp còn chờ

1. Cấp vé đủ tám vị trí. Đăng nhập lại giữa chuẩn bị, thời gian không khởi động lại. Kiểm tra vé cũ có câu audio kèm câu phụ chữ vẫn hoạt động.
2. Part 1 đọc cả đoạn, không sửa transcript. Phần đọc giữ bài khi đổi câu. Phần nghe có đúng năm câu, chỉ ở đây mới có ghi chú. Không gửi ghi chú trong bài nộp.
3. Thử cả lưu và bỏ trắng Writing. Part 4A mở cùng đề và không lộ bài viết. Part 4B phản hồi đúng ngữ cảnh hai lượt.
4. Part 4C kiểm tra hai clip khác nhau, không lộ chữ trong JSON hoặc giao diện, thiếu clip không dùng nhầm clip cha. Thử hết lượt, tải lại URL, mất mạng, vào lại và nộp bài. Xác minh từng câu trả lời gắn đúng questionItemId.

Đối chiếu mã Desktop tại [DTO](../src/types/official-exam.types.ts), [đọc vé](../src/services/api.ts), [quy tắc](../src/utils/question-policy.ts), [màn thi](../src/screens/ExamScreen.tsx) và [đề bài](../src/components/PenPrompt.tsx).

## 5. Backend đã triển khai và lý do

Đường dẫn trong bảng được tính từ thư mục backend/src của repo Web/API, trừ script SQL.

| Nơi sửa | Thay đổi và lý do |
|---|---|
| Application/Features/OfficialExams/DTOs/OfficialExamDtos.cs và Queries/GetMyWorkstationTicket/GetMyWorkstationTicketQueryHandler.cs | Trả questionTypeCode từ loại câu tại vị trí đề và dùng loại của câu làm dự phòng. Desktop dùng mã để chọn giao diện. Vé AUDIO_QA giữ ID và URL clip nhưng loại chữ và hình. Vé Cloze và Audio QA loại cấu hình soạn đề vì có thể chứa đáp án. Writing tiếp tục nhận cấu hình giới hạn từ. |
| Application/Features/OfficialExams/Commands/ExamPaperRules.cs và Common/ExamSetStructureValidator.cs | Khi soạn và duyệt đề, AUDIO_QA phải có một clip riêng cho mỗi câu con. Các bài Listening dùng giới hạn lượt vẫn cần audio chung. |
| Application/Features/OfficialExams/Commands/ConsumeSlotAudioPlay và CreateQuestionAudioUploadAuthorization | Khi vị trí PEN đã có mốc bắt đầu, chặn cấp quyền tải lên audio trong thời gian chuẩn bị. Với Listening, chặn xác nhận lượt nghe sớm để bảo toàn lượt. |
| Application/Features/OfficialExams/Commands/GenerateOfficialExamFollowUp | Tái sử dụng luồng câu phụ hiện có. Mỗi lượt AI Roleplay nhận hướng dẫn giữ vai và tránh lặp câu. |
| API/Workers/OfficialExamGradingWorker.cs | Với Part 4A, kèm bài Writing đã nộp thuộc đúng vé và đúng vị trí liên kết. Nếu không có bài viết đã nộp, worker vẫn dùng đề và tiêu chí Speaking. |
| Infrastructure/Persistence/DevelopmentDataSeeder.cs và ops/sql/stage_pen_integrated_v1.sql | Bổ sung danh mục. Script tạo khung mới ở trạng thái chưa kích hoạt để soạn bộ đề và chuẩn bị media mà vẫn giữ dữ liệu đã gắn với khung đang dùng. |

### 5.1 Trạng thái nghiệm thu

Script đã chạy hai lần trong một giao dịch PostgreSQL local rồi hoàn tác. Kết quả có 6 khung, 24 phần và 48 vị trí, tổng 60 điểm cho 6 khung.

Backend hiện xác nhận lượt theo vị trí đề. Khung mẫu Part 4C cấp tổng cộng hai lượt cho hai clip. Luồng Roleplay hiện tạo câu phụ văn bản. Chấm Cloze hiện dùng bản ghi qua pipeline phiên âm và rubric, còn chấm từng từ trực tiếp từ audio cần triển khai và xác nhận thêm. Vẫn cần bộ đề được duyệt kèm clip để chạy EXE từ vào thi đến chấm bài.

Kiểm tra Backend bằng dotnet test với bộ lọc Mf04V4KioskClockAudioAndWritingTests, Mf04V4BlueprintAndAuthoringTests và OfficialExamGrading. Kết quả 58/58. PostgreSQL xác nhận cả 6 khung đạt 4 phần, 8 vị trí, 7 loại, 10 điểm, năm câu Listening có Notepad và có liên kết Writing cho Part 4A.

### 5.2 Học liệu tạm để xem giao diện sinh viên

Bản xem trước local dùng màn ExamScreen với 8 vị trí từ PEN401 Integrated Oral Final - Sample Test.docx. Chỉ đưa phần đề sinh viên vào dữ liệu xem trước. Part 1 giữ nguyên số thứ tự và các chữ cái gợi ý trong đề mẫu.

- Part 2.2 dùng bản ghi PEN401 Sample Test - Part 2.2 Recording.mp3 trong docs/Data ENT Test.
- Part 4C dùng hai WAV tạo bằng giọng đọc Windows từ hai câu hỏi mẫu. Khi dựng ca thi, thay bằng học liệu đã duyệt và gắn từng clip vào đúng câu con.
- Part 4B dùng một câu phụ mẫu. Bộ đề này không cần ảnh.
- Mở http://127.0.0.1:5189/node_modules/.pen-preview/v2.html khi máy chủ local còn hoạt động. Tệp xem trước nằm trong node_modules/.pen-preview và có thể mất khi cài lại thư viện.
- Ghi âm, lưu nháp, câu phụ và nộp bài được mô phỏng. Chrome đã mở đủ 8 vị trí, kiểm tra Notepad, ẩn câu chữ Part 4C và ba tệp audio.

## 6. Dữ liệu câu con và thẻ vai · 16/12/2026

### 6.1 Đã triển khai ở Desktop và API local

Phân biệt vị trí trong khung, bài cụ thể của người ra đề và câu con sinh viên trả lời. Một vị trí dùng một học liệu chung có thể gồm nhiều nhóm câu con. Số nhóm, tên và số câu thuộc về đề. Desktop không suy ra nhóm từ điểm, mã môn hay số thứ tự của bài.

| Dữ liệu | Nơi lưu hiện có | Quy ước |
|---|---|---|
| Đoạn đọc, thông báo công khai hoặc tình huống | `exam_questions.content` | Mỗi bài lưu một lần. Đoạn văn là mặc định. Nếu là hội thoại **được phép đọc** ở 2.1, đặt `presentation.textFormat` bằng `dialogue` và ghi từng dòng dạng `Linh: Hello`. |
| Hội thoại để nghe ở 2.2 | `exam_questions.audio_object_key` | Trỏ tới một bản ghi dùng chung. Thông báo nằm trong content. Lời thoại Linh và Daniel của mẫu PEN401 chỉ phát bằng âm thanh. Không chép kịch bản vào trường công khai. Nếu cần lưu kịch bản để chấm, dùng vùng học liệu nội bộ có phân quyền và không đưa vào vé. |
| Câu hỏi và trọng số | `exam_question_items` | Một dòng cho mỗi câu, có ID riêng, `prompt_text`, `order_index` duy nhất trong bài và `internal_weight` dương. Câu trả lời gắn theo ID. Part 4C dùng `prompt_tts_audio_key` từng dòng. |
| Nhóm câu, hình thức đoạn đọc, vai và gợi ý công khai | `exam_questions.authoring_config_json` (JSONB) | Dùng khóa `presentation` phiên bản 1, giữ các khóa khác. API trả chuỗi JSON qua `authoringConfigJson`. Giới hạn hiện tại của cấu hình là 8 KB. |

**Part 2.2** dùng một vị trí, một lượt đếm giờ và một bộ đếm phát chung. Mẫu sau áp dụng cho năm câu được sắp xếp theo `order_index` từ 1 đến 5.

~~~json
{
  "presentation": {
    "version": 1,
    "groups": [
      { "label": "Listening", "count": 3 },
      { "label": "Reading and Listening", "count": 2 }
    ]
  }
}
~~~

Ba câu đầu có trọng số 1 mỗi câu, hai câu cuối có trọng số 2 mỗi câu. Với bộ chấm theo tỷ lệ, một câu nhóm đầu chiếm 1/7 và một câu nhóm sau chiếm 2/7 điểm của bài. Giá trị điểm tổng vẫn do khung quy định. Không dùng số câu lặp trong tài liệu gốc làm ID. Việc nhóm theo các đoạn liên tiếp giúp bản sao đề có ID mới giữ đúng nhóm. Khi đổi thứ tự qua ranh giới nhóm, màn soạn đề phải kiểm tra lại thứ tự và trọng số.

**Part 4B** lưu tình huống máy tính hỏng trong content. Thẻ đóng vai của mẫu có dữ liệu dưới đây.

~~~json
{
  "presentation": {
    "version": 1,
    "studentRole": "Customer",
    "examinerRole": "Shop assistant",
    "cues": [
      "Tell your needs",
      "Ask necessary information (cost, pick-up time…)",
      "Thank the assistant"
    ]
  }
}
~~~

- Desktop đọc cấu hình tại `src/utils/question-presentation.ts`. `PenPrompt.tsx`, `ItemSelector.tsx` và `RoleplayCard.tsx` hiển thị học liệu và câu hỏi. Đề cũ thiếu nhóm hoặc tổng số câu sai vẫn hiện đủ câu, không gán nhãn tùy đoán. Thiếu hoàn toàn câu con ở 2.1 hoặc 2.2 thì báo lỗi và khóa mic. Đề cũ thiếu hai vai vẫn hiển thị tình huống.
- Backend trong `backend/src/Application/Features/OfficialExams` dùng `Common/KioskQuestionPresentation.cs` tại `Queries/GetMyWorkstationTicket` để giới hạn các trường hiển thị của các loại trên. `Commands/GenerateOfficialExamFollowUp` dùng cùng hai vai và gợi ý khi tạo câu phụ. Người ra đề chỉ nhập thông tin công khai vào các trường này, không đưa đáp án, hướng dẫn chấm hay kịch bản nghe vào đó.
- Cách lưu theo từng đề dùng các trường có sẵn. Tính năng đặt quy tắc chung cho khung cần migration ở mục 6.2. Các đề cũ không tự có nhóm hoặc vai. Dữ liệu PEN401 trong ca kiểm thử riêng đã có các trường này.

### 6.2 Cấu hình Trưởng bộ môn và Web đã triển khai trong mã nguồn local

1. **Trưởng bộ môn** vào chi tiết môn, chọn tab cấu trúc đề (`DepartmentCourseDetailPage.tsx`, `OfficialBlueprintEditorPanel.tsx`). Giữ khung mẫu 4 phần, 8 vị trí, 7 loại. Vị trí 2.1 có ba câu. Vị trí 2.2 có năm câu thuộc hai nhóm cùng dùng thông báo và audio. Mỗi đề có thể dùng thông báo khác nhau.
2. **Quy tắc chung** nằm ở hai cột JSONB cho phép null của `exam_structure_slots`, gồm `item_groups_json` và `roleplay_rules_json`. Cần áp dụng migration `20261216020608_AddSlotPresentationRules` trước khi dùng API mới. Mỗi nhóm có mã ổn định, nhãn, số câu và trọng số mặc định. Thứ tự mảng quyết định thứ tự nhóm. Không có nhóm thì dùng min/max hiện hành. Nhóm có số lượng cố định phải có tổng bằng min và max. Khung 4B có thể yêu cầu đủ hai vai và số gợi ý trong khoảng cấu hình. Vai, tình huống và từng gợi ý do giảng viên viết cho từng đề.
3. **Giảng viên soạn đề** tại `PaperQuestionFields.tsx` và `QuestionSubItemsEditor.tsx`. Đã có trường chọn đoạn văn/hội thoại, danh sách câu theo nhóm, thẻ hai vai và danh sách gợi ý. Khi sửa cần hợp nhất JSON để giữ cấu hình ngoài Writing. Part 4C gắn một clip riêng trong từng câu con. Không yêu cầu giảng viên nhập JSON thủ công.
4. **Backend khi soạn và duyệt** xác thực mã nhóm duy nhất, nhãn có nội dung, số câu và trọng số dương, tổng khớp cấu trúc, đủ media và các trường bắt buộc. Web gửi nhãn và số câu qua presentation, trọng số qua internalWeight khi tạo câu. API đối chiếu lại khi gán câu vào đề và kiểm tra đề. Câu ngân hàng không khớp bị lọc khi truy vấn theo vị trí. Lưu câu và gán vào đề là hai yêu cầu riêng. Gắn đề vào đúng phiên bản khung. Sửa quy tắc bằng phiên bản mới để bảo toàn đề đã phát. Với đề cũ, chỉ cập nhật khi người soạn xác nhận.
5. **Nghiệm thu còn lại** gồm sao chép đề, kiểm tra mã câu mới sau sao chép, nhóm tùy biến, khung cũ, đề thiếu clip, thiếu vai, cố gửi nhóm sai, phân bổ qua Web và chấm với dịch vụ AI thật.

### 6.3 Cách kiểm tra phiên bản mới

- Trưởng bộ môn mở khung đề thi thật của môn và sửa vị trí LISTENING_SPEAKING. Thêm nhóm LISTEN với nhãn Listening, 3 câu, trọng số 1 và nhóm BOTH với nhãn Reading and Listening, 2 câu, trọng số 2. Số câu tối thiểu và tối đa cùng chuyển thành 5. Mở lại phiên bản để kiểm tra. Không áp số lượng này cho mọi môn.
- Tại AI_ROLEPLAY bật yêu cầu hai vai, chọn số gợi ý tối thiểu và tối đa từ 0 đến 10. Khi tắt yêu cầu, các khung cũ vẫn dùng được.
- Giảng viên mở phân công gắn đúng phiên bản khung, soạn câu trong đề thi thật. Bài nghe có năm câu theo nhóm, trọng số chỉ đọc. Bài đóng vai có hai vai và gợi ý theo dòng. Khi chọn hội thoại ở bài đọc, nhập mỗi lượt theo dạng tên người nói, dấu hai chấm và lời thoại.
- Backend xử lý khung trong OfficialBlueprintsFeature, so khớp bằng SlotPresentationRules tại ExamPaperRules và GetAvailableExamSetQuestions. Desktop tiếp tục dùng presentation v1. Không gửi mã quy tắc nội bộ hay nội dung đáp án trong trường hiển thị.

### 6.4 Kiểm thử local ngày 16/12/2026

- Trên Chrome, Trưởng bộ môn tạo phiên bản 26 từ khung mẫu 25 của môn ENT001, dùng nội dung PEN401. Giảng viên soạn đủ 8 bài, mở lại bản nháp và gửi duyệt. Trưởng bộ môn duyệt và bàn giao. Màn duyệt hiển thị nhóm, trọng số, vai, gợi ý và bản nghe của từng câu.
- API local dùng database riêng `oralexam_pen_web_1216`. Ca, vé và điểm danh được chuẩn bị bằng dữ liệu thử, liên kết cùng đề Web đã bàn giao. Electron chạy ở chế độ phát triển, dùng micro mô phỏng, một MP3 mẫu và hai clip thử. Không sử dụng bộ này để đánh giá chất lượng chấm.
- Lượt đầy đủ đã nộp 14 bản ghi có mã băm và thời điểm xác minh cùng bài viết 158 từ. Lượt này phát hiện nút cuối nộp ngay. Sau khi sửa, lượt riêng bỏ qua các bài trước, hủy hộp xác nhận, trả lời hai câu 4C rồi xác nhận nộp và đóng ứng dụng.
- Môi trường thiếu cấu hình Whisper và Gemini. Câu phụ trả về `SKIPPED_SYSTEM_ERROR` và chấm tự động thất bại. Không dùng trạng thái nộp thành công làm bằng chứng chấm thành công.
