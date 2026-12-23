# EduFlow — Final Audit: UI thực tế và PDF Author / URL / Copyright Detection

**Ngày:** 2026-12-13  
**Phạm vi:** audit read-only mã nguồn, migrations và evidence trình duyệt đã lưu. Không sửa product code/schema/config; không kết nối database, không gọi AI provider, không chạy test mới.

## 1. Kết luận điều hành

- **PDF upload:** có. File PDF được nhận như một tệp học liệu và lưu binary trong database. Đây không phải PDF parsing.
- **Author / URL / Copyright Detection trong PDF:** **NOT IMPLEMENTED**. Không thấy code đọc PDF metadata, trích embedded text, tìm keyword/URL/tác giả, OCR hoặc lưu bằng chứng trích xuất.
- **Metadata quyền:** đã có luồng để giáo viên khai báo nguồn, tác giả, URL, license/căn cứ, access scope, AI permission và trạng thái khai báo. UI nói rõ EduFlow chưa xác minh.
- **UI:** screenshot CDP cũ cho thấy một số màn hình nguồn chính thống, kết quả học sinh và provenance panel rõ ràng, không có tràn/che khuất rõ trong các ảnh đó. Không xác minh được phiên browser mới cho thư viện/upload và học sinh trong lượt này.
- **Stage 5F:** theo các báo cáo/evidence Stage 5F đã có, không thấy acceptance criterion nào còn thiếu trong phạm vi Stage 5F. Audit này không chạy lại suite và không mở lại kết luận đó. PDF detection là chức năng riêng, không phải bằng chứng Stage 5F.

## 2. Trạng thái từng tính năng

| Khả năng | Trạng thái | Bằng chứng / giới hạn |
|---|---|---|
| Rights metadata trong DB | **IMPLEMENTED** | Migration 050 có `source_type`, `author`, `source_url`, `license_type`, `copyright_status`, `access_scope`, `ai_processing_allowed`, `rights_notes`. |
| Upload file PDF trong thư viện | **IMPLEMENTED** | UI chấp nhận `.pdf`; backend lưu bytes vào `class_learning_resource_files.content` (`bytea`), giới hạn 50 MB. |
| Xác nhận nội dung upload thật là PDF | **PARTIAL** | `validateResourceFile` suy `mediaType` từ extension; không kiểm tra `%PDF-` cho library resource upload. Luồng assignment submission có kiểm tra header nhưng là endpoint khác. |
| Đọc PDF metadata (Author/Title/Producer/URLs) | **NOT IMPLEMENTED** | Không tìm thấy parser hoặc code gọi đọc PDF metadata. |
| Trích embedded text / tìm keyword và URL trong PDF | **NOT IMPLEMENTED** | Không thấy PDF text extraction, keyword scan hoặc URL extraction. |
| Ưu tiên trang bìa/trang bản quyền/mục lục/trang đầu-cuối | **NOT IMPLEMENTED** | Không có page-aware parsing trong code đã rà soát. |
| OCR chọn lọc trang scan | **NOT IMPLEMENTED** | Không tìm thấy OCR engine/package hay pipeline chọn trang OCR. |
| Lưu bằng chứng extraction (giá trị, trang, snippet, method, thời gian) | **NOT IMPLEMENTED** | Không có metadata/schema cho evidence vị trí trích xuất; các trường migration 050 chỉ là rights metadata. |
| Phân biệt teacher-declared với system-extracted | **PARTIAL** | Có riêng các trường giáo viên khai báo và status `teacher_declared`/`unknown`; chưa có record extraction hay trạng thái `system_extracted`. |
| Xác minh độc lập bằng nguồn có thể kiểm tra | **NOT IMPLEMENTED** | Không thấy quy trình đối chiếu độc lập. `teacher_declared` không phải xác minh; `traced` không phải xác minh bản quyền. |
| Metadata source/author/license trả cho giáo viên | **IMPLEMENTED** | Các API teacher list/detail trả metadata; UI detail hiển thị nguồn, tác giả, license/căn cứ và tình trạng khai báo. |
| Provenance/history hiển thị cho học sinh | **PARTIAL** | Không thấy `ProvenancePanel` ở student UI hoặc student provenance-history API. Tuy vậy student resource API trả một số rights fields; giao diện hiện không tìm thấy chỗ render chúng. |
| PDF bytes được gửi vào AI để detection | **Không có đường xử lý hiện tại** | Upload PDF không được parse. AI resource-context path dùng `content`/editor document, không đọc `class_learning_resource_files.content`; không gọi provider trong audit này. |

