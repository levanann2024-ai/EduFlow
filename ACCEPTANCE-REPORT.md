# EDUFLOW — Báo cáo nghiệm thu hiện tại

**Kết luận:** nghiệm thu đã tiếp tục được xác nhận trên Chrome và API bằng fixture E2E cô lập. Luồng PDF SGK → trích xuất metadata → giáo viên hiệu chỉnh/xác minh → lưu/mở lại đã PASS. Giáo án, câu hỏi/bài tập, chatbot và slide đã có bằng chứng browser thực tế; phân quyền hai vai trò giáo viên/học sinh đã được kiểm tra cả UI và API. Mục export slide và một số export PDF thực tế vẫn cần bằng chứng tải file riêng, không được ghi PASS dựa trên unit test.

## Cập nhật nghiệm thu tiếp tục — 2026-12-19

### Fixture E2E đã tạo

- Database duyệt: `127.0.0.1:5433`, database `eduflow_test`, user `eduflow_e2e`.
- Không reset/xóa dữ liệu hoặc chạy migration mới; fixture được thêm theo cơ chế cộng dữ liệu cô lập.
- Tài khoản học sinh test mới: `E2E Acceptance Student`.
- Lớp test: `E2E-8048B726`, tên `E2E Acceptance Class 8048b726`, khối 10, năm học `2025-2026`.
- Môn: `Science`; giáo viên mock E2E có phân công lớp/môn.
- Tài liệu synthetic chia sẻ: `Synthetic shared study resource 3f72bd5e`.
- Thông tin đăng nhập test được lưu tạm trong phạm vi phiên test; báo cáo không ghi mật khẩu hoặc secret.

### Chrome và API bằng hai vai trò

- **Giáo viên** đăng nhập thành công tài khoản mock E2E.
- **Học sinh** đăng nhập thành công tài khoản mới tự tạo.
- Học sinh xem được dashboard, thẻ môn `Science`, lớp `E2E-8048B726`, tài liệu synthetic của lớp và nội dung tài liệu.
- Học sinh không thấy chữ/khu vực `Nguồn gốc`, `Lịch sử chỉnh sửa`, `revision` hoặc provenance trên trang nội dung học tập.
- API student truy cập tài liệu thuộc lớp: **200**.
- API student truy cập tài nguyên random không thuộc quyền: **404**.
- API student gọi provenance lesson: **403**.
- API student gọi provenance assessment: **403**.
- API student gọi teacher resource detail: **403**.
- UI học sinh không có nút/chức năng thao tác dữ liệu giáo viên.

### Provenance và revision đã xác nhận

- **Giáo án:** tạo bằng mock AI trên Chrome; lưu bản nháp; mở editor; provenance hiển thị `AI hỗ trợ tạo`, một lần lưu; giáo viên sửa nội dung; revision mới được tạo. Sau refresh, API draft/detail đọc lại nội dung giáo viên sửa và API revisions trả 2 revision: revision AI ban đầu/copy và revision `user_edited`, có parent relation.
- **Câu hỏi/bài tập:** tạo 5 câu bằng mock AI; lưu bài tập; sửa câu 1; lưu lại; mở lại bài tập đã lưu; Chrome hiển thị câu và lời giải đã sửa. Provenance câu hỏi hiển thị `AI hỗ trợ tạo` cho từng câu.
- **API assessment provenance:** artifact active; assessment revision 2 `user_edited`; 5 membership câu hỏi. Câu 1 có revision 2 `user_edited`, parent revision `ai_generated`; các câu còn lại có revision/lineage tương tự.
- **Chatbot:** gửi câu hỏi mock, nhận câu trả lời fixture, hội thoại chuyển sang trạng thái đã lưu, refresh → mở lịch sử → mở lại hội thoại và thấy cả câu hỏi/câu trả lời.
- **Slide:** tạo 1 slide mock, chỉnh tiêu đề/nội dung, preview trình chiếu hiển thị nội dung đã sửa. Giao diện không có thao tác lưu draft nội dung; chỉ có preview và xuất PowerPoint.
- **Export slide:** nút export được kích hoạt nhưng Playwright không thu được file download hoặc toast xác nhận trong lượt browser này. Chưa ghi PASS export slide.

