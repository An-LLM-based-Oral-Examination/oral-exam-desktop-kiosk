# Dear Quang Thanh

> Đây là mốc ngày 16/12. Xem [các kiểm thử tiếp theo](NoteToDiscuss.md) và tài liệu ‘docs/Task QuangThanh.md’ trong repo Web/API để theo dõi phần phát âm hiện tại.

**Phạm vi bàn giao · 16/12/2026**

Thanh phụ trách làm rõ **cấu trúc đề** và **cách sinh viên làm bài trên Desktop**. Mục tiêu là đối chiếu đề mẫu với khung do Trưởng bộ môn tạo, nội dung Giảng viên soạn và những gì sinh viên thực sự thấy, nghe và thao tác.

**Mình vẫn phụ trách chống mất bài và vận hành.** Nếu gặp lỗi lưu, đồng bộ, phục hồi sau sự cố, điểm danh, chống gian lận hoặc triển khai, Thanh ghi lại bước tái hiện và chuyển cho mình. Các mục này không nằm trong phần nghiệm thu của Thanh.

## 1. Bắt đầu từ đề mẫu

1. Đọc [hợp đồng PEN, mục 6.2–6.4](PEN_DESKTOP_BACKEND_CONTRACT.md) và đối chiếu với học liệu mẫu PEN401 được chia sẻ riêng.
2. Với mỗi phần, phân biệt quy tắc cố định của dạng câu, thông số Trưởng bộ môn cấu hình và nội dung Giảng viên nhập. Số câu, trọng số và thời gian của đề mẫu không mặc nhiên áp dụng cho mọi môn.
3. Đối chiếu từ màn soạn và duyệt đến màn làm bài. Nếu có khác biệt, ghi rõ dữ liệu bị thiếu từ khung, từ đề đã soạn, từ API hay chỉ sai cách hiển thị.

**Mốc tham chiếu.** Lượt thử local dùng mẫu PEN401 trên môn ENT001, khung v26 gồm 4 phần, 8 bài và 7 dạng. Lượt làm đủ ghi nhận 14 câu nói và một bài viết. Mic được mô phỏng, hai clip 4C được tạo để thử giao diện. Chưa xác minh câu phụ do AI thật sinh ra. Sau sửa nút nộp cuối, đã thử riêng thao tác hủy và xác nhận nộp với hai câu 4C.

### Ba điểm chưa nghiệm thu về AI và Part 4B

**Đã nộp đủ bài, nhưng chưa có kết quả chấm AI cho cả 15 câu trả lời chính.** Lượt thử local ngày 16/12/2026 dùng vé `đã ẩn mã` trong `oralexam_pen_web_1216`. Vé đã ở trạng thái `SUBMITTED`. Cả 15 dòng trong `exam_question_submissions` có `grading_status = failed`. Đây là lỗi xử lý kỹ thuật, không phải điểm 0 của sinh viên.

| Hạng mục | Đã xác minh | Còn thiếu và ảnh hưởng |
| --- | --- | --- |
| Sinh câu hỏi phụ | Desktop đã gọi `next-followup`. API trả HTTP 200 nhưng Backend lưu `SKIPPED_SYSTEM_ERROR` cho câu 4B. Không có câu trả lời phụ trong lượt này. | Không có câu phụ để sinh viên trả lời. Cần chạy lại khi có dịch vụ AI để xác minh quá trình tạo, hiển thị và trả lời câu phụ. |
| Nhận dạng giọng nói và chấm bài | Backend xác minh đủ 14 tệp ghi âm. Cả 14 tác vụ nhận dạng đều lỗi vì thiếu thông tin xác thực Cloudflare Whisper và khóa Gemini dự phòng. Bài Writing 158 từ đã lưu nhưng tác vụ chấm thiếu khóa Gemini cho mô hình chính. | Chưa đánh giá được chất lượng bản chuyển lời nói thành chữ, điểm Speaking hay điểm Writing. Nhật ký `grading_jobs.last_error` xác nhận các lỗi cấu hình này. |
| Part 4B · `AI_ROLEPLAY` | Bài “Tình huống tại tiệm sửa máy” hiển thị đúng vai sinh viên `Customer`, vai AI `Shop assistant`, tình huống và ba gợi ý. Bản ghi câu chính đã được xác minh. | Mới kiểm tra được lượt nói đầu. Chưa xác minh AI giữ đúng vai, hỏi tiếp sát nội dung sinh viên nói và dừng theo giới hạn của khung. Đây là nơi sinh viên gặp lỗi sinh câu phụ ở dòng đầu. |

