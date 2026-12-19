import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  EyeOff,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Target,
} from 'lucide-react';
import { Deck, ExamPlan, GeneratedQuizQuestion } from '../types';
import {
  AIErrorMeta,
  buildLocalBlindSpots,
  buildLocalExamPlan,
  callAIEndpoint,
  LocalBlindSpotPayload,
  LocalExamPlanPayload,
} from '../utils/aiClient';
import {
  generateId,
  generateWeightedMockExam,
  getItemRiskMetrics,
  getLocalDateString,
} from '../utils/storage';
import { AIFallbackNotice } from './AIFallbackNotice';

interface PlannerViewProps {
  decks: Deck[];
  examPlan: ExamPlan | null;
  onApplyBlindSpots: (
    deckId: string,
    fragileMap: Record<string, string>
  ) => void;
  onToggleItemFragile: (deckId: string, itemId: string, nextFragile: boolean) => void;
  onSaveExamPlan: (plan: ExamPlan | null) => void;
  onStartStudy: (deckId: string) => void;
  onLaunchMockExam: (title: string, questions: GeneratedQuizQuestion[]) => void;
}

type PlannerTab = 'blindspots' | 'examplan' | 'mockexam';

function addDaysToLocalDate(baseDateStr: string, offsetDays: number): string {
  const base = new Date(`${baseDateStr}T00:00:00`);
  base.setDate(base.getDate() + offsetDays);
  return getLocalDateString(base);
}

