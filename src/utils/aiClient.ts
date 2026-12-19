import { ExamPlanDay } from '../types';
import { getLocalDateString, shuffleArray } from './storage';

export type AIErrorCode =
  | 'MISSING_KEY'
  | 'API_KEY_INVALID'
  | 'QUOTA_EXCEEDED'
  | 'OVERLOADED'
  | 'BAD_RESPONSE'
  | 'VALIDATION_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

export interface AIErrorMeta {
  code: AIErrorCode;
  status: number;
  label: string;
  message: string;
  hint: string;
  attempts: number;
  retryable: boolean;
}

export interface AICallOutcome<T> {
  ok: boolean;
  source: 'ai' | 'fallback';
  data?: T;
  error?: AIErrorMeta;
  /** True when the request was skipped because an identical action is already in flight */
  locked?: boolean;
}

export function getAIErrorLabel(code: AIErrorCode): string {
  switch (code) {
    case 'MISSING_KEY':
      return 'Thiếu API key';
    case 'API_KEY_INVALID':
      return 'Lỗi API key / quyền truy cập (403)';
    case 'QUOTA_EXCEEDED':
      return 'Vượt quota / giới hạn gọi (429)';
    case 'OVERLOADED':
      return 'Máy chủ Gemini quá tải (503)';
    case 'BAD_RESPONSE':
      return 'Phản hồi AI lỗi định dạng (502)';
    case 'NETWORK_ERROR':
      return 'Lỗi kết nối mạng';
    case 'VALIDATION_ERROR':
      return 'Dữ liệu chưa hợp lệ (400)';
    default:
      return 'Lỗi gọi Gemini API';
  }
}

function getDefaultHint(code: AIErrorCode): string {
  switch (code) {
    case 'MISSING_KEY':
    case 'API_KEY_INVALID':
      return 'Kiểm tra GEMINI_API_KEY trong Settings > Secrets.';
    case 'QUOTA_EXCEEDED':
      return 'Chờ ít phút hoặc kiểm tra hạn mức API key trong Settings > Secrets.';
    case 'OVERLOADED':
      return 'Hệ thống đã tự động thử lại 3 lần nhưng máy chủ vẫn bận.';
    case 'NETWORK_ERROR':
      return 'Kiểm tra kết nối mạng và thử lại khi ổn định.';
    default:
      return 'Đã tự động chuyển sang chế độ dự phòng cục bộ để không gián đoạn việc học.';
  }
}

function normalizeErrorCode(raw: unknown, status: number): AIErrorCode {
  if (
    raw === 'MISSING_KEY' ||
    raw === 'API_KEY_INVALID' ||
    raw === 'QUOTA_EXCEEDED' ||
    raw === 'OVERLOADED' ||
    raw === 'BAD_RESPONSE' ||
    raw === 'VALIDATION_ERROR' ||
    raw === 'NETWORK_ERROR' ||
    raw === 'UNKNOWN_ERROR'
  ) {
    return raw;
  }
  if (status === 401) return 'MISSING_KEY';
  if (status === 403) return 'API_KEY_INVALID';
  if (status === 429) return 'QUOTA_EXCEEDED';
  if (status === 503 || status === 504) return 'OVERLOADED';
  if (status === 400) return 'VALIDATION_ERROR';
  if (status === 502) return 'BAD_RESPONSE';
  if (status === 0) return 'NETWORK_ERROR';
  return 'UNKNOWN_ERROR';
}

// Per-action in-flight mutex to guarantee buttons/shortcuts cannot fire duplicate concurrent calls
const inFlightLocks = new Set<string>();