**Cách đọc kết quả.** HTTP 200 chỉ cho biết yêu cầu đã được xử lý. Với vé này, hệ thống gặp sự cố khi tạo câu phụ. Không kết luận AI đã chủ động quyết định không cần hỏi thêm (`NOT_REQUIRED`). Nhật ký chấm xác định thiếu cấu hình, còn nguyên nhân trực tiếp ở bước sinh câu phụ cần đối chiếu riêng trong `GenerateOfficialExamFollowUpCommandHandler.cs`.

**Khi kiểm tra lại**

1. Mình phụ trách chuẩn bị môi trường AI, vé thử mới và đối chiếu lỗi nhận dạng, sinh câu phụ, chấm bài. Không dùng lại vé đã nộp hoặc đưa khóa dịch vụ vào tài liệu.
2. Thanh đối chiếu phần làm bài bằng giọng nói thật. Khi có câu phụ, kiểm tra vai, nội dung, thứ tự, số lượt theo khung và khả năng ghi âm trả lời. Khi không có câu phụ, kiểm tra Desktop phân biệt được lỗi hệ thống với trường hợp không cần hỏi thêm, giữ câu chính đã lưu và cho phép tiếp tục.
3. Ghi lại riêng kết quả của câu chính, câu phụ và điểm chấm. Nếu chưa tạo được câu phụ thật, giữ trạng thái **chưa nghiệm thu** cho phần tương tác 4B. Hội thoại giọng nói trực tiếp nhiều lượt là tính năng riêng chưa triển khai.

## 2. Web và Backend liên quan đến cấu trúc đề

Dùng phần này để truy vết dữ liệu. Thanh chỉ cần làm rõ các trường và hành vi liên quan đến đề và màn làm bài.

Đường dẫn tính từ `oral-exam-system/frontend/src`. Các component soạn và duyệt đề nằm ở `components/official-exams/`.

| Vai trò và màn hình | Đã làm | Còn thiếu hoặc cần kiểm thử |
| --- | --- | --- |
| Trưởng bộ môn → Chi tiết môn → Cấu trúc đề | `OfficialBlueprintEditorPanel.tsx`, `SlotRulesEditor.tsx` cấu hình nhóm, thứ tự, số câu, trọng số và yêu cầu vai, số gợi ý | Thử nhóm khác mẫu 3+2, mở khung cũ chưa có quy tắc, sửa phiên bản mới và xác nhận đề đã phát không đổi |
| Giảng viên → Soạn đề | `ExamPaperAuthoringDialog.tsx`, `PaperQuestionFields.tsx`, `PaperPresentationFields.tsx` hỗ trợ đoạn văn, hội thoại, hai vai và gợi ý. `QuestionSubItemsEditor.tsx` và `QuestionAudioStimulusField.tsx` gắn clip theo câu, hiển thị đúng nhãn bắt buộc | Kiểm thử sửa và sao chép đề. Mã câu con phải mới, đúng clip và đúng thứ tự. Thử thiếu vai, thiếu clip, sai trọng số. Kiểm tra cả luồng sửa từ ngân hàng đề |
| Trưởng bộ môn → Duyệt đề | `ExamPaperReviewDrawer.tsx`, `PaperPresentationReview.tsx` hiển thị nhóm, trọng số, vai, gợi ý và phát thử từng clip | Kiểm thử trả về sửa, gửi lại, duyệt lại. So sánh nội dung sau sửa trên màn duyệt và trên Desktop |

Khi sửa dữ liệu Web, kiểm tra `lib/paperPresentation.ts`, `lib/examPaperAuthoring.ts`, `services/officialBlueprint.service.ts` và `types/mf04V3.types.ts`. Giữ thuộc tính mở rộng khi lưu lại. Backend quyết định trường nào được phép chuyển sang Desktop.

Trong `oral-exam-system/backend/src/Application/Features/OfficialExams/`, lần theo ba bước sau.

