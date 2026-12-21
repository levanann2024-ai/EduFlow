const pdfPrintClass = 'pdf-content-print';
const pdfPrintTargetClass = 'pdf-print-content';

type PrintDocument = {
  title: string;
  body: {
    classList: Pick<DOMTokenList, 'add' | 'remove'>;
  };
  getElementById: (id: string) => HTMLElement | null;
};

type PrintWindow = Pick<Window, 'addEventListener' | 'removeEventListener' | 'print'>;

export function printPdfContent(
  title: string,
  contentId: string,
  printWindow: PrintWindow = window,
  printDocument: PrintDocument = document,
) {
  const content = printDocument.getElementById(contentId);
  if (!content) throw new Error('Không tìm thấy nội dung cần xuất PDF.');

  const previousTitle = printDocument.title;
  const safeTitle = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .slice(0, 120);

  const cleanup = () => {
    printDocument.body.classList.remove(pdfPrintClass);
    content.classList.remove(pdfPrintTargetClass);
    printDocument.title = previousTitle;
    printWindow.removeEventListener('afterprint', cleanup);
  };

  printDocument.body.classList.add(pdfPrintClass);
  content.classList.add(pdfPrintTargetClass);
  printDocument.title = safeTitle || 'EduFlow';
  printWindow.addEventListener('afterprint', cleanup, { once: true });

  try {
    printWindow.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}

export function printLessonPlanPdf(title: string) {
  printPdfContent(title, 'lesson-plan-pdf');
}
