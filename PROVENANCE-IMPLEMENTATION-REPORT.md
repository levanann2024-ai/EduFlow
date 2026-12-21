# EduFlow — Báo cáo tổng kết triển khai provenance

**Phạm vi:** năm giai đoạn version hóa học liệu, provenance core, backend và quyền, tích hợp AI, lưu/truy xuất revision và giao diện. Báo cáo đối chiếu mã nguồn và các checkpoint/evidence kiểm thử đã có; không phải kết quả kiểm thử mới.

## 1. Kết luận tổng quan

EduFlow hiện có nền tảng kỹ thuật để lưu lịch sử phiên bản, ghi nhận nguồn đầu vào và lineage của nội dung AI, kiểm tra quyền học liệu tại thời điểm sử dụng, lưu generation run/attempt/output, và hiển thị một phần provenance trong editor giáo viên. Các luồng câu hỏi, giáo án, học liệu/slides và chatbot đã được tích hợp vào backend ở các giai đoạn tương ứng.

Đây **không phải** hệ thống xác minh bản quyền. `traced` chỉ cho biết hệ thống có ghi dấu vết nguồn/quan hệ; khai báo của giáo viên, metadata trích xuất, hoặc việc backend cho phép xử lý theo policy không chứng minh quyền tác giả hay giấy phép hợp pháp.

Các giới hạn đáng kể: lịch sử phiên bản file học liệu chưa có giao diện/API riêng để giáo viên duyệt toàn bộ; UI provenance tập trung vào lesson drafts và assessments, chưa hiển thị lineage chatbot; manifest chi tiết chủ yếu ở backend trong khi panel chỉ trình bày thông tin tóm tắt; và các migration chat 057–058 chưa được xác nhận đã áp dụng trên database `public` được ghi nhận trong báo cáo trước. Cần áp dụng migration bằng quy trình triển khai phù hợp trước khi bật các luồng chat provenance ở môi trường đó.

## 2. Trạng thái năm giai đoạn

| Giai đoạn | Trạng thái | Phạm vi thực tế |
|---|---|---|
| 1. Version hóa tài liệu | **Đã triển khai; truy cập lịch sử còn hạn chế** | Migration 052 lưu các phiên bản resource và file; API hiện tại chủ yếu trả resource/file hiện hành, chưa thấy API/UI riêng liệt kê lịch sử file/resource. |
| 2. Provenance core | **Đã triển khai trong mã và migrations** | Migrations 053–058 bổ sung artifacts, items, revisions, relations, claims, runs, attempts, outputs, source resolutions, manifests, application context và chat lifecycle. |
| 3. Backend service và quyền | **Đã triển khai** | Service kiểm tra owner, role, access scope, resource version và quyền AI; ghi lineage/attempt/output; chặn tái sử dụng một số nguồn đã bị thu hồi hoặc cần rà soát. |
| 4. Tích hợp AI | **Đã tích hợp vào các luồng chính** | Câu hỏi và ảnh minh họa, lesson-plan, lesson-material/slides, chatbot. Thực tế kiểm thử khác nhau theo luồng; không phải mọi nhánh đều có cùng mức xác nhận browser. |
| 5. Revision/history và UI | **Backend/API đã có; UI một phần đã xác nhận** | API đọc provenance cho lesson drafts và assessments; `ProvenancePanel` trong editor lesson/exam. Chat provenance và lịch sử phiên bản resource không có panel tương ứng được xác nhận. |

## 3. Bằng chứng implementation

### 3.1 Version hóa và file gốc

