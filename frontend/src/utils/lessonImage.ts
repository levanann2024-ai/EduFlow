const LESSON_IMAGE_MAX_DIMENSION = 1600;
const LESSON_IMAGE_COMPRESSION_THRESHOLD = 250 * 1024;
const LESSON_IMAGE_PREVIEW_CACHE_LIMIT = 12 * 1024 * 1024;

const lessonImagePreviewCache = new Map<string, Blob>();
let lessonImagePreviewCacheSize = 0;

export function clampLessonImageWidth(startWidth: number, deltaX: number, availableWidth: number) {
  const maxWidth = Math.max(1, Math.min(1200, availableWidth));
  const minWidth = Math.min(80, maxWidth);
  return Math.min(maxWidth, Math.max(minWidth, Math.round(startWidth + deltaX)));
}

export async function prepareLessonImageUpload(file: File): Promise<File> {
  if (
    (file.type !== 'image/jpeg'  && file.type !== 'image/png')
    || file.size < LESSON_IMAGE_COMPRESSION_THRESHOLD
  ) return file;

  if (typeof createImageBitmap !== 'function') return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    console.warn('Không thể nén ảnh bài giảng trên thiết bị này; sẽ tải ảnh gốc lên.', error);
    return file;
  }
  try {
    const scale = Math.min(
      1,
      LESSON_IMAGE_MAX_DIMENSION / bitmap.width,
      LESSON_IMAGE_MAX_DIMENSION / bitmap.height,
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/webp', 0.82);
    });
    if (!compressed || compressed.type !== 'image/webp' || compressed.size >= file.size * 0.9) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'lesson-image';
    return new File([compressed], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: file.lastModified,
    });
  } finally {
    bitmap.close();
  }
}

export function cacheLessonImagePreview(src: string, image: Blob) {
  const current = lessonImagePreviewCache.get(src);
  if (current) lessonImagePreviewCacheSize -= current.size;
  lessonImagePreviewCache.delete(src);

  if (image.size > LESSON_IMAGE_PREVIEW_CACHE_LIMIT) return;
  while (lessonImagePreviewCacheSize + image.size > LESSON_IMAGE_PREVIEW_CACHE_LIMIT) {
    const oldestEntry = lessonImagePreviewCache.entries().next().value as [string, Blob] | undefined;
    if (!oldestEntry) break;
    lessonImagePreviewCache.delete(oldestEntry[0]);
    lessonImagePreviewCacheSize -= oldestEntry[1].size;
  }

  lessonImagePreviewCache.set(src, image);
  lessonImagePreviewCacheSize += image.size;
}

export function consumeLessonImagePreview(src: string) {
  const image = lessonImagePreviewCache.get(src);
  if (image) {
    lessonImagePreviewCache.delete(src);
    lessonImagePreviewCacheSize -= image.size;
  }
  return image;
}
