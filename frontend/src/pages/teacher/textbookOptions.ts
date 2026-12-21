export const textbookSeries = [
  'Kết nối tri thức với cuộc sống',
  'Chân trời sáng tạo',
  'Cánh Diều',
];

export const textbookVolumes = [
  { value: '', label: 'Không chọn' },
  { value: 'Tập 1', label: 'Tập 1' },
  { value: 'Tập 2', label: 'Tập 2' },
] as const;

export const textbookSubjects = [
  'Toán',
  'Ngữ văn',
  'Tiếng Việt',
  'Tiếng Anh',
  'Lịch sử và Địa lí',
  'Khoa học tự nhiên',
  'Vật lí',
  'Hóa học',
  'Sinh học',
  'Lịch sử',
  'Địa lí',
  'Khoa học',
  'Công nghệ',
  'Tin học',
  'Giáo dục công dân',
  'Giáo dục kinh tế và pháp luật',
  'Âm nhạc',
  'Mĩ thuật',
  'Hoạt động trải nghiệm',
];

export function getTextbookSubjectOptions(assignedSubjects: readonly string[]): string[] {
  return [...new Set([
    ...textbookSubjects,
    ...assignedSubjects.filter((subject) => subject.trim()),
  ])];
}
