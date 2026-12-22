export type CodeEditorLanguage = 'python' | 'mysql' | 'html' | 'css';

export type ComposerPart =
  | { id: string; type: 'text'; value: string }
  | { id: string; type: 'code'; language: CodeEditorLanguage; value: string };

export function serializeComposerParts(parts: ComposerPart[]) {
  return parts
    .map((part) => {
      if (part.type === 'text') return part.value;
      return part.value.trim()
        ? `\`\`\`${part.language}\n${part.value}\n\`\`\``
        : '';
    })
    .filter((part) => part.length > 0)
    .join('\n');
}
