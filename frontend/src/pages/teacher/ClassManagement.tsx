import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, BookOpenCheck, Plus, Search, Star, UserPlus, Users, X } from 'lucide-react';
import { getClass, listClasses, listClassSubjects, type SchoolClass } from '@/api/schoolApi';
import { TeacherClassAssignments } from '@/pages/teacher/TeacherClassAssignments';
import { TeacherClassGradebook } from '@/pages/teacher/TeacherClassGradebook';
import { HomeroomClassOverview } from '@/pages/teacher/HomeroomClassOverview';

const tabs = [
  { id: 'overview', label: 'Thông tin chung', icon: BookOpen },
  { id: 'assignments', label: 'Kiểm tra bài tập', icon: BookOpen },
] as const;

type ClassTab = (typeof tabs)[number]['id'];
type HomeroomTab = 'teaching-subjects' | 'all-subjects';

interface DemoStudent {
  id: string;
  fullName: string;
}

interface DemoClass {
  id: string;
  name: string;
  grade: string;
  students: DemoStudent[];
}

function studentNamesFromText(value: string): string[] {
  return value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
}

function ErrorMessage({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="mt-3 font-semibold underline underline-offset-2">
        Thử tải lại
      </button>
    </div>
  );
}

function DemoClassDetail({
  classroom,
  onBack,
  onAddStudents,
}: {
  classroom: DemoClass;
  onBack: () => void;
  onAddStudents: (names: string[]) => void;
}) {
  const [studentNames, setStudentNames] = useState('');
  const [studentError, setStudentError] = useState('');

  const addStudents = () => {
    const names = studentNamesFromText(studentNames);
    if (names.length === 0) {
      setStudentError('Nhập ít nhất một tên học sinh.');
      return;
    }
    onAddStudents(names);
    setStudentNames('');
    setStudentError('');
  };

  return (
    <div className="space-y-5 animate-fadeIn pb-12">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-blue-700">
        <ArrowLeft className="h-4 w-4" /> Quay lại danh sách lớp
      </button>
      <section className="rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 text-sm text-violet-900">
        Đây là lớp demo trên giao diện. Danh sách này chưa tạo tài khoản và chưa được lưu lên hệ thống.
      </section>
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-950">{classroom.name}</h1>
            <p className="mt-1 text-sm text-slate-500">{classroom.students.length} học sinh · Bản demo</p>
          </div>
          <span className="rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-800">Lớp demo</span>
        </div>
        <div className="grid gap-3 rounded-xl border border-slate-100 bg-slate-50 p-4 md:grid-cols-[1fr_auto] md:items-end">
          <label className="block text-sm font-medium text-slate-700">
            Thêm học sinh
            <textarea
              value={studentNames}
              onChange={(event) => setStudentNames(event.target.value)}
              placeholder={'Mỗi học sinh một dòng\nVí dụ: Nguyễn Văn An'}
              rows={3}
              className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <button type="button" onClick={addStudents} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            <UserPlus className="h-4 w-4" /> Thêm vào lớp
          </button>
          {studentError  && <p role="alert" className="text-sm text-rose-700 md:col-span-2">{studentError}</p>}
        </div>
        {classroom.students.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">Chưa có học sinh. Thêm tên ở trên để xem danh sách demo.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-left text-sm">
              <thead className="border-y border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr><th className="p-3">STT</th><th className="p-3">Họ và tên</th><th className="p-3">Tài khoản</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classroom.students.map((student, index) => (
                  <tr key={student.id}>
                    <td className="p-3 text-slate-500">{index + 1}</td>
                    <td className="p-3 font-semibold text-slate-900">{student.fullName}</td>
                    <td className="p-3 text-slate-500">Chưa tạo</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function AddDemoClassCard({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-h-[228px] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-300 bg-white p-5 text-center transition hover:border-blue-500 hover:bg-blue-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
    >
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-100 text-blue-700 transition group-hover:scale-105 group-hover:bg-blue-200">
        <Plus aria-hidden="true" className="h-10 w-10" strokeWidth={2.5} />
      </span>
      <span className="mt-4 text-lg font-bold text-slate-900">Thêm lớp demo</span>
      <span className="mt-1 max-w-56 text-sm leading-5 text-slate-500">Tạo lớp và danh sách học sinh mẫu, chưa tạo tài khoản</span>
    </button>
  );
}

function classAverageStyle(average: number | null | undefined) {
  if (average === null || average === undefined) return 'text-slate-400';
  if (average < 5) return 'text-rose-600';
  if (average < 7) return 'text-amber-500';
  if (average < 9) return 'text-emerald-600';
  return 'text-blue-600';
}

function ClassDetailView({ classId, onBack }: { classId: string; onBack: () => void }) {
  const [classData, setClassData] = useState<SchoolClass | null>(null);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [classError, setClassError] = useState('');
  const [loadingClass, setLoadingClass] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [activeTab, setActiveTab] = useState<ClassTab>('overview');
  const [activeHomeroomTab, setActiveHomeroomTab] = useState<HomeroomTab>('teaching-subjects');

  useEffect(() => {
    setActiveHomeroomTab('teaching-subjects');
  }, [classId]);

  useEffect(() => {
    let active = true;
    setClassData(null);
    setSubjects([]);
    setClassError('');
    setLoadingClass(true);

    Promise.all([getClass(classId), listClassSubjects(classId)])
      .then(([result, assignedSubjects]) => {
        if (active) {
          setClassData(result);
          setSubjects(assignedSubjects);
        }
      })
      .catch((error: unknown) => {
        if (active) setClassError(error instanceof Error ? error.message : 'Không thể tải thông tin lớp.');
      })
      .finally(() => {
        if (active) setLoadingClass(false);
      });

    return () => {
      active = false;
    };
  }, [classId, reloadKey]);

  if (loadingClass) {
    return (
      <div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Đang tải thông tin lớp...
      </div>
    );
  }

  if (classError || !classData) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-blue-600">
          <ArrowLeft className="h-4 w-4" /> Quay lại danh sách lớp
        </button>
        <ErrorMessage
          message={classError || 'Không tìm thấy lớp trong phạm vi truy cập.'}
          onRetry={() => setReloadKey((key) => key + 1)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-blue-700">
          <ArrowLeft className="h-4 w-4" /> Quay lại lớp
        </button>
        <nav aria-label="Điều hướng lớp học" className="flex flex-wrap items-center gap-2">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={activeTab === id ? 'page' : undefined}
              onClick={() => setActiveTab(id)}
              data-guide-target={id === 'assignments' ? 'teacher-class-assignments-tab' : undefined}
              className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
                activeTab === id
                  ? 'bg-blue-600 text-white shadow-sm hover:bg-blue-700'
                  : 'border border-blue-100 bg-blue-50 text-blue-700 hover:bg-blue-100'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      {activeTab === 'overview'  && classData.is_homeroom  && classData.homeroom_subject  && (
        <section className="space-y-4">
          <div className="flex gap-2 overflow-x-auto border-b border-slate-200">
            {([
              { id: 'teaching-subjects', label: 'Môn chính', icon: BookOpen },
              { id: 'all-subjects', label: 'Tất cả các môn', icon: BookOpenCheck },
            ] as const).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveHomeroomTab(id)}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                  activeHomeroomTab === id
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
          {activeHomeroomTab === 'teaching-subjects' ? (
            <TeacherClassGradebook
              classId={classData.id}
              className={classData.name}
              academicYear={classData.academic_year}
              subjects={subjects.includes(classData.homeroom_subject)
                ? [
                  classData.homeroom_subject,
                  ...subjects.filter((subject) => subject !== classData.homeroom_subject),
                ]
                : subjects}
            />
          ) : (
            <HomeroomClassOverview
              classId={classData.id}
              academicYear={classData.academic_year}
              className={classData.name}
              homeroomSubject={classData.homeroom_subject}
            />
          )}
        </section>
      )}
      {activeTab === 'overview'  && !classData.is_homeroom  && (
        <TeacherClassGradebook
          classId={classData.id}
          className={classData.name}
          academicYear={classData.academic_year}
          subjects={subjects}
        />
      )}
      {activeTab === 'assignments'  && (
        <TeacherClassAssignments
          classId={classData.id}
          academicYear={classData.academic_year}
          subjects={subjects}
        />
      )}
    </div>
  );
}

export function ClassManagement() {
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [demoClasses, setDemoClasses] = useState<DemoClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [selectedDemoClassId, setSelectedDemoClassId] = useState<string | null>(null);
  const [showCreateDemoClass, setShowCreateDemoClass] = useState(false);
  const [newDemoClassName, setNewDemoClassName] = useState('');
  const [newDemoStudentNames, setNewDemoStudentNames] = useState('');
  const [demoClassError, setDemoClassError] = useState('');
  const [classQuery, setClassQuery] = useState('');
  const [selectedGrade, setSelectedGrade] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const homeroomClasses = classes.filter((classData) => classData.is_homeroom);
  const orderedClasses = [...classes].sort((first, second) =>
    Number(second.is_homeroom) - Number(first.is_homeroom)
    || first.academic_year.localeCompare(second.academic_year)
    || first.name.localeCompare(second.name, 'vi'));
  const filteredClasses = orderedClasses.filter((classData) => (
    (!selectedGrade || classData.grade === selectedGrade)
     && (!classQuery.trim()
      || `${classData.name} ${classData.code}`.toLocaleLowerCase('vi')
        .includes(classQuery.trim().toLocaleLowerCase('vi')))
  ));
  const filteredDemoClasses = demoClasses.filter((classData) => (
    (!selectedGrade || !classData.grade || classData.grade === selectedGrade)
     && (!classQuery.trim()
      || `${classData.name} demo`.toLocaleLowerCase('vi')
        .includes(classQuery.trim().toLocaleLowerCase('vi')))
  ));

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setClasses([]);

    listClasses()
      .then((result) => {
        if (active) setClasses(result);
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Không thể tải danh sách lớp.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  const selectedDemoClass = demoClasses.find((classData) => classData.id === selectedDemoClassId);
  if (selectedDemoClass) {
    return (
      <DemoClassDetail
        classroom={selectedDemoClass}
        onBack={() => setSelectedDemoClassId(null)}
        onAddStudents={(names) => setDemoClasses((current) => current.map((classData) => (
          classData.id === selectedDemoClass.id
            ? {
              ...classData,
              students: [
                ...classData.students,
                ...names.map((fullName) => ({
                  id: `demo-student-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                  fullName,
                })),
              ],
            }
            : classData
        )))}
      />
    );
  }

  if (selectedClassId) {
    return <ClassDetailView classId={selectedClassId} onBack={() => setSelectedClassId(null)} />;
  }

  const createDemoClass = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newDemoClassName.trim();
    if (!name) {
      setDemoClassError('Nhập tên lớp trước khi tạo.');
      return;
    }
    const grade = name.match(/(?:^|\D)(10|11|12)/)?.[1] ?? '';
    const demoClass: DemoClass = {
      id: `demo-class-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      grade,
      students: studentNamesFromText(newDemoStudentNames).map((fullName, index) => ({
        id: `demo-student-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        fullName,
      })),
    };
    setDemoClasses((current) => [...current, demoClass]);
    setNewDemoClassName('');
    setNewDemoStudentNames('');
    setDemoClassError('');
    setShowCreateDemoClass(false);
  };

  return (
    <div className="flex min-h-[calc(100vh-190px)] flex-col gap-4 animate-fadeIn">
      {!loading  && !error  && homeroomClasses.length > 0  && (
        <section className="flex items-center gap-3 rounded-xl border border-amber-200 bg-gradient-to-r from-amber-50 to-rose-50 px-4 py-3 text-sm text-amber-950 shadow-sm">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Star className="h-4 w-4 fill-current" />
          </span>
          <p>
            <strong>Lớp chủ nhiệm cần lưu ý:</strong>{' '}
            {homeroomClasses.map((classData) => classData.name).join(', ')}.
            Chọn lớp để nhập điểm môn được phân công hoặc xem điểm trung bình các môn.
          </p>
        </section>
      )}

      {error  && <ErrorMessage message={error} onRetry={() => setReloadKey((key) => key + 1)} />}
      {loading ? (
        <div role="status" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Đang tải danh sách lớp...
        </div>
      ) : !error ? (
        <>
      {classes.length === 0  && demoClasses.length === 0  && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          Chưa có lớp được phân công. Bạn có thể tạo lớp demo để thử giao diện; dữ liệu này chỉ tồn tại trong phiên hiện tại.
        </div>
      )}
          <section aria-label="Lọc danh sách lớp" className="flex flex-col gap-3 sm:flex-row">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Tìm theo tên hoặc mã lớp</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={classQuery}
                onChange={(event) => setClassQuery(event.target.value)}
                placeholder="Tìm theo tên lớp..."
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-800 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </label>
            <label className="flex shrink-0 items-center gap-2 text-sm font-medium text-slate-600">
              <span>Khối</span>
              <select
                value={selectedGrade}
                onChange={(event) => setSelectedGrade(event.target.value)}
                className="h-10 min-w-32 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              >
                <option value="">Tất cả</option>
                <option value="10">Khối 10</option>
                <option value="11">Khối 11</option>
                <option value="12">Khối 12</option>
              </select>
            </label>
          </section>
          {filteredClasses.length > 0 || filteredDemoClasses.length > 0 ? (
            <div data-guide-target="teacher-classes-list" data-guide-large-target className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 xl:gap-4">
          {filteredClasses.map((classData) => (
            <article
              key={classData.id}
              className="group relative isolate flex min-h-[228px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md"
            >
              <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1 ${classData.is_homeroom ? 'bg-gradient-to-r from-amber-500 to-rose-400' : 'bg-gradient-to-r from-blue-600 to-cyan-400'}`} />
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 truncate text-3xl font-extrabold tracking-tight text-slate-950">{classData.name}</h2>
                {classData.is_homeroom  && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[0.625rem] font-bold text-amber-800">
                    <Star className="h-3 w-3 fill-current" /> Chủ nhiệm
                  </span>
                )}
              </div>
              <div className="mt-3 flex items-end gap-2">
                <span className="text-sm font-medium text-slate-600">Điểm trung bình môn lớp:</span>
                <strong className={`text-4xl font-black leading-none tabular-nums ${classAverageStyle(classData.class_average)}`}>
                  {classData.class_average == null ? '—' : classData.class_average.toFixed(1)}
                </strong>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                <span className={`font-semibold ${(classData.pending_assignment_count ?? 0) > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                  {classData.pending_assignment_count ?? '—'} bài chưa hoàn thành
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                  <Users className="h-4 w-4 text-slate-400" /> {classData.student_count ?? '—'} học sinh
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedClassId(classData.id)}
                data-guide-target="teacher-class-open"
                className="mt-auto inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                Xem lớp <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </button>
            </article>
          ))}
          {filteredDemoClasses.map((classData) => (
            <article
              key={classData.id}
              className="group relative isolate flex min-h-[228px] flex-col overflow-hidden rounded-2xl border border-violet-200 bg-white p-5 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md"
            >
              <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500 to-fuchsia-400" />
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 truncate text-3xl font-extrabold tracking-tight text-slate-950">{classData.name}</h2>
                <span className="shrink-0 rounded-full bg-violet-100 px-2 py-1 text-[0.625rem] font-bold text-violet-800">DEMO</span>
              </div>
              <p className="mt-3 text-sm font-medium text-slate-500">Điểm trung bình môn lớp: <span className="text-xl font-bold text-slate-400">—</span></p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                <span className="font-semibold text-violet-700">Chưa có bài tập</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
                  <Users className="h-4 w-4 text-slate-400" /> {classData.students.length} học sinh
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDemoClassId(classData.id)}
                className="mt-auto inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2"
              >
                Xem lớp <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </button>
            </article>
          ))}
          <AddDemoClassCard onClick={() => { setDemoClassError(''); setShowCreateDemoClass(true); }} />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 xl:gap-4">
              <div className="flex min-h-[228px] flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
                Không tìm thấy lớp phù hợp với bộ lọc.
              </div>
              <AddDemoClassCard onClick={() => { setDemoClassError(''); setShowCreateDemoClass(true); }} />
            </div>
          )}
        </>
      ) : null}
      {showCreateDemoClass  && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowCreateDemoClass(false);
        }}>
          <form
            onSubmit={createDemoClass}
            className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-demo-class-title"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="create-demo-class-title" className="text-lg font-bold text-slate-950">Tạo lớp demo</h2>
                <p className="mt-1 text-sm text-slate-500">Chỉ tạo dữ liệu xem thử trong phiên này, chưa tạo tài khoản hay lưu lên hệ thống.</p>
              </div>
              <button type="button" onClick={() => setShowCreateDemoClass(false)} aria-label="Đóng" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <label className="block text-sm font-medium text-slate-700">
              Tên lớp
              <input
                autoFocus
                value={newDemoClassName}
                onChange={(event) => setNewDemoClassName(event.target.value)}
                placeholder="Ví dụ: 11A2"
                maxLength={80}
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </label>
            <label className="block text-sm font-medium text-slate-700">
              Danh sách học sinh (không bắt buộc)
              <textarea
                value={newDemoStudentNames}
                onChange={(event) => setNewDemoStudentNames(event.target.value)}
                placeholder={'Mỗi học sinh một dòng\nNguyễn Văn An\nTrần Thị Bình'}
                rows={5}
                className="mt-1.5 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </label>
            {demoClassError  && <p role="alert" className="text-sm text-rose-700">{demoClassError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreateDemoClass(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Hủy</button>
              <button type="submit" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">Tạo lớp demo</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
