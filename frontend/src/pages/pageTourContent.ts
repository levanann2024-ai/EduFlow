import {
  BarChart3,
  BookOpen,
  Bookmark,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  ClipboardCheck,
  ClipboardList,
  Eye,
  FileText,
  GraduationCap,
  LayoutDashboard,
  MessageSquare,
  Pencil,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { Page, Role } from '@/types';

export type GuidePageKey = Page
  | 'my-classes-subject'
  | 'my-classes-subject-lessons'
  | 'my-classes-subject-assignments'
  | 'my-classes-subject-exams'
  | 'exam-monitor-room'
  | 'exam-monitor-journal'
  | 'mobile-upload';

export type GuideAnnotation = {
  target: string;
  text: string;
  optional?: boolean;
  interactive?: boolean;
  advanceOnInteraction?: boolean;
  advanceOnNext?: boolean;
  advanceToStep?: number;
  nextActionTarget?: string;
  visualOnly?: boolean;
  arrowDirection?: 'down';
  calloutWidth?: number;
  calloutOffsetX?: number;
  spotlightTargets?: string[];
};

export type GuideStep = {
  title: string;
  purpose: string;
  location: string;
  when: string;
  target: string;
  icon: LucideIcon;
  annotations?: GuideAnnotation[];
  previousActionTarget?: string;
};

export type PageTour = {
  pageTitle: string;
  intro: string;
  steps: GuideStep[];
};

type GuideRole = Extract<Role, 'student' | 'lecturer'>;
type TourMap = Partial<Record<GuidePageKey, PageTour>>;

function step(
  title: string,
  purpose: string,
  location: string,
  when: string,
  target: string,
  icon: LucideIcon,
  annotations?: GuideAnnotation[],
  previousActionTarget?: string,
): GuideStep {
  return { title, purpose, location, when, target, icon, annotations, previousActionTarget };
}

const studentTours: TourMap = {
  dashboard: {
    pageTitle: 'Trang chủ học sinh',
    intro: 'Theo dõi việc học và mở nhanh các khu vực chính.',
    steps: [
      step('Hỏi EduFlow AI', 'Nhập câu hỏi rồi nhấn nút gửi để mở cuộc trò chuyện.', 'Khung chat trong banner trang chủ.', 'Khi cần hỏi nhanh về bài học.', 'student-dashboard-ai', Sparkles, [
        { target: 'student-dashboard-ai', text: 'Nhập nội dung cần hỏi vào khung chat.' },
        { target: 'student-dashboard-ai-send', text: 'Nhấn nút xanh để chuyển sang cuộc trò chuyện với AI.' },
      ]),
      step('Bài tập và kiểm tra sắp tới', 'Các mục trong danh sách mở trực tiếp bài tập hoặc trang liên quan.', 'Khối bài tập và kiểm tra sắp tới.', 'Xem đây để biết việc học cần xử lý.', 'student-dashboard-work', ClipboardCheck, [
        { target: 'student-dashboard-work', text: 'Xem bài tập, lịch kiểm tra và trạng thái gần đây.' },
      ]),
      step('Tiến độ học tập', 'Điểm trung bình và điểm theo môn được tổng hợp từ dữ liệu học tập.', 'Khối tiến độ trên trang chủ.', 'Mở Chi tiết để xem kết quả đầy đủ.', 'student-dashboard-progress', ChartNoAxesColumnIncreasing, [
        { target: 'student-dashboard-progress', text: 'Theo dõi điểm trung bình và tiến độ theo từng môn.' },
      ]),
      step('Thông tin cần nhớ', 'Các khối này gom việc cần chú ý, lịch ngày mai và lối vào môn học.', 'Ba khu vực bên phải và cuối trang chủ.', 'Chọn một mục để mở đúng trang liên quan.', 'student-dashboard-attention', LayoutDashboard, [
        { target: 'student-dashboard-attention', text: 'Mở nhanh bài tập hoặc kiểm tra đang cần chú ý.' },
        { target: 'student-dashboard-tomorrow', text: 'Xem các tiết học ngày mai; chọn một tiết để mở thời khóa biểu.' },
        { target: 'student-dashboard-subjects', text: 'Chọn môn để mở tài liệu hoặc bài tập của môn đó.' },
      ]),
    ],
  },
  schedule: {
    pageTitle: 'Lịch học',
    intro: 'Dùng lịch cá nhân để AI sắp xếp kế hoạch học trong tuần.',
    steps: [
      step('Thời khóa biểu', 'Xem các tiết học trong tuần và tải lịch về thiết bị nếu cần.', 'Khối thời khóa biểu và nút Xuất .ics.', 'Bắt đầu bằng việc xem lịch tuần; dùng .ics để thêm lịch vào ứng dụng cá nhân.', 'student-schedule-timetable', CalendarDays, [
        { target: 'student-schedule-timetable', text: 'Thời khóa biểu hiển thị các tiết học theo ngày và buổi.' },
        { target: 'student-schedule-export', text: 'Tải tệp .ics để thêm thời khóa biểu vào ứng dụng lịch.', optional: true },
      ]),
      step('Kế hoạch tuần này', 'AI lập kế hoạch ngắn hạn dựa trên điểm số, nội dung cần củng cố, thời gian cá nhân và môn cần ưu tiên.', 'Toàn bộ khối kế hoạch tuần này.', 'Nhập thời gian của bạn trước khi yêu cầu AI xếp lịch.', 'student-schedule-plan', Sparkles, [
        { target: 'student-schedule-plan', text: 'Kế hoạch AI kết hợp thời khóa biểu, kết quả học tập và thời gian bạn nhập.' },
      ]),
      step('Thời gian rảnh và bận', 'Ghi khung giờ có thể học và những giờ đã có lịch.', 'Hai ô nhập trong khối kế hoạch.', 'Cập nhật lịch cá nhân trước khi tạo kế hoạch.', 'student-schedule-free-time', CalendarDays, [
        { target: 'student-schedule-free-time', text: 'Ghi các khung giờ bạn có thể dành cho việc học.' },
        { target: 'student-schedule-busy-time', text: 'Ghi giờ học thêm, công việc hoặc lịch cá nhân để AI tránh xếp trùng.' },
      ]),
      step('Cá nhân hóa kế hoạch', 'Thêm thói quen, mục tiêu và ưu tiên học tập để AI điều chỉnh lịch phù hợp hơn.', 'Mục Cá nhân hóa kế hoạch.', 'Phần này không bắt buộc; mở ra để nhập thông tin bổ sung.', 'student-schedule-preferences', Target, [
        { target: 'student-schedule-preferences', text: 'Mở mục này để ghi mục tiêu, thói quen học và môn muốn tập trung.' },
      ]),
    ],
  },
  'my-classes': {
    pageTitle: 'Môn học của tôi',
    intro: 'Tìm môn học rồi mở tài liệu, bài tập hoặc kết quả trong môn.',
    steps: [
      step('Mở nội dung môn học', 'Chọn Tài liệu để xem bài giảng hoặc Bài tập để mở danh sách bài cần làm.', 'Các nút trong thẻ môn học.', 'Chọn môn cần học.', 'student-classes-first-subject', GraduationCap, [
        { target: 'student-classes-first-subject', text: 'Mỗi thẻ hiển thị môn học, điểm trung bình và bài tập chưa làm.' },
        { target: 'student-classes-first-subject-resources', text: 'Mở bài giảng và tài liệu của môn.', interactive: true },
        { target: 'student-classes-first-subject-assignments', text: 'Mở danh sách bài tập của môn.', interactive: true },
      ]),
    ],
  },
  'my-classes-subject': {
    pageTitle: 'Nội dung môn học',
    intro: 'Chọn đúng loại nội dung trong môn đang mở.',
    steps: [
      step('Các mục trong môn', 'Chuyển giữa bài giảng, bài tập và kết quả kiểm tra đã công bố.', 'Các tab trong trang môn học.', 'Khi cần đổi loại nội dung.', 'student-subject-tabs', BookOpen),
      step('Nội dung đang xem', 'Mở bài, chương hoặc tài liệu; tệp đính kèm có thể tải xuống.', 'Danh sách nội dung của tab hiện tại.', 'Khi muốn đọc bài hoặc xem tài liệu.', 'student-subject-content', FileText),
      step('Bài tập của môn', 'Xem đề, nhập câu trả lời và gửi bài khi còn hạn.', 'Khu vực bài tập đang mở.', 'Khi cần làm hoặc cập nhật bài tập.', 'student-class-assignment', ClipboardCheck),
    ],
  },
  'my-classes-subject-lessons': {
    pageTitle: 'Bài giảng của môn',
    intro: 'Mở chương, bài và tài liệu được giáo viên gửi.',
    steps: [
      step('Danh mục bài giảng', 'Mở chương hoặc bài để tìm tài liệu giáo viên đã gửi.', 'Danh mục bên trái.', 'Chọn mục cần học trong học kỳ hiện tại.', 'student-subject-lessons-sidebar', BookOpen, [
        { target: 'student-subject-lessons-sidebar', text: 'Mở chương, bài hoặc tài liệu giáo viên đã gửi.' },
      ]),
      step('Nội dung bài giảng', 'Bài hoặc tài liệu đã chọn hiển thị ở khung bên phải.', 'Khung nội dung bên phải.', 'Chọn một mục trong danh mục để xem nội dung.', 'student-subject-lesson-content', FileText, [
        { target: 'student-subject-lesson-content', text: 'Bài giảng hoặc tài liệu đã chọn hiển thị tại đây.' },
      ]),
    ],
  },
  'my-classes-subject-assignments': {
    pageTitle: 'Bài tập của môn',
    intro: 'Chọn bài ở danh mục rồi làm hoặc cập nhật câu trả lời khi còn hạn.',
    steps: [
      step('Danh sách bài tập', 'Chọn bài để xem yêu cầu, hạn nộp và trạng thái chấm.', 'Danh mục bên trái.', 'Mở bài cần làm hoặc xem lại.', 'student-subject-assignment-sidebar', ClipboardList, [
        { target: 'student-subject-assignment-sidebar', text: 'Chọn một bài tập trong danh sách.' },
      ]),
      step('Soạn câu trả lời', 'Thử nhập câu trả lời mẫu, chuẩn hóa ký hiệu hoặc dùng micro. Ví dụ trong tour không được lưu hay nộp.', 'Khung bài Câu hỏi tự luận mẫu.', 'Dùng các nút minh họa để làm quen trước khi làm bài thật.', 'student-assignment-answer', ClipboardCheck, [
        { target: 'student-subject-assignment-content', text: 'Đề bài và phần trả lời được hiển thị tại khung này.' },
        { target: 'student-assignment-answer', text: 'Nhập câu trả lời mẫu tại đây; nội dung chỉ nằm trong tour.', interactive: true },
        { target: 'student-assignment-normalize', text: 'Minh họa cách chuẩn hóa ký hiệu; không gửi nội dung lên hệ thống.', interactive: true },
        { target: 'student-assignment-mic', text: 'Dùng giọng nói để thêm chữ vào câu trả lời mẫu nếu trình duyệt hỗ trợ.', optional: true, interactive: true },
      ]),
    ],
  },
  'my-classes-subject-exams': {
    pageTitle: 'Kiểm tra của môn',
    intro: 'Xem kết quả kiểm tra đã được giáo viên công bố.',
    steps: [
      step('Danh mục kiểm tra', 'Danh sách bên trái hiển thị các bài kiểm tra trong môn.', 'Sidebar bên trái.', 'Chọn một bài kiểm tra để xem nội dung hoặc kết quả.', 'student-subject-exam-sidebar', ClipboardList, [
        { target: 'student-subject-exam-sidebar', text: 'Danh mục bên trái hiển thị các bài kiểm tra của môn.' },
      ]),
      step('Bài thi', 'Bài kiểm tra đã được công bố sẽ hiển thị ở khung bên phải; mở bài để xem điểm, bài làm và nhận xét.', 'Khung nội dung bên phải.', 'Khi cần xem lại bài kiểm tra đã chấm.', 'student-subject-exam-content', FileText, [
        { target: 'student-subject-exam-content', text: 'Bài thi và kết quả đã công bố hiển thị tại đây.' },
      ]),
    ],
  },
  assignments: {
    pageTitle: 'Bài tập',
    intro: 'Xem yêu cầu và gửi câu trả lời bằng văn bản.',
    steps: [
      step('Danh sách bài tập', 'Mở thẻ để xem mô tả, hạn nộp và trạng thái chấm.', 'Các thẻ bài tập.', 'Khi cần tìm bài chưa làm hoặc xem feedback.', 'student-assignments-list', ClipboardList),
      step('Gửi hoặc cập nhật bài', 'Nội dung được gửi lên khi bấm nút; không có lưu nháp tự động.', 'Ô trả lời và nút gửi trong bài đang mở.', 'Đọc lại câu trả lời trước khi gửi hoặc cập nhật.', 'student-assignment-submit', ClipboardCheck),
    ],
  },
  'online-exams': {
    pageTitle: 'Phòng thi trực tuyến',
    intro: 'Tìm phòng thi đang mở và kiểm tra điều kiện trước khi bắt đầu.',
    steps: [
      step('Tìm phòng thi', 'Lọc theo trạng thái, môn hoặc từ khóa.', 'Bộ lọc và ô tìm kiếm phía trên danh sách.', 'Khi cần tìm đúng kỳ thi.', 'student-online-exam-filters', CalendarDays),
      step('Danh sách phòng', 'Xem giờ thi, trạng thái và thông tin phòng.', 'Các thẻ phòng thi.', 'Chỉ bắt đầu khi đúng phòng và thời gian.', 'student-online-exam-list', ClipboardList),
      step('Trước khi làm bài', 'Nếu phòng yêu cầu, cho phép camera/micro và đọc hướng dẫn trước khi bắt đầu.', 'Hộp kiểm tra thiết bị khi đã chọn phòng.', 'Khi hệ thống mở bước kiểm tra trước thi.', 'student-exam-check', ShieldCheck),
    ],
  },
  'mobile-upload': {
    pageTitle: 'Gửi ảnh bài thi từ điện thoại',
    intro: 'Ảnh gửi ở đây là tệp tạm; ảnh chỉ được gắn vào bài thi khi nộp toàn bộ bài.',
    steps: [
      step('Chụp hoặc chọn ảnh', 'Chọn ảnh bài làm để xem trước trước khi gửi.', 'Nút chụp/chọn ảnh.', 'Khi cần gửi ảnh câu Câu hỏi tự luận từ điện thoại.', 'student-mobile-upload-file', FileText),
      step('Gửi ảnh tạm', 'Gửi ảnh cho phiên thi đang chờ; trang xác nhận khi tải thành công.', 'Nút gửi ảnh bên dưới phần xem trước.', 'Sau khi kiểm tra đúng ảnh.', 'student-mobile-upload-submit', ClipboardCheck),
    ],
  },
  'ai-learning': {
    pageTitle: 'AI học tập',
    intro: 'Chọn một trong hai công cụ AI đang có sẵn.',
    steps: [
      step('AI Trợ giảng', 'Mở cuộc trò chuyện để hỏi bài, đính kèm nội dung và xem hướng dẫn từng bước.', 'Thẻ AI Trợ giảng.', 'Khi cần giải thích một kiến thức.', 'student-ai-learning-tutor', MessageSquare, [
        { target: 'student-ai-learning-tutor', text: 'Chọn thẻ này để mở khung trò chuyện với AI Trợ giảng.' },
      ]),
      step('AI Ôn luyện', 'Tạo câu hỏi theo chủ đề hoặc môn học rồi tự luyện.', 'Thẻ AI Ôn luyện.', 'Khi muốn tự kiểm tra kiến thức.', 'student-ai-learning-practice', Target, [
        { target: 'student-ai-learning-practice', text: 'Chọn thẻ này để thiết lập nội dung và cách luyện.' },
      ]),
    ],
  },
  'ai-chat': {
    pageTitle: 'AI Trợ giảng',
    intro: 'Đặt câu hỏi, xem lại hội thoại và lưu câu trả lời cần dùng lại.',
    steps: [
      step('Soạn câu hỏi', 'Gửi câu hỏi bằng văn bản, ảnh hoặc giọng nói; chọn kiểu giải thích phù hợp.', 'Các điều khiển ở cuối khung chat.', 'Các thay đổi trong khung soạn chưa được gửi cho tới khi nhấn Gửi.', 'student-ai-chat-input', Sparkles, [
        { target: 'student-ai-chat-attachment', text: 'Nhấn biểu tượng kẹp giấy để chọn ảnh bài học hoặc đề bài.', arrowDirection: 'down', calloutWidth: 150, calloutOffsetX: 6 },
        { target: 'student-ai-chat-input', text: 'Gõ câu hỏi hoặc dán nội dung cần AI giải thích vào ô này.', arrowDirection: 'down', calloutWidth: 220, calloutOffsetX: 130 },
        { target: 'student-ai-chat-options', text: 'Chọn cách AI trả lời: ngắn gọn, chi tiết hoặc gợi mở.', arrowDirection: 'down', calloutWidth: 160, calloutOffsetX: 18 },
        { target: 'student-ai-chat-microphone', text: 'Đọc câu hỏi bằng micro; có thể cần cấp quyền trình duyệt.', arrowDirection: 'down', calloutWidth: 100, calloutOffsetX: 8 },
        { target: 'student-ai-chat-send', text: 'Nhấn Gửi để chuyển câu hỏi cho AI.', arrowDirection: 'down', calloutWidth: 140, calloutOffsetX: 76 },
      ]),
      step('Lịch sử trò chuyện', 'Mở cuộc trò chuyện cũ hoặc tạo cuộc trò chuyện mới.', 'Nút mở lịch sử ở đầu khung chat.', 'Khi muốn tiếp tục nội dung đã trao đổi.', 'shared-ai-chat-history', MessageSquare, [
        { target: 'shared-ai-chat-history', text: 'Mở danh sách hội thoại để chọn cuộc trò chuyện trước.', spotlightTargets: ['shared-ai-chat-history-sidebar'] },
      ]),
    ],
  },
  'ai-practice': {
    pageTitle: 'AI Ôn luyện',
    intro: 'Tạo bộ câu hỏi rồi tự luyện; kết quả lượt luyện không được lưu thành lịch sử.',
    steps: [
      step('Thông tin tạo bài luyện', 'Nhập chủ đề; nếu cần, mở tùy chọn để chọn môn, số câu, mức độ và hình thức luyện.', 'Khu vực nhập nội dung và tùy chọn bài luyện.', 'Các lựa chọn chỉ dùng để tạo lượt luyện này.', 'student-ai-practice-setup', Target, [
        { target: 'student-ai-practice-setup', text: 'Nhập nội dung hoặc chủ đề cần luyện và chọn các tùy chọn phù hợp.' },
      ]),
      step('Làm câu hỏi', 'Chọn đáp án và dùng điều hướng câu để xem lại.', 'Khu vực câu hỏi khi bộ luyện đã sẵn sàng.', 'Khi bắt đầu luyện hoặc làm bài kiểm tra.', 'student-ai-practice-session', ClipboardCheck, [
        { target: 'student-ai-practice-session', text: 'Trả lời từng câu; kết quả của lượt luyện hiện tại chưa phải lịch sử điểm lâu dài.' },
      ]),
      step('Kết quả lượt luyện', 'Đọc điểm và phần giải thích sau khi hoàn thành.', 'Màn hình kết quả.', 'Kết thúc lượt luyện để xem kết quả.', 'student-ai-practice-result', ChartNoAxesColumnIncreasing, [
        { target: 'student-ai-practice-result', text: 'Xem điểm và lời giải của lượt luyện vừa hoàn thành.' },
      ]),
    ],
  },
  'my-results': {
    pageTitle: 'Kết quả học tập',
    intro: 'Xem thành tích, lịch sử bài làm và phân tích tiến độ.',
    steps: [
      step('Phân tích tiến độ học tập', 'AI tổng hợp kết quả trong phạm vi đang chọn để nêu xu hướng và gợi ý phần cần củng cố.', 'Nút Phân tích tiến độ học tập cùng với AI.', 'Chọn lớp/học kỳ phù hợp; cần có dữ liệu điểm để phân tích.', 'student-results-ai-analysis', Sparkles, [
        { target: 'student-results-ai-analysis', text: 'Nhấn để yêu cầu AI phân tích điểm và gợi ý cách học; kết quả dựa trên dữ liệu học tập đang có.' },
      ]),
      step('Thành tích theo môn', 'Xem điểm trung bình và các nhóm điểm được tổng hợp theo môn.', 'Khối Thành tích theo môn.', 'Dùng để nhận biết môn đang mạnh hoặc cần cải thiện.', 'student-results-achievements', GraduationCap, [
        { target: 'student-results-achievements', text: 'So sánh điểm trung bình và thành tích theo môn trong phạm vi đã chọn.' },
      ]),
      step('Lịch sử bài làm và điểm TBM', 'Biểu đồ thể hiện các bài đã chấm hoặc lịch sử điểm trung bình môn.', 'Khối Lịch sử bài làm  & điểm TBM.', 'Chọn cách hiển thị để xem loại dữ liệu tương ứng.', 'student-results-chart', BarChart3, [
        { target: 'student-results-chart', text: 'Xem lịch sử bài đã chấm hoặc điểm TBM theo môn/thời gian.' },
      ]),
    ],
  },
  leaderboard: {
    pageTitle: 'Bảng xếp hạng',
    intro: 'Trang hiện đang được hoàn thiện; chưa có bảng xếp hạng để thao tác.',
    steps: [
      step('Đang hoàn thiện', 'Hiện chưa có dữ liệu hoặc thao tác xếp hạng trên trang này.', 'Khu vực thông báo trạng thái trang.', 'Quay lại sau khi tính năng được mở.', 'student-leaderboard-placeholder', ChartNoAxesColumnIncreasing),
    ],
  },
  saved: {
    pageTitle: 'Nội dung đã lưu',
    intro: 'Tìm lại mục đã lưu; bộ lọc chỉ thay đổi danh sách đang hiển thị.',
    steps: [
      step('Tìm và lọc', 'Tìm theo tên, môn hoặc loại nội dung rồi sắp xếp danh sách.', 'Thanh tìm kiếm và bộ lọc.', 'Khi danh sách đã lưu có nhiều mục.', 'shared-saved-search', Bookmark),
      step('Mở hoặc bỏ lưu', 'Mở loại nội dung có điểm đến hỗ trợ; nút dấu sao bỏ mục khỏi danh sách đã lưu.', 'Các dòng nội dung đã lưu.', 'Khi cần xem lại hoặc bỏ một mục.', 'shared-saved-items', BookOpen),
    ],
  },
  feedback: {
    pageTitle: 'Liên hệ và góp ý',
    intro: 'Các lựa chọn trên trang mở dịch vụ bên ngoài, không gửi ticket trong EduFlow.',
    steps: [
      step('Liên hệ hỗ trợ', 'Mở ứng dụng email để soạn thư hỗ trợ.', 'Nút email hỗ trợ.', 'Khi cần gửi câu hỏi cho đội hỗ trợ.', 'shared-contact-support', MessageSquare),
      step('Khảo sát', 'Mở biểu mẫu khảo sát ở tab mới.', 'Liên kết khảo sát.', 'Khi muốn gửi góp ý qua biểu mẫu.', 'shared-contact-survey', ClipboardCheck),
    ],
  },
  profile: {
    pageTitle: 'Hồ sơ cá nhân',
    intro: 'Cập nhật thông tin tài khoản và xem hoạt động học tập.',
    steps: [
      step('Thông tin cá nhân', 'Cập nhật tên hiển thị hoặc ảnh đại diện.', 'Khu vực thông tin tài khoản.', 'Khi thông tin cá nhân cần thay đổi.', 'shared-profile-details', UserRound),
      step('Hoạt động học', 'Xem các mục hoạt động và mở kết quả thi đã công bố.', 'Khu vực hoạt động gần đây.', 'Khi muốn quay lại kết quả hoặc nội dung gần đây.', 'shared-profile-activity', BarChart3),
      step('Bảo mật', 'Đổi mật khẩu từ phần bảo mật của hồ sơ.', 'Khu vực đổi mật khẩu.', 'Khi cần thay mật khẩu tài khoản.', 'shared-profile-security', ShieldCheck),
    ],
  },
  settings: {
    pageTitle: 'Cài đặt',
    intro: 'Các tùy chọn giao diện lưu trên thiết bị; đổi mật khẩu tác động tới tài khoản.',
    steps: [
      step('Nền trang', 'Chọn mẫu nền hoặc đặt ảnh nền từ URL. Cỡ chữ và hiệu ứng nằm bên dưới.', 'Các mẫu nền trong mục Giao diện.', 'Khi muốn đổi hình nền ứng dụng.', 'shared-settings-appearance', Settings),
      step('Ngôn ngữ và AI', 'Đổi ngôn ngữ hoặc kiểu giải thích của AI.', 'Các bộ chọn ngôn ngữ và AI.', 'Khi muốn đổi cách hiển thị hoặc trả lời.', 'shared-settings-language', Sparkles),
      step('Tài khoản', 'Đổi mật khẩu tại đây. Yêu cầu xóa chỉ mở email soạn sẵn, không xóa tài khoản trong ứng dụng.', 'Khu vực mật khẩu và yêu cầu xóa.', 'Khi cần quản lý bảo mật tài khoản.', 'shared-settings-security', ShieldCheck),
    ],
  },
};

const lecturerTours: TourMap = {
  dashboard: {
    pageTitle: 'Trang chủ giáo viên',
    intro: 'Xem tóm tắt lớp và các việc đang cần theo dõi.',
    steps: [
      step('Hỏi trợ lý AI', 'Nhập yêu cầu vào khung chat; nút gửi sẽ mở cuộc trò chuyện với nội dung đó.', 'Khung chat trên banner.', 'Bắt đầu bằng việc nhập câu hỏi hoặc yêu cầu soạn bài.', 'teacher-dashboard-ai-input', Sparkles, [
        { target: 'teacher-dashboard-ai-input', text: 'Nhập câu hỏi hoặc yêu cầu cần trợ lý AI hỗ trợ.' },
        { target: 'teacher-dashboard-ai-send', text: 'Gửi để mở Chatbot AI với nội dung vừa nhập.', interactive: true, advanceOnInteraction: true },
      ]),
      step('Bài tập và kiểm tra', 'Danh sách gom hạn nộp, bài cần chấm và lịch kiểm tra sắp tới.', 'Khối Bài tập  & kiểm tra gần đây.', 'Chọn một dòng để mở lớp, chấm bài hoặc theo dõi phòng thi.', 'teacher-dashboard-work', ClipboardCheck),
      step('Tiến độ lớp', 'Xem nhanh điểm trung bình và các dấu hiệu tiến độ đang có.', 'Khối Tiến độ học tập của lớp.', 'Mở Phân tích lớp để xem dữ liệu chi tiết.', 'teacher-dashboard-summary', ChartNoAxesColumnIncreasing),
      step('Lịch ngày mai và việc cần chú ý', 'Khối Lịch dạy gần nhất hiển thị ngày có tiết dạy gần nhất trong 7 ngày tới; nếu ngày mai có tiết, lịch sẽ hiện ở đây.', 'Lịch ngày mai nếu có tiết; nếu không, lịch dạy gần nhất trong 7 ngày tới.', 'Mở Thời khóa biểu để xem đầy đủ các ngày và tiết dạy.', 'teacher-dashboard-tomorrow', CalendarDays, [
        { target: 'teacher-dashboard-tomorrow', text: 'Lịch ngày mai nếu có tiết; nếu không, lịch dạy gần nhất trong 7 ngày.' },
        { target: 'teacher-dashboard-attention', text: 'Các việc cần chú ý và thông báo gần đây.' },
        { target: 'teacher-dashboard-resources', text: 'Tài liệu mới được gửi tới lớp.' },
      ]),
    ],
  },
  classes: {
    pageTitle: 'Lớp của tôi',
    intro: 'Xem các lớp được phân công và thông tin học tập liên quan.',
    steps: [
      step('Các lớp được phân công', 'Mỗi thẻ lớp tóm tắt điểm trung bình, số học sinh và bài chưa hoàn thành.', 'Danh sách lớp.', 'Chọn Xem lớp để mở thông tin và bài tập của lớp.', 'teacher-classes-list', GraduationCap, [
        { target: 'teacher-classes-list', text: 'Các lớp được phân công cùng thông tin học tập tóm tắt.' },
        { target: 'teacher-class-open', text: 'Mở lớp để xem bảng điểm hoặc bài tập.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Bảng điểm học sinh', 'Xem các cột điểm, điểm trung bình và tình trạng hoàn thành của học sinh.', 'Tab Thông tin chung.', 'Chọn học kỳ phù hợp trước khi rà soát điểm.', 'teacher-classes-gradebook', ClipboardCheck),
      step('Nhập và lưu điểm', 'Chọn học kỳ, nhập Excel để chuẩn bị điểm hoặc lưu các thay đổi đang chờ.', 'Các điều khiển phía trên bảng điểm.', 'Kiểm tra dữ liệu trước khi lưu lên hệ thống.', 'teacher-classes-gradebook-actions', ClipboardCheck),
      step('Bài tập của lớp', 'Chuyển sang Kiểm tra bài tập để xem danh sách bài được giao.', 'Tab Kiểm tra bài tập.', 'Khi cần theo dõi tiến độ nộp bài.', 'teacher-class-assignments-tab', ClipboardList, [
        { target: 'teacher-class-assignments-tab', text: 'Mở danh sách bài tập của lớp.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Danh sách bài tập', 'Mỗi dòng hiển thị hạn nộp và số bài đã nộp.', 'Danh sách bài tập trong lớp.', 'Chọn Xem ở một bài để xem học sinh đã hoặc chưa nộp.', 'teacher-class-assignments-list', ClipboardList, [
        { target: 'teacher-class-assignments-list', text: 'Danh sách bài tập đã giao và số lượng bài nộp.' },
        { target: 'teacher-class-assignment-open', text: 'Mở trạng thái nộp của từng học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Trạng thái nộp bài', 'Danh sách được chia thành học sinh đã nộp và chưa nộp.', 'Chi tiết bài tập vừa mở.', 'Dùng để nhắc học sinh hoặc kiểm tra tiến độ.', 'teacher-class-submission-status', ClipboardCheck),
    ],
  },
  schedule: {
    pageTitle: 'Lịch dạy',
    intro: 'Xem lịch, cập nhật tiết dạy và ghi thời gian cá nhân để lập kế hoạch.',
    steps: [
      step('Xuất thời khóa biểu', 'Tải lịch dạy dạng .ics để thêm vào ứng dụng lịch cá nhân.', 'Nút Xuất .ics.', 'Khi muốn theo dõi lịch ngoài EduFlow.', 'teacher-schedule-export', CalendarDays),
      step('Khung thời khóa biểu', 'Các ô biểu thị ngày và tiết dạy; chọn một ô để thêm hoặc sửa nội dung.', 'Lưới thời khóa biểu.', 'Bấm vào một ô lịch để mở thông tin tiết.', 'teacher-schedule-grid', CalendarDays, [
        { target: 'teacher-schedule-grid', text: 'Chọn ô ngày/tiết để xem hoặc cập nhật nội dung.', interactive: true, advanceOnInteraction: true, advanceOnNext: true, nextActionTarget: 'teacher-schedule-grid-next' },
      ]),
      step('Lớp học và nội dung tiết', 'Chọn lớp cần dạy. Nút dấu cộng mở các mục bài giảng, bài tập, bài kiểm tra và ghi chú.', 'Cửa sổ nội dung tiết học.', 'Chọn lớp trước, rồi mở dấu cộng để thêm mục.', 'teacher-schedule-editor-class', GraduationCap, [
        { target: 'teacher-schedule-editor-class', text: 'Chọn lớp sẽ học trong tiết này.', interactive: true },
        { target: 'teacher-schedule-editor-add', text: 'Mở danh sách loại nội dung có thể thêm.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Thêm nội dung tiết', 'Bấm Tiếp để thêm Tài liệu / Bài giảng làm mẫu; thầy cô có thể tự chọn loại khác.', 'Danh sách mở ra từ nút dấu cộng.', 'Chọn một loại nội dung để thêm trường nhập tương ứng.', 'teacher-schedule-content-menu', BookOpen, [
        { target: 'teacher-schedule-content-menu', text: 'Tiếp tục sẽ chọn Tài liệu / Bài giảng.', interactive: true, advanceOnInteraction: true, advanceOnNext: true, nextActionTarget: 'teacher-schedule-menu-item-lesson' },
      ]),
      step('Nhãn ghi chú', 'Nhãn ghi trong lịch sẽ hiển thị với bạn và học sinh. Bấm Tiếp để đóng cửa sổ nội dung trước khi xem kế hoạch tuần.', 'Ô nhập ghi chú khác trong nội dung tiết.', 'Dùng cho thông tin cần cả lớp cùng nhìn thấy.', 'teacher-schedule-label', FileText, [
        { target: 'teacher-schedule-label', text: 'Ghi nhãn nếu cần; nhãn sẽ hiển thị trên thời khóa biểu.', interactive: true },
        { target: 'teacher-schedule-editor-close', text: 'Đóng cửa sổ nội dung để tiếp tục tới kế hoạch tuần.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Kế hoạch tuần này', 'Kế hoạch gợi ý công việc ngắn hạn dựa trên lớp, lịch dạy và dữ liệu học tập.', 'Khối Kế hoạch tuần này.', 'Ghi lịch cá nhân trước khi yêu cầu tạo kế hoạch.', 'teacher-schedule-week-plan', Sparkles),
      step('Thời gian rảnh và bận', 'Ghi khoảng thời gian có thể làm việc và thời gian đã có lịch.', 'Hai ô Thời gian rảnh và Thời gian bận.', 'AI dùng thông tin này để tránh xếp công việc trùng lịch.', 'teacher-schedule-availability', CalendarDays, [
        { target: 'teacher-schedule-free-time', text: 'Ghi thời gian rảnh có thể dành cho việc chuẩn bị hoặc chấm bài.' },
        { target: 'teacher-schedule-busy-time', text: 'Ghi lịch cá nhân hoặc thời gian bận để tránh xếp trùng.' },
      ]),
    ],
  },
  lessons: {
    pageTitle: 'Tài liệu bài giảng',
    intro: 'Soạn và quản lý tài liệu, bài tập trong kho giảng dạy.',
    steps: [
      step('Đăng tài liệu hoặc kiểm tra', 'Tab đầu để soạn và đăng tài liệu/bài tập; tab kế tiếp để tìm, xem và sửa nội dung đã có.', 'Hai tab trên đầu trang.', 'Bắt đầu ở tab Đăng tài liệu / bài tập.', 'teacher-lessons-create-tab', FileText, [
        { target: 'teacher-lessons-create-tab', text: 'Soạn nội dung mới và chọn lớp nhận.' },
        { target: 'teacher-lessons-review-tab', text: 'Mở kho để kiểm tra hoặc chỉnh sửa nội dung đã đăng.' },
      ]),
      step('Chọn loại và cách tạo', 'Chọn Bài giảng hoặc Bài tập, rồi viết trực tiếp hoặc tải tệp lên. Trình bày nâng cao chỉ hỗ trợ định dạng nội dung; nút bút mở môi trường soạn chuyên dụng.', 'Các lựa chọn trong khối Tạo nội dung.', 'Chọn cách phù hợp trước khi nhập nội dung.', 'teacher-lessons-editor', FileText, [
        { target: 'teacher-lessons-content-type', text: 'Chọn bài giảng hoặc bài tập.' , interactive: true },
        { target: 'teacher-lessons-entry-mode', text: 'Chọn viết trực tiếp hoặc tải tệp lên.', interactive: true },
      ]),
      step('Nhập hoặc tải nội dung', 'Viết nội dung vào khung hoặc chọn tệp từ máy tính. Với bài tập, có thể thêm lời nhắn cho học sinh.', 'Khung nhập nội dung hoặc khu vực tải tệp.', 'Nội dung và tệp đính kèm sẽ được gửi cho lớp sau khi đăng.', 'teacher-lessons-content-input', FileText, [
        { target: 'teacher-lessons-content-input', text: 'Nhập nội dung hoặc chọn tệp; Ctrl+V cũng dùng được trong trình soạn bài.', interactive: true },
      ]),
      step('Trình bày nâng cao và soạn chuyên sâu', 'Trình bày nâng cao dùng AI để rà soát cách trình bày. Nút bút tròn xanh mở trình soạn bài giảng chuyên dụng; với bài tập, nút này mở trình soạn câu hỏi.', 'Các nút cuối khung nhập nội dung.', 'Mở trình soạn khi cần định dạng bài giảng hoặc xây câu hỏi chi tiết.', 'teacher-lessons-editor', Sparkles, [
        { target: 'teacher-lessons-advanced', text: 'Rà soát cách trình bày nội dung bằng AI.', optional: true },
        { target: 'teacher-lessons-rich-editor', text: 'Mở trình soạn bài giảng chuyên sâu.', optional: true, interactive: true, advanceOnInteraction: true, advanceOnNext: true },
        { target: 'teacher-lessons-assignment-editor', text: 'Mở trình soạn bài tập theo câu hỏi.', optional: true, interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Soạn bài giảng chuyên sâu', 'Dùng thanh công cụ để định dạng, dán ảnh bằng Ctrl+V và chỉnh kích thước ảnh. Nút Lưu lưu bản nháp; Đóng quay lại trang đăng.', 'Thanh công cụ và trang soạn bài.', 'Rà soát nội dung trước khi lưu bản nháp.', 'teacher-lessons-editor-toolbar', FileText, [
        { target: 'teacher-lessons-editor-toolbar', text: 'Định dạng văn bản, công thức và ảnh.', interactive: true },
        { target: 'teacher-lessons-editor-content', text: 'Soạn bài; có thể dán ảnh bằng Ctrl+V và chỉnh kích thước.', interactive: true },
        { target: 'teacher-lessons-editor-save', text: 'Lưu bản nháp bài giảng.', interactive: true },
      ]),
      step('Đóng trình soạn', 'Đóng để quay lại trang đăng tài liệu; nội dung đã lưu vẫn là bản nháp cho tới khi đăng.', 'Nút Đóng trên thanh đầu.', 'Tiếp tục gắn chương, bài và thông tin tài liệu.', 'teacher-lessons-editor-close', X, [
        { target: 'teacher-lessons-editor-close', text: 'Quay lại trang đăng tài liệu.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Gắn chương và bài', 'Chọn chương, bài và tiết để học sinh dễ tìm nội dung trong kho lớp.', 'Khối Gắn chương - bài.', 'Có thể tạo chương mới từ danh sách chương.', 'teacher-lessons-chapter', BookOpen),
      step('Thông tin tài liệu', 'Đặt tên hiển thị, chọn loại tài liệu và thêm đường dẫn hoặc lời nhắn khi cần.', 'Khối Thông tin tài liệu/bài tập.', 'Kiểm tra tên và loại trước khi đăng.', 'teacher-lessons-metadata', FileText),
      step('Chọn lớp nhận', 'Chọn lớp và học kỳ để xác định nơi học sinh sẽ thấy tài liệu.', 'Khối Chọn lớp nhận.', 'Kiểm tra đúng lớp trước khi đăng.', 'teacher-lessons-classes', GraduationCap),
      step('Đăng tải', 'Đăng sẽ gửi nội dung tới lớp đã chọn; đây là thao tác thật, không chỉ lưu bản nháp.', 'Nút Đăng bài giảng hoặc Giao bài tập.', 'Rà soát nội dung, thông tin và lớp nhận trước khi đăng.', 'teacher-lessons-publish', ClipboardCheck),
      step('Mở kho kiểm tra', 'Tab này hiển thị bài giảng và bài tập theo chương, bài; chọn mục ở sidebar để xem nội dung.', 'Tab Kiểm tra bài giảng.', 'Mở tab để xem danh sách nội dung đã đăng.', 'teacher-lessons-review-tab', Eye, [
        { target: 'teacher-lessons-review-tab', text: 'Mở kho xem trước bài giảng và bài tập.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Sidebar nội dung', 'Dùng các mục bên trái để tìm chương, bài và tài liệu; chọn bài giảng để xem nội dung bên phải.', 'Sidebar danh sách bài giảng và bài tập.', 'Mở rộng chương/bài rồi chọn một tài liệu.', 'teacher-lessons-review-sidebar', BookOpen, [
        { target: 'teacher-lessons-review-sidebar', text: 'Tìm và mở rộng nội dung theo chương, bài.', interactive: true },
        { target: 'teacher-lessons-review-resource', text: 'Chọn tài liệu để xem nội dung bên phải.', optional: true, interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Xem nội dung bài giảng', 'Khung bên phải hiển thị nội dung như học sinh nhìn thấy; Chỉnh sửa mở phần cập nhật tài liệu.', 'Khung xem nội dung bên phải.', 'Chọn Chỉnh sửa để đổi nội dung hoặc thông tin.', 'teacher-lessons-preview', FileText, [
        { target: 'teacher-lessons-preview', text: 'Xem trước bài giảng hoặc tài liệu đã chọn.' },
        { target: 'teacher-lessons-review-edit', text: 'Mở chế độ chỉnh sửa bài giảng.', optional: true, interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Mở trình soạn sửa bài', 'Cập nhật tên, chương, bài hoặc tệp ở chế độ chỉnh sửa; nút Sửa nội dung mở trình soạn chuyên dụng.', 'Nút Sửa nội dung.', 'Dùng trình soạn để chỉnh định dạng và ảnh.', 'teacher-lessons-edit', Pencil, [
        { target: 'teacher-lessons-edit', text: 'Mở trình soạn bài giảng chuyên sâu.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Chỉnh sửa và lưu', 'Sửa nội dung, dùng thanh công cụ hoặc dán ảnh; Lưu cập nhật nội dung, còn Đóng quay lại chế độ chỉnh sửa.', 'Trình soạn bài giảng.', 'Sau khi đóng, chọn Đăng lại để học sinh nhận bản cập nhật.', 'teacher-lessons-editor-toolbar', FileText, [
        { target: 'teacher-lessons-editor-toolbar', text: 'Công cụ định dạng văn bản, công thức và ảnh.', interactive: true },
        { target: 'teacher-lessons-editor-content', text: 'Chỉnh sửa nội dung và ảnh.', interactive: true },
        { target: 'teacher-lessons-editor-save', text: 'Lưu thay đổi bài giảng.', interactive: true },
      ]),
      step('Đóng và đăng lại', 'Đăng lại gửi các thay đổi cho học sinh; chỉ dùng sau khi đã kiểm tra nội dung.', 'Nút Đóng và Đăng lại.', 'Đóng trình soạn, kiểm tra bản sửa rồi đăng lại nếu cần.', 'teacher-lessons-editor-close', X, [
        { target: 'teacher-lessons-editor-close', text: 'Quay lại chế độ chỉnh sửa.' , interactive: true, advanceOnInteraction: true, advanceOnNext: true },
        { target: 'teacher-lessons-review-publish', text: 'Gửi bản cập nhật tới học sinh.', optional: true },
      ]),
    ],
  },
  'lesson-builder': {
    pageTitle: 'Soạn bài với AI',
    intro: 'Nhập yêu cầu ở bên trái, kiểm tra đầu ra bên phải rồi lưu hoặc chuyển sang kho.',
    steps: [
      step('Các chế độ AI', 'Chọn Giáo án, Bài giảng hoặc Đề thi  & Bài tập; trong Bài giảng có thể đổi giữa tài liệu và slide.', 'Các tab trên thanh công cụ.', 'Chọn chế độ trước khi nhập yêu cầu.', 'teacher-lesson-builder-mode', Sparkles, [
        { target: 'teacher-lesson-builder-mode-lesson', text: 'Tạo giáo án theo chủ đề, sách và khối lớp.', interactive: true },
        { target: 'teacher-lesson-builder-mode-lecture', text: 'Tạo tài liệu bài giảng hoặc cấu trúc slide.', interactive: true },
        { target: 'teacher-lesson-builder-mode-assessment', text: 'Tạo bài tập hoặc đề kiểm tra.', interactive: true },
      ]),
      step('Thông tin đầu vào', 'Nhập môn, bộ sách, khối lớp, chủ đề và yêu cầu. Với slide, nêu nội dung chính, số trang và phong cách; với đề, cấu hình loại và câu hỏi.', 'Sidebar nhập liệu bên trái.', 'Chỉ gửi yêu cầu khi các thông tin cần thiết đã đủ.', 'teacher-lesson-builder-input', FileText, [
        { target: 'teacher-lesson-builder-input', text: 'Nhập dữ liệu đầu vào cho chế độ đang chọn.', interactive: true },
      ]),
      step('Tạo bản nháp', 'Bấm nút tạo để gửi yêu cầu; khi hoàn tất, kết quả sẽ xuất hiện ở khung bên phải.', 'Nút tạo trong sidebar.', 'Có thể chỉnh yêu cầu rồi tạo lại nếu cần.', 'teacher-lesson-builder-generate', Sparkles, [
        { target: 'teacher-lesson-builder-generate', text: 'Tạo giáo án, bài giảng, slide hoặc đề/bài tập theo chế độ hiện tại.', interactive: true, advanceOnInteraction: true },
      ]),
      step('Kết quả AI', 'Rà soát và chỉnh sửa đầu ra trước khi dùng. Với slide, xem cấu trúc; với đề, kiểm tra câu hỏi và đáp án.', 'Khung kết quả bên phải.', 'Đầu ra AI là bản nháp và cần giáo viên duyệt.', 'teacher-lesson-builder-content', BookOpen, [
        { target: 'teacher-lesson-builder-content', text: 'Xem và kiểm tra nội dung AI tạo.', interactive: true },
      ]),
      step('Lưu hoặc chuyển nội dung', 'Lưu bài giảng/giáo án thành bản nháp, lưu đề hoặc bài tập vào kho, hoặc giao bài giảng cho lớp.', 'Các nút lưu/chuyển ở khung kết quả.', 'Chỉ lưu hoặc giao sau khi đã rà soát.', 'teacher-lesson-builder-output-actions', ClipboardCheck, [
        { target: 'teacher-lesson-builder-output-actions', text: 'Lưu bản nháp, lưu đề/bài tập, xuất slide hoặc giao bài giảng.' },
        { target: 'teacher-lesson-builder-open-editor', text: 'Mở trình soạn bài giảng chuyên sâu.', optional: true, interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Soạn và lưu bài giảng', 'Dùng thanh công cụ để chỉnh nội dung; có thể dán ảnh bằng Ctrl+V rồi chỉnh kích thước. Lưu tạo bản nháp bài giảng.', 'Trình soạn bài giảng.', 'Đóng để quay lại kết quả AI.', 'teacher-lessons-editor-toolbar', FileText, [
        { target: 'teacher-lessons-editor-toolbar', text: 'Định dạng nội dung bài giảng.', interactive: true },
        { target: 'teacher-lessons-editor-content', text: 'Soạn nội dung và dán/chỉnh ảnh.', interactive: true },
        { target: 'teacher-lessons-editor-save', text: 'Lưu bài giảng thành bản nháp.', interactive: true },
      ]),
      step('Đóng trình soạn', 'Quay lại kết quả AI sau khi hoàn tất chỉnh sửa.', 'Nút Đóng trên thanh đầu.', 'Nội dung đã lưu nằm trong kho bản nháp.', 'teacher-lessons-editor-close', X, [
        { target: 'teacher-lessons-editor-close', text: 'Quay lại kết quả AI.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
    ],
  },
  'question-bank': {
    pageTitle: 'Ngân hàng câu hỏi',
    intro: 'Tạo câu hỏi, lưu vào ngân hàng hoặc chọn câu để tạo bản nháp bài tập.',
    steps: [
      step('Ba khu vực soạn', 'Chọn tab để mở ngân hàng câu hỏi, bài tập đã lưu hoặc đề thi.', 'Ba tab trên đầu khu vực.', 'Mỗi tab có danh sách và thao tác tạo riêng.', 'teacher-assessment-tabs', ClipboardList, [
        { target: 'teacher-assessment-tab-questions', text: 'Tạo và quản lý câu hỏi.' },
        { target: 'teacher-assessment-tab-assignments', text: 'Mở bài tập đã lưu để chỉnh sửa hoặc giao cho lớp.' },
        { target: 'teacher-assessment-tab-exams', text: 'Mở đề thi đã lưu hoặc tạo đề mới.' },
      ]),
      step('Ngân hàng câu hỏi', 'Danh sách hiển thị câu hỏi đã lưu; chọn câu để ghép thành bài tập.', 'Danh sách câu hỏi.', 'Mở rộng câu để xem đáp án và lời giải.', 'teacher-question-bank-list', BookOpen),
      step('Tạo câu hỏi', 'Mở biểu mẫu để nhập câu hỏi, phương án và đáp án đúng.', 'Nút Tạo câu hỏi.', 'Lưu câu hỏi vào ngân hàng để dùng lại.', 'teacher-question-bank-create', ClipboardCheck, [
        { target: 'teacher-question-bank-create', text: 'Mở biểu mẫu tạo câu hỏi mới.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Nội dung câu hỏi', 'Nhập câu hỏi, các phương án và đáp án theo dạng câu hỏi đã chọn.', 'Biểu mẫu câu hỏi.', 'Kiểm tra đáp án và giải thích trước khi lưu.', 'teacher-question-bank-form', FileText),
      step('Ghép thành bài tập', 'Chọn câu hỏi rồi tạo bản nháp bài tập; thao tác này chưa giao bài cho lớp.', 'Danh sách câu hỏi và nút tạo bài tập.', 'Sau khi đã rà soát các câu được chọn.', 'teacher-question-bank-selection', ClipboardList, [
        { target: 'teacher-question-bank-selection', text: 'Chọn câu hỏi cần đưa vào bài tập.', interactive: true },
        { target: 'teacher-question-bank-create-assignment', text: 'Mở bước đặt tên và thời lượng bài tập.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Thông tin bài tập', 'Đặt tên và thời lượng rồi lưu thành bản nháp để tiếp tục chỉnh trong tab Bài tập đã lưu.', 'Biểu mẫu tạo bài tập từ câu đã chọn.', 'Việc lưu bản nháp chưa giao bài cho lớp.', 'teacher-question-bank-assignment-form', FileText),
    ],
  },
  'saved-assignments': {
    pageTitle: 'Bài tập đã lưu',
    intro: 'Mở bài tập đã lưu, chỉnh sửa hoặc chuyển sang bước giao bài.',
    steps: [
      step('Ba khu vực soạn', 'Chọn tab để mở ngân hàng câu hỏi, bài tập đã lưu hoặc đề thi.', 'Ba tab trên đầu khu vực.', 'Mỗi tab có danh sách và thao tác tạo riêng.', 'teacher-assessment-tabs', ClipboardList, [
        { target: 'teacher-assessment-tab-questions', text: 'Tạo và quản lý câu hỏi.' },
        { target: 'teacher-assessment-tab-assignments', text: 'Mở bài tập đã lưu để chỉnh sửa hoặc giao cho lớp.' },
        { target: 'teacher-assessment-tab-exams', text: 'Mở đề thi đã lưu hoặc tạo đề mới.' },
      ]),
      step('Bài tập đã lưu', 'Danh sách hiển thị trạng thái nháp hoặc sẵn sàng sử dụng.', 'Danh sách bài tập.', 'Mở bài để chỉnh sửa hoặc giao cho lớp.', 'teacher-saved-assignment-list', ClipboardList),
      step('Tạo hoặc mở bài tập', 'Tạo bài mới hoặc mở một bài đã lưu để chỉnh sửa.', 'Nút Tạo bài tập và thao tác trong danh sách.', 'Lưu bản nháp không đồng nghĩa giao bài.', 'teacher-saved-assignment-actions', ClipboardCheck),
      step('Bốn phần trong sidebar', 'Sidebar có sẵn bốn phần mẫu, mỗi phần ứng với một dạng câu hỏi.', 'Sidebar bên trái của môi trường soạn.', 'Bấm Tiếp để xem danh sách câu trong các phần.', 'teacher-assignment-tour-demo-section-multiple-choice', ClipboardList, [
        { target: 'teacher-assignment-tour-demo-section-multiple-choice', text: 'Phần I: Trắc nghiệm nhiều phương án lựa chọn.' },
        { target: 'teacher-assignment-tour-demo-section-true-false', text: 'Phần II: trắc nghiệm đúng hoặc sai.' },
        { target: 'teacher-assignment-tour-demo-section-short-answer', text: 'Phần III: Câu hỏi trắc nghiệm trả ngắn.' },
        { target: 'teacher-assignment-tour-demo-section-essay', text: 'Phần IV: Câu hỏi tự luận.' },
      ]),
      step('Câu hỏi và điểm từng phần', 'Mỗi phần có một câu mẫu; sidebar cho biết số câu và điểm của phần đó.', 'Danh sách câu ở sidebar bên trái.', 'Bấm Tiếp để xem vùng chỉnh sửa câu hỏi.', 'teacher-assignment-tour-demo-question-multiple-choice', ClipboardCheck, [
        { target: 'teacher-assignment-tour-demo-question-multiple-choice', text: 'Câu mẫu của phần I.' },
        { target: 'teacher-assignment-tour-demo-question-true-false', text: 'Câu mẫu của phần II.' },
        { target: 'teacher-assignment-tour-demo-question-short-answer', text: 'Câu mẫu của phần III.' },
        { target: 'teacher-assignment-tour-demo-question-essay', text: 'Câu mẫu của phần IV.' },
      ]),
      step('Nội dung câu hỏi', 'Soạn đề bài ở vùng giữa; phần nhập đáp án nằm ngay bên dưới.', 'Vùng chỉnh sửa câu hỏi.', 'Bấm Tiếp để xem cách nhập đáp án theo từng dạng.', 'teacher-assignment-tour-demo-question-content', FileText),
      step('Trắc nghiệm nhiều phương án lựa chọn', 'Nhập bốn phương án A-D rồi tích hình tròn ở phương án đúng.', 'Môi trường sửa câu hỏi trắc nghiệm.', 'Chỉ chọn một phương án làm đáp án đúng.', 'teacher-assignment-tour-demo-answer-multiple-choice', ClipboardCheck, [
        { target: 'teacher-assignment-tour-demo-answer-multiple-choice', text: 'Nhập nội dung vào bốn ô và tích hình tròn ở phương án đúng.', interactive: true },
        { target: 'teacher-assignment-tour-demo-section-multiple-choice', text: 'Câu đang thuộc phần Trắc nghiệm nhiều phương án lựa chọn.' },
      ]),
      step('Trắc nghiệm lựa chọn đúng sai', 'Nhập bốn lời khẳng định; ở từng dòng, chọn Đúng hoặc Sai theo nội dung câu hỏi.', 'Môi trường sửa câu hỏi đúng / sai.', 'Xác định đáp án riêng cho từng nhận định.', 'teacher-assignment-tour-demo-answer-true-false', ClipboardCheck, [
        { target: 'teacher-assignment-tour-demo-answer-true-false', text: 'Viết từng nhận định và chọn Đúng hoặc Sai ở cùng dòng.', interactive: true },
        { target: 'teacher-assignment-tour-demo-section-true-false', text: 'Câu đang thuộc phần Trắc nghiệm lựa chọn đúng sai.' },
      ]),
      step('Câu hỏi trắc nghiệm trả ngắn', 'Ghi đáp án mà học sinh cần nhập vào ô Đáp án đúng.', 'Trường đáp án của câu trả lời ngắn.', 'Đáp án mẫu này dùng để chấm câu trả lời ngắn.', 'teacher-assignment-tour-demo-answer-short-answer', FileText, [
        { target: 'teacher-assignment-tour-demo-answer-short-answer', text: 'Nhập đáp án đúng vào trường này.', interactive: true },
        { target: 'teacher-assignment-tour-demo-section-short-answer', text: 'Câu đang thuộc phần Câu hỏi trắc nghiệm trả ngắn.' },
      ]),
      step('Câu hỏi tự luận', 'Ghi đáp án mẫu hoặc hướng dẫn chấm để giáo viên dùng khi chấm bài.', 'Trường đáp án / hướng dẫn chấm.', 'Đây là nội dung dành cho giáo viên, không phải ô trả lời của học sinh.', 'teacher-assignment-tour-demo-answer-essay', FileText, [
        { target: 'teacher-assignment-tour-demo-answer-essay', text: 'Ghi đáp án mẫu hoặc hướng dẫn chấm bài tại đây.', interactive: true },
        { target: 'teacher-assignment-tour-demo-section-essay', text: 'Câu đang thuộc phần Câu hỏi tự luận.' },
      ]),
      step('Chuẩn hóa ký hiệu LaTeX', 'Nút này chuẩn hóa ký hiệu trong toàn bộ câu hỏi, đáp án và lời giải/ghi chú chấm của bài tập.', 'Nút Chuẩn hóa LaTeX trên thanh đầu trình soạn.', 'Chờ xử lý xong rồi rà soát nội dung trước khi lưu.', 'teacher-assignment-editor-normalize', Sparkles),
      step('Thông tin bài tập', 'Cập nhật tên, môn, khối lớp, thời lượng và tổng điểm.', 'Sidebar thông tin bên phải.', 'Rà soát thông tin trước khi đánh dấu sẵn sàng.', 'teacher-assignment-editor-info', FileText),
      step('Sẵn sàng và xem trước', 'Đánh dấu bài tập sẵn sàng giao hoặc xem trước giao diện học sinh.', 'Các nút trên thanh đầu trình soạn.', 'Kiểm tra câu hỏi và đáp án trước khi xác nhận.', 'teacher-assignment-editor-actions', ClipboardCheck),
    ],
  },
  exams: {
    pageTitle: 'Câu hỏi và đề thi',
    intro: 'Chọn kho câu hỏi, bài tập đã lưu hoặc đề thi; thao tác tạo sẽ mở đúng môi trường soạn.',
    steps: [
      step('Ba khu vực soạn', 'Chọn tab để mở ngân hàng câu hỏi, bài tập đã lưu hoặc đề thi.', 'Ba tab trên đầu khu vực.', 'Mỗi tab có danh sách và thao tác tạo riêng.', 'teacher-assessment-tabs', ClipboardList, [
        { target: 'teacher-assessment-tab-questions', text: 'Tạo và quản lý câu hỏi.' },
        { target: 'teacher-assessment-tab-assignments', text: 'Mở bài tập đã lưu để chỉnh sửa hoặc giao cho lớp.' },
        { target: 'teacher-assessment-tab-exams', text: 'Mở đề thi đã lưu hoặc tạo đề mới.' },
      ]),
      step('Danh sách đề thi', 'Xem đề đã lưu, số câu, tổng điểm và trạng thái.', 'Danh sách đề thi.', 'Mở đề để sửa hoặc tạo phòng thi khi đề đã sẵn sàng.', 'teacher-exams-list', BookOpen),
      step('Tạo khung đề', 'Bắt đầu bằng cách thiết lập cấu trúc khung đề kiểm tra.', 'Nút Soạn bài kiểm tra.', 'Sau khi tạo khung, bạn sẽ vào môi trường soạn đề.', 'teacher-exams-create', FileText, [
        { target: 'teacher-exams-create', text: 'Mở bước thiết lập khung đề kiểm tra.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Thiết lập khung', 'Chọn cấu trúc phần và xác nhận để mở trình soạn đề.', 'Hộp thoại tạo khung đề.', 'Sau khi tạo khung, tiếp tục hoàn thiện từng phần và câu hỏi.', 'teacher-exams-structure', FileText, [
        { target: 'teacher-exams-structure', text: 'Chọn cấu trúc đề và số câu trong từng phần.' },
        { target: 'teacher-exams-create-structure', text: 'Tạo khung đề và mở môi trường soạn.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Bốn phần trong sidebar', 'Sidebar có sẵn bốn phần mẫu, mỗi phần ứng với một dạng câu hỏi.', 'Sidebar bên trái của môi trường soạn.', 'Bấm Tiếp để xem danh sách câu trong các phần.', 'teacher-exams-tour-demo-section-multiple-choice', ClipboardList, [
        { target: 'teacher-exams-tour-demo-section-multiple-choice', text: 'Phần I: Trắc nghiệm nhiều phương án lựa chọn.' },
        { target: 'teacher-exams-tour-demo-section-true-false', text: 'Phần II: trắc nghiệm đúng hoặc sai.' },
        { target: 'teacher-exams-tour-demo-section-short-answer', text: 'Phần III: Câu hỏi trắc nghiệm trả ngắn.' },
        { target: 'teacher-exams-tour-demo-section-essay', text: 'Phần IV: Câu hỏi tự luận.' },
      ]),
      step('Câu hỏi và điểm từng phần', 'Mỗi phần có một câu mẫu; sidebar cho biết số câu và điểm của phần đó.', 'Danh sách câu ở sidebar bên trái.', 'Bấm Tiếp để xem vùng chỉnh sửa câu hỏi.', 'teacher-exams-tour-demo-question-multiple-choice', ClipboardCheck, [
        { target: 'teacher-exams-tour-demo-question-multiple-choice', text: 'Câu mẫu của phần I.' },
        { target: 'teacher-exams-tour-demo-question-true-false', text: 'Câu mẫu của phần II.' },
        { target: 'teacher-exams-tour-demo-question-short-answer', text: 'Câu mẫu của phần III.' },
        { target: 'teacher-exams-tour-demo-question-essay', text: 'Câu mẫu của phần IV.' },
      ]),
      step('Nội dung câu hỏi', 'Soạn đề bài ở vùng giữa; phần nhập đáp án nằm ngay bên dưới.', 'Vùng chỉnh sửa câu hỏi.', 'Bấm Tiếp để xem cách nhập đáp án theo từng dạng.', 'teacher-exams-tour-demo-question-content', FileText),
      step('Trắc nghiệm nhiều phương án lựa chọn', 'Nhập bốn phương án A-D rồi tích hình tròn ở phương án đúng.', 'Môi trường sửa câu hỏi trắc nghiệm.', 'Chỉ chọn một phương án làm đáp án đúng.', 'teacher-exams-tour-demo-answer-multiple-choice', ClipboardCheck, [
        { target: 'teacher-exams-tour-demo-answer-multiple-choice', text: 'Nhập nội dung vào bốn ô và tích hình tròn ở phương án đúng.', interactive: true },
        { target: 'teacher-exams-tour-demo-section-multiple-choice', text: 'Câu đang thuộc phần Trắc nghiệm nhiều phương án lựa chọn.' },
      ]),
      step('Trắc nghiệm lựa chọn đúng sai', 'Nhập bốn lời khẳng định; ở từng dòng, chọn Đúng hoặc Sai theo nội dung câu hỏi.', 'Môi trường sửa câu hỏi đúng / sai.', 'Xác định đáp án riêng cho từng nhận định.', 'teacher-exams-tour-demo-answer-true-false', ClipboardCheck, [
        { target: 'teacher-exams-tour-demo-answer-true-false', text: 'Viết từng nhận định và chọn Đúng hoặc Sai ở cùng dòng.', interactive: true },
        { target: 'teacher-exams-tour-demo-section-true-false', text: 'Câu đang thuộc phần Trắc nghiệm lựa chọn đúng sai.' },
      ]),
      step('Câu hỏi trắc nghiệm trả ngắn', 'Ghi đáp án mà học sinh cần nhập vào ô Đáp án đúng.', 'Trường đáp án của câu trả lời ngắn.', 'Đáp án mẫu này dùng để chấm câu trả lời ngắn.', 'teacher-exams-tour-demo-answer-short-answer', FileText, [
        { target: 'teacher-exams-tour-demo-answer-short-answer', text: 'Nhập đáp án đúng vào trường này.', interactive: true },
        { target: 'teacher-exams-tour-demo-section-short-answer', text: 'Câu đang thuộc phần Câu hỏi trắc nghiệm trả ngắn.' },
      ]),
      step('Câu hỏi tự luận', 'Ghi đáp án mẫu hoặc hướng dẫn chấm để giáo viên dùng khi chấm bài.', 'Trường đáp án / hướng dẫn chấm.', 'Đây là nội dung dành cho giáo viên, không phải ô trả lời của học sinh.', 'teacher-exams-tour-demo-answer-essay', FileText, [
        { target: 'teacher-exams-tour-demo-answer-essay', text: 'Ghi đáp án mẫu hoặc hướng dẫn chấm bài tại đây.', interactive: true },
        { target: 'teacher-exams-tour-demo-section-essay', text: 'Câu đang thuộc phần Câu hỏi tự luận.' },
      ]),
      step('Chuẩn hóa ký hiệu LaTeX', 'Nút này chuẩn hóa ký hiệu trong toàn bộ câu hỏi, đáp án và lời giải/ghi chú chấm của đề.', 'Nút Chuẩn hóa LaTeX trên thanh đầu trình soạn.', 'Chờ xử lý xong rồi rà soát nội dung trước khi lưu.', 'teacher-exams-editor-normalize', Sparkles),
      step('Thông tin đề', 'Cập nhật tên, môn, khối lớp, thời lượng và các thông tin liên quan.', 'Sidebar bên phải.', 'Rà soát thông tin trước khi đánh dấu sẵn sàng.', 'teacher-exams-editor-info', FileText),
      step('Sẵn sàng và xem trước', 'Đánh dấu đề sẵn sàng để dùng ở phòng thi hoặc xem trước giao diện học sinh.', 'Các nút trên thanh đầu trình soạn.', 'Kiểm tra toàn bộ đề trước khi chuyển trạng thái.', 'teacher-exams-editor-actions', ClipboardCheck),
    ],
  },
  'exam-monitor': {
    pageTitle: 'Giám sát phòng thi',
    intro: 'Tạo phòng, theo dõi học sinh và xem lại các tín hiệu cần rà soát.',
    steps: [
      step('Danh sách phòng', 'Mỗi thẻ hiển thị đề, lớp, trạng thái, thời gian và số bài đã nộp.', 'Danh sách phòng thi.', 'Nút trên thẻ mở thông tin hoặc công cụ theo dõi phòng.', 'teacher-exam-monitor-list', Eye, [
        { target: 'teacher-exam-monitor-list', text: 'Xem các phòng thi và trạng thái hiện tại.' },
        { target: 'teacher-exam-monitor-list-open', text: 'Mở một phòng có sẵn để chuyển thẳng sang phần hướng dẫn theo dõi.', optional: true, interactive: true, advanceOnInteraction: true, advanceToStep: 11 },
      ]),
      step('Tạo phòng thi', 'Chọn đề sẵn sàng, lớp và thời gian để lập phòng.', 'Nút tạo phòng thi.', 'Dùng đề đã hoàn thiện trước khi mở phòng.', 'teacher-exam-monitor-create', ClipboardList, [
        { target: 'teacher-exam-monitor-create', text: 'Mở biểu mẫu tạo phòng thi.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Chọn đề thi', 'Chọn đề ở trạng thái sẵn sàng; có thể xem trước nội dung trước khi chọn.', 'Danh sách đề đã lưu trong bước 1/5.', 'Chỉ đề đã hoàn thiện mới dùng để tạo phòng.', 'teacher-exam-wizard-exam', ClipboardList, [
        { target: 'teacher-exam-wizard-exam', text: 'Chọn đề có trạng thái Sẵn sàng; đề nháp chưa thể mở phòng.', interactive: true },
        { target: 'teacher-exam-wizard-step-2', text: 'Tiếp tục sang bước nhập thông tin phòng.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ], 'teacher-exam-wizard-close'),
      step('Thông tin phòng', 'Điền tên, xác nhận môn thi, thêm hướng dẫn cho học sinh và chọn lớp dự thi.', 'Các trường nhập trong bước 2/5.', 'Cần có tên phòng và chọn ít nhất một lớp mới sang bước tiếp theo.', 'teacher-exam-wizard-room-title', Users, [
        { target: 'teacher-exam-wizard-room-title', text: 'Đặt tên để giáo viên và học sinh nhận diện phòng trong danh sách.', interactive: true },
        { target: 'teacher-exam-wizard-room-subject', text: 'Môn được điền theo đề hoặc môn chung của lớp đã chọn. Danh sách chỉ cho chọn môn được phân công.', interactive: true },
        { target: 'teacher-exam-wizard-instructions', text: 'Ghi lưu ý hoặc cách làm bài; nội dung này được hiển thị cho học sinh trước khi bắt đầu.', interactive: true },
        { target: 'teacher-exam-wizard-classes', text: 'Chọn một hoặc nhiều lớp tham gia. Phòng cần ít nhất một lớp.', interactive: true },
        { target: 'teacher-exam-wizard-step-3', text: 'Khi đã nhập tên và chọn lớp, chuyển sang bước đặt lịch thi.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ], 'teacher-exam-wizard-step-1'),
      step('Lịch thi', 'Đặt thời điểm bắt đầu dự kiến và thời lượng làm bài cho mỗi học sinh.', 'Ngày giờ và thời lượng trong bước 3/5.', 'Giáo viên chủ động mở và đóng phòng.', 'teacher-exam-wizard-schedule', CalendarDays, [
        { target: 'teacher-exam-wizard-schedule', text: 'Thiết lập thời điểm bắt đầu và số phút làm bài.', interactive: true },
        { target: 'teacher-exam-wizard-step-4', text: 'Tiếp tục sang bước chọn quy tắc.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ], 'teacher-exam-wizard-step-2'),
      step('Quy tắc làm bài và thiết bị', 'Chọn cách học sinh làm bài và các thiết bị cần kiểm tra trước khi thi.', 'Quy tắc làm bài và quyền webcam/micro ở bước 4/5.', 'Webcam/micro chỉ được kiểm tra khi vào thi; bật quyền không đồng nghĩa đã bật giám sát.', 'teacher-exam-wizard-answer-rules', ShieldCheck, [
        { target: 'teacher-exam-wizard-answer-rules', text: 'Trộn câu hỏi sẽ xáo thứ tự câu trong từng phần. Cho quay lại để học sinh trở về câu trước; cho nộp sớm để nộp trước khi hết giờ. Nếu tắt nộp sớm, bài tự nộp khi hết giờ.' },
        { target: 'teacher-exam-wizard-device-rules', text: 'Yêu cầu webcam/micro chỉ kiểm tra hoặc xin quyền trước khi thi. Muốn ghi nhận khuôn mặt hay giọng nói, bật riêng mục tương ứng bên dưới.' },
      ], 'teacher-exam-wizard-step-3'),
      step('Sự kiện được ghi nhận', 'Chọn những dấu hiệu hệ thống ghi lại trong lúc học sinh làm bài.', 'Các mục ghi nhận sự kiện ở bước 4/5.', 'Nhật ký giúp giáo viên xem lại diễn biến; sự kiện không tự kết luận học sinh vi phạm.', 'teacher-exam-wizard-monitor-tab', Eye, [
        { target: 'teacher-exam-wizard-monitor-tab', text: 'Ghi lại khi học sinh chuyển tab, rời cửa sổ hoặc thoát toàn màn hình.' },
        { target: 'teacher-exam-wizard-monitor-connection', text: 'Ghi lại thời điểm mất và khôi phục kết nối mạng.' },
        { target: 'teacher-exam-wizard-monitor-face', text: 'Ghi nhận khi không thấy mặt hoặc thấy nhiều khuôn mặt liên tục ít nhất 3 giây. Video được phân tích ngay trên thiết bị.' },
        { target: 'teacher-exam-wizard-monitor-speech', text: 'Ghi nhận thời điểm và thời lượng có hoạt động giọng nói; không lưu âm thanh.' },
      ]),
      step('Kiểm tra vật thể bằng AI', 'Bật riêng nếu muốn hệ thống hỗ trợ phát hiện vật thể đáng chú ý trong phòng thi.', 'Tùy chọn kiểm tra vật thể ở bước 4/5.', 'AI chỉ đưa ra gợi ý để giáo viên xem xét, không tự kết luận vi phạm.', 'teacher-exam-wizard-monitor-objects', ShieldCheck, [
        { target: 'teacher-exam-wizard-monitor-objects', text: 'Video được kiểm tra ngay trên thiết bị, không gửi cả video lên mạng. Nếu vật thể đáng chú ý xuất hiện đủ lâu, hệ thống chỉ gửi ảnh chụp phần đó để AI kiểm tra. Ảnh được nhận diện là điện thoại hoặc chưa rõ sẽ lưu để thầy/cô xem lại, rồi tự xóa sau 5 ngày kể từ khi học sinh nộp bài. Ảnh máy tính không lưu.' },
      ]),
      step('Ngưỡng cảnh báo', 'Chọn số sự kiện cần đạt trước khi phiên thi được chuyển sang trạng thái cần giáo viên xem xét.', 'Ngưỡng cảnh báo ở bước 4/5.', 'Đây là tín hiệu cần kiểm tra thêm, không phải kết luận vi phạm.', 'teacher-exam-wizard-warning-threshold', ShieldCheck, [
        { target: 'teacher-exam-wizard-warning-threshold', text: 'Chọn ngưỡng sự kiện tab/cửa sổ/kết nối để hệ thống báo giáo viên xem lại.' },
        { target: 'teacher-exam-wizard-step-5', text: 'Bấm Tiếp để kiểm tra lại thông tin và quy tắc phòng thi.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Xác nhận thông tin phòng', 'Đối chiếu hai bảng. Nút Tạo phòng sẽ lưu phòng thật; Tiếp sẽ mở màn hình mẫu, không tạo phòng.', 'Hai bảng tổng kết và nút Tạo phòng trong bước 5/5.', 'Chỉ nút Tạo phòng mới lưu phòng thi thật. Tiếp tục hướng dẫn sẽ mở dữ liệu minh họa.', 'teacher-exam-wizard-summary-info', ClipboardCheck, [
        { target: 'teacher-exam-wizard-summary-info', text: 'Đối chiếu thông tin đề và phòng.', },
        { target: 'teacher-exam-wizard-summary-rules', text: 'Kiểm tra kỹ các quy tắc đã chọn.', },
        { target: 'teacher-exam-wizard-create', text: 'Nút này lưu phòng thật. Bấm Tiếp để chỉ xem dữ liệu mẫu.', interactive: true },
      ], 'teacher-exam-wizard-step-4'),
      step('Màn hình phòng thi trực tiếp', 'Đây là giao diện theo dõi phòng thi. Hai khối được làm sáng cho biết lịch làm bài và nội dung đề.', 'Khối Lịch thi và Đề thi trong phần tổng quan.', 'Xem ngày giờ, thời lượng, cấu trúc đề và hướng dẫn trước khi xem phiên làm bài.', 'teacher-exam-monitor-room', FileText, [
        { target: 'teacher-exam-monitor-room', text: 'Đây là trang theo dõi phòng thi. Khối Lịch thi cho biết thời gian; khối Đề thi cho biết cấu trúc và hướng dẫn.', spotlightTargets: ['teacher-exam-monitor-schedule-card', 'teacher-exam-monitor-exam-card'] },
      ]),
      step('Danh sách học sinh', 'Xem trạng thái làm bài, thời điểm nộp và học sinh cần giáo viên xem lại.', 'Bảng danh sách học sinh của phòng.', 'Mở Nhật ký học sinh để xem các lần ghi nhận.', 'teacher-exam-monitor-students', Users),
      step('Mở nhật ký học sinh', 'Nhật ký cho biết sự kiện và thời điểm xảy ra; đây là dữ liệu minh họa.', 'Tab Nhật ký học sinh.', 'Bấm tab để xem nhật ký của từng học sinh mẫu.', 'teacher-exam-monitor-events-tab', Eye, [
        { target: 'teacher-exam-monitor-events-tab', text: 'Mở tab Nhật ký học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Mở chi tiết học sinh', 'Mở một phiên làm bài để xem nhật ký hoạt động và kết quả kiểm tra vật thể.', 'Nút Xem chi tiết trong danh sách nhật ký.', 'Chỉ xem lại thông tin; không thay đổi bài làm của học sinh.', 'teacher-exam-monitor-session-details', Eye, [
        { target: 'teacher-exam-monitor-session-details', text: 'Mở chi tiết một học sinh để xem nhật ký và kết quả kiểm tra vật thể.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Xem kết quả nhận diện', 'Xem loại vật thể, độ tin cậy và nhận xét ở cột Kiểm tra vật thể. Đây là gợi ý để giáo viên xem lại, không phải kết luận vi phạm.', 'Cột Kiểm tra vật thể trong chi tiết học sinh.', 'Nếu có ảnh crop, mở ảnh để kiểm tra thêm.', 'teacher-exam-monitor-object-checks', ShieldCheck, [
        { target: 'teacher-exam-monitor-object-checks', text: 'Mỗi kết quả cho biết vật thể được nhận diện, độ tin cậy và nhận xét. Thầy/cô dùng thông tin này để xem lại; đây không phải kết luận vi phạm.', spotlightTargets: ['teacher-exam-monitor-calculator-demo-result', 'teacher-exam-monitor-phone-demo-result'] },
        { target: 'teacher-exam-monitor-object-evidence-open', text: 'Mở ảnh crop nếu kết quả có ảnh; ảnh mẫu chỉ để minh họa.', optional: true, interactive: true },
      ]),
      step('Xem ảnh crop', 'Mở ảnh crop nếu có để đối chiếu kết quả. Ảnh trong phòng mẫu chỉ dùng minh họa.', 'Nút Mở ảnh crop và cửa sổ ảnh.', 'Đóng cửa sổ ảnh rồi bấm Hoàn tất. Trong phòng thi thật, ảnh điện thoại hoặc kết quả chưa rõ được lưu để thầy/cô xem lại và tự xóa sau 5 ngày kể từ khi học sinh nộp bài; ảnh máy tính không lưu.', 'teacher-exam-monitor-object-checks', Eye, [
        { target: 'teacher-exam-monitor-object-checks', text: 'Cột này hiển thị kết quả và ảnh crop nếu có.' },
        { target: 'teacher-exam-monitor-object-evidence-open', text: 'Bấm Mở ảnh crop để xem ảnh.', optional: true, interactive: true },
        { target: 'teacher-exam-monitor-object-evidence-image', text: 'Ảnh crop đang mở. Đóng cửa sổ để quay lại kết quả.', optional: true },
      ]),
    ],
  },
  'exam-monitor-room': {
    pageTitle: 'Theo dõi phòng thi',
    intro: 'Xem nhanh lịch thi, danh sách học sinh và các kết quả cần rà soát.',
    steps: [
      step('Lịch thi và đề thi', 'Hai khối này tóm tắt thời gian làm bài và nội dung đề đã gắn với phòng.', 'Khối Lịch thi và khối Đề thi trong phần tổng quan.', 'Xem lại hai thông tin này trước khi theo dõi học sinh.', 'teacher-exam-monitor-room', CalendarDays, [
        { target: 'teacher-exam-monitor-room', text: 'Lịch thi cho biết ngày, giờ và thời lượng. Đề thi cho biết cấu trúc đề và hướng dẫn.', spotlightTargets: ['teacher-exam-monitor-schedule-card', 'teacher-exam-monitor-exam-card'] },
      ]),
      step('Danh sách học sinh', 'Xem trạng thái làm bài, thời điểm nộp và phiên cần giáo viên xem lại.', 'Bảng danh sách học sinh trong phần tổng quan.', 'Mở nhật ký để xem các sự kiện đã ghi nhận.', 'teacher-exam-monitor-students', Users),
      step('Mở nhật ký học sinh', 'Nhật ký ghi lại sự kiện và thời điểm xảy ra trong phiên làm bài.', 'Tab Nhật ký học sinh.', 'Chuyển sang tab để xem danh sách các phiên.', 'teacher-exam-monitor-events-tab', Eye, [
        { target: 'teacher-exam-monitor-events-tab', text: 'Mở tab Nhật ký học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Mở chi tiết học sinh', 'Mở một phiên để xem nhật ký hoạt động và kết quả kiểm tra vật thể.', 'Nút Xem chi tiết trong danh sách nhật ký.', 'Chỉ xem lại dữ liệu, không thay đổi bài làm.', 'teacher-exam-monitor-session-details', FileText, [
        { target: 'teacher-exam-monitor-session-details', text: 'Mở chi tiết một học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Kiểm tra vật thể', 'Xem loại vật thể, độ tin cậy, nhận xét và ảnh crop nếu có. Kết quả là gợi ý để giáo viên xem lại.', 'Cột Kiểm tra vật thể trong chi tiết học sinh.', 'AI không tự kết luận học sinh vi phạm.', 'teacher-exam-monitor-object-checks', ShieldCheck, [
        { target: 'teacher-exam-monitor-object-checks', text: 'Mỗi kết quả cho biết vật thể được nhận diện, độ tin cậy và nhận xét. Thầy/cô dùng thông tin này để xem lại; đây không phải kết luận vi phạm.', spotlightTargets: ['teacher-exam-monitor-calculator-demo-result', 'teacher-exam-monitor-phone-demo-result'] },
        { target: 'teacher-exam-monitor-object-evidence-open', text: 'Mở ảnh crop nếu kết quả có ảnh; ảnh mẫu chỉ để minh họa.', optional: true, interactive: true },
      ]),
    ],
  },
  'exam-monitor-journal': {
    pageTitle: 'Nhật ký phòng thi',
    intro: 'Xem sự kiện của học sinh và mở kết quả cần giáo viên kiểm tra.',
    steps: [
      step('Mở nhật ký học sinh', 'Nhật ký cho biết sự kiện và thời điểm xảy ra trong phiên làm bài.', 'Tab Nhật ký học sinh.', 'Mở tab để xem danh sách các phiên.', 'teacher-exam-monitor-events-tab', Eye, [
        { target: 'teacher-exam-monitor-events-tab', text: 'Mở tab Nhật ký học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Danh sách nhật ký', 'Xem trạng thái từng phiên và các sự kiện hệ thống đã ghi nhận.', 'Danh sách phiên trong nhật ký học sinh.', 'Chọn một phiên có nút Xem chi tiết để mở thêm thông tin.', 'teacher-exam-monitor-events', ClipboardList),
      step('Mở chi tiết học sinh', 'Mở phiên làm bài để xem các ghi nhận cụ thể.', 'Nút Xem chi tiết trong danh sách.', 'Thao tác này chỉ mở thông tin, không sửa bài làm.', 'teacher-exam-monitor-session-details', Eye, [
        { target: 'teacher-exam-monitor-session-details', text: 'Mở chi tiết một học sinh.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Nhật ký hoạt động', 'Xem loại sự kiện, số lần và thời điểm ghi nhận trong phiên.', 'Khối Nhật ký hoạt động trong bảng chi tiết.', 'Các ghi nhận cần được xem trong hoàn cảnh cụ thể.', 'teacher-exam-monitor-selected-session-activity', ClipboardList),
      step('Kiểm tra vật thể', 'Xem loại vật thể, độ tin cậy, nhận xét và ảnh crop nếu có.', 'Cột Kiểm tra vật thể trong bảng chi tiết.', 'Thông tin chỉ hỗ trợ giáo viên xem xét; AI không tự kết luận vi phạm.', 'teacher-exam-monitor-object-checks', ShieldCheck, [
        { target: 'teacher-exam-monitor-object-checks', text: 'Mỗi kết quả cho biết vật thể được nhận diện, độ tin cậy và nhận xét. Mở Nhận xét để đọc mô tả; đây là thông tin để thầy/cô xem lại.', spotlightTargets: ['teacher-exam-monitor-calculator-demo-result', 'teacher-exam-monitor-phone-demo-result'] },
        { target: 'teacher-exam-monitor-object-evidence-open', text: 'Bấm Mở ảnh crop nếu muốn đối chiếu ảnh.', optional: true, interactive: true },
        { target: 'teacher-exam-monitor-object-evidence-image', text: 'Đây là ảnh minh họa; không phải ảnh của học sinh.', optional: true },
      ]),
    ],
  },
  'ai-grading': {
    pageTitle: 'Chấm bài',
    intro: 'Mở bài nộp, rà đáp án, lưu điểm rồi công bố sau khi kiểm tra.',
    steps: [
      step('Bài tập và bài kiểm tra', 'Chọn loại bài cần chấm; mỗi tab có danh sách bài nộp riêng.', 'Hai tab trên đầu trang.', 'Chuyển tab để mở danh sách bài tập hoặc phòng thi.', 'teacher-ai-grading-tabs', ClipboardList, [
        { target: 'teacher-ai-grading-tab-assignments', text: 'Xem bài tập được giao và trạng thái nộp.' },
        { target: 'teacher-ai-grading-tab-exams', text: 'Xem bài kiểm tra và các yêu cầu phúc khảo.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Chọn bài cần chấm', 'Danh sách hiển thị số bài đã nộp, đã chấm và yêu cầu phúc khảo nếu có.', 'Danh sách bài tập hoặc bài kiểm tra.', 'Chọn một bài để xem danh sách học sinh.', 'teacher-ai-grading-queue', ClipboardList, [
        { target: 'teacher-ai-grading-queue', text: 'Mở một bài tập hoặc phòng thi.', },
        { target: 'teacher-ai-grading-item', text: 'Chọn bài để xem học sinh và bài nộp.', interactive: true, advanceOnInteraction: true, advanceOnNext: true },
      ]),
      step('Danh sách học sinh', 'Chọn một học sinh để mở bài làm và tình trạng chấm.', 'Sidebar danh sách học sinh.', 'Trắc nghiệm được hệ thống chấm theo đáp án; Câu hỏi tự luận do giáo viên chấm.', 'teacher-ai-grading-students', Users, [
        { target: 'teacher-ai-grading-students', text: 'Danh sách học sinh và trạng thái nộp bài.' },
        { target: 'teacher-ai-grading-student-item', text: 'Chọn học sinh để mở bài làm.', interactive: true },
      ]),
      step('Bài làm và điểm', 'Đọc bài làm, kiểm tra đáp án, nhập điểm và nhận xét.', 'Khu vực bài làm.', 'Gợi ý AI chỉ để tham khảo; giáo viên quyết định điểm cuối.', 'teacher-ai-grading-workspace', FileText),
      step('Lưu điểm và phúc khảo', 'Lưu hoặc cập nhật điểm sau khi rà soát. Với bài kiểm tra, xem yêu cầu phúc khảo trước khi công bố điểm.', 'Nút lưu điểm và mục phúc khảo.', 'Kiểm tra nhận xét và điểm trước khi cập nhật kết quả.', 'teacher-ai-grading-publish', ClipboardCheck, [
        { target: 'teacher-ai-grading-publish', text: 'Lưu hoặc cập nhật điểm đã rà soát.' },
        { target: 'teacher-ai-grading-appeals', text: 'Mở yêu cầu phúc khảo nếu có.', optional: true, interactive: true },
      ]),
    ],
  },
  'ai-chat': {
    pageTitle: 'Chatbot AI',
    intro: 'Hỏi trợ lý AI và xem lại hội thoại; kiểm tra nội dung trước khi dùng.',
    steps: [
      step('Lịch sử trò chuyện', 'Mở hội thoại cũ hoặc bắt đầu hội thoại mới.', 'Nút danh sách hội thoại.', 'Khi cần xem lại trao đổi.', 'shared-ai-chat-history', MessageSquare),
      step('Soạn câu hỏi', 'Gửi nội dung hoặc ảnh nếu cần thêm ngữ cảnh.', 'Khung soạn tin nhắn và nút đính kèm.', 'Khi cần tham khảo ý tưởng hoặc giải thích.', 'shared-ai-chat-composer', Sparkles),
    ],
  },
  analytics: {
    pageTitle: 'Phân tích lớp',
    intro: 'Xem tiến độ học tập của lớp và drill-down tới từng học sinh.',
    steps: [
      step('AI phân tích lớp', 'Phân tích tổng hợp điểm, mức độ hoàn thành và nội dung cần hỗ trợ; kết quả là gợi ý để giáo viên rà soát.', 'Nút AI phân tích lớp.', 'Chọn lớp và học kỳ rồi yêu cầu phân tích khi cần nhận định chi tiết.', 'teacher-analytics-analyze', Sparkles),
      step('Tiến độ học sinh', 'Các thẻ tóm tắt sĩ số, điểm trung bình và tỷ lệ nộp bài.', 'Khối tiến độ tổng hợp.', 'Dùng để nắm tình hình chung trước khi xem từng học sinh.', 'teacher-analytics-summary', BarChart3),
      step('Học sinh và biểu đồ', 'Chọn học sinh ở sidebar bên phải; biểu đồ bên trái hiển thị điểm bài tập hoặc điểm TBM.', 'Danh sách học sinh bên phải và biểu đồ bên trái.', 'Chọn một học sinh để xem dữ liệu chi tiết của bạn đó.', 'teacher-analytics-students', ChartNoAxesColumnIncreasing, [
        { target: 'teacher-analytics-chart', text: 'Biểu đồ điểm bài tập hoặc điểm TBM của học sinh đang chọn.' },
        { target: 'teacher-analytics-students', text: 'Chọn học sinh để cập nhật biểu đồ.' },
      ]),
    ],
  },
  saved: {
    pageTitle: 'Nội dung đã lưu',
    intro: 'Tìm lại nội dung đã lưu và mở mục có hành động tương ứng.',
    steps: [
      step('Tìm và lọc', 'Lọc nội dung theo từ khóa hoặc loại.', 'Thanh tìm kiếm và bộ lọc.', 'Khi muốn tìm lại một nội dung.', 'shared-saved-search', Bookmark),
      step('Mở nội dung', 'Chọn mục có điểm đến hỗ trợ hoặc xem trước nội dung.', 'Danh sách mục đã lưu.', 'Khi muốn dùng lại tài liệu.', 'shared-saved-items', BookOpen),
    ],
  },
  feedback: {
    pageTitle: 'Liên hệ và góp ý',
    intro: 'Các lựa chọn trên trang mở dịch vụ bên ngoài, không gửi ticket trong EduFlow.',
    steps: [
      step('Liên hệ hỗ trợ', 'Mở ứng dụng email để soạn thư.', 'Nút email hỗ trợ.', 'Khi cần liên hệ đội hỗ trợ.', 'shared-contact-support', MessageSquare),
      step('Khảo sát', 'Mở biểu mẫu khảo sát bên ngoài.', 'Liên kết khảo sát.', 'Khi muốn gửi góp ý qua biểu mẫu.', 'shared-contact-survey', ClipboardCheck),
    ],
  },
  profile: {
    pageTitle: 'Hồ sơ giáo viên',
    intro: 'Cập nhật thông tin tài khoản và xem hoạt động được hiển thị.',
    steps: [
      step('Thông tin cá nhân', 'Cập nhật tên hoặc ảnh đại diện nếu điều khiển được bật.', 'Khu vực thông tin tài khoản.', 'Khi cần sửa thông tin cá nhân.', 'shared-profile-details', UserRound),
      step('Hoạt động', 'Xem hoạt động gần đây và mở trang liên quan.', 'Khu vực hoạt động hồ sơ.', 'Khi cần quay lại việc gần đây.', 'shared-profile-activity', BarChart3),
      step('Bảo mật', 'Đổi mật khẩu từ phần bảo mật.', 'Khu vực đổi mật khẩu.', 'Khi cần thay mật khẩu.', 'shared-profile-security', ShieldCheck),
    ],
  },
  settings: {
    pageTitle: 'Cài đặt',
    intro: 'Tùy chọn giao diện lưu trên thiết bị; yêu cầu xóa tài khoản chỉ mở email.',
    steps: [
      step('Nền trang', 'Chọn mẫu nền hoặc đặt ảnh nền từ URL. Cỡ chữ và hiệu ứng nằm bên dưới.', 'Các mẫu nền trong mục Giao diện.', 'Khi muốn đổi hình nền ứng dụng.', 'shared-settings-appearance', Settings),
      step('Ngôn ngữ và AI', 'Đổi ngôn ngữ hoặc kiểu giải thích.', 'Các bộ chọn ngôn ngữ và AI.', 'Khi muốn thay đổi cách sử dụng.', 'shared-settings-language', Sparkles),
      step('Bảo mật tài khoản', 'Đổi mật khẩu trong ứng dụng; yêu cầu xóa chỉ mở email, không xóa tài khoản.', 'Khu vực bảo mật.', 'Khi cần quản lý mật khẩu.', 'shared-settings-security', ShieldCheck),
    ],
  },
};

const tours: Record<GuideRole, TourMap> = {
  student: studentTours,
  lecturer: lecturerTours,
};

export function getGuidePageKey(
  role: GuideRole,
  page: Page,
  subjectSelected = false,
  subjectView: 'lesson' | 'assignment' | 'exam' = 'lesson',
): GuidePageKey {
  if (role === 'student'  && page === 'my-classes'  && subjectSelected) {
    if (subjectView === 'assignment') return 'my-classes-subject-assignments';
    if (subjectView === 'exam') return 'my-classes-subject-exams';
    return 'my-classes-subject-lessons';
  }
  return page;
}

export function getPageTour(role: GuideRole, page: GuidePageKey): PageTour | null {
  return tours[role][page] ?? null;
}
