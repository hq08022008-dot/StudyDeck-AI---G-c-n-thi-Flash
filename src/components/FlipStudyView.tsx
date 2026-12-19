import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  HelpCircle,
  Lightbulb,
  Loader2,
  PenLine,
  Plus,
  RotateCcw,
  Send,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  XCircle,
} from 'lucide-react';
import { Deck, MasteryLevel, StudyItem } from '../types';
import {
  AIErrorMeta,
  buildLocalCardExplanation,
  buildLocalGradeAnswer,
  callAIEndpoint,
  LocalExplainPayload,
  LocalGradingPayload,
} from '../utils/aiClient';
import { getMasteryLabel, prioritizeStudyItems, shuffleArray } from '../utils/storage';
import { AIFallbackNotice } from './AIFallbackNotice';

interface FlipStudyViewProps {
  decks: Deck[];
  activeDeckId: string | null;
  onSelectDeck: (deckId: string) => void;
  onRateItem: (deckId: string, itemId: string, mastery: MasteryLevel) => void;
  onGoToDeckDetail: (deckId: string) => void;
}

interface AiExplainData {
  simpleAnalogy?: string;
  summary: string;
  memoryTip: string;
  examples: string[];
}

interface GradingResult {
  score: number;
  verdict: 'excellent' | 'partial' | 'needs_work';
  verdictLabel: string;
  coveredPoints: string[];
  missingPoints: string[];
  suggestedAnswer: string;
  feedback: string;
}

