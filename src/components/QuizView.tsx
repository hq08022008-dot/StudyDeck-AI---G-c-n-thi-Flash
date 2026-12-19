import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Deck, GeneratedQuizQuestion, QuizAttempt } from '../types';
import {
  AIErrorMeta,
  buildLocalErrorDebrief,
  callAIEndpoint,
  LocalErrorDebriefPayload,
} from '../utils/aiClient';
import {
  formatDuration,
  generateId,
  generateQuizForDeck,
  shuffleArray,
} from '../utils/storage';
import { AIFallbackNotice } from './AIFallbackNotice';

interface QuizViewProps {
  decks: Deck[];
  activeDeckId: string | null;
  onSelectDeck: (deckId: string) => void;
  onRecordAttempt: (attempt: QuizAttempt) => void;
  onRecordItemOutcome?: (
    deckId: string,
    itemId: string,
    isCorrect: boolean,
    responseMs: number
  ) => void;
  externalMockSession?: {
    key: string;
    title: string;
    questions: GeneratedQuizQuestion[];
  } | null;
  onClearExternalMock?: () => void;
  onGoToDeckDetail: (deckId: string) => void;
  onBackToDashboard: () => void;
}

interface AnsweredRecord {
  question: GeneratedQuizQuestion;
  selectedIndex: number;
  isCorrect: boolean;
  responseMs: number;
}

interface ErrorCluster {
  topic: string;
  confusionSummary: string;
  distinctionTip: string;
  relatedPrompts: string[];
}

interface DebriefCheckQuestion {
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  explanation: string;
}