## 3. Bằng chứng code và API

### 3.1 Metadata quyền và upload

- [050_learning_resource_rights.sql](backend/db/migrations/050_learning_resource_rights.sql) thêm rights fields với default `source_type='unknown'`, `copyright_status='unknown'`, `ai_processing_allowed=false`; `access_scope` mặc định `class` (không phải public).
- [LessonRepository.tsx](frontend/src/pages/teacher/LessonRepository.tsx) có form quyền riêng: loại nguồn, tác giả/đơn vị, URL nguồn, license/căn cứ, trạng thái khai báo, access scope, AI processing và rights notes. Copy ghi rõ “EduFlow không xác minh bản quyền”; trạng thái teacher-declared hiển thị “chưa được EduFlow xác minh”.
- File input nhận `.pdf` cùng một số định dạng tài liệu khác. Upload đi qua `POST /classes/:classId/resources/upload`; update đi qua `PUT /classes/:classId/resources/:resourceId`. [schoolApi.ts](frontend/src/api/schoolApi.ts) gửi rights fields cùng request multipart.
- [school.service.js](backend/services/school.service.js) kiểm tra phần mở rộng/loại file, dung lượng tối đa 50 MB và lưu binary vào bảng file. Với PDF library upload, `mediaType` được chọn từ extension; không có kiểm tra magic header. Cùng file này, validator assignment submission có kiểm tra `%PDF-`, nhưng không thay thế validation của resource upload.
- Teacher list/detail APIs trả lại metadata quyền đã lưu. File read endpoint `GET /resources/:resourceId/files/:fileId` cần đăng nhập và gọi service kiểm tra access; trả nội dung với `Cache-Control: private, no-store` và `X-Content-Type-Options: nosniff`.
- Student list/detail API cũng serialize `sourceType`, `author`, `sourceUrl`, `licenseType`, `copyrightStatus`, `accessScope`, `aiProcessingAllowed`, `rightsNotes`. Search frontend không tìm thấy việc render các field này trong student pages, nhưng chúng hiện có trong payload API. Đây không phải provenance history; nên cân nhắc data minimization cho notes/AI flag nếu học sinh không cần chúng.

### 3.2 PDF processing và nơi lưu metadata

- Tìm kiếm code/backend/frontend và package manifests không thấy `pdfjs`, `pdf-parse`, `pdf-lib`, `pdftotext`, Tesseract/OCR hoặc parser tương đương cho resource PDF.
- Upload handler giữ nguyên bytes; không parse PDF để đọc metadata hoặc text. Metadata quyền được gửi từ form giáo viên, không được suy ra từ file.
- Không có bảng/cột lưu trang, snippet, extraction method, extraction time, extraction confidence hoặc URL evidence. Migration 052 lưu version snapshot của resource content/editor document và metadata/tham chiếu file; migration 050 lưu rights declaration. Không thể kết luận có PDF extraction chỉ từ các cột `author`, `source_url` hay `license_type`.
- AI resource context hiện được xây từ resource text/editor fields. PDF binary không được đọc trong helper đó; vì vậy hiện không có chi phí OCR/provider do upload PDF, nhưng nội dung trong PDF cũng không được tự trích để phục vụ AI.

## 4. Đối chiếu thiết kế PDF detection đã thống nhất