type StudyMode = 'flip' | 'recall';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function extractSpeakableText(raw: string): string {
  return raw
    .replace(/\((?:n|v|adj|adv|prep|conj|pron|det|interj|phr\.?v|idiom|n\/v|v\/n)\)/gi, '')
    .replace(/\/[^/]+\//g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const FlipStudyView: React.FC<FlipStudyViewProps> = ({
  decks,
  activeDeckId,
  onSelectDeck,
  onRateItem,
  onGoToDeckDetail,
}) => {
  const currentDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) || decks[0] || null,
    [decks, activeDeckId]
  );

  const [studyMode, setStudyMode] = useState<StudyMode>('flip');
  const [isShuffled, setIsShuffled] = useState(false);
  const [swapSides, setSwapSides] = useState(false);
  const [prioritizeForgotten, setPrioritizeForgotten] = useState(true);

  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [sessionDone, setSessionDone] = useState(false);
  const [requeueCounts, setRequeueCounts] = useState<Record<string, number>>({});
  const [sessionCounts, setSessionCounts] = useState({
    forgotten: 0,
    familiar: 0,
    mastered: 0,
  });

  // Written recall & AI Grading Rubric state
  const [typedAnswer, setTypedAnswer] = useState('');
  const [showOriginalInRecall, setShowOriginalInRecall] = useState(false);
  const [gradingResults, setGradingResults] = useState<Record<string, GradingResult>>({});
  const [gradingFallbackByItem, setGradingFallbackByItem] = useState<Record<string, AIErrorMeta>>(
    {}
  );
  const [gradingLoadingId, setGradingLoadingId] = useState<string | null>(null);
  const [gradingError, setGradingError] = useState('');

  // Standard AI Explanation + Feynman / ELI5 Explanation state
  const [aiExplanations, setAiExplanations] = useState<Record<string, AiExplainData>>({});
  const [eli5Explanations, setEli5Explanations] = useState<Record<string, AiExplainData>>({});
  const [aiFallbackByItem, setAiFallbackByItem] = useState<Record<string, AIErrorMeta>>({});
  const [aiLoadingMode, setAiLoadingMode] = useState<{
    itemId: string;
    mode: 'standard' | 'eli5';
  } | null>(null);
  const [aiError, setAiError] = useState<string>('');
  const [unlockedBannerText, setUnlockedBannerText] = useState<string>('');

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState('');

  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const buildQueue = useCallback(
    (
      items: StudyItem[],
      shuffle: boolean,
      prioritize: boolean,
      onlyForgotten = false
    ): string[] => {
      const target = onlyForgotten
        ? items.filter((i) => i.fragile || i.mastery === 'forgotten' || i.mastery === 'new')
        : items;
      const ordered = prioritize
        ? prioritizeStudyItems(target, shuffle)
        : shuffle
        ? shuffleArray(target)
        : target;
      return ordered.map((i) => i.id);
    },
    []
  );

  // Rebuild queue whenever deck or mode toggles change
  const resetSession = useCallback(
    (
      shuffle = isShuffled,
      prioritize = prioritizeForgotten,
      onlyForgotten = false
    ) => {
      if (!currentDeck) {
        setQueueIds([]);
        return;
      }
      const nextQueue = buildQueue(currentDeck.items, shuffle, prioritize, onlyForgotten);
      setQueueIds(nextQueue);
      setCurrentIndex(0);
      setIsFlipped(false);
      setShowHint(false);
      setSessionDone(false);
      setRequeueCounts({});
      setSessionCounts({ forgotten: 0, familiar: 0, mastered: 0 });
      setTypedAnswer('');
      setShowOriginalInRecall(false);
      setGradingError('');
      setUnlockedBannerText('');
    },
    [currentDeck, isShuffled, prioritizeForgotten, buildQueue]
  );

  useEffect(() => {
    resetSession(isShuffled, prioritizeForgotten, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDeck?.id, isShuffled, prioritizeForgotten]);

  useEffect(() => {
    setAiError('');
    setGradingError('');
    setSpeechError('');
    setTypedAnswer('');
    setShowOriginalInRecall(false);
    if (speechSupported) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  }, [currentIndex, currentDeck?.id, speechSupported]);

  useEffect(() => {
    return () => {
      if (speechSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speechSupported]);

  const itemMap = useMemo(() => {
    const map = new Map<string, StudyItem>();
    if (currentDeck) {
      currentDeck.items.forEach((it) => map.set(it.id, it));
    }
    return map;
  }, [currentDeck]);

  // Keep queue synchronized if cards were edited/deleted
  const validQueueIds = useMemo(
    () => queueIds.filter((id) => itemMap.has(id)),
    [queueIds, itemMap]
  );

  const currentItemId = validQueueIds[currentIndex];
  const currentItem = currentItemId ? itemMap.get(currentItemId) || null : null;

  const goPrev = useCallback(() => {
    if (validQueueIds.length === 0) return;
    setSessionDone(false);
    setIsFlipped(false);
    setShowHint(false);
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : 0));
  }, [validQueueIds.length]);

  const goNext = useCallback(() => {
    if (validQueueIds.length === 0) return;
    setIsFlipped(false);
    setShowHint(false);
    if (currentIndex + 1 >= validQueueIds.length) {
      setSessionDone(true);
    } else {
      setCurrentIndex((prev) => prev + 1);
    }
  }, [currentIndex, validQueueIds.length]);

  const handleRate = useCallback(
    (level: 'forgotten' | 'familiar' | 'mastered') => {
      if (!currentDeck || !currentItem) return;

      const prevForgotten = currentItem.forgottenCount ?? 0;
      const nextForgotten =
        level === 'forgotten'
          ? prevForgotten + 1
          : level === 'mastered'
          ? 0
          : prevForgotten;

      onRateItem(currentDeck.id, currentItem.id, level);
      setSessionCounts((prev) => ({
        ...prev,
        [level]: prev[level] + 1,
      }));

      if (level === 'forgotten' && nextForgotten === 3) {
        const label =
          currentItem.type === 'flashcard' ? currentItem.front : currentItem.question;
        setUnlockedBannerText(
          `Thẻ "${label.slice(0, 48)}${label.length > 48 ? '...' : ''}" đã bấm Chưa nhớ 3 lần — nút "Giải thích đơn giản hơn" đã được mở khóa.`
        );
      } else {
        setUnlockedBannerText('');
      }

      // Allow re-queuing forgotten cards up to 3 times per session so Feynman unlock can happen organically
      const usedRequeues = requeueCounts[currentItem.id] || 0;
      const willRequeue = level === 'forgotten' && usedRequeues < 3;

      if (willRequeue) {
        setRequeueCounts((prev) => ({ ...prev, [currentItem.id]: usedRequeues + 1 }));
        setQueueIds((prev) => {
          const insertAt = Math.min(prev.length, currentIndex + 3);
          const copy = [...prev];
          copy.splice(insertAt, 0, currentItem.id);
          return copy;
        });
      }

      setIsFlipped(false);
      setShowHint(false);
      if (currentIndex + 1 >= validQueueIds.length && !willRequeue) {
        setSessionDone(true);
      } else {
        setCurrentIndex((prev) => prev + 1);
      }
    },
    [currentDeck, currentItem, currentIndex, validQueueIds.length, requeueCounts, onRateItem]
  );

  const speakCurrentWord = useCallback(() => {
    if (!currentItem) return;
    if (!speechSupported) {
      setSpeechError('Trình duyệt hiện tại không hỗ trợ phát âm Web Speech API.');
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    const rawText =
      currentItem.type === 'flashcard' ? currentItem.front : currentItem.question;
    const textToSpeak = extractSpeakableText(rawText);
    if (!textToSpeak) return;

    setSpeechError('');
    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = 'en-US';
    utterance.rate = 0.95;

    const voices = window.speechSynthesis.getVoices();
    const preferredVoice =
      voices.find((v) => v.lang === 'en-US' && !v.localService) ||
      voices.find((v) => v.lang === 'en-US') ||
      voices.find((v) => v.lang.startsWith('en'));
    if (preferredVoice) {
      utterance.voice = preferredVoice;
    }

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => {
      setIsSpeaking(false);
      setSpeechError('Không thể phát âm thanh trên thiết bị này.');
    };

    window.speechSynthesis.speak(utterance);
  }, [currentItem, isSpeaking, speechSupported]);

  // Keyboard shortcuts: Space (flip), Left/Right (prev/next), 1/2/3 (rate), S (speak)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!currentItem || sessionDone) return;

      if (e.code === 'Space' && studyMode === 'flip') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '1') {
        e.preventDefault();
        handleRate('forgotten');
      } else if (e.key === '2') {
        e.preventDefault();
        handleRate('familiar');
      } else if (e.key === '3') {
        e.preventDefault();
        handleRate('mastered');
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        speakCurrentWord();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentItem, sessionDone, studyMode, goPrev, goNext, handleRate, speakCurrentWord]);

  if (!currentDeck) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
        <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
          Chưa có bộ thẻ để học
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Hãy tạo một bộ thẻ mới và thêm thẻ học trước khi bắt đầu chế độ ôn tập.
        </p>
      </div>
    );
  }

  // Resolve front/back display text for both flashcard and quiz items
  let frontLabel = swapSides ? 'Mặt sau (Đảo mặt)' : 'Mặt trước';
  let backLabel = swapSides ? 'Mặt trước (Đảo mặt)' : 'Mặt sau';
  let frontMain = '';
  let backMain = '';
  let hintText = '';

  if (currentItem) {
    if (currentItem.type === 'flashcard') {
      frontMain = swapSides ? currentItem.back : currentItem.front;
      backMain = swapSides ? currentItem.front : currentItem.back;
      hintText = currentItem.hint || '';
    } else {
      const correctOpt = `${OPTION_LETTERS[currentItem.correctIndex]}. ${
        currentItem.options[currentItem.correctIndex]
      }`;
      frontLabel = swapSides ? 'Đáp án đúng (Đảo mặt)' : 'Câu hỏi trắc nghiệm';
      backLabel = swapSides ? 'Câu hỏi tương ứng' : 'Đáp án đúng & Giải thích';
      frontMain = swapSides ? correctOpt : currentItem.question;
      backMain = swapSides ? currentItem.question : correctOpt;
      hintText = currentItem.explanation || '';
    }
  }

  const deckForgottenCount = currentDeck.items.filter((i) => i.mastery === 'forgotten').length;
  const deckMasteredCount = currentDeck.items.filter((i) => i.mastery === 'mastered').length;
  const deckFragileCount = currentDeck.items.filter((i) => i.fragile).length;
  const currentForgottenCount = currentItem?.forgottenCount ?? 0;
  const isFeynmanUnlocked = currentForgottenCount > 2;

  const handleExplainCurrentCard = async (
    mode: 'standard' | 'eli5',
    forceRetry = false
  ) => {
    if (!currentItem || !currentDeck) return;
    if (aiLoadingMode !== null) return;
    if (!forceRetry && mode === 'standard' && aiExplanations[currentItem.id]) return;
    if (!forceRetry && mode === 'eli5' && eli5Explanations[currentItem.id]) return;

    const targetItemId = currentItem.id;
    setAiLoadingMode({ itemId: targetItemId, mode });
    setAiError('');

    const rawFront =
      currentItem.type === 'flashcard' ? currentItem.front : currentItem.question;
    const rawBack =
      currentItem.type === 'flashcard'
        ? currentItem.back
        : `${OPTION_LETTERS[currentItem.correctIndex]}. ${
            currentItem.options[currentItem.correctIndex]
          }`;
    const rawHint =
      currentItem.type === 'flashcard' ? currentItem.hint : currentItem.explanation;

    const outcome = await callAIEndpoint<LocalExplainPayload>(
      '/api/ai/explain-card',
      {
        front: rawFront,
        back: rawBack,
        hint: rawHint,
        deckTitle: currentDeck.title,
        mode,
      },
      {
        lockKey: `explain-card:${targetItemId}:${mode}`,
        timeoutMs: 45000,
        fallback: () =>
          buildLocalCardExplanation({
            front: rawFront,
            back: rawBack,
            hint: rawHint,
            mode,
          }),
      }
    );

    setAiLoadingMode(null);

    if (outcome.locked) return;

    if (!outcome.ok || !outcome.data) {
      setAiError(outcome.error?.message || 'Không thể lấy giải thích từ AI.');
      return;
    }

    const dataObj: AiExplainData = {
      simpleAnalogy: outcome.data.simpleAnalogy || '',
      summary: outcome.data.summary || '',
      memoryTip: outcome.data.memoryTip || '',
      examples: Array.isArray(outcome.data.examples) ? outcome.data.examples : [],
    };

    if (mode === 'eli5') {
      setEli5Explanations((prev) => ({
        ...prev,
        [targetItemId]: dataObj,
      }));
    } else {
      setAiExplanations((prev) => ({
        ...prev,
        [targetItemId]: dataObj,
      }));
    }

    setAiFallbackByItem((prev) => {
      const next = { ...prev };
      if (outcome.source === 'fallback' && outcome.error) {
        next[targetItemId] = outcome.error;
      } else {
        delete next[targetItemId];
      }
      return next;
    });
  };

  const handleGradeAnswer = async () => {
    if (!currentItem || !currentDeck) return;
    if (gradingLoadingId !== null) return;
    const trimmed = typedAnswer.trim();
    if (!trimmed) {
      setGradingError('Vui lòng gõ câu trả lời của bạn trước khi chấm điểm.');
      return;
    }

    const targetItemId = currentItem.id;
    setGradingLoadingId(targetItemId);
    setGradingError('');

    const outcome = await callAIEndpoint<LocalGradingPayload>(
      '/api/ai/grade-answer',
      {
        front: frontMain,
        expectedBack: backMain,
        hint: hintText,
        userAnswer: trimmed,
        deckTitle: currentDeck.title,
      },
      {
        lockKey: `grade-answer:${targetItemId}`,
        timeoutMs: 45000,
        fallback: () =>
          buildLocalGradeAnswer({
            expectedBack: backMain,
            userAnswer: trimmed,
          }),
      }
    );

    setGradingLoadingId(null);

    if (outcome.locked) return;

    if (!outcome.ok || !outcome.data) {
      setGradingError(outcome.error?.message || 'Không thể chấm câu trả lời lúc này.');
      return;
    }

    const payload = outcome.data;
    setGradingResults((prev) => ({
      ...prev,
      [targetItemId]: {
        score: typeof payload.score === 'number' ? payload.score : 0,
        verdict: payload.verdict || 'partial',
        verdictLabel: payload.verdictLabel || 'Đã chấm',
        coveredPoints: Array.isArray(payload.coveredPoints) ? payload.coveredPoints : [],
        missingPoints: Array.isArray(payload.missingPoints) ? payload.missingPoints : [],
        suggestedAnswer: payload.suggestedAnswer || backMain,
        feedback: payload.feedback || '',
      },
    }));

    setGradingFallbackByItem((prev) => {
      const next = { ...prev };
      if (outcome.source === 'fallback' && outcome.error) {
        next[targetItemId] = outcome.error;
      } else {
        delete next[targetItemId];
      }
      return next;
    });
  };

  const activeAiData = currentItem ? aiExplanations[currentItem.id] : undefined;
  const activeEli5Data = currentItem ? eli5Explanations[currentItem.id] : undefined;
  const activeAiFallback = currentItem ? aiFallbackByItem[currentItem.id] : undefined;
  const activeGradingFallback = currentItem ? gradingFallbackByItem[currentItem.id] : undefined;
  const isAnyAiExplainLoading = aiLoadingMode !== null;
  const isStandardLoading = Boolean(
    currentItem && aiLoadingMode?.itemId === currentItem.id && aiLoadingMode.mode === 'standard'
  );
  const isEli5Loading = Boolean(
    currentItem && aiLoadingMode?.itemId === currentItem.id && aiLoadingMode.mode === 'eli5'
  );
  const activeGrading = currentItem ? gradingResults[currentItem.id] : undefined;
  const isGrading = Boolean(currentItem && gradingLoadingId === currentItem.id);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Top Controls Bar */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <label
              htmlFor="study-deck-select"
              className="text-sm font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap"
            >
              Bộ thẻ:
            </label>
            <select
              id="study-deck-select"
              value={currentDeck.id}
              onChange={(e) => onSelectDeck(e.target.value)}
              className="min-h-[40px] max-w-xs rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title} ({d.items.length})
                </option>
              ))}
            </select>
          </div>

          {/* Interactive Study Mode Segmented Toggle */}
          <div
            className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
            role="tablist"
            aria-label="Chế độ ôn thẻ"
          >
            <button
              type="button"
              role="tab"
              aria-selected={studyMode === 'flip'}
              onClick={() => setStudyMode('flip')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                studyMode === 'flip'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              Lật thẻ 3D
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studyMode === 'recall'}
              onClick={() => setStudyMode('recall')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                studyMode === 'recall'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <PenLine className="h-3.5 w-3.5" />
              Gõ trả lời (AI chấm)
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsShuffled((prev) => !prev)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              isShuffled
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Shuffle className="h-3.5 w-3.5" />
            Xáo trộn
          </button>

          <button
            type="button"
            onClick={() => {
              setSwapSides((prev) => !prev);
              setIsFlipped(false);
            }}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              swapSides
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Đảo mặt
          </button>

          <button
            type="button"
            onClick={() => setPrioritizeForgotten((prev) => !prev)}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              prioritizeForgotten
                ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
            title="Đưa các thẻ Chưa nhớ lên đầu hàng đợi"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ưu tiên chưa nhớ
          </button>

          <button
            type="button"
            onClick={() => resetSession(isShuffled, prioritizeForgotten, false)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Học lại
          </button>
        </div>
      </div>

      {/* Empty Deck State */}
      {currentDeck.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
            Bộ thẻ "{currentDeck.title}" đang trống
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Thêm thẻ Flashcard hoặc nhập nhanh hàng loạt để bắt đầu phiên học.
          </p>
          <button
            type="button"
            onClick={() => onGoToDeckDetail(currentDeck.id)}
            className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Thêm thẻ vào bộ này
          </button>
        </div>
      ) : sessionDone ? (
        /* Session Completion Summary */
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-xl font-bold text-slate-900 dark:text-slate-100">
            Hoàn thành lượt ôn tập!
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Bạn vừa hoàn thành toàn bộ hàng đợi của bộ thẻ "{currentDeck.title}".
          </p>

          <div className="mx-auto mt-6 grid max-w-md grid-cols-3 gap-3 text-center">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <p className="font-mono-num text-xl font-bold text-red-600 dark:text-red-400">
                {sessionCounts.forgotten}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Chưa nhớ</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <p className="font-mono-num text-xl font-bold text-amber-600 dark:text-amber-400">
                {sessionCounts.familiar}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Tạm ổn</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <p className="font-mono-num text-xl font-bold text-emerald-600 dark:text-emerald-400">
                {sessionCounts.mastered}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Đã thuộc</p>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {deckForgottenCount > 0 && (
              <button
                type="button"
                onClick={() => resetSession(isShuffled, true, true)}
                className="min-h-[42px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                Ôn lại thẻ chưa nhớ ({deckForgottenCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => resetSession(isShuffled, prioritizeForgotten, false)}
              className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Học lại toàn bộ
            </button>
          </div>
        </div>
      ) : currentItem ? (
        <div className="space-y-5">
          {/* Progress Metadata */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div>
                <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                  Thẻ {currentIndex + 1} / {validQueueIds.length}
                </span>
                <span aria-hidden="true"> · </span>
                <span>Mức độ: {getMasteryLabel(currentItem.mastery)}</span>
                {currentItem.fragile && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      Mong manh
                    </span>
                  </>
                )}
                {currentForgottenCount > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span
                      className={`font-mono-num ${
                        isFeynmanUnlocked
                          ? 'font-medium text-amber-700 dark:text-amber-400'
                          : ''
                      }`}
                    >
                      Chưa nhớ {currentForgottenCount} lần
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                {deckFragileCount > 0 && (
                  <>
                    <span className="font-mono-num text-amber-700 dark:text-amber-400">
                      {deckFragileCount} mong manh
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                  {deckMasteredCount} đã thuộc
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num text-red-600 dark:text-red-400">
                  {deckForgottenCount} chưa nhớ
                </span>
              </div>
            </div>

            {currentItem.fragile && currentItem.fragileReason && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Điểm mù cần ưu tiên: {currentItem.fragileReason}
              </p>
            )}

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-300 dark:bg-blue-500"
                style={{
                  width: `${Math.round(((currentIndex + 1) / Math.max(validQueueIds.length, 1)) * 100)}%`,
                }}
              />
            </div>
          </div>

          {unlockedBannerText && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <Lightbulb className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>{unlockedBannerText}</span>
              </div>
              <button
                type="button"
                onClick={() => setUnlockedBannerText('')}
                className="shrink-0 font-medium text-amber-700 hover:underline dark:text-amber-300"
              >
                Ẩn
              </button>
            </div>
          )}

          {studyMode === 'flip' ? (
            /* Active 3D Flip Card */
            <div
              className="card-perspective h-[330px] w-full cursor-pointer select-none sm:h-[380px]"
              onClick={() => setIsFlipped((prev) => !prev)}
              role="button"
              tabIndex={0}
              aria-label={isFlipped ? 'Nhấn để xem mặt trước' : 'Nhấn để lật xem đáp án'}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setIsFlipped((prev) => !prev);
                }
              }}
            >
              <div className={`card-inner-3d ${isFlipped ? 'is-flipped' : ''}`}>
                {/* Front Face */}
                <div className="card-face flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
                  <div className="flex items-center justify-between text-xs text-slate-400 dark:text-slate-500">
                    <span className="font-medium text-slate-500 dark:text-slate-400">
                      {frontLabel}
                    </span>
                    <span>Bấm vào thẻ hoặc Space để lật</span>
                  </div>

                  <div className="my-auto flex flex-col items-center justify-center px-2 text-center">
                    <p className="text-balance text-2xl font-semibold leading-snug text-slate-900 dark:text-slate-100 sm:text-3xl">
                      {frontMain}
                    </p>

                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          speakCurrentWord();
                        }}
                        disabled={!speechSupported}
                        className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          isSpeaking
                            ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:text-blue-300'
                        } disabled:cursor-not-allowed disabled:opacity-50`}
                        aria-label={isSpeaking ? 'Dừng phát âm' : 'Nghe phát âm tiếng Anh'}
                      >
                        {speechSupported ? (
                          <Volume2 className={`h-4 w-4 ${isSpeaking ? 'animate-pulse' : ''}`} />
                        ) : (
                          <VolumeX className="h-4 w-4" />
                        )}
                        <span>{isSpeaking ? 'Đang phát âm...' : 'Nghe phát âm'}</span>
                      </button>

                      {hintText && !showHint && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowHint(true);
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-blue-600 transition-colors hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          Xem gợi ý
                        </button>
                      )}
                    </div>

                    {speechError && (
                      <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                        {speechError}
                      </p>
                    )}

                    {hintText && showHint && (
                      <p className="mt-4 max-w-lg rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                        {hintText}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5" />
                      Chạm để lật mặt sau
                    </span>
                  </div>
                </div>

                {/* Back Face */}
                <div className="card-face card-face-back flex flex-col justify-between rounded-3xl border border-blue-200 bg-slate-50 p-6 shadow-sm dark:border-blue-900/60 dark:bg-slate-900 sm:p-8">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-blue-700 dark:text-blue-400">
                      {backLabel}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500">
                      Chọn mức độ nhớ bên dưới
                    </span>
                  </div>

                  <div className="my-auto flex flex-col items-center justify-center px-2 text-center">
                    <p className="text-balance text-xl font-semibold leading-relaxed text-slate-900 dark:text-slate-100 sm:text-2xl">
                      {backMain}
                    </p>
                    {hintText && (
                      <p className="mt-4 max-w-lg text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                        {hintText}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                    <span>Bấm vào thẻ để quay lại mặt trước</span>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Written Active Recall & AI Grading Rubric Stage */
            <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium">{frontLabel}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={speakCurrentWord}
                    disabled={!speechSupported}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <Volume2 className={`h-3.5 w-3.5 ${isSpeaking ? 'animate-pulse' : ''}`} />
                    {isSpeaking ? 'Đang đọc...' : 'Nghe phát âm'}
                  </button>
                  {hintText && (
                    <button
                      type="button"
                      onClick={() => setShowHint((prev) => !prev)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40 whitespace-nowrap"
                    >
                      <HelpCircle className="h-3.5 w-3.5" />
                      {showHint ? 'Ẩn gợi ý' : 'Xem gợi ý'}
                    </button>
                  )}
                </div>
              </div>

              <div>
                <h2 className="text-balance text-xl font-semibold leading-snug text-slate-900 dark:text-slate-100 sm:text-2xl">
                  {frontMain}
                </h2>
                {hintText && showHint && (
                  <p className="mt-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                    Gợi ý: {hintText}
                  </p>
                )}
              </div>

              <div className="space-y-2.5 pt-2">
                <label
                  htmlFor="recall-answer-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Tự diễn đạt câu trả lời hoặc ý chính bằng lời của bạn
                </label>
                <textarea
                  id="recall-answer-input"
                  rows={3}
                  value={typedAnswer}
                  onChange={(e) => setTypedAnswer(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !isGrading) {
                      e.preventDefault();
                      void handleGradeAnswer();
                    }
                  }}
                  disabled={isGrading}
                  placeholder="Gõ nghĩa của từ, công thức, hoặc giải thích ngắn gọn theo ý hiểu của bạn..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-950"
                />

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowOriginalInRecall((prev) => !prev)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {showOriginalInRecall ? 'Ẩn đáp án gốc' : 'Xem đáp án gốc'}
                  </button>

                  <button
                    type="button"
                    disabled={isGrading || !typedAnswer.trim()}
                    onClick={handleGradeAnswer}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                  >
                    {isGrading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        AI đang chấm ý chính...
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4" />
                        {activeGrading ? 'Chấm lại câu trả lời' : 'Chấm theo ý chính'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              {activeGradingFallback && (
                <AIFallbackNotice
                  meta={activeGradingFallback}
                  isFallbackActive
                  onRetry={() => void handleGradeAnswer()}
                  retryDisabled={isGrading || !typedAnswer.trim()}
                />
              )}

              {gradingError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{gradingError}</span>
                </div>
              )}

              {showOriginalInRecall && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {backLabel}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {backMain}
                  </p>
                </div>
              )}

              {/* Grading Rubric Feedback */}
              {activeGrading && (
                <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      {activeGrading.verdict === 'excellent' ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      ) : activeGrading.verdict === 'partial' ? (
                        <HelpCircle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <XCircle className="h-5 w-5 text-red-600 dark:text-red-400" />
                      )}
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {activeGrading.verdictLabel}
                        </p>
                        {activeGrading.feedback && (
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            {activeGrading.feedback}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="text-right">
                      <p
                        className={`font-mono-num text-2xl font-bold ${
                          activeGrading.score >= 8
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : activeGrading.score >= 5
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {activeGrading.score}/10
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">Điểm ý chính</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                      <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        Ý chính đã nêu đúng
                      </p>
                      {activeGrading.coveredPoints.length > 0 ? (
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-emerald-900 dark:text-emerald-200">
                          {activeGrading.coveredPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-emerald-800/80 dark:text-emerald-300/80">
                          Chưa chạm đúng ý chính cốt lõi.
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 dark:border-amber-900/50 dark:bg-amber-950/20">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-300">
                        Ý còn thiếu / Cần chỉnh
                      </p>
                      {activeGrading.missingPoints.length > 0 ? (
                        <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-amber-900 dark:text-amber-200">
                          {activeGrading.missingPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-amber-800/80 dark:text-amber-300/80">
                          Không thiếu ý quan trọng nào.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Gợi ý cách diễn đạt chuẩn
                    </p>
                    <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">
                      {activeGrading.suggestedAnswer}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Controls: Navigation + 3 Mastery Rating Buttons */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={goPrev}
                disabled={currentIndex === 0}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                title="Thẻ trước (←)"
              >
                <ArrowLeft className="h-4 w-4" />
                Trước
              </button>
              {studyMode === 'flip' && (
                <button
                  type="button"
                  onClick={() => setIsFlipped((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Lật thẻ
                </button>
              )}
              <button
                type="button"
                onClick={goNext}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                title="Thẻ tiếp theo (→)"
              >
                Sau
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 sm:flex sm:items-center">
              <button
                type="button"
                onClick={() => handleRate('forgotten')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-950/70 whitespace-nowrap"
              >
                <XCircle className="h-4 w-4 shrink-0" />
                <span>Chưa nhớ</span>
              </button>
              <button
                type="button"
                onClick={() => handleRate('familiar')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-sm font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70 whitespace-nowrap"
              >
                <HelpCircle className="h-4 w-4 shrink-0" />
                <span>Tạm ổn</span>
              </button>
              <button
                type="button"
                onClick={() => handleRate('mastered')}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-sm font-medium text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950/70 whitespace-nowrap"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Đã thuộc</span>
              </button>
            </div>
          </div>

          {/* AI Tutor Explanation + Feynman (ELI5) Section */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200">
                  <Wand2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span>Trợ lý AI giải thích sâu &amp; ví dụ thực tế</span>
                </div>
                {isFeynmanUnlocked && (
                  <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                    Bạn đã bấm Chưa nhớ thẻ này{' '}
                    <span className="font-mono-num font-semibold">{currentForgottenCount}</span> lần
                    <span aria-hidden="true"> · </span>
                    Có thể đổi sang cách giảng đơn giản cho người mới
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isFeynmanUnlocked && !activeEli5Data && (
                  <button
                    type="button"
                    disabled={isAnyAiExplainLoading}
                    onClick={() => void handleExplainCurrentCard('eli5')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-950/80 whitespace-nowrap"
                  >
                    {isEli5Loading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Đang đổi cách giảng...
                      </>
                    ) : (
                      <>
                        <Lightbulb className="h-3.5 w-3.5" />
                        Giải thích đơn giản hơn
                      </>
                    )}
                  </button>
                )}

                {!activeAiData && (
                  <button
                    type="button"
                    disabled={isAnyAiExplainLoading}
                    onClick={() => void handleExplainCurrentCard('standard')}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70 whitespace-nowrap"
                  >
                    {isStandardLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Đang phân tích...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        AI giải thích thẻ này
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {activeAiFallback && (
              <AIFallbackNotice
                meta={activeAiFallback}
                isFallbackActive
                onRetry={() =>
                  void handleExplainCurrentCard(activeEli5Data ? 'eli5' : 'standard', true)
                }
                retryDisabled={isAnyAiExplainLoading}
                className="mt-3"
              />
            )}

            {aiError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{aiError}</span>
              </div>
            )}

            {/* Feynman / ELI5 Explanation Output */}
            {activeEli5Data && (
              <div className="mt-3 space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-xs leading-relaxed text-slate-700 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-slate-200">
                <p className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-300">
                  <Lightbulb className="h-3.5 w-3.5" />
                  Cách giảng đơn giản cho người mới (Feynman / ELI5)
                </p>
                {activeEli5Data.simpleAnalogy && (
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Ví von đời thường:{' '}
                    </span>
                    {activeEli5Data.simpleAnalogy}
                  </p>
                )}
                {activeEli5Data.summary && (
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Hiểu nhanh:{' '}
                    </span>
                    {activeEli5Data.summary}
                  </p>
                )}
                {activeEli5Data.memoryTip && (
                  <p>
                    <span className="font-semibold text-amber-800 dark:text-amber-300">
                      Mẹo nhớ:{' '}
                    </span>
                    {activeEli5Data.memoryTip}
                  </p>
                )}
                {activeEli5Data.examples.length > 0 && (
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Ví dụ gần gũi:
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {activeEli5Data.examples.map((ex, i) => (
                        <li key={i}>{ex}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Standard Explanation Output */}
            {activeAiData && (
              <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
                {activeAiData.summary && (
                  <p>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Giải thích:{' '}
                    </span>
                    {activeAiData.summary}
                  </p>
                )}
                {activeAiData.memoryTip && (
                  <p>
                    <span className="font-semibold text-blue-700 dark:text-blue-400">
                      Mẹo ghi nhớ:{' '}
                    </span>
                    {activeAiData.memoryTip}
                  </p>
                )}
                {activeAiData.examples.length > 0 && (
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Ví dụ minh họa:
                    </p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {activeAiData.examples.map((ex, i) => (
                        <li key={i}>{ex}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Keyboard Shortcuts Helper */}
          <p className="text-center text-xs text-slate-400 dark:text-slate-500">
            Phím tắt:{' '}
            {studyMode === 'flip' && (
              <>
                <span className="font-mono-num text-slate-600 dark:text-slate-300">Space</span> lật thẻ
                <span aria-hidden="true"> · </span>
              </>
            )}
            <span className="font-mono-num text-slate-600 dark:text-slate-300">S</span> nghe phát âm
            <span aria-hidden="true"> · </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-300">← / →</span> chuyển thẻ
            <span aria-hidden="true"> · </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-300">1</span> Chưa nhớ
            <span aria-hidden="true"> · </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-300">2</span> Tạm ổn
            <span aria-hidden="true"> · </span>
            <span className="font-mono-num text-slate-600 dark:text-slate-300">3</span> Đã thuộc
          </p>
        </div>
      ) : null}
    </div>
  );
};