### Đề kiểm tra, export PDF và file-version UI — cập nhật

- **Đề kiểm tra:** PASS trên Chrome. Giáo viên tạo đề thủ công bằng khung `Tạo khung đề kiểm tra`, không gọi AI. Hệ thống hỗ trợ thêm/xóa phần, chọn dạng câu hỏi, nhập số câu, nhập tên/môn/khối/thời lượng và 10 điểm. Chrome xác nhận đề 3 câu gồm 2 Trắc nghiệm nhiều phương án lựa chọn và 1 trả lời ngắn; câu trắc nghiệm có 4 phương án, đáp án đúng, lời giải/ghi chú và công thức LaTeX. Sau khi bật `Sẵn sàng sử dụng`, lưu vào cơ sở dữ liệu, refresh, mở lại và xem dữ liệu cùng 2 phần/10 điểm/45 phút.
- Không có mã đề tự động trong luồng kiểm tra đã mở; đây là **NOT APPLICABLE**, không phải lỗi. Đề không có provenance AI vì được tạo thủ công. Panel provenance hiển thị `Giáo viên chỉnh sửa` cho cả 3 câu và không gán nguồn AI.
- **Xuất PDF:** PASS sau retest implementation mới. Giao diện đề/bài tập AI, đề thủ công và giáo án dùng endpoint backend tạo PDF. Browser nhận file download; file browser verification có magic `%PDF-`, dung lượng 14.761 bytes và pdf-lib xác nhận 1 trang. API export trả `application/pdf`, không còn phụ thuộc hộp thoại `window.print()`. Test PDF riêng xác nhận PDF quiz và PDF lesson với pagination.
- Khu vực hỗ trợ export PDF: câu hỏi/bài tập AI, đề thủ công, giáo án. Slide hỗ trợ export PowerPoint, không phải PDF.

### File-version history UI — cập nhật

- **File-version history:** PASS UI và API. Thay tệp PDF trong thư viện bằng thao tác Chrome tạo bản ghi `file_replaced`; refresh và mở lại hiển thị `Phiên bản 1 — Hiện tại`, tên file, thời gian và nút `Tải phiên bản`. API `/classes/:classId/resources/:resourceId/versions` trả 1 version và tải tệp version trả PDF `%PDF-` dung lượng 14.761 bytes. Giao diện cho tải phiên bản cũ/hiện tại; chưa có thao tác khôi phục file cũ (không được yêu cầu trong bản nghiệm thu này).

## 1. Checklist

