export const textbookMetadataFieldNames = [
  'series',
  'subject',
  'grade',
  'volume',
  'title',
  'author',
  'publisher',
] as const;

export type TextbookMetadataField = typeof textbookMetadataFieldNames[number];
export type TextbookMetadataSourceKind = 'pdf_metadata' | 'pdf_text' | 'ocr' | 'teacher' | 'none';
export type TextbookMetadataStatus = 'system_found' | 'teacher_edited' | 'teacher_confirmed' | 'unverified';

export interface TextbookMetadataEvidence {
  extractedValue: string | null;
  finalValue: string;
  source: TextbookMetadataSourceKind;
  method: string;
  page: number | null;
  status: TextbookMetadataStatus;
  extractedAt: string | null;
  extractorVersion: string;
  finalSource: string | null;
  confirmed: boolean;
}

export type TextbookMetadataFields = Record<TextbookMetadataField, TextbookMetadataEvidence>;

export interface TextbookMetadataPreview {
  fields: TextbookMetadataFields;
  pdfInfo: {
    Title: string | null;
    Author: string | null;
    Creator: string | null;
    Producer: string | null;
    CreationDate: string | null;
    ModDate: string | null;
    Subject: string | null;
    Keywords: string | null;
  };
  pageCount: number;
  ocrPages: number[];
  extractorVersion: string;
}

export interface TextbookMetadataRecord {
  fileId: string;
  metadata: TextbookMetadataPreview;
}

export type TextbookMetadataConfirmation = Record<TextbookMetadataField, boolean>;

export type TextbookMetadataSubmission = Record<TextbookMetadataField, string>  & {
  confirmedFields: TextbookMetadataConfirmation;
};