- [Migration 052](backend/db/migrations/052_learning_resource_versions.sql) thêm `class_learning_resource_versions`, đánh số phiên bản file, `is_current`, `replaces_file_id`, nguồn gốc file và tombstone resource. Dữ liệu cũ được đưa vào lịch sử baseline để không mất khả năng đọc sau migration.
- Snapshot resource lưu các trường như nội dung text/editor document, metadata quyền và tham chiếu/metadata file. **Không lưu bản sao binary của file trong snapshot phiên bản**: binary được lưu trong `class_learning_resource_files.content` (`bytea`), và upload thay file tạo hàng file mới rồi đánh dấu file trước không còn current.
- API đọc file được khai báo theo resource/file ID tại [school.routes.js](backend/routes/school.routes.js); service kiểm tra quyền trước khi trả file. Danh sách resource thông thường lọc file `is_current`. Trong các route/service đã rà soát, không thấy endpoint riêng liệt kê toàn bộ lịch sử resource/file để giáo viên duyệt hoặc khôi phục.
- Rights metadata là trường dữ liệu riêng với nội dung file. Tên file, URL, mô tả hoặc hash không thay thế cho binary gốc.

### 3.2 Provenance schema và trạng thái

- [Migration 053](backend/db/migrations/053_content_provenance.sql) tạo provenance artifacts/items, `content_revisions`, membership của assessment, quan hệ revision, source claims, generation runs/attempts/outputs, source resolutions và ordered attempt inputs. Dữ liệu legacy được gắn `unknown_legacy`, không được suy diễn thành lineage đã biết.
- [Migration 054](backend/db/migrations/054_content_revision_immutability.sql) chặn cập nhật/xóa revision trực tiếp; [055](backend/db/migrations/055_generation_run_artifacts.sql) ràng buộc run với artifact/output; [056](backend/db/migrations/056_question_generation_output_payload.sql) lưu payload phục vụ replay với giới hạn kích thước và request hash; [057](backend/db/migrations/057_chat_application_context_provenance.sql) bổ sung application-context/attachment inputs và fingerprint provider input; [058](backend/db/migrations/058_chat_conversation_lifecycle.sql) liên kết conversation/run/message/output, quan hệ `generated_from` và lifecycle xóa hội thoại.
- Revision chứa `content_hash` và `content_snapshot` dạng JSON. [contentProvenance.service.js](backend/services/contentProvenance.service.js) giới hạn snapshot ở metadata và từ chối raw prompt/content; do đó snapshot không phải bản lưu để khôi phục nội dung lịch sử. Output AI có thể được lưu riêng trong `content_generation_outputs.output_payload` để replay; đó là nội dung output, không phải revision snapshot.
- Các nhãn không đồng nghĩa với nhau:

| Giá trị | Ý nghĩa trong implementation | Không có nghĩa là |
|---|---|---|
| `unknown_legacy` | Bản ghi cũ chưa có dấu vết đủ để xác định lineage. | Tài liệu vi phạm hoặc được phép dùng. |
| `unverified` | Provenance/nguồn chưa được xác minh độc lập hoặc chưa có trace đầy đủ. | Kết luận pháp lý về quyền. |
| `traced` | Có dấu vết nguồn/manifest/quan hệ revision được ghi lại. | Bản quyền đã được xác minh. |
| `review_required` | Cần rà soát lại do thay đổi quyền/access/lifecycle; các luồng reuse kiểm tra trạng thái này. | Kết luận tài liệu vi phạm. |
| `teacher_declared` | Giá trị `copyright_status` thể hiện thông tin quyền do giáo viên khai báo. | Một provenance status hoặc xác minh của EduFlow. |
| `system_extracted` | **Không được tìm thấy** như trạng thái/enum provenance trong implementation đã rà soát. | — |
| `verified` | **Không phải** trạng thái claim được chấp nhận; DB constraint giữ `verification_status='unverified'`. | Chứng nhận độc lập. |

Trạng thái resolution như `authorized` cũng chỉ phản ánh policy/access check ở ứng dụng tại thời điểm đó, không phải xác minh pháp lý.

Legacy chat history có một ngoại lệ hẹp để tiếp tục dùng lịch sử hội thoại với nhãn `unknown_legacy`; ngoại lệ này không biến message cũ thành nguồn học liệu đã xác minh hoặc cấp quyền cho resource bên ngoài.

### 3.3 Quyền học liệu và tích hợp AI

