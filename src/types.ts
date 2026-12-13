export type NavSection =
  | 'dashboard'
  | 'books'
  | 'notes'
  | 'mcqs'
  | 'tests'
  | 'past_papers'
  | 'zarha_ai'
  | 'admin'
  | 'setup';

export type MaterialCategory = 'book' | 'note' | 'past_paper';
export type ContentStatus = 'published' | 'pending_review' | 'rejected';
export type StorageProvider = 'firebase' | 'server' | 'manual';

export const BLUEPRINT_LIMITS = {
  subjectName: 120,
  subjectCode: 30,
  description: 500,
  chapterTitle: 160,
  materialTitle: 200,
  materialDescription: 2000,
  contentText: 50000,
  url: 2000,
  fileName: 255,
  examYear: 20,
  mcqQuestion: 2000,
  mcqOption: 500,
  mcqExplanation: 2000,
} as const;

export interface AdminUser {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  addedBy: string;
  createdAt?: unknown;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  description?: string;
  order: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Chapter {
  id: string;
  subjectId: string;
  chapterNumber: number;
  title: string;
  description?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Material {
  id: string;
  category: MaterialCategory;
  title: string;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterName?: string;
  description?: string;
  contentText?: string;
  fileUrl?: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  coverUrl?: string;
  examYear?: string;
  storageProvider: StorageProvider;
  status: ContentStatus;
  aiGeneratedSummary?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MCQItem {
  id: string;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterName?: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: number; // 0-3 or -1 if needs_review
  answerStatus: 'verified' | 'needs_review';
  explanation?: string;
  sourceFileUrl?: string;
  sourceFileName?: string;
  status: ContentStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TestMCQItem {
  question: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  marks: number;
  needsReview?: boolean;
}

export interface TestOpenQuestion {
  question: string;
  marks: number;
  sampleAnswer?: string;
}

export interface TestPaper {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  chapterId?: string;
  chapterName?: string;
  durationMinutes: number;
  totalMarks: number;
  mcqs: TestMCQItem[];
  shortQuestions: TestOpenQuestion[];
  longQuestions: TestOpenQuestion[];
  sourceFileUrl?: string;
  sourceFileName?: string;
  status: ContentStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExtractedMCQPreview {
  question: string;
  options: string[];
  correctIndex: number;
  answerStatus: 'verified' | 'needs_review';
  explanation: string;
  suggestedChapter?: string;
}

export interface AIReviewItem {
  id: string;
  fileName: string;
  fileUrl?: string;
  fileType: string;
  fileSize?: number;
  storageProvider: 'firebase' | 'server';
  userInstruction?: string;
  detectedCategory: 'book' | 'note' | 'mcq' | 'test' | 'past_paper' | 'uncertain';
  detectedSubject?: string;
  detectedChapter?: string;
  detectedYear?: string;
  confidence: 'high' | 'medium' | 'low';
  uncertaintyReason?: string;
  summary?: string;
  extractedMcqs: ExtractedMCQPreview[];
  extractedShortQuestions: TestOpenQuestion[];
  extractedLongQuestions: TestOpenQuestion[];
  reviewStatus: 'pending' | 'approved' | 'rejected';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserAttempt {
  id: string;
  userId: string;
  attemptType: 'mcq_quiz' | 'online_test';
  testId?: string;
  title: string;
  subjectName?: string;
  chapterName?: string;
  score: number;
  total: number;
  percentage: number;
  durationSeconds: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  createdAt?: unknown;
}

export interface AdSenseSettings {
  publisherId: string;
  isApproved: boolean;
  dashboardSlotId?: string;
  librarySlotId?: string;
  archiveSlotId?: string;
  updatedBy?: string;
  updatedAt?: unknown;
}
