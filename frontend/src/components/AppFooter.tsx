export function AppFooter() {
  return (
    <footer className="shrink-0 border-t border-blue-100 bg-gradient-to-r from-blue-50 via-sky-50 to-indigo-50">
      <div className="mx-auto flex w-full max-w-[1480px] flex-col gap-3 px-3 py-4 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-5 md:pb-4 lg:flex-row lg:items-center lg:justify-between lg:px-8">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <img src="/eduflow-mark.png" alt="" className="h-8 w-8 shrink-0 rounded-lg" />
            <div>
              <p className="text-sm font-bold text-slate-900">EduFlow</p>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Hệ thống hỗ trợ dạy và học có tích hợp trí tuệ nhân tạo.
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-2 text-xs leading-5 text-slate-600 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
          <div>
            <p className="font-semibold text-slate-700">Đơn vị phát triển:</p>
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              <li>Lê Văn An – Lớp 11A2</li>
              <li>THPT Trần Phú – Hoàn Kiếm</li>
              <li>Năm học 2026–2027</li>
            </ul>
          </div>
          <p className="shrink-0 text-slate-500">© 2026 EduFlow.</p>
        </div>
      </div>
    </footer>
  );
}
