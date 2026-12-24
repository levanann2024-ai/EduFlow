export function isReadingSubject(subject: string): boolean;
export function getExamQuestionDisplay(value: string): { question: string; section: string; level: string };
export function splitExamPassage(question: string, subject?: string, explicitPassage?: string): { question: string; passage: string };
