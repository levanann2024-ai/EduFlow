import {
  BookOpen,
  FileImage,
  FileText,
  Link2,
  Tags,
  Video,
  type LucideIcon,
} from 'lucide-react';

export const learningResourceTypes = [
  { value: 'lesson', label: 'Bài giảng', Icon: BookOpen, color: 'text-blue-600', badge: 'bg-blue-50 text-blue-700' },
  { value: 'video', label: 'Video', Icon: Video, color: 'text-violet-600', badge: 'bg-violet-50 text-violet-700' },
  { value: 'image', label: 'Hình ảnh', Icon: FileImage, color: 'text-emerald-600', badge: 'bg-emerald-50 text-emerald-700' },
  { value: 'document', label: 'Tài liệu', Icon: FileText, color: 'text-amber-600', badge: 'bg-amber-50 text-amber-700' },
  { value: 'link', label: 'Liên kết', Icon: Link2, color: 'text-cyan-600', badge: 'bg-cyan-50 text-cyan-700' },
  { value: 'custom', label: 'Khác', Icon: Tags, color: 'text-slate-600', badge: 'bg-slate-100 text-slate-700' },
] as const satisfies ReadonlyArray<{
  value: string;
  label: string;
  Icon: LucideIcon;
  color: string;
  badge: string;
}>;

export type LearningResourceType = typeof learningResourceTypes[number]['value'];

export function isLearningResourceType(value: unknown): value is LearningResourceType {
  return typeof value === 'string'
     && learningResourceTypes.some((item) => item.value === value);
}

export function getLearningResourceType(type: string) {
  return learningResourceTypes.find((item) => item.value === type)
    ?? learningResourceTypes[0];
}