| Hạng mục | Trạng thái | Bằng chứng / giới hạn |
|---|---|---|
| Upload PDF SGK synthetic và tự điền metadata | **PASS** | Chrome hiển thị metadata đã trích xuất từ PDF 3 trang và bằng chứng theo trường. Không gửi PDF lên dịch vụ AI. |
| Giáo viên sửa/xác minh metadata, lưu và mở lại sau refresh | **PASS** | Đã sửa các trường synthetic, xác nhận tác giả/NXB, lưu vào lớp test, refresh và mở lại; giá trị cuối, trạng thái và evidence còn nguyên. |
| PDF preview | **PASS** | Mở lại tài liệu trong Chrome; preview báo PDF có 3 trang. |
| File-version history/khôi phục trong UI | **PASS — xem/tải phiên bản; khôi phục không có** | UI hiển thị phiên bản sau thay file; refresh giữ lịch sử; API trả version; tải tệp version mở được PDF. Giao diện chưa có khôi phục version cũ. |
| Provenance câu hỏi: tạo AI → sửa → lưu revision → refresh/mở lại | **PASS** | Chrome tạo 5 câu mock, sửa câu 1, lưu/mở lại bài tập; API trả revision cha AI và revision con user_edited. |
| Provenance đề thi/bài tập: tạo AI → sửa → lưu revision → refresh/mở lại | **PASS** | Chrome lưu/mở lại bài tập; provenance hiển thị AI cho từng câu; API 5 membership có lineage AI/teacher edit. |
| Provenance giáo án: tạo AI → sửa → lưu revision → refresh/mở lại | **PASS** | Chrome tạo mock, lưu draft, sửa editor, tạo revision 2; API đọc lại draft và history. |
| Provenance slide/bài giảng | **PASS — tạo/edit/preview; save/export chưa đầy đủ** | Chrome tạo slide mock, chỉnh và preview. Không xác nhận save draft; export chưa thu file. |
| Provenance chatbot | **PASS** | Chrome gửi câu hỏi, nhận fixture, lưu hội thoại, refresh và mở lại lịch sử/câu trả lời. |
| Giáo viên xem provenance | **PASS** | Chrome giáo viên xem lesson/assessment provenance; API generation/revision 200. |
| Học sinh không thấy provenance nhưng vẫn thấy nội dung học tập | **PASS** | Học sinh xem dashboard/lớp/tài liệu Science; giao diện không hiển thị provenance. |
| API từ chối provenance không thuộc quyền | **PASS** | Student nhận 403 cho lesson/assessment provenance và teacher resource detail; tài nguyên random 404. |
| Ngân hàng câu hỏi, mã đề/cấu trúc/đáp án | **PASS — đề thủ công 3 câu; mã đề không có trong luồng** | Chrome tạo khung đề 2 phần/3 câu, 2 MC/1 short-answer, đáp án, điểm, thời lượng, lưu, refresh/mở lại. Không có mã đề tự động trong UI. |
| Giáo án, bài giảng/slides, chatbot và ngữ cảnh lớp | **PASS — slide export riêng chưa xác nhận** | Chrome/API xác nhận giáo án, chatbot và slide generation/edit/preview. |
| Xuất PDF thực tế và mở file tải xuống | **PASS** | Backend tạo PDF thật, browser nhận file `%PDF-` 14.761 bytes, pdf-lib xác nhận trang. Áp dụng cho câu hỏi/bài tập, đề thủ công và giáo án. |
| Phân quyền tổng thể lớp/tài liệu giữa giáo viên và học sinh | **PASS cho fixture mới** | Student tài liệu lớp 200, random 404, provenance/teacher endpoint 403; teacher truy cập nội dung/provenance được cấp quyền. |

## 2. Kết quả Chrome và lỗi đã xử lý

**Đã thao tác:** thư viện học liệu trên Chrome với tài khoản giáo viên synthetic và PDF synthetic 3 trang.

1. PDF được phân tích; metadata và evidence trích xuất được hiển thị.
2. Giáo viên chỉnh sửa thông tin synthetic, xác nhận các trường cần xác nhận và lưu.
3. Sau refresh, mở lại tài liệu thấy metadata/evidence đã lưu và PDF preview còn truy cập được.
4. Phát hiện rồi sửa lỗi sau refresh: tab review có thể hiện lớp trong dropdown nhưng state `selectedClasses` rỗng, khiến nội dung review không tải. Khi mở tab review, UI nay chọn lớp đầu tiên nếu chưa có lựa chọn; đã xác nhận lại sau HMR.
5. Phát hiện dropdown môn metadata không có môn tùy chỉnh/tiếng Anh đang được phân công (ví dụ `Science`), làm request lưu không khớp môn lớp. UI nay bổ sung môn được phân công, có khử trùng lặp; Chrome lưu thành công với môn `Science`.
6. Evidence extraction trước đây chưa được trình bày đủ rõ. UI nay hiển thị nguồn/phương pháp/trang/giá trị trích xuất/giá trị cuối/trạng thái; khi không có nguồn thật, không tự dựng nhãn nguồn.

Chrome chỉ cung cấp accessibility tree trong lượt này, không có screenshot mới. Một số thao tác tiếp theo bị ngắt do phát hiện người dùng đang tương tác trực tiếp với Chrome; để tránh ghi đè thao tác đó, không tiếp tục điều khiển trình duyệt. Giáo án hiện chưa được generate.