- [learningResourceRights.js](backend/services/learningResourceRights.js) chuẩn hóa source/license/access metadata. Các source type gồm `unknown`, `self_authored`, `open_license`, `licensed`, `third_party_basis`, `external_link`; `copyright_status` chỉ gồm `unknown` và `teacher_declared`. Không có căn cứ phù hợp thì `ai_processing_allowed` mặc định false. `external_link` không được đưa vào AI như nội dung tài liệu.
- Các service kiểm tra access hiện tại và snapshot phiên bản, đồng thời kiểm tra lại quyền ngay trước provider use và khi replay/reuse. Quyền xem resource được kiểm tra ở backend; UI ẩn nút không phải cơ chế bảo vệ.
- Rights thay đổi/xóa resource và các đường thu hồi quyền lớp/học sinh/giảng viên liên quan được nối với việc đánh dấu derivatives `review_required` trong [school.service.js](backend/services/school.service.js) và [admin-school.service.js](backend/services/admin-school.service.js). Luồng tái sử dụng lineage kiểm tra trạng thái nguồn hiện tại và từ chối nguồn không còn phù hợp.
- Tích hợp controller nằm trong [ai.controller.js](backend/controllers/ai.controller.js); attempt lifecycle của provider được hỗ trợ bởi [ai.service.js](backend/services/ai.service.js). Các lần gọi provider thực tế được ghi thành attempt riêng, manifest lưu thứ tự/ID nguồn, hash, byte length và metadata cần thiết. Prompt/context không được sao chép vào manifest. Payload output được lưu riêng để hỗ trợ replay; chat message vẫn là dữ liệu hội thoại thông thường.
- Các luồng AI có dấu vết gồm câu hỏi và ảnh minh họa, lesson-plan, lesson-material/slides và chatbot. Riêng ảnh minh họa câu hỏi có generation run/output riêng và liên kết với revision câu hỏi. Frontend giữ metadata generation cần thiết khi lưu draft/assessment; chat dùng idempotency identity cho retry, còn backend quản lý trực tiếp provenance/message persistence. Các cơ chế phía client này không thay thế backend authorization.

### 3.4 Read API, revision và giao diện

- [school.routes.js](backend/routes/school.routes.js) cung cấp API provenance cho teacher assessment và lesson drafts, gồm revision history cho draft. [school.service.js](backend/services/school.service.js) kiểm tra role/owner trước khi đọc.
- [ProvenancePanel.tsx](frontend/src/components/ProvenancePanel.tsx) được gắn vào [LessonEditor.tsx](frontend/src/components/LessonEditor.tsx) và [ExamEditor.tsx](frontend/src/pages/teacher/ExamEditor.tsx). Panel hiển thị revision, hash, quan hệ/nguồn, generation/attempt và các trạng thái loading/empty/error; history assessment membership được phân trang.
- Browser evidence Stage 5D-5 xác nhận lesson history 25 + 1 revisions, save tạo revision mới đúng parent, exam có 101 membership phân trang 100 + 1 và assignment có provenance. Panel không hiển thị raw prompt/context/provider payload. Màn hình hiển thị nguồn không được diễn giải là xác minh bản quyền.
- Chat đã có backend persistence/provenance theo migrations 057–058, nhưng chưa có UI provenance panel tương ứng trong giao diện chat đã rà soát. Resource version/file history cũng chưa được xác nhận có màn hình xem/khôi phục.

## 4. Bằng chứng kiểm thử đã có

Không có test nào được chạy lại trong lượt lập báo cáo. Các số liệu dưới đây được chép từ báo cáo/checkpoint trước; là kết quả tại thời điểm chạy, không phải đảm bảo toàn bộ môi trường hiện nay.

