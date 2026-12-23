type AssessmentEditorKind = 'exam' | 'assignment';
type DemoQuestionType = 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';

const demoSections: Array<{
  type: DemoQuestionType;
  sectionTitle: string;
  questionTitle: string;
  points: string;
}> = [
  {
    type: 'multiple-choice',
    sectionTitle: 'Phần I: Trắc nghiệm nhiều phương án lựa chọn',
    questionTitle: 'Chọn một phương án đúng',
    points: '2.5',
  },
  {
    type: 'true-false',
    sectionTitle: 'Phần II: Trắc nghiệm lựa chọn đúng sai',
    questionTitle: 'Xác định đúng hoặc sai',
    points: '2.5',
  },
  {
    type: 'short-answer',
    sectionTitle: 'Phần III: Câu hỏi trắc nghiệm trả ngắn',
    questionTitle: 'Điền đáp án ngắn',
    points: '2.5',
  },
  {
    type: 'essay',
    sectionTitle: 'Phần IV: Câu hỏi tự luận',
    questionTitle: 'Trình bày lời giải',
    points: '2.5',
  },
];

function answerInstructions(type: DemoQuestionType) {
  if (type === 'multiple-choice') {
    return (
      <>
        <p className="text-sm font-medium text-slate-700">Phương án - chọn đáp án đúng</p>
        <div className="mt-2 space-y-2">
          {['A', 'B', 'C', 'D'].map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input
                type="radio"
                name="exam-answer-tour-demo-correct-option"
                defaultChecked={option === 'A'}
                aria-label={`Chọn phương án ${option} là đáp án đúng`}
                className="accent-blue-700"
              />
              <span className="w-5 text-sm text-slate-500">{option}.</span>
              <input
                type="text"
                aria-label={`Nội dung phương án ${option}`}
                placeholder={`Nhập phương án ${option}`}
                className="input-field h-9 min-w-0 flex-1 text-sm"
              />
            </label>
          ))}
        </div>
      </>
    );
  }

  if (type === 'true-false') {
    return (
      <>
        <p className="text-sm font-medium text-slate-700">Các nhận định - chọn Đúng hoặc Sai cho từng nhận định</p>
        <div className="mt-2 space-y-2">
          {['a', 'b', 'c', 'd'].map((statement) => (
            <div key={statement} className="flex items-center gap-2">
              <select
                aria-label={`Đáp án nhận định ${statement}`}
                defaultValue=""
                className="input-field h-9 w-24 shrink-0 text-sm"
              >
                <option value="" disabled>Chọn</option>
                <option value="true">Đúng</option>
                <option value="false">Sai</option>
              </select>
              <span className="w-5 text-sm text-slate-500">{statement}.</span>
              <input
                type="text"
                aria-label={`Nội dung nhận định ${statement}`}
                placeholder={`Nhập nhận định ${statement}`}
                className="input-field h-9 min-w-0 flex-1 text-sm"
              />
            </div>
          ))}
        </div>
      </>
    );
  }

  if (type === 'short-answer') {
    return (
      <label className="block text-sm font-medium text-slate-700">
        Đáp án đúng
        <textarea
          rows={2}
          placeholder="Nhập đáp án của đề bài"
          className="input-field mt-1.5 text-sm"
        />
      </label>
    );
  }

  return (
    <label className="block text-sm font-medium text-slate-700">
      Đáp án / hướng dẫn chấm
      <textarea
        rows={5}
        placeholder="Ghi đáp án mẫu hoặc hướng dẫn chấm bài"
        className="input-field mt-1.5 text-sm"
      />
    </label>
  );
}

