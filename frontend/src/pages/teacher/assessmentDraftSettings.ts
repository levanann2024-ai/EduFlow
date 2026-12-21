export function getGenerateImagesSetting(draft: { generateImages?: unknown } | null | undefined): boolean {
  return typeof draft?.generateImages === 'boolean' ? draft.generateImages : false;
}