export async function callAIEndpoint<T>(
  endpoint: string,
  body: Record<string, unknown>,
  options: {
    lockKey?: string;
    timeoutMs?: number;
    fallback?: (err: AIErrorMeta) => T | null;
  } = {}
): Promise<AICallOutcome<T>> {
  const lockKey = options.lockKey || endpoint;
  if (inFlightLocks.has(lockKey)) {
    return { ok: false, source: 'fallback', locked: true };
  }

  inFlightLocks.add(lockKey);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 45000;
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }

    if (response.ok) {
      return {
        ok: true,
        source: 'ai',
        data: payload as unknown as T,
      };
    }

    const code = normalizeErrorCode(payload.code, response.status);
    const meta: AIErrorMeta = {
      code,
      status: response.status,
      label: getAIErrorLabel(code),
      message:
        typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : 'Không thể hoàn tất yêu cầu Gemini API lúc này.',
      hint:
        typeof payload.hint === 'string' && payload.hint.trim()
          ? payload.hint.trim()
          : getDefaultHint(code),
      attempts: typeof payload.attempts === 'number' ? payload.attempts : 1,
      retryable: Boolean(payload.retryable),
    };

    // Never run local fallback on validation errors (400) — user should fix input
    if (code !== 'VALIDATION_ERROR' && options.fallback) {
      const fallbackData = options.fallback(meta);
      if (fallbackData !== null) {
        return {
          ok: true,
          source: 'fallback',
          data: fallbackData,
          error: meta,
        };
      }
    }

    return {
      ok: false,
      source: 'fallback',
      error: meta,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const meta: AIErrorMeta = {
      code: 'NETWORK_ERROR',
      status: 0,
      label: getAIErrorLabel('NETWORK_ERROR'),
      message: isAbort
        ? 'Yêu cầu quá thời gian chờ phản hồi từ Gemini API.'
        : 'Mất kết nối tới máy chủ ứng dụng.',
      hint: getDefaultHint('NETWORK_ERROR'),
      attempts: 1,
      retryable: true,
    };

    if (options.fallback) {
      const fallbackData = options.fallback(meta);
      if (fallbackData !== null) {
        return {
          ok: true,
          source: 'fallback',
          data: fallbackData,
          error: meta,
        };
      }
    }

    return {
      ok: false,
      source: 'fallback',
      error: meta,
    };
  } finally {
    window.clearTimeout(timeoutId);
    inFlightLocks.delete(lockKey);
  }
}

/* ============================================================================
 * Deterministic Local Fallbacks (used transparently when Gemini API fails)
 * ============================================================================ */

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'la',
  'va',
  'cua',
  'cho',
  'voi',
  'mot',
  'nhung',
  'cac',
  'duoc',
  'trong',
  'khi',
  'tai',
  'theo',
  'tu',
  'den',
  'nay',
  'do',
  'co',
  'khong',
  'the',
  'and',
  'or',
  'of',
  'in',
  'to',
  'a',
  'an',
  'is',
  'are',
  'be',
  'for',
  'on',
  'with',
]);

function extractKeywords(text: string): string[] {
  const tokens = normalizeText(text).split(' ').filter(Boolean);
  const unique = new Set<string>();
  for (const tk of tokens) {
    if (tk.length >= 2 && !STOP_WORDS.has(tk)) {
      unique.add(tk);
    }
  }
  return Array.from(unique);
}

// 1. Local Fallback: Card Explain / ELI5
export interface LocalExplainPayload {
  simpleAnalogy: string;
  summary: string;
  memoryTip: string;
  examples: string[];
}