function diffDaysLocal(fromStr: string, toStr: string): number {
  const from = new Date(`${fromStr}T00:00:00`).getTime();
  const to = new Date(`${toStr}T00:00:00`).getTime();
  return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

export const PlannerView: React.FC<PlannerViewProps> = ({
  decks,
  examPlan,
  onApplyBlindSpots,
  onToggleItemFragile,
  onSaveExamPlan,
  onStartStudy,
  onLaunchMockExam,
}) => {
  const nonEmptyDecks = useMemo(() => decks.filter((d) => d.items.length > 0), [decks]);
  const todayDate = getLocalDateString();

  const [activeSubTab, setActiveSubTab] = useState<PlannerTab>('blindspots');

  // --- 1. Blind-spot detector state ---
  const [selectedDeckId, setSelectedDeckId] = useState<string>(
    () => nonEmptyDecks[0]?.id || decks[0]?.id || ''
  );
  const [blindLoading, setBlindLoading] = useState(false);
  const [blindError, setBlindError] = useState('');
  const [blindFallbackMeta, setBlindFallbackMeta] = useState<AIErrorMeta | null>(null);
  const [blindInsight, setBlindInsight] = useState<{
    deckId: string;
    summary: string;
    studyAdvice: string;
  } | null>(null);

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === selectedDeckId) || decks[0] || null,
    [decks, selectedDeckId]
  );

  const activeDeckItemMetrics = useMemo(() => {
    if (!activeDeck) return [];
    return activeDeck.items
      .map((item) => {
        const risk = getItemRiskMetrics(item);
        const label = item.type === 'flashcard' ? item.front : item.question;
        return {
          item,
          label,
          risk,
          attempts: item.stats?.quizAttempts ?? 0,
          wrong: item.stats?.quizWrong ?? 0,
          slowCorrect: item.stats?.slowCorrectCount ?? 0,
        };
      })
      .sort((a, b) => {
        if (Boolean(a.item.fragile) !== Boolean(b.item.fragile)) {
          return a.item.fragile ? -1 : 1;
        }
        return b.risk.weight - a.risk.weight;
      });
  }, [activeDeck]);

  const fragileCountInDeck = useMemo(
    () => activeDeckItemMetrics.filter((x) => x.item.fragile).length,
    [activeDeckItemMetrics]
  );
  const slowCorrectInDeck = useMemo(
    () => activeDeckItemMetrics.filter((x) => x.slowCorrect > 0).length,
    [activeDeckItemMetrics]
  );
  const highErrorInDeck = useMemo(
    () => activeDeckItemMetrics.filter((x) => x.attempts > 0 && x.risk.errorRate >= 0.35).length,
    [activeDeckItemMetrics]
  );

  const handleDetectBlindSpots = async () => {
    if (!activeDeck || activeDeck.items.length === 0 || blindLoading) return;
    setBlindLoading(true);
    setBlindError('');
    setBlindFallbackMeta(null);

    const payloadItems = activeDeck.items.map((item) => {
      const risk = getItemRiskMetrics(item);
      return {
        id: item.id,
        label: item.type === 'flashcard' ? item.front : item.question,
        type: item.type,
        mastery: item.mastery,
        forgottenCount: item.forgottenCount ?? 0,
        quizAttempts: item.stats?.quizAttempts ?? 0,
        quizWrong: item.stats?.quizWrong ?? 0,
        avgResponseSec: risk.avgResponseSec,
        slowCorrectCount: item.stats?.slowCorrectCount ?? 0,
      };
    });

    const outcome = await callAIEndpoint<LocalBlindSpotPayload>(
      '/api/ai/detect-blind-spots',
      {
        deckTitle: activeDeck.title,
        items: payloadItems,
      },
      {
        lockKey: `detect-blind-spots:${activeDeck.id}`,
        timeoutMs: 45000,
        fallback: () => buildLocalBlindSpots(activeDeck.title, payloadItems),
      }
    );

    setBlindLoading(false);

    if (outcome.locked) return;

    if (!outcome.ok || !outcome.data) {
      setBlindError(outcome.error?.message || 'Không thể phân tích điểm mù lúc này.');
      return;
    }

    if (outcome.source === 'fallback' && outcome.error) {
      setBlindFallbackMeta(outcome.error);
    }

    const fragileMap: Record<string, string> = {};
    for (const f of outcome.data.fragileItems || []) {
      if (f.itemId && f.reason) {
        fragileMap[f.itemId] = f.reason;
      }
    }

    onApplyBlindSpots(activeDeck.id, fragileMap);
    setBlindInsight({
      deckId: activeDeck.id,
      summary: outcome.data.summary || '',
      studyAdvice: outcome.data.studyAdvice || '',
    });
  };

  // --- 2. Backward Exam Plan state ---
  const [planTitle, setPlanTitle] = useState(
    () => examPlan?.title || 'Lộ trình ôn thi trọng tâm'
  );
  const [examDate, setExamDate] = useState(
    () => examPlan?.examDate || addDaysToLocalDate(todayDate, 7)
  );
  const [dailyMinutes, setDailyMinutes] = useState<number>(
    () => examPlan?.dailyMinutes || 45
  );
  const [planDeckIds, setPlanDeckIds] = useState<string[]>(() =>
    examPlan?.deckIds && examPlan.deckIds.length > 0
      ? examPlan.deckIds
      : nonEmptyDecks.map((d) => d.id)
  );
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState('');
  const [planFallbackMeta, setPlanFallbackMeta] = useState<AIErrorMeta | null>(null);

  const missedDays = useMemo(() => {
    if (!examPlan) return [];
    const doneSet = new Set(examPlan.completedDayDates || []);
    return examPlan.days.filter((d) => d.date < todayDate && !doneSet.has(d.date));
  }, [examPlan, todayDate]);

  const togglePlanDeck = (deckId: string) => {
    setPlanDeckIds((prev) =>
      prev.includes(deckId) ? prev.filter((id) => id !== deckId) : [...prev, deckId]
    );
  };

  const generateExamPlan = async (isRebalance = false) => {
    if (planLoading) return;
    const targetDeckIds = isRebalance && examPlan ? examPlan.deckIds : planDeckIds;
    const targetExamDate = isRebalance && examPlan ? examPlan.examDate : examDate;
    const targetMinutes = isRebalance && examPlan ? examPlan.dailyMinutes : dailyMinutes;
    const targetTitle =
      isRebalance && examPlan ? examPlan.title : planTitle.trim() || 'Lộ trình ôn thi';

    const selectedDecks = decks.filter((d) => targetDeckIds.includes(d.id) && d.items.length > 0);
    if (selectedDecks.length === 0) {
      setPlanError('Vui lòng chọn ít nhất 1 bộ thẻ có nội dung để lập lịch.');
      return;
    }

    const daysRemaining = diffDaysLocal(todayDate, targetExamDate);
    if (daysRemaining < 1) {
      setPlanError('Ngày thi phải từ ngày mai trở đi để chia lộ trình ôn tập.');
      return;
    }

    setPlanLoading(true);
    setPlanError('');
    setPlanFallbackMeta(null);

    const decksSummary = selectedDecks.map((d) => {
      let hardCount = 0;
      let mediumCount = 0;
      let easyCount = 0;
      let fragileCount = 0;
      for (const it of d.items) {
        const m = getItemRiskMetrics(it);
        if (it.fragile) fragileCount++;
        if (m.difficulty === 'hard') hardCount++;
        else if (m.difficulty === 'easy') easyCount++;
        else mediumCount++;
      }
      return {
        id: d.id,
        title: d.title,
        total: d.items.length,
        hardCount,
        mediumCount,
        easyCount,
        fragileCount,
      };
    });

    const outcome = await callAIEndpoint<LocalExamPlanPayload>(
      '/api/ai/exam-plan',
      {
        title: targetTitle,
        todayDate,
        examDate: targetExamDate,
        daysRemaining,
        dailyMinutes: targetMinutes,
        isRebalance,
        missedDaysCount: missedDays.length,
        decksSummary,
      },
      {
        lockKey: 'exam-plan',
        timeoutMs: 45000,
        fallback: () =>
          buildLocalExamPlan({
            title: targetTitle,
            todayDate,
            daysRemaining,
            dailyMinutes: targetMinutes,
            isRebalance,
            missedDaysCount: missedDays.length,
            decksSummary,
          }),
      }
    );

    setPlanLoading(false);

    if (outcome.locked) return;

    if (!outcome.ok || !outcome.data || !Array.isArray(outcome.data.days)) {
      setPlanError(outcome.error?.message || 'Không thể tạo kế hoạch ôn thi lúc này.');
      return;
    }

    if (outcome.source === 'fallback' && outcome.error) {
      setPlanFallbackMeta(outcome.error);
    }

    const now = Date.now();
    const nextPlan: ExamPlan = {
      id: examPlan?.id || generateId('plan'),
      title: targetTitle,
      examDate: targetExamDate,
      dailyMinutes: targetMinutes,
      deckIds: selectedDecks.map((d) => d.id),
      aiNote: outcome.data.aiNote || '',
      days: outcome.data.days,
      completedDayDates: [],
      createdAt: examPlan?.createdAt || now,
      updatedAt: now,
    };

    onSaveExamPlan(nextPlan);
  };

  const toggleDayCompleted = (dateStr: string) => {
    if (!examPlan) return;
    const exists = examPlan.completedDayDates.includes(dateStr);
    const nextCompleted = exists
      ? examPlan.completedDayDates.filter((d) => d !== dateStr)
      : [...examPlan.completedDayDates, dateStr];

    onSaveExamPlan({
      ...examPlan,
      completedDayDates: nextCompleted,
      updatedAt: Date.now(),
    });
  };

  // --- 3. Weighted Mock Exam state ---
  const [mockDeckIds, setMockDeckIds] = useState<string[]>(() =>
    nonEmptyDecks.map((d) => d.id)
  );
  const [mockQuestionCount, setMockQuestionCount] = useState<number>(15);

  const selectedMockDecks = useMemo(
    () => decks.filter((d) => mockDeckIds.includes(d.id) && d.items.length > 0),
    [decks, mockDeckIds]
  );

  const mockPoolSummary = useMemo(() => {
    let total = 0;
    let high = 0;
    let medium = 0;
    let review = 0;

    for (const dk of selectedMockDecks) {
      for (const it of dk.items) {
        total++;
        const r = getItemRiskMetrics(it);
        if (r.riskTier === 'high') high++;
        else if (r.riskTier === 'review') review++;
        else medium++;
      }
    }
    return { total, high, medium, review };
  }, [selectedMockDecks]);

  const toggleMockDeck = (deckId: string) => {
    setMockDeckIds((prev) =>
      prev.includes(deckId) ? prev.filter((id) => id !== deckId) : [...prev, deckId]
    );
  };

  const handleStartWeightedMock = () => {
    if (selectedMockDecks.length === 0) return;
    const actualCount = Math.min(mockQuestionCount, mockPoolSummary.total);
    if (actualCount <= 0) return;

    const { questions } = generateWeightedMockExam(selectedMockDecks, decks, actualCount);
    const title =
      selectedMockDecks.length === 1
        ? `Đề thi mô phỏng · ${selectedMockDecks[0].title}`
        : `Đề thi mô phỏng (${selectedMockDecks.length} bộ thẻ)`;
    onLaunchMockExam(title, questions);
  };

  if (decks.length === 0 || nonEmptyDecks.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
        <Target className="mx-auto h-10 w-10 text-slate-400" />
        <h2 className="mt-3 text-lg font-semibold text-slate-900 dark:text-slate-100">
          Chưa có dữ liệu bộ thẻ để lập lộ trình
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Hãy tạo ít nhất một bộ thẻ có nội dung để sử dụng phân tích điểm mù, lập lịch ôn thi và trộn đề mô phỏng.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Segmented Navigation */}
      <section className="flex flex-col gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
            Cá nhân hóa tiến độ &amp; Chống quên
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Phát hiện điểm mù theo tốc độ trả lời, chia lịch ôn thi ngược theo ngày thi và tạo đề thi mô phỏng theo tỷ lệ sai.
          </p>
        </div>

        <div
          className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900"
          role="tablist"
          aria-label="Công cụ cá nhân hóa ôn thi"
        >
          {(
            [
              { id: 'blindspots', label: 'Điểm mù & Mong manh', icon: EyeOff },
              { id: 'examplan', label: 'Lịch ôn theo ngày thi', icon: CalendarClock },
              { id: 'mockexam', label: 'Đề thi mô phỏng', icon: SlidersHorizontal },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* TAB 1: BLIND-SPOT DETECTOR */}
      {activeSubTab === 'blindspots' && activeDeck && (
        <div className="space-y-6">
          {/* Controls & Summary */}
          <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <label
                htmlFor="blindspot-deck-select"
                className="text-sm font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
              >
                Chọn bộ thẻ:
              </label>
              <select
                id="blindspot-deck-select"
                value={activeDeck.id}
                disabled={blindLoading}
                onChange={(e) => {
                  setSelectedDeckId(e.target.value);
                  setBlindFallbackMeta(null);
                  setBlindError('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 focus:border-blue-500 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.items.length} mục)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={activeDeck.items.length === 0 || blindLoading}
                onClick={handleDetectBlindSpots}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                {blindLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    AI đang quét điểm mù...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    AI phân tích điểm mù
                  </>
                )}
              </button>

              {fragileCountInDeck > 0 && (
                <button
                  type="button"
                  onClick={() => onStartStudy(activeDeck.id)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200 dark:hover:bg-amber-950/80 whitespace-nowrap"
                >
                  <BookOpen className="h-4 w-4" />
                  Ôn ngay thẻ Mong manh ({fragileCountInDeck})
                </button>
              )}
            </div>
          </div>

          {/* KPI Row */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Tổng thẻ phân tích
              </p>
              <p className="font-mono-num mt-1.5 text-2xl font-bold text-slate-900 dark:text-slate-100">
                {activeDeck.items.length}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Thẻ gắn nhãn Mong manh
              </p>
              <p className="font-mono-num mt-1.5 text-2xl font-bold text-amber-600 dark:text-amber-400">
                {fragileCountInDeck}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Đúng nhưng phản xạ chậm
              </p>
              <p className="font-mono-num mt-1.5 text-2xl font-bold text-slate-900 dark:text-slate-100">
                {slowCorrectInDeck}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Tỷ lệ sai cao (&ge;35%)
              </p>
              <p className="font-mono-num mt-1.5 text-2xl font-bold text-red-600 dark:text-red-400">
                {highErrorInDeck}
              </p>
            </div>
          </div>

          {blindFallbackMeta && (
            <AIFallbackNotice
              meta={blindFallbackMeta}
              isFallbackActive
              onRetry={() => void handleDetectBlindSpots()}
              retryDisabled={blindLoading}
            />
          )}

          {blindError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{blindError}</span>
            </div>
          )}

          {blindInsight && blindInsight.deckId === activeDeck.id && (
            <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-5 text-xs leading-relaxed dark:border-blue-900/60 dark:bg-blue-950/20">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Kết luận điểm mù từ AI · {activeDeck.title}
              </p>
              {blindInsight.summary && (
                <p className="mt-1.5 text-slate-700 dark:text-slate-300">{blindInsight.summary}</p>
              )}
              {blindInsight.studyAdvice && (
                <p className="mt-1.5 font-medium text-blue-700 dark:text-blue-400">
                  Khuyến nghị: {blindInsight.studyAdvice}
                </p>
              )}
            </div>
          )}

          {/* Items Telemetry Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Chỉ số phản xạ &amp; độ vững từng thẻ (tự đẩy thẻ Mong manh lên đầu khi Học thẻ)
              </h2>
            </div>

            {activeDeckItemMetrics.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                Bộ thẻ này chưa có nội dung nào.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {activeDeckItemMetrics.map(({ item, label, risk, attempts, wrong, slowCorrect }) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 px-5 py-3.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {label}
                        </p>
                        {item.fragile && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Mong manh
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          Thi:{' '}
                          <span className="font-mono-num">
                            {attempts > 0 ? `${wrong}/${attempts} sai (${risk.errorRatePct}%)` : 'chưa thi'}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Thời gian TB:{' '}
                          <span className="font-mono-num">
                            {attempts > 0 ? `${risk.avgResponseSec}s` : '—'}
                          </span>
                        </span>
                        {slowCorrect > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num text-amber-700 dark:text-amber-400">
                              {slowCorrect} lần đúng chậm (&ge;8s)
                            </span>
                          </>
                        )}
                        {(item.forgottenCount ?? 0) > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num text-red-600 dark:text-red-400">
                              Quên {item.forgottenCount} lần
                            </span>
                          </>
                        )}
                      </div>

                      {item.fragile && item.fragileReason && (
                        <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                          Lý do: {item.fragileReason}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onToggleItemFragile(activeDeck.id, item.id, !Boolean(item.fragile))
                        }
                        className="min-h-[34px] rounded-xl border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 whitespace-nowrap"
                      >
                        {item.fragile ? 'Gỡ nhãn Mong manh' : 'Gắn Mong manh'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BACKWARD EXAM PLANNER */}
      {activeSubTab === 'examplan' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left 5 Cols: Config Form */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Thiết lập mục tiêu ngày thi
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              AI chia khối lượng thẻ khó/trung bình/dễ ngược từ ngày thi theo quỹ phút rảnh mỗi ngày.
            </p>

            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="exam-plan-title"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Tên kỳ thi / Mục tiêu
                </label>
                <input
                  id="exam-plan-title"
                  type="text"
                  value={planTitle}
                  onChange={(e) => setPlanTitle(e.target.value)}
                  placeholder="Ví dụ: Thi IELTS Reading & Vocabulary"
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="exam-date-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Ngày thi
                  </label>
                  <input
                    id="exam-date-input"
                    type="date"
                    min={addDaysToLocalDate(todayDate, 1)}
                    value={examDate}
                    onChange={(e) => setExamDate(e.target.value)}
                    className="font-mono-num mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label
                    htmlFor="daily-minutes-input"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Số phút rảnh / ngày
                  </label>
                  <input
                    id="daily-minutes-input"
                    type="number"
                    min={10}
                    max={360}
                    step={5}
                    value={dailyMinutes}
                    onChange={(e) =>
                      setDailyMinutes(Math.max(10, Math.min(360, Number(e.target.value) || 30)))
                    }
                    className="font-mono-num mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Bộ thẻ tham gia ôn thi ({planDeckIds.length} đã chọn)
                </span>
                <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {nonEmptyDecks.map((dk) => {
                    const checked = planDeckIds.includes(dk.id);
                    return (
                      <label
                        key={dk.id}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePlanDeck(dk.id)}
                            className="h-4 w-4 rounded border-slate-300 text-blue-600"
                          />
                          {dk.title}
                        </span>
                        <span className="font-mono-num text-slate-500 dark:text-slate-400">
                          {dk.items.length} thẻ
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {planFallbackMeta && (
                <AIFallbackNotice
                  meta={planFallbackMeta}
                  isFallbackActive={Boolean(examPlan)}
                  onRetry={() => void generateExamPlan(false)}
                  retryDisabled={planLoading}
                />
              )}

              {planError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{planError}</span>
                </div>
              )}

              <button
                type="button"
                disabled={planLoading || planDeckIds.length === 0}
                onClick={() => void generateExamPlan(false)}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {planLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    AI đang chia lộ trình...
                  </>
                ) : (
                  <>
                    <CalendarClock className="h-4 w-4" />
                    {examPlan ? 'Tạo lại kế hoạch ôn thi' : 'Lập kế hoạch ôn thi ngược'}
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Right 7 Cols: Active Schedule & Auto-Rebalance */}
          <section className="space-y-4 lg:col-span-7">
            {!examPlan ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
                <CalendarClock className="mx-auto h-10 w-10 text-slate-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  Chưa có lộ trình ôn thi nào
                </h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Chọn ngày thi và số phút rảnh mỗi ngày ở cột bên để AI tự động chia tải từng ngày.
                </p>
              </div>
            ) : (
              <>
                {/* Lag Warning & Rebalance Banner */}
                {missedDays.length > 0 && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/30 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div>
                        <p className="font-semibold">
                          Bạn đang trễ lịch <span className="font-mono-num">{missedDays.length}</span> ngày
                        </p>
                        <p className="mt-0.5 opacity-90">
                          Hệ thống có thể tự động dồn lại khối lượng thẻ chưa thuộc vào các ngày còn lại trước ngày thi.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={planLoading}
                      onClick={() => void generateExamPlan(true)}
                      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Tự điều chỉnh lại lịch
                    </button>
                  </div>
                )}

                {/* Plan Overview Card */}
                <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                        {examPlan.title}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Ngày thi:{' '}
                        <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                          {examPlan.examDate}
                        </span>
                        <span aria-hidden="true"> · </span>
                        Còn{' '}
                        <span className="font-mono-num font-semibold text-blue-600 dark:text-blue-400">
                          {Math.max(0, diffDaysLocal(todayDate, examPlan.examDate))} ngày
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-num">{examPlan.dailyMinutes} phút/ngày</span>
                        <span aria-hidden="true"> · </span>
                        Đã xong{' '}
                        <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                          {examPlan.completedDayDates.length}/{examPlan.days.length} ngày
                        </span>
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={planLoading}
                      onClick={() => void generateExamPlan(true)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Điều chỉnh lịch
                    </button>
                  </div>

                  {examPlan.aiNote && (
                    <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Chiến lược AI:{' '}
                      </span>
                      {examPlan.aiNote}
                    </p>
                  )}
                </div>

                {/* Daily Schedule List */}
                <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                  {examPlan.days.map((day) => {
                    const isDone = examPlan.completedDayDates.includes(day.date);
                    const isToday = day.date === todayDate;
                    const isPastMissed = day.date < todayDate && !isDone;

                    return (
                      <div
                        key={day.date}
                        className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between ${
                          isToday ? 'bg-blue-50/40 dark:bg-blue-950/15' : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                              Ngày {day.dayNumber} ({day.date})
                            </span>
                            {isToday && (
                              <span className="font-semibold text-blue-600 dark:text-blue-400">
                                · Hôm nay
                              </span>
                            )}
                            {isPastMissed && (
                              <span className="font-semibold text-amber-700 dark:text-amber-400">
                                · Bị trễ
                              </span>
                            )}
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {day.phaseLabel}
                            </span>
                          </div>

                          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                            {day.focusNote}
                          </p>

                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono-num text-red-600 dark:text-red-400">
                              {day.hardCount} khó
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num text-amber-700 dark:text-amber-400">
                              {day.mediumCount} trung bình
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                              {day.easyCount} dễ
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              ~{day.estimatedMinutes} phút
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleDayCompleted(day.date)}
                            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              isDone
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                            }`}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {isDone ? 'Đã hoàn thành' : 'Đánh dấu xong'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: WEIGHTED MOCK EXAM GENERATOR */}
      {activeSubTab === 'mockexam' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Cấu hình đề thi mô phỏng theo tỷ lệ
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Hệ thống tự trộn câu hỏi từ nhiều bộ thẻ, ưu tiên tỷ trọng cao hơn cho các thẻ có tỷ lệ sai cao, phản xạ chậm hoặc đang gắn nhãn Mong manh.
            </p>

            <div className="mt-5 space-y-5">
              <div>
                <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Chọn các bộ thẻ trộn đề ({selectedMockDecks.length} bộ)</span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setMockDeckIds(nonEmptyDecks.map((d) => d.id))}
                      className="text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Chọn tất cả
                    </button>
                    <button
                      type="button"
                      onClick={() => setMockDeckIds([])}
                      className="text-slate-500 hover:underline dark:text-slate-400"
                    >
                      Bỏ chọn
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {nonEmptyDecks.map((dk) => {
                    const checked = mockDeckIds.includes(dk.id);
                    const highCount = dk.items.filter(
                      (it) => getItemRiskMetrics(it).riskTier === 'high'
                    ).length;

                    return (
                      <label
                        key={dk.id}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs transition-colors ${
                          checked
                            ? 'border-blue-500 bg-blue-50/40 dark:border-blue-600 dark:bg-blue-950/20'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2 font-medium text-slate-900 dark:text-slate-100">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMockDeck(dk.id)}
                            className="h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600"
                          />
                          <span className="truncate">{dk.title}</span>
                        </span>
                        <span className="font-mono-num shrink-0 text-slate-500 dark:text-slate-400">
                          {dk.items.length} mục
                          {highCount > 0 ? ` · ${highCount} yếu` : ''}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Số lượng câu hỏi trong đề mô phỏng
                </span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[10, 15, 20, 30].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setMockQuestionCount(num)}
                      className={`font-mono-num min-h-[38px] rounded-xl border px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        mockQuestionCount === num
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {num} câu
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <ClipboardCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Phân bổ nguồn câu hỏi hiện có
              </div>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-medium text-red-700 dark:text-red-400">
                    Ưu tiên cao (Sai nhiều / Mong manh / Quên)
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {mockPoolSummary.high} mục
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-medium text-amber-700 dark:text-amber-400">
                    Trung bình / Mới học
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {mockPoolSummary.medium} mục
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    Ôn duy trì (Đã thuộc)
                  </span>
                  <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                    {mockPoolSummary.review} mục
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Thuật toán chọn đề có trọng số giúp nhóm câu hay sai và thẻ Mong manh xuất hiện với xác suất cao gấp 3–7 lần so với thẻ đã thuộc.
              </p>
            </div>

            <button
              type="button"
              disabled={mockPoolSummary.total === 0}
              onClick={handleStartWeightedMock}
              className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              Bắt đầu thi mô phỏng ({Math.min(mockQuestionCount, mockPoolSummary.total)} câu)
            </button>
          </section>
        </div>
      )}
    </div>
  );
};