| Phạm vi | Kết quả được báo cáo | Ghi chú |
|---|---|---|
| Provenance service/migration/PostgreSQL nền tảng | Các checkpoint lần lượt ghi nhận 30/30 migration + 5/5 service + 15/15 PostgreSQL, sau đó 37/37 unit và 19/19 PostgreSQL; các thay đổi sau nâng suite integration. | Những mốc này thuộc các iteration khác nhau, không cộng dồn thành một suite duy nhất. |
| Stage 4A–4B | Báo cáo hoàn tất ghi nhận targeted unit 115/115, PostgreSQL integration 21/21, frontend typecheck/ESLint PASS. | Có mock provider; local DB dùng schema test theo báo cáo giai đoạn. |
| Stage 4C | Backend AI/provenance 57/57, PostgreSQL 21/21, frontend handoff 1/1; typecheck, lint, build và diff-check PASS. | Build có warning phụ thuộc/chunk được ghi nhận nhưng không chặn. |
| Stage 4D | Targeted backend tests 113/113, PostgreSQL integration 23/23, frontend tests 2/2; typecheck/lint PASS. | Không gọi provider thật; các retry/replay/redaction/revocation được kiểm thử qua mock/local PostgreSQL theo báo cáo. |
| API/routes giai đoạn 5 | Stage 5B route tests 34/34 và PostgreSQL 5/5 PASS; Stage 5F API acceptance cuối cùng 17/17 PASS. | Một lượt API E2E sớm có lỗi thiếu artifact ID và truy vấn test dùng cột không tồn tại; các báo cáo sau ghi nhận sửa harness và 17/17 PASS. |
| Full backend suite | Một lượt ghi nhận 287 PASS, **3 FAIL**, 25 SKIPPED. | Ba lỗi được báo là ở test tạo class (`createClassWithSubjects` không phải function), không thuộc provenance; không có bằng chứng trong báo cáo đã đối chiếu rằng full suite này được chạy lại sau đó. Không được coi full-suite là xanh. |
| Browser Stage 5D-5 | Lesson panel/loading/empty/history/edit-save; exam 101 membership phân trang; assignment provenance; error/retry và editor regression được ghi nhận PASS; mock provider/upstream calls 0. | Evidence: [stage5d5-evidence.json](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5d5-evidence.json). |
| Browser Stage 5F | Metadata revision 1→2, student submission persistence/teacher read/isolation và non-owner authorization được báo PASS; independent CDP probe PASS. | Đây là targeted browser/API checks, không phải kiểm thử mọi luồng của sản phẩm. |
| Stage 5F final audit | Student result hiển thị 8.5/10 và ba nguồn chính thống có URL/`target="_blank"`/`rel="noopener noreferrer"` được kiểm tra PASS; provider calls 0, cleanup PASS. | Evidence: [student results](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5f-audit-student-results.png), [official sources](C:/Users/Admin/.copilot/session-state/c0e39c30-8378-4091-9370-8dea70164a25/files/stage5f-audit-official-sources.png). |
| Browser E2E toàn bộ Stage 4E | **BLOCKED** ở một lượt trước vì browser/CDP không kết nối được; chỉ proxy login được xác nhận. | Browser checks ở Stage 5D/5F sau đó đã xác nhận các luồng cụ thể, nhưng không biến lượt Stage 4E đó thành browser E2E đầy đủ. |

## 5. Giới hạn và rủi ro còn lại

1. **Không xác minh bản quyền:** không có kiểm tra độc lập nguồn, giấy phép, hợp đồng, phạm vi tái phân phối hoặc quyền xử lý AI. Giáo viên khai báo là thông tin khai báo; `traced` là trace kỹ thuật.
2. **Lịch sử học liệu chưa hoàn chỉnh ở UI:** file binary cũ được giữ thành file-version row, nhưng resource listings chỉ trả file hiện hành và chưa thấy API/UI riêng liệt kê hoặc khôi phục lịch sử resource/file.
3. **Provenance UI chưa phủ mọi loại artifact:** draft lesson và assessment có panel; chatbot lineage chưa có panel người dùng; UI không trình bày toàn bộ ordered manifest/hash/byte length.
4. **Snapshot không khôi phục nội dung:** revision snapshot chứa metadata/hash; nội dung output AI được lưu ở bảng output riêng khi cần replay. Việc lưu output làm tăng nghĩa vụ kiểm soát retention, truy cập và xóa dữ liệu; migrations không đặt TTL chung cho mọi generation output.
5. **Migration readiness khác nhau theo database:** báo cáo trước ghi nhận database `public` tên `neondb` ở migration 056, trong khi database E2E cô lập `eduflow_test` đã có ledger đến 058. Hai database này không được gộp làm một trạng thái. Môi trường chưa có 057–058 cần chạy migration theo quy trình được duyệt trước khi sử dụng đầy đủ chat provenance.
6. **Bằng chứng E2E có phạm vi hữu hạn:** các browser tests thực hiện trên dữ liệu synthetic và mock provider; không xác nhận mọi role/endpoint/browser, nội dung publisher thật, hay hành vi của provider thật. Không có kiểm thử pháp lý hoặc đánh giá quyền bên ngoài.