export function ExamAnswerTourDemo({ kind }: { kind: AssessmentEditorKind }) {
  const targetPrefix = kind === 'assignment'
    ? 'teacher-assignment-tour-demo'
    : 'teacher-exams-tour-demo';

  return (
    <div className="exam-answer-tour-demo absolute inset-3 z-20 min-h-0 gap-3 overflow-y-auto rounded-xl border border-slate-200 bg-slate-100 p-3 lg:overflow-hidden lg:grid-cols-[240px_minmax(0,1fr)_250px]">
      <aside data-guide-target={`${targetPrefix}-sidebar`} className="min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Câu hỏi (4)</h3>
          <span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-800">+ Thêm phần</span>
        </div>
        <div className="space-y-3">
          {demoSections.map((section, index) => (
            <section
              key={section.type}
              data-demo-type={section.type}
              data-guide-target={`${targetPrefix}-section-${section.type}`}
              className="rounded-lg border border-slate-200 p-2"
            >
              <h4 className="text-xs font-bold leading-5 text-blue-800">{section.sectionTitle}</h4>
              <p className="mb-1 text-[0.6875rem] text-slate-500">1 câu · {section.points} điểm</p>
              <div
                data-guide-target={`${targetPrefix}-question-${section.type}`}
                className="rounded-md border border-blue-100 bg-slate-50 px-2 py-2 text-xs text-slate-700"
              >
                Câu 1. {section.questionTitle}
              </div>
              <span className="sr-only">Phần {index + 1}</span>
            </section>
          ))}
        </div>
      </aside>

      <section className="min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-blue-700">Môi trường giáo viên</p>
            <h3 className="font-semibold text-slate-950">Chỉnh sửa câu hỏi 1</h3>
          </div>
          <span className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600">Câu demo · Không lưu</span>
        </div>

        <label
          data-guide-target={`${targetPrefix}-question-content`}
          className="block text-sm font-medium text-slate-700"
        >
          Nội dung câu hỏi
          <textarea
            rows={3}
            placeholder="Nhập nội dung câu hỏi..."
            className="input-field mt-1.5 text-sm"
          />
        </label>

        {demoSections.map((section) => (
          <div
            key={section.type}
            data-answer-demo-type={section.type}
            className="exam-answer-tour-form mt-4 rounded-lg border border-slate-200 p-3"
          >
            <div
              data-guide-target={`${targetPrefix}-answer-${section.type}`}
              className="rounded-md"
            >
              {answerInstructions(section.type)}
            </div>
            <label className="mt-4 block max-w-36 text-sm font-medium text-slate-700">
              Điểm
              <input type="number" defaultValue={section.points} className="input-field mt-1.5 h-9 text-sm" />
            </label>
            <label className="mt-3 block text-sm font-medium text-slate-700">
              Lời giải / ghi chú chấm
              <textarea rows={2} placeholder="Nhập lời giải hoặc ghi chú chấm..." className="input-field mt-1.5 text-sm" />
            </label>
          </div>
        ))}
      </section>

      <aside data-guide-target={`${targetPrefix}-info`} className="min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3">
        <h3 className="text-sm font-semibold text-slate-900">Thông tin {kind === 'assignment' ? 'bài tập' : 'đề'}</h3>
        <dl className="mt-3 space-y-3 text-xs">
          <div><dt className="font-medium text-slate-600">Tên</dt><dd className="mt-1 h-8 rounded-md border border-slate-200 bg-slate-50" /></div>
          <div><dt className="font-medium text-slate-600">Môn học</dt><dd className="mt-1 h-8 rounded-md border border-slate-200 bg-slate-50" /></div>
          <div><dt className="font-medium text-slate-600">Khối lớp</dt><dd className="mt-1 h-8 rounded-md border border-slate-200 bg-slate-50" /></div>
          <div><dt className="font-medium text-slate-600">Thời gian (phút)</dt><dd className="mt-1 h-8 rounded-md border border-slate-200 bg-slate-50" /></div>
        </dl>
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
          <p>4 câu · 10 điểm</p>
          <p>Trạng thái: Bản nháp</p>
        </div>
      </aside>
    </div>
  );
}