| Yêu cầu thiết kế | Trạng thái | Ghi nhận |
|---|---|---|
| Đọc PDF metadata trước | **NOT IMPLEMENTED** | Không có parser. |
| Trích embedded text, tránh OCR nếu không cần | **NOT IMPLEMENTED** | Không có extraction pipeline. |
| Ưu tiên bìa/trang xuất bản/trang bản quyền | **NOT IMPLEMENTED** | Không có xử lý theo trang. |
| Dùng trang đầu/cuối/mục lục và scan keyword trên text | **NOT IMPLEMENTED** | Không có tìm `bản quyền`, `tác giả`, `nhà xuất bản`, `license`, `copyright` trong PDF text. |
| Đánh dấu “chưa xác minh” khi thiếu căn cứ | **PARTIAL** | Rights form có `unknown` và UI nói rõ chưa xác minh; chưa có trạng thái kết quả extraction vì chưa có extraction. |
| OCR chọn lọc trang scan cần thiết | **NOT IMPLEMENTED** | Không có OCR. |
| Không gửi toàn bộ PDF lên Gemini/provider để tìm nguồn | **IMPLEMENTED cho luồng hiện tại** | Không có PDF parsing/provider path; PDF binary không đi vào AI resource context theo code đã rà soát. Đây là quan sát code, không phải provider test. |
| Lưu evidence cho từng extracted value | **NOT IMPLEMENTED** | Không có model/evidence record. |
| Tách extracted / teacher-declared / independently verified | **PARTIAL** | Teacher-declared được phân biệt; hai loại còn lại chưa được triển khai. |
| Xác minh độc lập | **NOT IMPLEMENTED** | Không có authority/source verification. Tìm thấy author/URL trong PDF trong tương lai cũng không đủ để kết luận copyright. |

## 5. UI thực tế và evidence

### 5.1 Browser runtime mới

**BLOCKED cho phiên xác minh mới.** Kiểm tra read-only xác nhận đúng container E2E đã duyệt (ID `855f5748…`, `postgres:16-alpine`, volume `eduflow-stage4e-e2e-data`, loopback port `5433`) và container cũ đã audit. Tuy nhiên process environment không có `DATABASE_URL`, `EDUFLOW_E2E_PASSWORD` hoặc `AUTH_JWT_SECRET`. Không đọc `.env`, không đoán secret, không kết nối DB, không khởi động ứng dụng/browser và không thay đổi dữ liệu. Cổng 3001/4173 đang đóng. Vì vậy không có screenshot mới từ lượt audit này.

### 5.2 Screenshot/evidence browser có sẵn

Đây là screenshot thật từ các lượt browser/CDP Stage 5D-5/5F trước, không phải screenshot mới trong audit:

- [Thư viện — nguồn học liệu chính thống](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5f-audit-official-sources.png): ba nguồn NXBGDVN, nút truy cập và cảnh báo URL SGK chính thức chưa được xác minh. Trong ảnh không thấy text tràn/che nút rõ ràng.
- [Học sinh — kết quả](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5f-audit-student-results.png): điểm bài tập 8.5/10 và biểu đồ; không thấy clipping rõ trong viewport ảnh.
- [Teacher — lesson provenance](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5d5-lesson-provenance.png), [exam provenance](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5d5-exam-provenance.png), [assignment provenance](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5d5-assignment-provenance.png): các lượt trước xác nhận panel, loading/error/retry và pagination.
- [Stage 5D-5 evidence](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5d5-evidence.json): browser CDP, UI/API comparison, editor regression và provider mock 0 calls trong lượt đó.

Không có screenshot của upload form/PDF detection vì chưa có tính năng detection và không chạy phiên browser mới. Các ảnh cũ không chứng minh layout trên mọi kích thước màn hình hoặc mọi browser.

### 5.3 Lỗi/điểm UX quan sát được

- **Có một lỗi UI nhìn thấy được:** screenshot kết quả học sinh hiển thị nguyên chuỗi ` &amp;` trong tiêu đề “Lịch sử bài làm &amp; điểm TBM”. JSX gọi hàm dịch với key đã escape; chuỗi trả về được render như text, thay vì dấu ` &`. Code liên quan: [MyResults.tsx](frontend/src/pages/student/MyResults.tsx) và [messages.ts](frontend/src/i18n/messages.ts). Không sửa trong lượt audit.
- Ngoài lỗi text trên, các screenshot đã có không cho thấy clipping/che nút nghiêm trọng; đây không phải xác nhận mới cho toàn bộ UI.
- **Điểm UX cần xem xét:** rights form khởi tạo `accessScope: 'class'` trong khi lời nhắc khuyên tài liệu chưa rõ quyền nên chọn “Cá nhân”. Đây không phải public access và AI vẫn mặc định off, nhưng người dùng phải tự đổi scope để tránh chia sẻ cả lớp.
- **Thiếu trạng thái PDF:** upload UI hiện không nói rõ “chưa trích xuất/chưa xác minh PDF”; do không có detection nên không có evidence source để hiển thị.
- **Student data minimization:** API student trả `rightsNotes` và quyền AI dù giao diện không thấy render các giá trị này. Không quan sát thấy student provenance history/panel.

