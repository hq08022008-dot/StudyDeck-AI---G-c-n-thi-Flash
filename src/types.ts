export type MasteryLevel = 'new' | 'forgotten' | 'familiar' | 'mastered';

export type ThemeMode = 'light' | 'dark';

export type ActiveTab = 'dashboard' | 'decks' | 'study' | 'quiz' | 'planner';

export interface ItemPerformanceStats {
  quizAttempts: number;
  quizWrong: number;
  totalResponseMs: number;
  lastResponseMs?: number;
  slowCorrectCount: number;
  lastTestedAt?: number;
}

export interface FlashcardItem {
  id: string;
  type: 'flashcard';
  front: string;
  back: string;
  hint?: string;
  mastery: MasteryLevel;
  forgottenCount?: number;
  fragile?: boolean;
  fragileReason?: string;
  stats?: ItemPerformanceStats;
  updatedAt: number;
}

export interface QuizItem {
  id: string;
  type: 'quiz';
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation?: string;
  mastery: MasteryLevel;
  forgottenCount?: number;
  fragile?: boolean;
  fragileReason?: string;
  stats?: ItemPerformanceStats;
  updatedAt: number;
}

export type StudyItem = FlashcardItem | QuizItem;

export interface Deck {
  id: string;
  title: string;
  description?: string;
  items: StudyItem[];
  createdAt: number;
  updatedAt: number;
}

export interface QuizAttempt {
  id: string;
  deckId: string;
  deckTitle: string;
  score: number;
  total: number;
  percentage: number;
  durationSec: number;
  timestamp: number;
  isRetry?: boolean;
}

export interface StreakData {
  current: number;
  lastStudyDate: string | null; // YYYY-MM-DD local date
  studiedDates: string[];
}

export interface ExamPlanDay {
  date: string; // YYYY-MM-DD
  dayNumber: number;
  phaseLabel: string;
  focusNote: string;
  targetCards: number;
  hardCount: number;
  mediumCount: number;
  easyCount: number;
  estimatedMinutes: number;
  deckFocus: string[];
}

export interface ExamPlan {
  id: string;
  title: string;
  examDate: string; // YYYY-MM-DD
  dailyMinutes: number;
  deckIds: string[];
  aiNote: string;
  days: ExamPlanDay[];
  completedDayDates: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AppData {
  version: 1;
  decks: Deck[];
  quizHistory: QuizAttempt[];
  streak: StreakData;
  seededSampleIds?: string[];
  examPlan?: ExamPlan | null;
}

export interface GeneratedQuizQuestion {
  sourceItemId: string;
  sourceDeckId?: string;
  sourceDeckTitle?: string;
  sourceType: 'quiz' | 'flashcard';
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation?: string;
  hint?: string;
  riskTier?: 'high' | 'medium' | 'review';
  errorRatePct?: number;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}