export function buildLocalCardExplanation(input: {
  front: string;
  back: string;
  hint?: string;
  mode: 'standard' | 'eli5';
}): LocalExplainPayload {
  const cleanFront = input.front.trim();
  const cleanBack = input.back.trim();
  const cleanHint = input.hint?.trim() || '';
  const words = cleanBack
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .slice(0, 6);
  const initials = words.map((w) => w[0]?.toUpperCase() || '').join('-');

  if (input.mode === 'eli5') {
    return {
      simpleAnalogy: `Hãy xem "${cleanFront}" như một nhãn dán quen thuộc: mỗi khi gặp từ khóa này, não bạn chỉ cần liên kết ngay với ý chính "${cleanBack}".`,
      summary: `Hiểu đơn giản nhất: ${cleanFront} có nghĩa là ${cleanBack}.${
        cleanHint ? ` Gợi ý gốc để bám sát: ${cleanHint}.` : ''
      }`,
      memoryTip: `Mẹo nhớ cục bộ: Tự đọc nhẩm 1 câu ngắn ghép cả "${cleanFront}" và "${cleanBack}" (chữ đầu gợi nhớ: ${
        initials || cleanBack.slice(0, 1).toUpperCase()
      }), sau đó che đáp án nói lại sau 10 giây.`,
      examples: [
        `Câu hỏi tự kiểm tra: "Khi thấy '${cleanFront}', mình cần nhớ ngay đến ý gì?" → "${cleanBack}".`,
        cleanHint
          ? `Áp dụng theo gợi ý sẵn có: ${cleanHint}`
          : `Đổi chiều ôn tập: Hãy tự nghĩ ngược từ "${cleanBack}" để gọi đúng "${cleanFront}".`,
      ],
    };
  }

  return {
    simpleAnalogy: '',
    summary: `Nội dung trọng tâm cần nhớ: "${cleanFront}" tương ứng với "${cleanBack}".${
      cleanHint ? ` Gợi ý kèm theo: ${cleanHint}.` : ''
    }`,
    memoryTip: `Gợi nhớ theo cụm từ khóa: bám vào ${words
      .slice(0, 4)
      .join(' ')}${initials ? ` (${initials})` : ''} thay vì học vẹt từng chữ.`,
    examples: [
      `Ôn nhanh xuôi: ${cleanFront} → ${cleanBack}`,
      cleanHint
        ? `Gợi ý ứng dụng: ${cleanHint}`
        : `Ôn nhanh ngược: Khi gặp mô tả "${cleanBack}", hãy nhắc lại "${cleanFront}".`,
    ],
  };
}

// 2. Local Fallback: Grading Rubric
export interface LocalGradingPayload {
  score: number;
  verdict: 'excellent' | 'partial' | 'needs_work';
  verdictLabel: string;
  coveredPoints: string[];
  missingPoints: string[];
  suggestedAnswer: string;
  feedback: string;
}

