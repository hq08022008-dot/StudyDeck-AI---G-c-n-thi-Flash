import { createSampleDecks } from '../data/sampleDecks';
import {
  AppData,
  Deck,
  GeneratedQuizQuestion,
  MasteryLevel,
  QuizAttempt,
  StreakData,
  StudyItem,
  ThemeMode,
} from '../types';

export const STORAGE_KEY = 'studydeck_data_v1';
export const THEME_STORAGE_KEY = 'studydeck_theme_v1';

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getLocalDateString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getYesterdayDateString(date = new Date()): string {
  const prev = new Date(date);
  prev.setDate(prev.getDate() - 1);
  return getLocalDateString(prev);
}

/**
 * Computes active streak (resets to 0 if lastStudyDate is neither today nor yesterday).
 */
export function getActiveStreakCount(streak: StreakData): number {
  if (!streak.lastStudyDate || streak.current <= 0) return 0;
  const today = getLocalDateString();
  const yesterday = getYesterdayDateString();
  if (streak.lastStudyDate === today || streak.lastStudyDate === yesterday) {
    return streak.current;
  }
  return 0;
}

/**
 * Updates streak when user completes a study action today.
 */
export function recordStudyToday(streak: StreakData): StreakData {
  const today = getLocalDateString();
  const yesterday = getYesterdayDateString();

  if (streak.lastStudyDate === today) {
    return streak;
  }

  const nextCurrent = streak.lastStudyDate === yesterday ? streak.current + 1 : 1;
  const studiedDates = streak.studiedDates.includes(today)
    ? streak.studiedDates
    : [...streak.studiedDates.slice(-59), today];

  return {
    current: nextCurrent,
    lastStudyDate: today,
    studiedDates,
  };
}

export function getInitialAppData(): AppData {
  const allSamples = createSampleDecks();
  const allSampleIds = allSamples.map((s) => s.id);

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seeded: AppData = {
        version: 1,
        decks: allSamples,
        quizHistory: [],
        streak: {
          current: 0,
          lastStudyDate: null,
          studiedDates: [],
        },
        seededSampleIds: allSampleIds,
      };
      saveAppData(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (isValidAppData(parsed)) {
      const alreadySeeded = new Set(
        Array.isArray(parsed.seededSampleIds)
          ? parsed.seededSampleIds
          : parsed.decks.map((d) => d.id)
      );
      const existingDeckIds = new Set(parsed.decks.map((d) => d.id));
      const newSamples = allSamples.filter(
        (s) => !alreadySeeded.has(s.id) && !existingDeckIds.has(s.id)
      );

      if (newSamples.length > 0 || !Array.isArray(parsed.seededSampleIds)) {
        const merged: AppData = {
          ...parsed,
          decks: [...parsed.decks, ...newSamples],
          seededSampleIds: Array.from(new Set([...alreadySeeded, ...allSampleIds])),
        };
        saveAppData(merged);
        return merged;
      }

      return parsed;
    }
  } catch {
    // Fallback to clean seeded state if storage is corrupted
  }

  return {
    version: 1,
    decks: allSamples,
    quizHistory: [],
    streak: {
      current: 0,
      lastStudyDate: null,
      studiedDates: [],
    },
    seededSampleIds: allSampleIds,
  };
}

export function saveAppData(data: AppData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // ignore
  }
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore
  }
}

export function isValidAppData(data: unknown): data is AppData {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Record<string, unknown>;
  if (!Array.isArray(candidate.decks)) return false;
  if (!Array.isArray(candidate.quizHistory)) return false;
  if (!candidate.streak || typeof candidate.streak !== 'object') return false;

  for (const deck of candidate.decks) {
    if (!deck || typeof deck !== 'object') return false;
    const d = deck as Record<string, unknown>;
    if (typeof d.id !== 'string' || typeof d.title !== 'string' || !Array.isArray(d.items)) {
      return false;
    }
    for (const item of d.items) {
      if (!item || typeof item !== 'object') return false;
      const it = item as Record<string, unknown>;
      if (typeof it.id !== 'string') return false;
      if (it.type === 'flashcard') {
        if (typeof it.front !== 'string' || typeof it.back !== 'string') return false;
      } else if (it.type === 'quiz') {
        if (
          typeof it.question !== 'string' ||
          !Array.isArray(it.options) ||
          it.options.length !== 4 ||
          typeof it.correctIndex !== 'number'
        ) {
          return false;
        }
      } else {
        return false;
      }
    }
  }
  return true;
}

