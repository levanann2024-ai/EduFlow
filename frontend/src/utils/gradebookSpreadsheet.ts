export type ImportedGradeRow = {
  rowNumber: number;
  studentNumber: string;
  fullName: string;
  scores: (number | null)[];
};

export type GradebookSpreadsheetResult = {
  records: ImportedGradeRow[];
  errors: string[];
};

const scoreHeaderAliases = [
  ['cc1', 'tx1', 'thuongxuyen1', 'diemthuongxuyen1', 'diemcc1'],
  ['cc2', 'tx2', 'thuongxuyen2', 'diemthuongxuyen2', 'diemcc2'],
  ['cc3', 'tx3', 'thuongxuyen3', 'diemthuongxuyen3', 'diemcc3'],
  ['cc4', 'tx4', 'thuongxuyen4', 'diemthuongxuyen4', 'diemcc4'],
  ['giuaky', 'diemgiuaky', 'gk', 'diemgk'],
  ['cuoiky', 'diemcuoiky', 'ck', 'diemck'],
];

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLocaleLowerCase('vi')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function headerKind(value: unknown): 'studentNumber' | 'fullName' | number | null {
  const header = normalizeHeader(value);
  if (['mahocsinh', 'masohs', 'mahs', 'masinhvien', 'studentid', 'studentnumber'].includes(header)) {
    return 'studentNumber';
  }
  if (['hovaten', 'hoten', 'tenhocsinh', 'hotenhocsinh', 'fullname', 'studentname'].includes(header)) {
    return 'fullName';
  }
  const scoreIndex = scoreHeaderAliases.findIndex((aliases) => aliases.includes(header));
  return scoreIndex < 0 ? null : scoreIndex;
}

function cellText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim();
}

function parseScore(value: unknown): number | null | 'invalid' {
  if (value === null || value === undefined || (typeof value === 'string'  && value.trim() === '')) return null;
  const numeric = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Number(value.trim().replace(',', '.'))
      : Number.NaN;
  return Number.isFinite(numeric)  && numeric >= 0  && numeric <= 10 ? numeric : 'invalid';
}

export function parseGradebookSpreadsheet(rows: unknown[][]): GradebookSpreadsheetResult {
  const errors: string[] = [];
  const headerRowIndex = rows.slice(0, 10).findIndex((row) => {
    const kinds = row.map(headerKind);
    return kinds.some((kind) => kind === 'studentNumber' || kind === 'fullName')
       && kinds.some((kind) => typeof kind === 'number');
  });

  if (headerRowIndex < 0) {
    return {
      records: [],
      errors: ['Không tìm thấy hàng tiêu đề. Cần có cột Mã học sinh hoặc Họ và tên cùng ít nhất một cột điểm.'],
    };
  }

  const headers = rows[headerRowIndex].map(headerKind);
  const studentNumberColumn = headers.indexOf('studentNumber');
  const fullNameColumn = headers.indexOf('fullName');
  const scoreColumns = scoreHeaderAliases.map((_, scoreIndex) => headers.indexOf(scoreIndex));
  const seenRecords = new Set<string>();
  const records: ImportedGradeRow[] = [];

  rows.slice(headerRowIndex + 1).forEach((row, index) => {
    const studentNumber = studentNumberColumn < 0 ? '' : cellText(row[studentNumberColumn]);
    const fullName = fullNameColumn < 0 ? '' : cellText(row[fullNameColumn]);
    if (!studentNumber  && !fullName) return;

    const rowNumber = headerRowIndex + index + 2;
    const identity = studentNumber
      ? `id:${normalizeHeader(studentNumber)}`
      : `name:${normalizeHeader(fullName)}`;
    if (seenRecords.has(identity)) {
      errors.push(`Dòng ${rowNumber}: học sinh bị lặp trong file Excel.`);
      return;
    }
    seenRecords.add(identity);

    const scores = scoreColumns.map((columnIndex, scoreIndex) => {
      if (columnIndex < 0) return null;
      const score = parseScore(row[columnIndex]);
      if (score === 'invalid') {
        errors.push(`Dòng ${rowNumber}: điểm ${['CC 1', 'CC 2', 'CC 3', 'CC 4', 'Giữa kỳ', 'Cuối kỳ'][scoreIndex]} phải là số từ 0 đến 10.`);
        return null;
      }
      return score;
    });

    records.push({ rowNumber, studentNumber, fullName, scores });
  });

  return { records, errors };
}