export function buildLocalGradeAnswer(input: {
  expectedBack: string;
  userAnswer: string;
}): LocalGradingPayload {
  const expectedNorm = normalizeText(input.expectedBack);
  const userNorm = normalizeText(input.userAnswer);

  const expectedClauses = input.expectedBack
    .split(/[;,.\n/]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const expectedKeywords = extractKeywords(input.expectedBack);
  const userKeywordsSet = new Set(extractKeywords(input.userAnswer));

  const coveredPoints: string[] = [];
  const missingPoints: string[] = [];

  if (expectedClauses.length >= 2) {
    for (const clause of expectedClauses.slice(0, 5)) {
      const kws = extractKeywords(clause);
      if (kws.length === 0) continue;
      const hitCount = kws.filter((k) => userKeywordsSet.has(k)).length;
      if (hitCount / kws.length >= 0.5) {
        coveredPoints.push(clause);
      } else {
        missingPoints.push(clause);
      }
    }
  } else {
    for (const kw of expectedKeywords.slice(0, 6)) {
      if (userKeywordsSet.has(kw)) {
        coveredPoints.push(`Nhắc đến từ khóa "${kw}"`);
      } else {
        missingPoints.push(`Thiếu từ khóa liên quan "${kw}"`);
      }
    }
  }

  let ratio = 0;
  if (expectedNorm && userNorm && (expectedNorm === userNorm || userNorm.includes(expectedNorm))) {
    ratio = 1;
  } else if (expectedKeywords.length > 0) {
    const hits = expectedKeywords.filter((k) => userKeywordsSet.has(k)).length;
    ratio = hits / expectedKeywords.length;
  }

  const score = Math.min(10, Math.max(0, Math.round(ratio * 10)));
  const verdict: 'excellent' | 'partial' | 'needs_work' =
    score >= 8 ? 'excellent' : score >= 5 ? 'partial' : 'needs_work';
  const verdictLabel =
    verdict === 'excellent'
      ? 'Đạt yêu cầu (chấm cục bộ)'
      : verdict === 'partial'
      ? 'Đúng một phần (chấm cục bộ)'
      : 'Cần ôn lại (chấm cục bộ)';

  return {
    score,
    verdict,
    verdictLabel,
    coveredPoints: coveredPoints.slice(0, 4),
    missingPoints: score >= 9 ? [] : missingPoints.slice(0, 4),
    suggestedAnswer: input.expectedBack.trim(),
    feedback:
      score >= 8
        ? 'Chấm đối chiếu từ khóa cục bộ: câu trả lời khớp sát các ý chính của đáp án mẫu.'
        : score >= 5
        ? 'Chấm đối chiếu từ khóa cục bộ: đã đúng một phần, hãy đối chiếu thêm với đáp án gốc bên dưới.'
        : 'Chấm đối chiếu từ khóa cục bộ: độ khớp từ khóa còn thấp. Bạn nên kiểm tra lại đáp án gốc (hoặc thử lại khi AI sẵn sàng).',
  };
}

// 3. Local Fallback: Batched Error Debrief
export interface WrongDebriefInput {
  prompt: string;
  userChoice: string;
  correctChoice: string;
  explanation?: string;
}

export interface LocalErrorDebriefPayload {
  batchedCount: number;
  overallPattern: string;
  clusters: Array<{
    topic: string;
    confusionSummary: string;
    distinctionTip: string;
    relatedPrompts: string[];
  }>;
  checkQuestion: {
    question: string;
    options: [string, string, string, string];
    correctIndex: 0 | 1 | 2 | 3;
    explanation: string;
  } | null;
}

export function buildLocalErrorDebrief(
  deckTitle: string,
  wrongItems: WrongDebriefInput[]
): LocalErrorDebriefPayload {
  const uniqueWrong: WrongDebriefInput[] = [];
  const seen = new Set<string>();
  for (const w of wrongItems) {
    const k = `${w.prompt}||${w.userChoice}||${w.correctChoice}`;
    if (!seen.has(k)) {
      seen.add(k);
      uniqueWrong.push(w);
    }
  }

  // Group into up to 3 clusters
  const chunkSize = Math.max(1, Math.ceil(uniqueWrong.length / Math.min(3, uniqueWrong.length)));
  const clusters: LocalErrorDebriefPayload['clusters'] = [];

  for (let i = 0; i < uniqueWrong.length; i += chunkSize) {
    const slice = uniqueWrong.slice(i, i + chunkSize);
    const first = slice[0];
    clusters.push({
      topic:
        slice.length === 1
          ? `Nhầm lẫn ở: ${first.prompt.slice(0, 48)}`
          : `Nhóm câu sai #${clusters.length + 1} (${slice.length} câu · ${deckTitle})`,
      confusionSummary: slice
        .slice(0, 2)
        .map(
          (w) =>
            `Ở "${w.prompt.slice(0, 44)}", bạn chọn "${w.userChoice}" thay vì đáp án đúng "${w.correctChoice}".`
        )
        .join(' '),
      distinctionTip:
        first.explanation?.trim() ||
        `Ghi nhớ đối chiếu cặp dễ nhầm: KHÔNG chọn "${first.userChoice}", đáp án chuẩn là "${first.correctChoice}".`,
      relatedPrompts: slice.map((w) => w.prompt.slice(0, 56)).slice(0, 5),
    });
  }

  let checkQuestion: LocalErrorDebriefPayload['checkQuestion'] = null;
  if (uniqueWrong.length > 0) {
    const target = uniqueWrong[0];
    const distractorPool = Array.from(
      new Set(
        [
          target.userChoice,
          ...uniqueWrong.slice(1).map((w) => w.correctChoice),
          ...uniqueWrong.slice(1).map((w) => w.userChoice),
          'Không phải các phương án còn lại',
          'Định nghĩa chưa đúng trọng tâm',
          'Khái niệm dễ nhầm khác',
        ].filter((s) => s && s.trim() && s.trim() !== target.correctChoice.trim())
      )
    ).slice(0, 3);

    const combined = shuffleArray([
      { text: target.correctChoice, isCorrect: true },
      ...distractorPool.map((text) => ({ text, isCorrect: false })),
    ]);
    const correctIndex = Math.max(
      0,
      combined.findIndex((c) => c.isCorrect)
    ) as 0 | 1 | 2 | 3;

    checkQuestion = {
      question: `[Kiểm tra nhanh] ${target.prompt}`,
      options: combined.map((c) => c.text) as [string, string, string, string],
      correctIndex,
      explanation:
        target.explanation?.trim() ||
        `Đáp án đúng là "${target.correctChoice}" (vừa rồi bạn đã chọn nhầm "${target.userChoice}").`,
    };
  }

  return {
    batchedCount: uniqueWrong.length,
    overallPattern: `Đã gộp phân tích cục bộ ${uniqueWrong.length} câu sai trong "${deckTitle}". Tập trung đối chiếu lại các cặp phương án bạn chọn nhầm so với đáp án đúng bên dưới.`,
    clusters,
    checkQuestion,
  };
}

// 4. Local Fallback: Blind-spot Detection
export interface LocalBlindSpotInput {
  id: string;
  label: string;
  mastery: string;
  forgottenCount: number;
  quizAttempts: number;
  quizWrong: number;
  avgResponseSec: number;
  slowCorrectCount: number;
}

export interface LocalBlindSpotPayload {
  summary: string;
  studyAdvice: string;
  fragileItems: Array<{ itemId: string; reason: string; priority: 'high' | 'medium' }>;
}

export function buildLocalBlindSpots(
  deckTitle: string,
  items: LocalBlindSpotInput[]
): LocalBlindSpotPayload {
  const scored = items
    .map((it) => {
      const errorRate = it.quizAttempts > 0 ? it.quizWrong / it.quizAttempts : 0;
      let riskScore = 0;
      const reasons: string[] = [];

      if (it.quizAttempts > 0 && errorRate >= 0.35) {
        riskScore += 5 + errorRate * 4;
        reasons.push(`sai ${it.quizWrong}/${it.quizAttempts} lần (${Math.round(errorRate * 100)}%)`);
      }
      if (it.slowCorrectCount > 0 || it.avgResponseSec >= 8) {
        riskScore += 4;
        reasons.push(`phản xạ chậm (${it.avgResponseSec}s/câu)`);
      }
      if (it.mastery === 'forgotten' || it.forgottenCount >= 2) {
        riskScore += 3.5 + Math.min(3, it.forgottenCount * 0.6);
        reasons.push(`đã quên ${it.forgottenCount} lần`);
      }
      if (reasons.length === 0 && it.mastery === 'new') {
        riskScore += 0.8;
        reasons.push('chưa ôn sâu, cần củng cố sớm');
      }

      return { it, riskScore, reasons };
    })
    .filter((x) => x.riskScore > 0)
    .sort((a, b) => b.riskScore - a.riskScore)
    .slice(0, 12);

  const fragileItems = scored.map((s) => ({
    itemId: s.it.id,
    reason: `Phân tích cục bộ: ${s.reasons.join(', ')}.`,
    priority: (s.riskScore >= 4 ? 'high' : 'medium') as 'high' | 'medium',
  }));

  return {
    summary:
      fragileItems.length > 0
        ? `Quét cục bộ trên "${deckTitle}" phát hiện ${fragileItems.length} thẻ cần ưu tiên dựa trên tỷ lệ sai, số lần quên và tốc độ trả lời.`
        : `Chưa ghi nhận thẻ điểm mù rõ rệt trong "${deckTitle}". Hãy làm thêm 1 lượt Quiz để có dữ liệu phản xạ.`,
    studyAdvice:
      fragileItems.length > 0
        ? 'Hãy bấm "Ôn ngay thẻ Mong manh" để ưu tiên nhóm thẻ này lên đầu hàng đợi trước khi làm đề mô phỏng.'
        : 'Tiếp tục duy trì ôn thẻ đều đặn và kiểm tra trắc nghiệm để đo tốc độ phản xạ.',
    fragileItems,
  };
}

// 5. Local Fallback: Backward Exam Plan
export interface LocalExamPlanInput {
  title: string;
  todayDate: string;
  daysRemaining: number;
  dailyMinutes: number;
  isRebalance: boolean;
  missedDaysCount: number;
  decksSummary: Array<{
    title: string;
    total: number;
    hardCount: number;
    mediumCount: number;
    easyCount: number;
  }>;
}

export interface LocalExamPlanPayload {
  aiNote: string;
  days: ExamPlanDay[];
}

export function buildLocalExamPlan(input: LocalExamPlanInput): LocalExamPlanPayload {
  const scheduleLength = Math.max(1, Math.min(input.daysRemaining, 21));
  const totalHard = input.decksSummary.reduce((a, d) => a + d.hardCount, 0);
  const totalMedium = input.decksSummary.reduce((a, d) => a + d.mediumCount, 0);
  const totalEasy = input.decksSummary.reduce((a, d) => a + d.easyCount, 0);

  let remHard = totalHard;
  let remMed = totalMedium;
  let remEasy = totalEasy;

  const start = new Date(`${input.todayDate}T00:00:00`);
  const deckNames = input.decksSummary.map((d) => d.title);

  const days: ExamPlanDay[] = Array.from({ length: scheduleLength }, (_, idx) => {
    const d = new Date(start);
    d.setDate(start.getDate() + idx);
    const date = getLocalDateString(d);
    const daysLeftAfterThis = scheduleLength - idx;
    const isFinalReview = scheduleLength >= 3 && idx >= scheduleLength - 1;
    const isEarly = idx < Math.ceil(scheduleLength * 0.45);

    let hardCount = 0;
    let mediumCount = 0;
    let easyCount = 0;

    if (isFinalReview) {
      hardCount = Math.min(remHard, Math.max(0, Math.ceil(totalHard * 0.15)));
      mediumCount = remMed;
      easyCount = Math.max(remEasy, Math.ceil(totalEasy * 0.5));
    } else if (isEarly) {
      const earlySlots = Math.max(1, Math.ceil(scheduleLength * 0.45) - idx);
      hardCount = Math.ceil(remHard / earlySlots);
      mediumCount = Math.min(remMed, Math.floor(totalMedium / Math.max(2, scheduleLength)));
      easyCount = 0;
    } else {
      hardCount = Math.ceil(remHard / daysLeftAfterThis);
      mediumCount = Math.ceil(remMed / Math.max(1, daysLeftAfterThis));
      easyCount = Math.ceil(remEasy / Math.max(1, daysLeftAfterThis));
    }

    remHard = Math.max(0, remHard - hardCount);
    remMed = Math.max(0, remMed - mediumCount);
    remEasy = Math.max(0, remEasy - easyCount);

    const est = Math.round(hardCount * 2 + mediumCount * 1.2 + easyCount * 0.7);
    const estimatedMinutes = Math.min(input.dailyMinutes, Math.max(10, est || input.dailyMinutes));

    return {
      date,
      dayNumber: idx + 1,
      phaseLabel: isFinalReview
        ? 'Tổng ôn & thi mô phỏng'
        : isEarly
        ? 'Xử lý thẻ khó & mong manh'
        : 'Củng cố kiến thức trung bình',
      focusNote: isFinalReview
        ? 'Rà soát toàn bộ thẻ đã đánh dấu và làm 1 đề thi mô phỏng theo tỷ lệ sai.'
        : isEarly
        ? 'Ưu tiên thẻ chưa nhớ / mong manh trước khi chuyển sang thẻ mới.'
        : 'Cân bằng học thẻ mới và ôn lặp lại các thẻ từng làm sai.',
      targetCards: Math.max(1, hardCount + mediumCount + easyCount),
      hardCount,
      mediumCount,
      easyCount,
      estimatedMinutes,
      deckFocus: deckNames.slice(0, 2),
    };
  });

  return {
    aiNote: input.isRebalance
      ? `Lịch tính cục bộ đã phân bổ lại toàn bộ thẻ còn tồn sau ${input.missedDaysCount} ngày trễ vào ${scheduleLength} ngày còn lại (tối đa ${input.dailyMinutes} phút/ngày).`
      : `Lịch tính cục bộ chia ngược ${scheduleLength} ngày: ưu tiên dọn thẻ khó ở nửa đầu lộ trình, sau đó củng cố thẻ trung bình và tổng ôn sát ngày thi.`,
    days,
  };
}

// 6. Local Fallback: Generate Study Items from Raw Text Notes
export interface LocalGenerateStudyPayload {
  deckTitle: string;
  deckDescription: string;
  flashcards: Array<{ front: string; back: string; hint?: string }>;
  quizzes: Array<{
    question: string;
    options: [string, string, string, string];
    correctIndex: 0 | 1 | 2 | 3;
    explanation?: string;
  }>;
}

export function buildLocalStudyItems(input: {
  topic: string;
  itemType: 'flashcard' | 'quiz' | 'mixed';
  count: number;
  hasAttachments: boolean;
}): LocalGenerateStudyPayload | null {
  const raw = input.topic.trim();
  if (!raw) {
    // Cannot extract text from image/PDF offline without OCR
    return null;
  }

  const lines = raw
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((line) => line.length >= 6);

  const pairs: Array<{ front: string; back: string }> = [];
  for (const line of lines) {
    const match = line.match(/^([^:\-–—]{2,70}?)\s*[:\-–—]\s*(.{2,})$/);
    if (match) {
      pairs.push({ front: match[1].trim(), back: match[2].trim() });
    } else if (line.length >= 16) {
      const words = line.split(/\s+/);
      const cut = Math.min(5, Math.max(2, Math.floor(words.length / 3)));
      pairs.push({
        front: `${words.slice(0, cut).join(' ')}... là gì?`,
        back: line,
      });
    }
  }

  if (pairs.length === 0) {
    return null;
  }

  const targetPairs = pairs.slice(0, Math.min(input.count, pairs.length));
  const allBacks = targetPairs.map((p) => p.back);

  const wantFlashcards =
    input.itemType === 'flashcard'
      ? targetPairs.length
      : input.itemType === 'quiz'
      ? 0
      : Math.ceil(targetPairs.length / 2);

  const flashcards = targetPairs.slice(0, wantFlashcards).map((p) => ({
    front: p.front,
    back: p.back,
    hint: input.hasAttachments
      ? 'Tách cục bộ từ ghi chú văn bản (chưa đọc được ảnh đính kèm).'
      : 'Tách cục bộ từ đoạn ghi chú bạn đã dán.',
  }));

  const quizSource = input.itemType === 'quiz' ? targetPairs : targetPairs.slice(wantFlashcards);
  const quizzes = quizSource.map((p) => {
    const distractors = shuffleArray(
      Array.from(
        new Set([
          ...allBacks.filter((b) => b !== p.back),
          'Nội dung không khớp với khái niệm này',
          'Ý nghĩa đối lập với định nghĩa gốc',
          'Chưa có trong phần ghi chú này',
        ])
      )
    ).slice(0, 3);
    const combined = shuffleArray([
      { text: p.back, isCorrect: true },
      ...distractors.map((text) => ({ text, isCorrect: false })),
    ]);
    const correctIndex = Math.max(
      0,
      combined.findIndex((c) => c.isCorrect)
    ) as 0 | 1 | 2 | 3;

    return {
      question: `Nội dung nào khớp đúng với "${p.front}"?`,
      options: combined.map((c) => c.text) as [string, string, string, string],
      correctIndex,
      explanation: `Tách cục bộ từ ghi chú gốc: ${p.front} — ${p.back}`,
    };
  });

  const firstTitle = lines[0].slice(0, 48);
  return {
    deckTitle: firstTitle || 'Bộ thẻ tách cục bộ',
    deckDescription: input.hasAttachments
      ? 'Tách tự động cục bộ từ phần văn bản (chưa OCR được ảnh/PDF khi AI gián đoạn).'
      : 'Tách tự động cục bộ từ tài liệu bạn đã dán.',
    flashcards,
    quizzes,
  };
}