## 3. Test và kiểm tra tự động

**Chạy trong lượt này:**

- Frontend provenance presentation: **9/9 PASS**.
- Lesson editor: **32/32 PASS**.
- Lesson PDF printing: **3/3 PASS**.
- Upload metadata, generation metadata, assessment draft settings và chat retry state: **17/17 PASS**.
- Backend school routes + PDF metadata extraction: **37/37 PASS**, gồm non-owner provenance access, quyền tài liệu, metadata evidence và PDF extraction/OCR có chọn lọc.
- Provider mock: **4/4 PASS**, bao gồm fixture trả đúng số câu theo prompt và không fallback ra mạng.
- Frontend provenance/generation/PDF: **14/14 PASS**.
- PDF export service: **3/3 PASS**, kiểm tra magic `%PDF-`, tải được PDF quiz/lesson và pagination.
- School route suite: **33/33 PASS**, gồm upload/version/file rights và PDF-related route tests.
- TypeScript typecheck: **PASS**.
- ESLint các file thư viện sửa: **PASS**.
- `git diff --check`: **PASS**.

Browserslist in cảnh báo `caniuse-lite` cũ trong lúc chạy test; không làm test thất bại. Kết quả export PDF câu hỏi **3/3 PASS**, cùng typecheck/lint/build, là kết quả từ checkpoint trước; không phải lượt tải/mở file mới trong Chrome.

## 4. File sửa liên quan trực tiếp

- [LessonRepository.tsx](frontend/src/pages/teacher/LessonRepository.tsx) — lựa chọn môn động, khôi phục lựa chọn lớp khi mở review và hiển thị evidence metadata.
- [learningResourceUpload.ts](frontend/src/pages/teacher/learningResourceUpload.ts) — tạo mô tả evidence, không hiển thị nguồn giả khi không có bằng chứng.
- [textbookOptions.ts](frontend/src/pages/teacher/textbookOptions.ts) — bổ sung môn lớp được phân công vào lựa chọn metadata.
- [learningResourceUpload.test.mjs](frontend/test/learningResourceUpload.test.mjs) — regression tests cho lựa chọn môn và evidence.
- [gemini-provider-mock.js](backend/test-support/gemini-provider-mock.js) — bổ sung fixture câu hỏi theo số lượng được prompt yêu cầu để mock E2E trả đủ câu.
- [gemini-provider-mock.test.js](backend/test-support/gemini-provider-mock.test.js) — regression test fixture số lượng câu và fail-closed network.
- [pdfExport.service.js](backend/services/pdfExport.service.js) — tạo PDF thực bằng canvas/PDF-lib và trả attachment.
- [pdfExport.service.test.js](backend/services/pdfExport.service.test.js) — regression test PDF, magic, trang và payload lỗi.

Worktree đã có nhiều thay đổi từ các lượt trước. Không hoàn nguyên hoặc ghi đè các thay đổi đó; `git diff --check` không phát hiện whitespace error.

## 5. Rủi ro và việc cần làm để kết luận hoàn tất

1. Không có mã đề tự động trong UI kiểm tra đã xác nhận; mã đề không được coi là thiếu khi thiết kế hiện không hỗ trợ.
2. Export slide chưa thu được file bằng chứng trong Playwright.
3. Giao diện file-version history hỗ trợ xem/tải phiên bản, chưa hỗ trợ khôi phục tệp cũ.
4. Giáo án lớp 6 vẫn còn giới hạn lựa chọn khối trong UI hiện tại; nghiệm thu đã dùng khối 10 và môn Science phù hợp fixture.

Không đọc `backend/.env`, không chạy migration/reset database, không gọi AI provider thật, không deploy và không commit. Không nên coi EduFlow đã hoàn tất nghiệm thu tổng thể cho đến khi các mục **BLOCKED**, **PARTIAL** và **NOT TESTED** ở trên được xử lý.