| Bước | Nơi đối chiếu | Nội dung |
| --- | --- | --- |
| Khung | `OfficialBlueprints/OfficialBlueprintsFeature.cs`, `Common/SlotPresentationRules.cs` | `exam_structure_slots.item_groups_json` lưu nhóm, thứ tự, số câu và trọng số. `roleplay_rules_json` quy định yêu cầu về vai và số gợi ý. |
| Đề cụ thể | `Commands/ExamPaperRules.cs` | Đối chiếu câu con, clip và `authoringConfigJson.presentation` phiên bản 1 với quy tắc của khung. |
| Vé sinh viên | `Queries/GetMyWorkstationTicket`, `Common/KioskQuestionPresentation.cs` | Kiểm tra đúng nội dung công khai, thứ tự, vai, gợi ý và học liệu. Không hiển thị đáp án, rubric nội bộ hoặc kịch bản nghe. |

## 3. Desktop theo từng dạng câu

| Dạng câu | Đã có trên Desktop | Thanh cần đối chiếu hoặc làm rõ |
| --- | --- | --- |
| 1 · `READ_ALOUD_CLOZE` | Đọc cả đoạn có từ khuyết bằng mic, không gõ đáp án | Kiểm tra số thứ tự, chữ gợi ý và vị trí từ khuyết. Làm rõ tiêu chí khi sinh viên đọc lướt qua từ khuyết và căn cứ giới hạn lượt ghi. |
| 2.1 · `READING_MULTI_ORAL` | Hiện bài đọc và ba câu nói trong mẫu | Thử cả đoạn văn và hội thoại dài. Kiểm tra phân biệt người nói, giữ bài đọc khi chuyển câu và chiều rộng khi kéo vách chia. |
| 2.2 · `LISTENING_SPEAKING` | Thông báo, audio, ghi chú cá nhân và hai nhóm câu | Đối chiếu 3 câu Listening và 2 câu Reading and Listening, trọng số mẫu 1–1–1–2–2. Chỉ phần này có ghi chú. Phát tiếp sau tạm dừng không mất thêm lượt, không được tua. |
| 3 · `ENGLISH_WRITING` | Đề viết, vùng nhập, bộ đếm từ, nút lưu nháp và hoàn thành bài viết | Phân biệt số từ gợi ý với giới hạn bắt buộc. Kiểm tra bố cục kéo giãn, thông báo trên màn hình và thao tác sang phần sau. |
| 4A · `ORAL_REPRODUCTION` | Ẩn bài viết và giữ nguyên đề nói | Đã chốt với giảng viên. Dù Part 3 bỏ trống, Part 4A vẫn mở, giữ nguyên đề và được chấm độc lập theo đủ rubric Speaking. |
| 4B · `AI_ROLEPLAY` | Vai sinh viên, vai giám khảo AI, tình huống và gợi ý | Kiểm tra hai vai không bị đảo, gợi ý đúng thứ tự và phân biệt câu chính với câu phụ. Chưa có hội thoại giọng nói trực tiếp nhiều lượt. |
| 4C · `AUDIO_QA` | Hai câu nghe riêng, ẩn chữ đề, trả lời bằng mic | Kiểm tra mỗi câu phát đúng clip. Hiện lượt nghe tính chung theo bài. Cần xác nhận đề có yêu cầu giới hạn riêng từng clip hay không. |

Trong `oral-exam-desktop-kiosk/src/`, bắt đầu từ `screens/ExamScreen.tsx` và `utils/question-presentation.ts`. Đối chiếu `components/PenPrompt.tsx`, `ItemSelector.tsx`, `RoleplayCard.tsx`, `VoiceAnswerPanel.tsx` và `WritingAnswerPanel.tsx` tùy dạng câu.

## 4. Kết quả cần Thanh bàn giao

- [ ] Bảng đối chiếu đủ 7 dạng, ghi rõ trường nào thuộc khung, trường nào thuộc đề và sinh viên được thấy hoặc thao tác gì.
- [ ] Kiểm tra chuyển câu, bỏ bài, hoàn thành phần và nộp cuối bài. Nút **Kiểm tra lại** phải giữ sinh viên ở màn làm bài.
- [ ] Ghi riêng những điểm cần giảng viên xác nhận. Với mỗi điểm lệch, kèm phần, bài, câu, kết quả mong đợi, kết quả thực tế và ảnh minh họa nếu có.
- [ ] Nếu cần đổi dữ liệu, nêu trường thiếu, ví dụ cụ thể và ảnh hưởng tới đề cũ trước khi đề xuất sửa Web, Backend hoặc Desktop.