export function getDeckStats(deck: Deck) {
  const total = deck.items.length;
  const mastered = deck.items.filter((i) => i.mastery === 'mastered').length;
  const familiar = deck.items.filter((i) => i.mastery === 'familiar').length;
  const forgotten = deck.items.filter((i) => i.mastery === 'forgotten').length;
  const flashcardCount = deck.items.filter((i) => i.type === 'flashcard').length;
  const quizCount = deck.items.filter((i) => i.type === 'quiz').length;
  const percentage = total > 0 ? Math.round((mastered / total) * 100) : 0;

  return {
    total,
    mastered,
    familiar,
    forgotten,
    flashcardCount,
    quizCount,
    percentage,
  };
}

export function shuffleArray<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Sorts study items so fragile ("Mong manh") and forgotten cards appear first, then new, familiar, mastered.
 */
export function prioritizeStudyItems(items: StudyItem[], shuffleWithinGroup: boolean): StudyItem[] {
  const fragileItems: StudyItem[] = [];
  const groups: Record<MasteryLevel, StudyItem[]> = {
    forgotten: [],
    new: [],
    familiar: [],
    mastered: [],
  };
  for (const item of items) {
    if (item.fragile) {
      fragileItems.push(item);
    } else {
      groups[item.mastery].push(item);
    }
  }
  if (shuffleWithinGroup) {
    return [
      ...shuffleArray(fragileItems),
      ...shuffleArray(groups.forgotten),
      ...shuffleArray(groups.new),
      ...shuffleArray(groups.familiar),
      ...shuffleArray(groups.mastered),
    ];
  }
  return [
    ...fragileItems,
    ...groups.forgotten,
    ...groups.new,
    ...groups.familiar,
    ...groups.mastered,
  ];
}

export interface ItemRiskMetrics {
  errorRate: number;
  errorRatePct: number;
  avgResponseMs: number;
  avgResponseSec: number;
  difficulty: 'hard' | 'medium' | 'easy';
  riskTier: 'high' | 'medium' | 'review';
  weight: number;
}

export function getItemRiskMetrics(item: StudyItem): ItemRiskMetrics {
  const stats = item.stats;
  const attempts = stats?.quizAttempts ?? 0;
  const wrong = stats?.quizWrong ?? 0;
  const errorRate = attempts > 0 ? wrong / attempts : 0;
  const errorRatePct = Math.round(errorRate * 100);
  const avgResponseMs = attempts > 0 && stats ? Math.round(stats.totalResponseMs / attempts) : 0;
  const avgResponseSec = Number((avgResponseMs / 1000).toFixed(1));
  const slowCorrect = stats?.slowCorrectCount ?? 0;
  const forgottenCount = item.forgottenCount ?? 0;

  let difficulty: 'hard' | 'medium' | 'easy' = 'medium';
  if (
    item.fragile ||
    item.mastery === 'forgotten' ||
    forgottenCount >= 2 ||
    errorRate >= 0.4 ||
    slowCorrect >= 1
  ) {
    difficulty = 'hard';
  } else if (item.mastery === 'mastered' && errorRate < 0.2) {
    difficulty = 'easy';
  }

  let riskTier: 'high' | 'medium' | 'review' = 'medium';
  if (
    item.fragile ||
    item.mastery === 'forgotten' ||
    errorRate >= 0.35 ||
    forgottenCount >= 2 ||
    slowCorrect > 0
  ) {
    riskTier = 'high';
  } else if (item.mastery === 'mastered' && errorRate < 0.15) {
    riskTier = 'review';
  }

  let weight = 1.2;
  weight += errorRate * 7;
  if (item.fragile) weight += 4.5;
  if (item.mastery === 'forgotten') weight += 3.5;
  else if (item.mastery === 'new') weight += 1.6;
  else if (item.mastery === 'familiar') weight += 1.1;
  else weight = Math.max(0.35, weight * 0.4);

  weight += Math.min(3, forgottenCount * 0.8);
  weight += Math.min(2.5, slowCorrect * 1.2);

  return {
    errorRate,
    errorRatePct,
    avgResponseMs,
    avgResponseSec,
    difficulty,
    riskTier,
    weight,
  };
}

