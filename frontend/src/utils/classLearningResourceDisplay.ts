export const CHAPTER_LEVEL_RESOURCE_LESSON = '__eduflow_chapter_level__';
export const TEXTBOOK_RESOURCE_CHAPTER = 'Sách giáo khoa';

export function isChapterLevelResourceLesson(lesson: string): boolean {
  return lesson === CHAPTER_LEVEL_RESOURCE_LESSON;
}

export function isTextbookClassResource(resource: {
  chapter: string;
  files: ReadonlyArray<{ mediaType: string }>;
}): boolean {
  return resource.chapter === TEXTBOOK_RESOURCE_CHAPTER
     && resource.files.some((file) => file.mediaType === 'application/pdf');
}