## 6. Việc còn thiếu thực sự

- Xác nhận và áp dụng migrations 057–058 cho môi trường đích bằng quy trình triển khai an toàn; chưa có bằng chứng rằng database `public` được nhắc trong báo cáo cũ đã được cập nhật.
- Nếu yêu cầu sản phẩm là quản lý đầy đủ lịch sử file/resource, bổ sung API và UI riêng để liệt kê/đọc các phiên bản cũ; không suy ra tính năng này đã hoàn tất chỉ từ dữ liệu lịch sử trong DB.
- Nếu cần người dùng kiểm tra lineage chat, thiết kế và triển khai giao diện đọc provenance cho chat; hiện tại backend lineage không đồng nghĩa người dùng đã xem được lineage.
- Đánh giá chính sách retention, truy cập và xóa cho output payloads, chat, revision metadata và bản file cũ; bảo đảm khớp yêu cầu dữ liệu/quyền của tổ chức.
- Chạy lại full backend suite và xử lý/xác minh ba test failures lịch sử nếu cần tuyên bố regression suite tổng thể xanh. Không chạy lại trong lượt báo cáo này.

## 7. Danh mục mã nguồn chính

- Migrations: [050 learning-resource rights](backend/db/migrations/050_learning_resource_rights.sql), [052 resource versions](backend/db/migrations/052_learning_resource_versions.sql), [053 provenance core](backend/db/migrations/053_content_provenance.sql), [054 immutable revisions](backend/db/migrations/054_content_revision_immutability.sql), [055 run/artifact binding](backend/db/migrations/055_generation_run_artifacts.sql), [056 output payload](backend/db/migrations/056_question_generation_output_payload.sql), [057 chat context provenance](backend/db/migrations/057_chat_application_context_provenance.sql), [058 chat lifecycle](backend/db/migrations/058_chat_conversation_lifecycle.sql).
- Services: [contentProvenance.service.js](backend/services/contentProvenance.service.js), [learningResourceRights.js](backend/services/learningResourceRights.js), [aiChatHistory.service.js](backend/services/aiChatHistory.service.js), [school.service.js](backend/services/school.service.js).
- AI/backend routes: [ai.controller.js](backend/controllers/ai.controller.js), [ai.service.js](backend/services/ai.service.js), [school.routes.js](backend/routes/school.routes.js).
- Frontend: [ProvenancePanel.tsx](frontend/src/components/ProvenancePanel.tsx), [LessonEditor.tsx](frontend/src/components/LessonEditor.tsx), [ExamEditor.tsx](frontend/src/pages/teacher/ExamEditor.tsx), [AIChat.tsx](frontend/src/pages/AIChat.tsx).

## Kết luận

Các thành phần kỹ thuật chính của năm giai đoạn đã được triển khai và có targeted automated/browser evidence, nhưng mức độ hoàn thiện không đồng nghĩa với xác minh bản quyền. UI chưa cho xem toàn bộ lịch sử resource/file hoặc provenance chat; migration readiness khác nhau giữa các database; và full backend suite gần nhất được báo cáo vẫn có ba test failures chưa có xác nhận rerun. Vì vậy kết luận phù hợp là: **provenance technical traceability được triển khai đáng kể và đã xác nhận trên các luồng mục tiêu; chưa nên tuyên bố hệ thống đã giải quyết toàn diện bản quyền hoặc mọi tiêu chí E2E/regression đều xanh.**