const FALLBACK_DISTRACTORS = [
  'Không thuộc các đáp án trên',
  'Khái niệm chưa được xác định',
  'Phương án đối lập hoàn toàn',
  'Giá trị mặc định ban đầu',
];

function buildQuestionFromItem(
  item: StudyItem,
  deck: Deck,
  sameDeckBacks: string[],
  poolBacks: string[]
): { question: GeneratedQuizQuestion; usedCrossDeck: boolean } {
  const risk = getItemRiskMetrics(item);

  if (item.type === 'quiz') {
    return {
      usedCrossDeck: false,
      question: {
        sourceItemId: item.id,
        sourceDeckId: deck.id,
        sourceDeckTitle: deck.title,
        sourceType: 'quiz',
        prompt: item.question,
        options: [...item.options] as [string, string, string, string],
        correctIndex: item.correctIndex,
        explanation: item.explanation,
        riskTier: risk.riskTier,
        errorRatePct: risk.errorRatePct,
      },
    };
  }

  let usedCrossDeck = false;
  const correctAnswer = item.back.trim();
  const samePool = Array.from(new Set(sameDeckBacks.filter((b) => b !== correctAnswer)));
  const picked = shuffleArray(samePool).slice(0, 3);

  if (picked.length < 3) {
    const extraPool = Array.from(
      new Set(poolBacks.filter((b) => b !== correctAnswer && !picked.includes(b)))
    );
    const fromOther = shuffleArray(extraPool).slice(0, 3 - picked.length);
    if (fromOther.length > 0) {
      usedCrossDeck = true;
      picked.push(...fromOther);
    }
  }

  if (picked.length < 3) {
    for (const fallback of FALLBACK_DISTRACTORS) {
      if (picked.length >= 3) break;
      if (fallback !== correctAnswer && !picked.includes(fallback)) {
        picked.push(fallback);
      }
    }
  }

  const combined = shuffleArray([
    { text: correctAnswer, isCorrect: true },
    ...picked.map((text) => ({ text, isCorrect: false })),
  ]);

  const correctIndex = combined.findIndex((c) => c.isCorrect);

  return {
    usedCrossDeck,
    question: {
      sourceItemId: item.id,
      sourceDeckId: deck.id,
      sourceDeckTitle: deck.title,
      sourceType: 'flashcard',
      prompt: item.front,
      options: combined.map((c) => c.text) as [string, string, string, string],
      correctIndex,
      explanation: item.hint
        ? `Đáp án đúng là "${correctAnswer}". Gợi ý: ${item.hint}`
        : `Đáp án đúng của "${item.front}" là "${correctAnswer}".`,
      hint: item.hint,
      riskTier: risk.riskTier,
      errorRatePct: risk.errorRatePct,
    },
  };
}

/**
 * Generates quiz questions from a deck:
 * - Quiz items keep their 4 options & explanation.
 * - Flashcard items pick 3 distractor backs from other flashcards in the same deck
 *   (or other decks / fallback distractors if deck has < 4 cards).
 */
export function generateQuizForDeck(
  deck: Deck,
  allDecks: Deck[],
  maxQuestions?: number
): { questions: GeneratedQuizQuestion[]; usedCrossDeckDistractors: boolean } {
  let usedCrossDeckDistractors = false;
  const sameDeckBacks = deck.items
    .filter((i) => i.type === 'flashcard')
    .map((i) => i.back.trim())
    .filter(Boolean);

  const otherDeckBacks = allDecks
    .filter((d) => d.id !== deck.id)
    .flatMap((d) => d.items)
    .filter((i) => i.type === 'flashcard')
    .map((i) => i.back.trim())
    .filter(Boolean);

  const questions: GeneratedQuizQuestion[] = deck.items.map((item) => {
    const built = buildQuestionFromItem(item, deck, sameDeckBacks, otherDeckBacks);
    if (built.usedCrossDeck) usedCrossDeckDistractors = true;
    return built.question;
  });

  const shuffled = shuffleArray(questions);
  const limited = maxQuestions && maxQuestions > 0 ? shuffled.slice(0, maxQuestions) : shuffled;

  return {
    questions: limited,
    usedCrossDeckDistractors,
  };
}

