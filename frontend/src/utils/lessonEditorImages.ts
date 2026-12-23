import type { JSONContent } from '@tiptap/core';
import type { LessonEditorDocument } from '@/types/lessonEditor';

export function readLessonImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Không thể đọc ảnh để lưu cùng bản nháp.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Không thể đọc ảnh để lưu cùng bản nháp.'));
    reader.readAsDataURL(file);
  });
}

export function lessonImageDataUrlToFile(source: string, alt: string): File {
  const match = /^data:(image\/[A-Za-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(source);
  if (!match) throw new Error('Ảnh trong bản nháp local không có định dạng hợp lệ.');
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const extension = match[1] === 'image/jpeg' ? 'jpg' : match[1].slice('image/'.length).replace('+xml', '');
  const fileName = alt.trim().replace(/[\\/:*?"<>|]/g, '_') || 'lesson-image';
  return new File([bytes], `${fileName}.${extension}`, { type: match[1] });
}

export function mapLessonEditorImageSources(
  document: LessonEditorDocument,
  replaceSource: (source: string, alt: string) => string,
): LessonEditorDocument {
  const mapNode = (node: JSONContent): JSONContent => {
    const content = node.content?.map(mapNode);
    const source = node.type === 'image'  && typeof node.attrs?.src === 'string'
      ? node.attrs.src
      : null;
    const nextSource = source === null
      ? null
      : replaceSource(source, typeof node.attrs?.alt === 'string' ? node.attrs.alt : '');
    return {
      ...node,
      ...(content ? { content } : {}),
      ...(source !== null  && nextSource !== source
        ? { attrs: { ...node.attrs, src: nextSource } }
        : {}),
    };
  };
  return { ...document, content: document.content.map(mapNode) };
}

export function getLessonEditorDataImageSources(document: LessonEditorDocument): Map<string, string> {
  const sources = new Map<string, string>();
  const visit = (node: JSONContent) => {
    if (node.type === 'image'
       && typeof node.attrs?.src === 'string'
       && node.attrs.src.startsWith('data:image/')) {
      sources.set(node.attrs.src, typeof node.attrs.alt === 'string' ? node.attrs.alt : '');
    }
    node.content?.forEach(visit);
  };
  document.content.forEach(visit);
  return sources;
}