## 6. Rủi ro thực tế và ưu tiên tiếp theo

1. **Ưu tiên cao — xác nhận file format:** kiểm tra `%PDF-` cho resource PDF upload (như assignment submission) và bổ sung test file extension/header mismatch. Điều này là validation upload, không phải copyright detection.
2. **Ưu tiên cao — thiết kế evidence schema trước parser:** lưu từng extracted candidate cùng method, file version/hash, metadata/page location, snippet có giới hạn, thời điểm, trạng thái `system_extracted`/`unverified`, và teacher override riêng. Không dùng `verified` nếu chưa có bước độc lập có thể kiểm tra.
3. **Ưu tiên cao — parser cục bộ có giới hạn:** đọc PDF metadata trước; giới hạn bytes/pages/time/memory; trích text chọn lọc và chỉ OCR các trang scan cần thiết. Không tự tải URL tìm thấy trong PDF, không gửi toàn bộ PDF lên Gemini.
4. **Tiếp theo — quy tắc phát hiện minh bạch:** ưu tiên trang bản quyền/đầu-cuối/mục lục, giữ page/snippet evidence; lưu URL như một candidate chứ không coi URL hoặc tên tác giả là bằng chứng quyền.
5. **Tiếp theo — UI:** hiển thị riêng “giáo viên khai báo”, “hệ thống trích xuất — chưa xác minh” và “đã đối chiếu bằng evidence”; hiển thị nguồn trích xuất và cho giáo viên sửa mà không ghi đè giá trị gốc.
6. **Tiếp theo — privacy/retention:** giảm payload student nếu không cần; xác định retention cho PDF, extracted text/snippets và evidence. PDF hiện có thể tới 50 MB và được lưu trong PostgreSQL binary, nên parser/OCR có thể tăng đáng kể CPU, RAM và storage.
7. **Sau khi có điều kiện an toàn:** chạy browser audit mới với process-only E2E credentials/DB target đã duyệt, screenshot upload form và resource detail; dùng PDF synthetic do nhóm tự tạo (text PDF, metadata, scan, malformed/oversize), không dùng sách có bản quyền hoặc dữ liệu cá nhân.

## 7. Trả lời ba câu hỏi

1. **Stage 5F còn thiếu acceptance criterion nào không?** Theo báo cáo và evidence Stage 5F đã có, không còn criterion Stage 5F nào được ghi nhận là thiếu; audit này không chạy lại acceptance suite. PDF detection không nằm trong Stage 5F evidence được nêu.
2. **UI hiện tại đã đủ tốt hay còn lỗi cần sửa?** Có lỗi nhìn thấy được trong screenshot kết quả học sinh: tiêu đề render literal ` &amp;`. Rights UI nêu rõ chưa xác minh; tuy nhiên lượt này không có browser verification mới cho upload form. Còn UX mismatch giữa default class scope và lời khuyên chọn cá nhân, cùng phần trạng thái/evidence PDF chưa có. UI chưa thể coi là hoàn thiện; sửa lỗi tiêu đề là một việc UI cụ thể cần làm riêng.
3. **PDF Author / URL / Copyright Detection đã có thật chưa?** **Chưa.** Hiện chỉ có metadata do giáo viên nhập. Bước tiếp theo là validation PDF, rồi parser cục bộ có giới hạn + evidence model + UI phân biệt extracted/declared/unverified; xác minh độc lập là bước riêng, không suy ra từ tên/URL tìm thấy trong PDF.

## Nguồn code chính

- [Migration 050](backend/db/migrations/050_learning_resource_rights.sql)
- [Resource upload/read/update routes](backend/routes/school.routes.js)
- [Resource file validation, persistence and API reads](backend/services/school.service.js)
- [Rights normalization and AI eligibility](backend/services/learningResourceRights.js)
- [Teacher library/upload/rights UI](frontend/src/pages/teacher/LessonRepository.tsx)
- [School API types and multipart upload](frontend/src/api/schoolApi.ts)
- [Student resource UI](frontend/src/pages/student/MyClasses.tsx)
- [Prior provenance summary](PROVENANCE-IMPLEMENTATION-REPORT.md)