/**
 * Generates a weighted mock exam across multiple selected decks,
 * heavily prioritizing high error-rate, fragile ("Mong manh"), and forgotten items.
 */
export function generateWeightedMockExam(
  selectedDecks: Deck[],
  allDecks: Deck[],
  totalQuestions: number
): {
  questions: GeneratedQuizQuestion[];
  tierBreakdown: { high: number; medium: number; review: number };
  deckBreakdown: Array<{ deckId: string; deckTitle: string; count: number }>;
} {
  const candidates: Array<{ item: StudyItem; deck: Deck; weight: number }> = [];
  const deckBacksMap = new Map<string, string[]>();

  for (const dk of selectedDecks) {
    const backs = dk.items
      .filter((i) => i.type === 'flashcard')
      .map((i) => i.back.trim())
      .filter(Boolean);
    deckBacksMap.set(dk.id, backs);
    for (const item of dk.items) {
      const risk = getItemRiskMetrics(item);
      candidates.push({ item, deck: dk, weight: risk.weight });
    }
  }

  const allPoolBacks = allDecks
    .flatMap((d) => d.items)
    .filter((i) => i.type === 'flashcard')
    .map((i) => i.back.trim())
    .filter(Boolean);

  const targetCount = Math.min(Math.max(1, totalQuestions), candidates.length);
  const remaining = [...candidates];
  const chosen: Array<{ item: StudyItem; deck: Deck }> = [];

  for (let n = 0; n < targetCount && remaining.length > 0; n++) {
    const totalWeight = remaining.reduce((acc, c) => acc + c.weight, 0);
    let r = Math.random() * totalWeight;
    let pickedIdx = 0;
    for (let i = 0; i < remaining.length; i++) {
      r -= remaining[i].weight;
      if (r <= 0) {
        pickedIdx = i;
        break;
      }
    }
    const [picked] = remaining.splice(pickedIdx, 1);
    chosen.push({ item: picked.item, deck: picked.deck });
  }

  const tierBreakdown = { high: 0, medium: 0, review: 0 };
  const deckCounts = new Map<string, { deckId: string; deckTitle: string; count: number }>();

  const questions = shuffleArray(chosen).map(({ item, deck }) => {
    const sameBacks = deckBacksMap.get(deck.id) || [];
    const otherBacks = allPoolBacks;
    const { question } = buildQuestionFromItem(item, deck, sameBacks, otherBacks);

    const tier = question.riskTier || 'medium';
    tierBreakdown[tier] += 1;

    const existing = deckCounts.get(deck.id);
    if (existing) {
      existing.count += 1;
    } else {
      deckCounts.set(deck.id, { deckId: deck.id, deckTitle: deck.title, count: 1 });
    }

    return question;
  });

  return {
    questions,
    tierBreakdown,
    deckBreakdown: Array.from(deckCounts.values()).sort((a, b) => b.count - a.count),
  };
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDateTimeVN(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString('vi-VN');
  }
}

export function exportAppDataToJson(data: AppData): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `studydeck-backup-${getLocalDateString()}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function getMasteryLabel(level: MasteryLevel): string {
  switch (level) {
    case 'mastered':
      return 'Đã thuộc';
    case 'familiar':
      return 'Tạm ổn';
    case 'forgotten':
      return 'Chưa nhớ';
    default:
      return 'Chưa học';
  }
}

export function summarizeHistory(history: QuizAttempt[]) {
  if (history.length === 0) {
    return { count: 0, avgPercentage: null as number | null };
  }
  const sum = history.reduce((acc, h) => acc + h.percentage, 0);
  return {
    count: history.length,
    avgPercentage: Math.round(sum / history.length),
  };
}