interface ErrorDebriefResult {
  overallPattern: string;
  clusters: ErrorCluster[];
  checkQuestion: DebriefCheckQuestion | null;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export const QuizView: React.FC<QuizViewProps> = ({
  decks,
  activeDeckId,
  onSelectDeck,
  onRecordAttempt,
  onRecordItemOutcome,
  externalMockSession,
  onClearExternalMock,
  onGoToDeckDetail,
  onBackToDashboard,
}) => {
  const currentDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) || decks[0] || null,
    [decks, activeDeckId]
  );

  const [questionLimit, setQuestionLimit] = useState<number>(0); // 0 = all
  const [phase, setPhase] = useState<'setup' | 'active' | 'summary'>('setup');
  const [questions, setQuestions] = useState<GeneratedQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [answers, setAnswers] = useState<AnsweredRecord[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isRetrySession, setIsRetrySession] = useState(false);
  const [usedCrossDeckNote, setUsedCrossDeckNote] = useState(false);
  const [mockSessionTitle, setMockSessionTitle] = useState<string | null>(null);

  const questionStartedAtRef = useRef<number>(Date.now());
  const lastMockKeyRef = useRef<string | null>(null);

  // Error Debrief AI Tutor state (always batched in ONE single request)
  const [debriefStatus, setDebriefStatus] = useState<'idle' | 'loading' | 'success' | 'error'>(
    'idle'
  );
  const [debriefData, setDebriefData] = useState<ErrorDebriefResult | null>(null);
  const [debriefError, setDebriefError] = useState('');
  const [debriefFallbackMeta, setDebriefFallbackMeta] = useState<AIErrorMeta | null>(null);
  const [debriefBatchedCount, setDebriefBatchedCount] = useState<number>(0);
  const [checkSelectedOption, setCheckSelectedOption] = useState<number | null>(null);
  const lastDebriefBatchKeyRef = useRef<string | null>(null);

  // Launch external weighted mock exam session when triggered from PlannerView
  useEffect(() => {
    if (!externalMockSession || externalMockSession.questions.length === 0) return;
    if (lastMockKeyRef.current === externalMockSession.key) return;
    lastMockKeyRef.current = externalMockSession.key;

    setQuestions(externalMockSession.questions);
    setMockSessionTitle(externalMockSession.title);
    setIsRetrySession(false);
    setUsedCrossDeckNote(false);
    setCurrentIndex(0);
    setSelectedOption(null);
    setAnswers([]);
    setElapsedSec(0);
    setDebriefStatus('idle');
    setDebriefData(null);
    setDebriefError('');
    setDebriefFallbackMeta(null);
    setDebriefBatchedCount(0);
    lastDebriefBatchKeyRef.current = null;
    setCheckSelectedOption(null);
    questionStartedAtRef.current = Date.now();
    setPhase('active');
  }, [externalMockSession]);

  // Reset to setup if selected deck changes while not in external mock session
  useEffect(() => {
    if (externalMockSession) return;
    setPhase('setup');
    setQuestions([]);
    setAnswers([]);
    setCurrentIndex(0);
    setSelectedOption(null);
    setElapsedSec(0);
    setIsRetrySession(false);
    setMockSessionTitle(null);
    setDebriefStatus('idle');
    setDebriefData(null);
    setDebriefError('');
    setDebriefFallbackMeta(null);
    setDebriefBatchedCount(0);
    lastDebriefBatchKeyRef.current = null;
    setCheckSelectedOption(null);
  }, [currentDeck?.id, externalMockSession]);

  // Reset per-question timer whenever question advances
  useEffect(() => {
    if (phase === 'active') {
      questionStartedAtRef.current = Date.now();
    }
  }, [phase, currentIndex]);

  // Live timer during active quiz
  useEffect(() => {
    if (phase !== 'active') return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const startNewQuiz = useCallback(
    (customQuestions?: GeneratedQuizQuestion[], retryFlag = false) => {
      if (!currentDeck) return;
      if (customQuestions && customQuestions.length > 0) {
        setQuestions(shuffleArray(customQuestions));
        setIsRetrySession(retryFlag);
        setUsedCrossDeckNote(false);
      } else {
        onClearExternalMock?.();
        setMockSessionTitle(null);
        const { questions: generated, usedCrossDeckDistractors } = generateQuizForDeck(
          currentDeck,
          decks,
          questionLimit > 0 ? questionLimit : undefined
        );
        if (generated.length === 0) return;
        setQuestions(generated);
        setIsRetrySession(false);
        setUsedCrossDeckNote(usedCrossDeckDistractors);
      }

      setCurrentIndex(0);
      setSelectedOption(null);
      setAnswers([]);
      setElapsedSec(0);
      setDebriefStatus('idle');
      setDebriefData(null);
      setDebriefError('');
      setDebriefFallbackMeta(null);
      setDebriefBatchedCount(0);
      lastDebriefBatchKeyRef.current = null;
      setCheckSelectedOption(null);
      questionStartedAtRef.current = Date.now();
      setPhase('active');
    },
    [currentDeck, decks, questionLimit, onClearExternalMock]
  );

  const runErrorDebrief = useCallback(
    async (wrongList: AnsweredRecord[], forceRetry = false) => {
      if (!currentDeck || wrongList.length === 0) return;

      const batchPayload = wrongList.map((w) => ({
        prompt: w.question.prompt,
        userChoice: w.question.options[w.selectedIndex] || '',
        correctChoice: w.question.options[w.question.correctIndex] || '',
        explanation: w.question.explanation || '',
      }));

      const batchKey = `${currentDeck.id}::${batchPayload
        .map((w) => `${w.prompt}:${w.userChoice}`)
        .join('|')}`;

      if (!forceRetry && lastDebriefBatchKeyRef.current === batchKey) {
        return;
      }
      lastDebriefBatchKeyRef.current = batchKey;

      setDebriefStatus('loading');
      setDebriefError('');
      setDebriefFallbackMeta(null);
      setDebriefBatchedCount(batchPayload.length);
      setCheckSelectedOption(null);

      const deckLabel = mockSessionTitle || currentDeck.title;
      const outcome = await callAIEndpoint<LocalErrorDebriefPayload>(
        '/api/ai/error-debrief',
        {
          deckTitle: deckLabel,
          wrongItems: batchPayload,
        },
        {
          lockKey: 'error-debrief',
          timeoutMs: 45000,
          fallback: () => buildLocalErrorDebrief(deckLabel, batchPayload),
        }
      );

      if (outcome.locked) return;

      if (!outcome.ok || !outcome.data) {
        setDebriefStatus('error');
        setDebriefError(outcome.error?.message || 'Không thể phân tích lỗi sai lúc này.');
        setDebriefFallbackMeta(outcome.error || null);
        return;
      }

      if (outcome.source === 'fallback' && outcome.error) {
        setDebriefFallbackMeta(outcome.error);
      }

      setDebriefBatchedCount(outcome.data.batchedCount || batchPayload.length);
      setDebriefData({
        overallPattern: outcome.data.overallPattern || '',
        clusters: Array.isArray(outcome.data.clusters) ? outcome.data.clusters : [],
        checkQuestion: outcome.data.checkQuestion || null,
      });
      setDebriefStatus('success');
    },
    [currentDeck, mockSessionTitle]
  );

  // Automatically trigger ONE batched AI Error Debrief when entering summary with wrong answers
  useEffect(() => {
    if (phase !== 'summary' || debriefStatus !== 'idle') return;
    const wrongList = answers.filter((a) => !a.isCorrect);
    if (wrongList.length > 0) {
      void runErrorDebrief(wrongList, false);
    }
  }, [phase, debriefStatus, answers, runErrorDebrief]);

  const currentQuestion = questions[currentIndex] || null;
  const hasAnsweredCurrent = selectedOption !== null;

  const handleSelectOption = useCallback(
    (optIdx: number) => {
      if (!currentQuestion || selectedOption !== null) return;
      const responseMs = Math.max(200, Date.now() - questionStartedAtRef.current);
      setSelectedOption(optIdx);
      const isCorrect = optIdx === currentQuestion.correctIndex;
      setAnswers((prev) => [
        ...prev,
        {
          question: currentQuestion,
          selectedIndex: optIdx,
          isCorrect,
          responseMs,
        },
      ]);

      const targetDeckId = currentQuestion.sourceDeckId || currentDeck?.id;
      if (targetDeckId && onRecordItemOutcome) {
        onRecordItemOutcome(targetDeckId, currentQuestion.sourceItemId, isCorrect, responseMs);
      }
    },
    [currentQuestion, selectedOption, currentDeck?.id, onRecordItemOutcome]
  );

  const handleNextQuestion = useCallback(() => {
    if (!currentDeck) return;
    if (currentIndex + 1 >= questions.length) {
      const score = answers.filter((a) => a.isCorrect).length;
      const total = questions.length;
      const percentage = total > 0 ? Math.round((score / total) * 100) : 0;

      onRecordAttempt({
        id: generateId('qa'),
        deckId: currentDeck.id,
        deckTitle: mockSessionTitle || currentDeck.title,
        score,
        total,
        percentage,
        durationSec: Math.max(elapsedSec, 1),
        timestamp: Date.now(),
        isRetry: isRetrySession,
      });

      setPhase('summary');
    } else {
      setCurrentIndex((prev) => prev + 1);
      setSelectedOption(null);
    }
  }, [
    currentDeck,
    currentIndex,
    questions.length,
    answers,
    elapsedSec,
    isRetrySession,
    mockSessionTitle,
    onRecordAttempt,
  ]);

  // Keyboard shortcuts during active quiz (1-4 or A-D to select, Enter/Right for next)
  useEffect(() => {
    if (phase !== 'active' || !currentQuestion) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (selectedOption === null) {
        const keyMap: Record<string, number> = {
          '1': 0,
          '2': 1,
          '3': 2,
          '4': 3,
          a: 0,
          b: 1,
          c: 2,
          d: 3,
        };
        const mapped = keyMap[e.key.toLowerCase()];
        if (mapped !== undefined) {
          e.preventDefault();
          handleSelectOption(mapped);
        }
      } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextQuestion();
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [phase, currentQuestion, selectedOption, handleSelectOption, handleNextQuestion]);

  if (!currentDeck) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
        <ClipboardCheck className="mx-auto h-10 w-10 text-slate-400" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
          Chưa có bộ thẻ để kiểm tra
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Hãy tạo một bộ thẻ có câu hỏi trắc nghiệm hoặc flashcard để bắt đầu kiểm tra.
        </p>
      </div>
    );
  }

  // SETUP SCREEN
  if (phase === 'setup') {
    const flashcardCount = currentDeck.items.filter((i) => i.type === 'flashcard').length;
    const quizCount = currentDeck.items.filter((i) => i.type === 'quiz').length;
    const totalCount = currentDeck.items.length;

    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="border-b border-slate-200 pb-5 dark:border-slate-800">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
            Kiểm tra trắc nghiệm
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Chấm điểm tức thì từng câu, tổng hợp nguyên nhân sai bằng AI và làm lại riêng các câu làm sai.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-5">
            <div>
              <label
                htmlFor="quiz-deck-select"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Chọn bộ thẻ kiểm tra
              </label>
              <select
                id="quiz-deck-select"
                value={currentDeck.id}
                onChange={(e) => onSelectDeck(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.items.length} mục)
                  </option>
                ))}
              </select>
            </div>

            {totalCount === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center dark:border-slate-700 dark:bg-slate-950">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Bộ thẻ "{currentDeck.title}" hiện chưa có thẻ hay câu hỏi nào.
                </p>
                <button
                  type="button"
                  onClick={() => onGoToDeckDetail(currentDeck.id)}
                  className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  <Plus className="h-4 w-4" />
                  Thêm câu hỏi vào bộ thẻ
                </button>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  <div className="flex items-start gap-2.5">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    <div>
                      <p className="font-medium text-slate-800 dark:text-slate-200">
                        Bộ thẻ gồm <span className="font-mono-num">{quizCount}</span> câu trắc nghiệm và{' '}
                        <span className="font-mono-num">{flashcardCount}</span> thẻ Flashcard.
                      </p>
                      {flashcardCount > 0 && (
                        <p className="mt-1">
                          Với các thẻ Flashcard, hệ thống tự động tạo câu hỏi trắc nghiệm 4 đáp án bằng cách lấy ngẫu nhiên 3 đáp án nhiễu từ các thẻ khác.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                    Số lượng câu hỏi
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[
                      { value: 0, label: `Tất cả (${totalCount})` },
                      { value: 5, label: '5 câu' },
                      { value: 10, label: '10 câu' },
                      { value: 20, label: '20 câu' },
                    ]
                      .filter((opt) => opt.value === 0 || opt.value < totalCount)
                      .map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setQuestionLimit(opt.value)}
                          className={`min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            questionLimit === opt.value
                              ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => startNewQuiz()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 sm:w-auto"
                  >
                    <Play className="h-4 w-4" />
                    Bắt đầu làm bài
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // SUMMARY SCREEN
  if (phase === 'summary') {
    const score = answers.filter((a) => a.isCorrect).length;
    const total = answers.length;
    const percentage = total > 0 ? Math.round((score / total) * 100) : 0;
    const wrongAnswers = answers.filter((a) => !a.isCorrect);
    const checkQ = debriefData?.checkQuestion || null;
    const hasAnsweredCheck = checkSelectedOption !== null;
    const isCheckCorrect =
      checkQ !== null && checkSelectedOption !== null && checkSelectedOption === checkQ.correctIndex;

    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900 sm:p-8">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Kết quả kiểm tra · {mockSessionTitle || currentDeck.title}
          </p>

          <div className="mt-4 flex flex-col items-center justify-center gap-2">
            <p
              className={`font-mono-num text-5xl font-bold tracking-tight ${
                percentage >= 80
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : percentage >= 50
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {percentage}%
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Đúng{' '}
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {score}/{total}
              </span>{' '}
              câu
              <span aria-hidden="true"> · </span>
              Thời gian:{' '}
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {formatDuration(elapsedSec)}
              </span>
            </p>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {wrongAnswers.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  startNewQuiz(
                    wrongAnswers.map((w) => w.question),
                    true
                  )
                }
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                <RotateCcw className="h-4 w-4" />
                Làm lại câu sai ({wrongAnswers.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => startNewQuiz()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Làm lại toàn bộ
            </button>
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              Về tổng quan
            </button>
          </div>
        </div>

        {/* AI Error Debrief Section */}
        {wrongAnswers.length > 0 && (
          <section className="rounded-2xl border border-blue-200 bg-white p-5 dark:border-blue-900/60 dark:bg-slate-900 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Sparkles className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Gia sư "Tại sao sai?" (Error Debrief)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Gộp toàn bộ {wrongAnswers.length} câu sai trong 1 lượt phân tích
                    {debriefBatchedCount > 0 ? ` (${debriefBatchedCount} mục)` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={debriefStatus === 'loading'}
                onClick={() => void runErrorDebrief(wrongAnswers, true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${debriefStatus === 'loading' ? 'animate-spin' : ''}`}
                />
                {debriefStatus === 'loading' ? 'Đang phân tích...' : 'Phân tích lại'}
              </button>
            </div>

            {debriefStatus === 'loading' && (
              <div className="flex items-center gap-3 py-6 text-sm text-slate-600 dark:text-slate-300">
                <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
                <span>
                  Đang gộp {wrongAnswers.length} câu sai gửi trong 1 yêu cầu duy nhất...
                </span>
              </div>
            )}

            {debriefFallbackMeta && debriefStatus === 'success' && (
              <AIFallbackNotice
                meta={debriefFallbackMeta}
                isFallbackActive
                onRetry={() => void runErrorDebrief(wrongAnswers, true)}
                retryDisabled={false}
                className="mt-4"
              />
            )}

            {debriefStatus === 'error' && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{debriefError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void runErrorDebrief(wrongAnswers, true)}
                  className="font-semibold underline hover:no-underline whitespace-nowrap"
                >
                  Thử lại
                </button>
              </div>
            )}

            {debriefStatus === 'success' && debriefData && (
              <div className="mt-4 space-y-5">
                {debriefData.overallPattern && (
                  <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Nhận định chung:{' '}
                    </span>
                    {debriefData.overallPattern}
                  </p>
                )}

                {debriefData.clusters.length > 0 && (
                  <div className="space-y-3">
                    {debriefData.clusters.map((cluster, cIdx) => (
                      <div
                        key={cIdx}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {cIdx + 1}. {cluster.topic}
                        </p>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                          {cluster.confusionSummary}
                        </p>
                        {cluster.distinctionTip && (
                          <p className="mt-1.5 text-xs leading-relaxed text-blue-700 dark:text-blue-400">
                            <span className="font-semibold">Mẹo phân biệt: </span>
                            {cluster.distinctionTip}
                          </p>
                        )}
                        {cluster.relatedPrompts.length > 0 && (
                          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                            Câu liên quan: {cluster.relatedPrompts.join(' · ')}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Immediate Check-Again Mini Quiz */}
                {checkQ && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 dark:border-blue-900/50 dark:bg-blue-950/20">
                    <p className="text-xs font-semibold text-blue-800 dark:text-blue-300">
                      Kiểm tra lại ngay (chốt kiến thức vừa sửa)
                    </p>
                    <p className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {checkQ.question}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {checkQ.options.map((opt, idx) => {
                        const isCorrectOpt = idx === checkQ.correctIndex;
                        const isChosen = idx === checkSelectedOption;

                        let btnClass =
                          'border-slate-200 bg-white text-slate-800 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-600';
                        if (hasAnsweredCheck) {
                          if (isCorrectOpt) {
                            btnClass =
                              'border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200';
                          } else if (isChosen && !isCorrectOpt) {
                            btnClass =
                              'border-red-500 bg-red-50 text-red-900 dark:border-red-600 dark:bg-red-950/40 dark:text-red-200';
                          } else {
                            btnClass =
                              'border-slate-200 bg-white/60 text-slate-500 opacity-65 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400';
                          }
                        }

                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={hasAnsweredCheck}
                            onClick={() => setCheckSelectedOption(idx)}
                            className={`flex min-h-[42px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${btnClass}`}
                          >
                            <span className="font-mono-num flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-current/20 text-[11px] font-semibold">
                              {OPTION_LETTERS[idx]}
                            </span>
                            <span className="flex-1">{opt}</span>
                          </button>
                        );
                      })}
                    </div>

                    {hasAnsweredCheck && (
                      <div className="mt-3 text-xs leading-relaxed">
                        <p
                          className={`font-semibold ${
                            isCheckCorrect
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {isCheckCorrect
                            ? 'Chính xác! Bạn đã gỡ được chỗ nhầm lẫn vừa rồi.'
                            : `Chưa đúng. Đáp án đúng là ${OPTION_LETTERS[checkQ.correctIndex]}.`}
                        </p>
                        {checkQ.explanation && (
                          <p className="mt-1 text-slate-700 dark:text-slate-300">
                            {checkQ.explanation}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Wrong Answers Review */}
        {wrongAnswers.length === 0 ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-6 text-center dark:border-emerald-900/50 dark:bg-emerald-950/20">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            <h3 className="mt-2 text-base font-semibold text-emerald-900 dark:text-emerald-200">
              Xuất sắc! Bạn không làm sai câu nào.
            </h3>
            <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
              Toàn bộ câu hỏi trong lượt kiểm tra đều được trả lời chính xác.
            </p>
          </div>
        ) : (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Danh sách câu làm sai để xem lại ({wrongAnswers.length})
            </h2>

            <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {wrongAnswers.map((record, idx) => (
                <div key={`${record.question.sourceItemId}-${idx}`} className="space-y-3 p-5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span className="font-mono-num mr-2 text-slate-400">#{idx + 1}</span>
                    {record.question.prompt}
                  </p>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/60 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                      <div>
                        <span className="block font-semibold">Bạn đã chọn:</span>
                        <span>
                          {OPTION_LETTERS[record.selectedIndex]}.{' '}
                          {record.question.options[record.selectedIndex]}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div>
                        <span className="block font-semibold">Đáp án đúng:</span>
                        <span>
                          {OPTION_LETTERS[record.question.correctIndex]}.{' '}
                          {record.question.options[record.question.correctIndex]}
                        </span>
                      </div>
                    </div>
                  </div>

                  {record.question.explanation && (
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Giải thích:
                      </span>{' '}
                      {record.question.explanation}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ACTIVE QUIZ SCREEN
  if (!currentQuestion) return null;

  const isSelectedCorrect =
    selectedOption !== null && selectedOption === currentQuestion.correctIndex;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {mockSessionTitle || currentDeck.title}
            {isRetrySession ? ' · Ôn lại câu sai' : ''}
          </p>
          <p className="font-mono-num text-base font-semibold text-slate-900 dark:text-slate-100">
            Câu {currentIndex + 1} / {questions.length}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono-num inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300">
            <Clock className="h-4 w-4 text-slate-400" />
            {formatDuration(elapsedSec)}
          </span>
          <button
            type="button"
            onClick={() => {
              onClearExternalMock?.();
              setMockSessionTitle(null);
              setPhase('setup');
            }}
            className="min-h-[36px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Thoát bài
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div
          className="h-full rounded-full bg-blue-600 transition-all duration-300 dark:bg-blue-500"
          style={{
            width: `${Math.round(((currentIndex + 1) / Math.max(questions.length, 1)) * 100)}%`,
          }}
        />
      </div>

      {usedCrossDeckNote && currentIndex === 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Lưu ý: Bộ thẻ có ít hơn 4 flashcard nên một số đáp án nhiễu được lấy bổ sung tự động.
        </p>
      )}

      {/* Question Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <p className="text-xs font-medium text-slate-400 dark:text-slate-500">
          {currentQuestion.sourceType === 'flashcard'
            ? 'Chọn nghĩa / đáp án phù hợp cho thẻ sau'
            : 'Chọn đáp án đúng nhất'}
          {mockSessionTitle && currentQuestion.sourceDeckTitle && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="text-slate-500 dark:text-slate-400">
                {currentQuestion.sourceDeckTitle}
              </span>
            </>
          )}
          {currentQuestion.riskTier === 'high' && (
            <>
              <span aria-hidden="true"> · </span>
              <span className="text-amber-700 dark:text-amber-400">Ưu tiên sai nhiều / Mong manh</span>
            </>
          )}
        </p>
        <h2 className="mt-2 text-balance text-xl font-semibold leading-snug text-slate-900 dark:text-slate-100 sm:text-2xl">
          {currentQuestion.prompt}
        </h2>

        {/* 4 Options */}
        <div className="mt-6 space-y-3">
          {currentQuestion.options.map((optionText, idx) => {
            const isCorrectOpt = idx === currentQuestion.correctIndex;
            const isChosenOpt = idx === selectedOption;

            let containerClass =
              'border-slate-200 bg-white hover:border-blue-400 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-blue-600 dark:hover:bg-blue-950/20';
            let letterClass =
              'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
            let statusNode: React.ReactNode = null;

            if (hasAnsweredCurrent) {
              if (isCorrectOpt) {
                containerClass =
                  'border-emerald-500 bg-emerald-50/70 dark:border-emerald-600 dark:bg-emerald-950/30';
                letterClass =
                  'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500';
                statusNode = (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Chính xác
                  </span>
                );
              } else if (isChosenOpt && !isCorrectOpt) {
                containerClass =
                  'border-red-500 bg-red-50/70 dark:border-red-600 dark:bg-red-950/30';
                letterClass = 'border-red-600 bg-red-600 text-white dark:border-red-500';
                statusNode = (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                    <XCircle className="h-4 w-4" />
                    Chưa đúng
                  </span>
                );
              } else {
                containerClass =
                  'border-slate-200 bg-slate-50/50 opacity-60 dark:border-slate-800 dark:bg-slate-950/50';
              }
            }

            return (
              <button
                key={idx}
                type="button"
                disabled={hasAnsweredCurrent}
                onClick={() => handleSelectOption(idx)}
                className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${containerClass} ${
                  hasAnsweredCurrent ? 'cursor-default' : 'cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <span
                    className={`font-mono-num flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold ${letterClass}`}
                  >
                    {OPTION_LETTERS[idx]}
                  </span>
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {optionText}
                  </span>
                </div>
                {statusNode}
              </button>
            );
          })}
        </div>

        {/* Immediate Feedback & Explanation */}
        {hasAnsweredCurrent && (
          <div className="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800">
            <div
              className={`rounded-xl border p-4 text-sm ${
                isSelectedCorrect
                  ? 'border-emerald-200 bg-emerald-50/50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-200'
                  : 'border-red-200 bg-red-50/50 text-red-900 dark:border-red-900/50 dark:bg-red-950/20 dark:text-red-200'
              }`}
            >
              <p className="font-semibold">
                {isSelectedCorrect
                  ? 'Chính xác! Bạn đã chọn đúng đáp án.'
                  : `Chưa đúng. Đáp án đúng là ${OPTION_LETTERS[currentQuestion.correctIndex]}.`}
              </p>
              {currentQuestion.explanation && (
                <p className="mt-1.5 text-xs leading-relaxed opacity-90">
                  Giải thích: {currentQuestion.explanation}
                </p>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-400 dark:text-slate-500">
                Nhấn Enter hoặc → để tiếp tục
              </span>
              <button
                type="button"
                onClick={handleNextQuestion}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
              >
                {currentIndex + 1 >= questions.length ? 'Xem kết quả' : 'Câu tiếp theo'}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {!hasAnsweredCurrent && (
        <p className="text-center text-xs text-slate-400 dark:text-slate-500">
          Mẹo: Bấm phím <span className="font-mono-num text-slate-600 dark:text-slate-300">A / B / C / D</span> hoặc{' '}
          <span className="font-mono-num text-slate-600 dark:text-slate-300">1–4</span> để chọn nhanh đáp án.
        </p>
      )}
    </div>
  );
};
