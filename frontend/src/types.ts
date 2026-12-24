export type Role = 'admin' | 'lecturer' | 'student';

export type Page =
  | 'dashboard'
  | 'classes'
  | 'ai-quiz'
  | 'ai-learning'
  | 'ai-chat'
  | 'lesson-plan'
  | 'lesson-slides'
  | 'lesson-builder'
  | 'question-bank'
  | 'saved-assignments'
  | 'exams'
  | 'exam-monitor'
  | 'ai-grading'
  | 'lessons'
  | 'analytics'
  | 'lectures'
  | 'assignments'
  | 'schedule'
  | 'ai-practice'
  | 'grading'
  | 'notifications'
  | 'settings'
  | 'users'
  | 'profile'
  | 'practice-history'
  | 'online-exams'
  | 'my-classes'
  | 'my-results'
  | 'leaderboard'
  | 'saved'
  | 'feedback'
  | 'admin-years'
  | 'admin-classes'
  | 'admin-subjects'
  | 'admin-assignments'
  | 'admin-storage';

export interface ClassRoom {
  id: string;
  name: string;
  subject: string;
  grade: string;
  studentCount: number;
  color: string;
  progress: number;
  schedule: string;
  teacher: string;
  nextLesson: string;
  semester: 'Kỳ 1' | 'Kỳ 2';
  completedLessons: number;
  totalLessons: number;
  isHomeroom?: boolean;
}

export interface Student {
  id: string;
  name: string;
  avatar: string;
  classId: string;
  attendance: number;
  avgScore: number;
  status: 'active' | 'inactive';
}

export interface ActivityItem {
  id: string;
  type: 'lesson' | 'assignment' | 'quiz' | 'student' | 'ai';
  title: string;
  detail: string;
  time: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  passage?: string;
  passageTitle?: string;
  passageFormat?: 'prose' | 'poetry';
  passageMetadata?: {
    title?: string;
    author?: string;
    source?: string;
    origin?: string;
    position?: string;
  };
  passageNotes?: string;
  sectionLabel?: string;
  options: string[];
  illustration?: {
    dataUrl: string;
    alt: string;
    provenanceOutputId?: string;
  };
  correctIndex: number;
  type?: 'multiple-choice' | 'true-false' | 'short-answer' | 'essay';
  correctAnswer?: string;
  correctAnswers?: boolean[];
  points?: number;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface ScheduleItem {
  id: string;
  day: string;
  time: string;
  className: string;
  subject: string;
  room: string;
}

export interface AIGeneration {
  id: string;
  type: 'quiz' | 'lesson' | 'summary' | 'chat';
  title: string;
  detail: string;
  time: string;
  status: 'completed' | 'processing';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  time: string;
  timestamp?: string;
  subject?: string;
  imagePath?: string;
  imagePreviewUrl?: string;
  imageName?: string;
}
