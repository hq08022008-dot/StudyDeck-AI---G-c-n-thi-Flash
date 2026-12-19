import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = process.env.GEMINI_MODEL?.trim() || 'gemini-helium';
const MAX_GEMINI_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 700;
const RETRY_MAX_DELAY_MS = 5000;

export type AIErrorCode =
  | 'MISSING_KEY'
  | 'API_KEY_INVALID'
  | 'QUOTA_EXCEEDED'
  | 'OVERLOADED'
  | 'BAD_RESPONSE'
  | 'VALIDATION_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN_ERROR';

interface ClassifiedGeminiError {
  status: number;
  code: AIErrorCode;
  message: string;
  hint: string;
  retryable: boolean;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function extractErrorDetails(err: unknown): {
  rawMessage: string;
  httpStatus: number | null;
  retryAfterMs: number | null;
} {
  let rawMessage = err instanceof Error ? err.message : String(err);
  let httpStatus: number | null = null;
  let retryAfterMs: number | null = null;

  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.status === 'number') {
      httpStatus = obj.status;
    } else if (typeof obj.statusCode === 'number') {
      httpStatus = obj.statusCode;
    } else if (typeof obj.code === 'number') {
      httpStatus = obj.code;
    }

    if (obj.error && typeof obj.error === 'object') {
      const inner = obj.error as Record<string, unknown>;
      if (httpStatus === null && typeof inner.code === 'number') {
        httpStatus = inner.code;
      }
      if (typeof inner.message === 'string') {
        rawMessage = `${rawMessage} ${inner.message}`;
      }
      if (typeof inner.status === 'string') {
        rawMessage = `${rawMessage} ${inner.status}`;
      }
    }

    const headers = obj.headers as Record<string, unknown> | undefined;
    if (headers && typeof headers === 'object') {
      const retryHeader = headers['retry-after'] ?? headers['Retry-After'];
      if (typeof retryHeader === 'string' || typeof retryHeader === 'number') {
        const secs = Number(retryHeader);
        if (Number.isFinite(secs) && secs > 0) {
          retryAfterMs = Math.min(secs * 1000, RETRY_MAX_DELAY_MS);
        }
      }
    }
  }

  return { rawMessage, httpStatus, retryAfterMs };
}

function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  const { rawMessage, httpStatus } = extractErrorDetails(err);
  const lower = rawMessage.toLowerCase();

  // Key / authentication / permission errors (non-retryable)
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized') ||
    /\b403\b/.test(lower) ||
    /\b401\b/.test(lower)
  ) {
    return {
      status: 403,
      code: 'API_KEY_INVALID',
      message: 'Khóa API Gemini không hợp lệ hoặc thiếu quyền truy cập.',
      hint: 'Kiểm tra lại GEMINI_API_KEY trong Settings > Secrets.',
      retryable: false,
    };
  }

  // Quota / rate limit (429 - retryable up to 3 times)
  if (
    httpStatus === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    /\b429\b/.test(lower)
  ) {
    return {
      status: 429,
      code: 'QUOTA_EXCEEDED',
      message: 'Đã vượt giới hạn lượt gọi / quota Gemini API (429).',
      hint: 'Vui lòng chờ ít phút hoặc kiểm tra hạn mức API key trong Settings > Secrets.',
      retryable: true,
    };
  }

  // Overloaded / temporary unavailable (503 - retryable up to 3 times)
  if (
    httpStatus === 503 ||
    httpStatus === 504 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('service unavailable') ||
    lower.includes('deadline exceeded') ||
    /\b503\b/.test(lower)
  ) {
    return {
      status: 503,
      code: 'OVERLOADED',
      message: 'Máy chủ Gemini API đang quá tải tạm thời (503).',
      hint: 'Đã thử lại tự động nhưng hệ thống vẫn bận; vui lòng thử lại sau.',
      retryable: true,
    };
  }

  // Network / fetch errors
  if (
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('network')
  ) {
    return {
      status: 502,
      code: 'NETWORK_ERROR',
      message: 'Lỗi kết nối mạng tới Gemini API.',
      hint: 'Kiểm tra đường truyền mạng và thử lại.',
      retryable: false,
    };
  }

  if (lower.includes('json') || lower.includes('unexpected token')) {
    return {
      status: 502,
      code: 'BAD_RESPONSE',
      message: 'Phản hồi từ AI không đúng định dạng dữ liệu mong đợi.',
      hint: 'Hãy thử gọi lại AI hoặc sử dụng kết quả dự phòng cục bộ.',
      retryable: false,
    };
  }

  return {
    status: 500,
    code: 'UNKNOWN_ERROR',
    message: 'Không thể hoàn tất yêu cầu Gemini API lúc này.',
    hint: 'Hệ thống đã kích hoạt chế độ dự phòng cục bộ để không gián đoạn việc học.',
    retryable: false,
  };
}

function sendMissingKeyError(res: express.Response): void {
  res.status(401).json({
    error: 'Chưa cấu hình GEMINI_API_KEY trên máy chủ.',
    code: 'MISSING_KEY' satisfies AIErrorCode,
    hint: 'Vui lòng cấu hình GEMINI_API_KEY trong Settings > Secrets.',
    retryable: false,
    attempts: 0,
    maxRetries: MAX_GEMINI_RETRIES,
  });
}

function sendClassifiedError(
  res: express.Response,
  classified: ClassifiedGeminiError,
  attempts: number
): void {
  res.status(classified.status).json({
    error: classified.message,
    code: classified.code,
    hint: classified.hint,
    retryable: classified.retryable,
    attempts,
    maxRetries: MAX_GEMINI_RETRIES,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attemptIndex: number, retryAfterMs: number | null): number {
  if (retryAfterMs !== null && retryAfterMs > 0) {
    return Math.min(retryAfterMs, RETRY_MAX_DELAY_MS);
  }
  const exp = RETRY_BASE_DELAY_MS * Math.pow(2, attemptIndex);
  const jitter = Math.floor(Math.random() * 300);
  return Math.min(exp + jitter, RETRY_MAX_DELAY_MS);
}

interface GeminiCallSuccess<T> {
  ok: true;
  data: T;
  attempts: number;
  retried: number;
}

interface GeminiCallFailure {
  ok: false;
  classified: ClassifiedGeminiError;
  attempts: number;
  retried: number;
}

async function callGeminiJsonWithRetry<T>(
  label: string,
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['interactions']['create']>[0]
): Promise<GeminiCallSuccess<T> | GeminiCallFailure> {
  let lastClassified: ClassifiedGeminiError | null = null;
  const maxAttempts = 1 + MAX_GEMINI_RETRIES; // 1 initial attempt + up to 3 retries

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const interaction = await ai.interactions.create(params);
      if (!('output_text' in interaction)) {
        return {
          ok: false,
          classified: {
            status: 502,
            code: 'BAD_RESPONSE',
            message: 'Phản hồi từ AI không hợp lệ (không phải dạng văn bản JSON).',
            hint: 'Vui lòng thử lại hoặc dùng chế độ dự phòng cục bộ.',
            retryable: false,
          },
          attempts: attempt + 1,
          retried: attempt,
        };
      }
      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return {
          ok: false,
          classified: {
            status: 502,
            code: 'BAD_RESPONSE',
            message: 'AI không trả về dữ liệu (phản hồi rỗng).',
            hint: 'Vui lòng thử lại hoặc dùng chế độ dự phòng cục bộ.',
            retryable: false,
          },
          attempts: attempt + 1,
          retried: attempt,
        };
      }

      const parsed = JSON.parse(rawText) as T;
      return {
        ok: true,
        data: parsed,
        attempts: attempt + 1,
        retried: attempt,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      const { retryAfterMs } = extractErrorDetails(err);
      lastClassified = classified;

      if (classified.retryable && attempt < MAX_GEMINI_RETRIES) {
        const delayMs = computeBackoffMs(attempt, retryAfterMs);
        console.warn(
          `[Gemini:${label}] ${classified.code} (status ${classified.status}) on attempt ${
            attempt + 1
          }/${maxAttempts}. Retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
        continue;
      }

      console.error(
        `[Gemini:${label}] Failed after ${attempt + 1} attempt(s) with code=${classified.code} (status=${classified.status}).`
      );
      return {
        ok: false,
        classified,
        attempts: attempt + 1,
        retried: attempt,
      };
    }
  }

  return {
    ok: false,
    classified: lastClassified ?? {
      status: 500,
      code: 'UNKNOWN_ERROR',
      message: 'Không thể kết nối tới Gemini API.',
      hint: 'Đã bật chế độ dự phòng cục bộ.',
      retryable: false,
    },
    attempts: maxAttempts,
    retried: MAX_GEMINI_RETRIES,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.post('/api/ai/generate-study-items', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const mode = body.mode === 'document' ? 'document' : 'topic';
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    const itemType =
      body.itemType === 'flashcard' || body.itemType === 'quiz' || body.itemType === 'mixed'
        ? body.itemType
        : 'mixed';
    const rawCount = typeof body.count === 'number' ? Math.round(body.count) : 8;
    const count = Math.min(Math.max(rawCount, 3), 15);
    const difficulty =
      body.difficulty === 'basic' || body.difficulty === 'intermediate' || body.difficulty === 'advanced'
        ? body.difficulty
        : 'intermediate';

    const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    const ALLOWED_DOC_MIMES = new Set(['application/pdf']);

    interface ValidAttachment {
      kind: 'image' | 'document';
      mimeType: string;
      data: string;
    }

    const validAttachments: ValidAttachment[] = [];
    if (Array.isArray(body.attachments)) {
      if (body.attachments.length > 4) {
        res.status(400).json({
          code: 'VALIDATION_ERROR' satisfies AIErrorCode,
          error: 'Chỉ hỗ trợ tối đa 4 ảnh hoặc tài liệu mỗi lần.',
        });
        return;
      }
      for (const rawAtt of body.attachments) {
        if (!rawAtt || typeof rawAtt !== 'object') continue;
        const att = rawAtt as Record<string, unknown>;
        const mimeType = typeof att.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
        const data = typeof att.data === 'string' ? att.data.trim() : '';
        if (!data) continue;
        if (data.length > 14_000_000) {
          res.status(400).json({
            code: 'VALIDATION_ERROR' satisfies AIErrorCode,
            error: 'Kích thước tệp đính kèm quá lớn (tối đa 10MB mỗi tệp).',
          });
          return;
        }
        if (ALLOWED_IMAGE_MIMES.has(mimeType)) {
          validAttachments.push({ kind: 'image', mimeType, data });
        } else if (ALLOWED_DOC_MIMES.has(mimeType)) {
          validAttachments.push({ kind: 'document', mimeType, data });
        } else {
          res.status(400).json({
            code: 'VALIDATION_ERROR' satisfies AIErrorCode,
            error: 'Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh (JPG, PNG, WEBP) hoặc PDF.',
          });
          return;
        }
      }
    }

    if (validAttachments.length === 0 && topic.length < 2) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error:
          mode === 'document'
            ? 'Vui lòng dán đoạn ghi chú hoặc tải lên ít nhất 1 ảnh chụp trang vở / slide.'
            : 'Vui lòng nhập chủ đề hoặc nội dung ghi chú (ít nhất 2 ký tự).',
      });
      return;
    }
    if (topic.length > 15000) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Nội dung văn bản đầu vào tối đa 15.000 ký tự.',
      });
      return;
    }

    const difficultyMap = {
      basic: 'Cơ bản (dễ hiểu, trọng tâm nền tảng)',
      intermediate: 'Trung bình (ôn thi phổ thông / đại học / IELTS-TOEIC)',
      advanced: 'Nâng cao (chuyên sâu, bẫy thường gặp khi thi)',
    };

    const typeInstruction =
      itemType === 'flashcard'
        ? `Tạo chính xác ${count} thẻ flashcard trong mảng "flashcards" và để mảng "quizzes" rỗng [].`
        : itemType === 'quiz'
        ? `Tạo chính xác ${count} câu hỏi trắc nghiệm 4 đáp án A-B-C-D trong mảng "quizzes" và để mảng "flashcards" rỗng [].`
        : `Tạo tổng cộng ${count} mục: khoảng một nửa là thẻ flashcard trong "flashcards" và phần còn lại là câu hỏi trắc nghiệm 4 đáp án trong "quizzes".`;

    const promptLines: string[] = [];
    if (mode === 'document' || validAttachments.length > 0) {
      promptLines.push(
        'Hãy đọc kỹ toàn bộ tài liệu thô (đoạn ghi chú, slide tóm tắt, hoặc nội dung chữ/công thức/sơ đồ trong các ảnh chụp trang vở / PDF đính kèm) và tự động tách thành bộ thẻ ôn tập + câu hỏi trắc nghiệm bám sát nội dung gốc.'
      );
      if (topic) {
        promptLines.push('', 'Nội dung ghi chú / văn bản người dùng dán kèm:', '"""', topic, '"""');
      }
      promptLines.push(
        '',
        'Quy tắc tách kiến thức từ tài liệu:',
        '- Ưu tiên trích xuất đúng các khái niệm, định nghĩa, công thức, mốc sự kiện, từ vựng hoặc ý chính xuất hiện trong tài liệu/ảnh chụp.',
        '- Không bịa thông tin trái ngược tài liệu gốc; chỉ dùng kiến thức nền để tạo 3 đáp án nhiễu hợp lý cho câu hỏi A/B/C/D.'
      );
    } else {
      promptLines.push(
        'Hãy tạo bộ tài liệu ôn tập dựa trên yêu cầu hoặc chủ đề sau:',
        '"""',
        topic,
        '"""'
      );
    }

    promptLines.push(
      '',
      'Yêu cầu chi tiết:',
      `- Mức độ: ${difficultyMap[difficulty]}.`,
      `- ${typeInstruction}`,
      '- Nếu là từ vựng tiếng Anh: mặt trước ghi từ/cụm từ kèm từ loại (n/v/adj/adv) hoặc phiên âm ngắn gọn; mặt sau ghi nghĩa tiếng Việt rõ ràng; gợi ý ghi 1 câu ví dụ thực tế.',
      '- Nếu là câu hỏi trắc nghiệm: luôn cung cấp đúng 4 phương án khác nhau trong "options", "correctIndex" là số nguyên 0..3, và "explanation" giải thích ngắn gọn bằng tiếng Việt.'
    );

    const prompt = promptLines.join('\n');

    const interactionInput =
      validAttachments.length > 0
        ? [
            ...validAttachments.map((att) =>
              att.kind === 'image'
                ? { type: 'image' as const, mime_type: att.mimeType, data: att.data }
                : { type: 'document' as const, mime_type: att.mimeType, data: att.data }
            ),
            { type: 'text' as const, text: prompt },
          ]
        : prompt;

    const result = await callGeminiJsonWithRetry<{
      deckTitle?: string;
      deckDescription?: string;
      flashcards?: Array<{ front?: string; back?: string; hint?: string }>;
      quizzes?: Array<{
        question?: string;
        options?: string[];
        correctIndex?: number;
        explanation?: string;
      }>;
    }>('generate-study-items', ai, {
      model: MODEL_NAME,
      input: interactionInput,
      system_instruction:
        'Bạn là trợ lý sư phạm thông minh của StudyDeck. Bạn luôn tạo học liệu chính xác, súc tích, dễ ôn thi, sử dụng tiếng Việt tự nhiên (giữ nguyên thuật ngữ tiếng Anh nếu người dùng học tiếng Anh).',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            deckTitle: {
              type: 'string',
              description: 'Tên ngắn gọn cho bộ thẻ (tối đa 60 ký tự).',
            },
            deckDescription: {
              type: 'string',
              description: 'Mô tả 1 câu về nội dung bộ thẻ.',
            },
            flashcards: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  front: { type: 'string' },
                  back: { type: 'string' },
                  hint: { type: 'string' },
                },
                required: ['front', 'back', 'hint'],
              },
            },
            quizzes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                },
                required: ['question', 'options', 'correctIndex', 'explanation'],
              },
            },
          },
          required: ['deckTitle', 'deckDescription', 'flashcards', 'quizzes'],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    const cleanFlashcards = Array.isArray(parsed.flashcards)
      ? parsed.flashcards
          .filter(
            (fc) =>
              fc &&
              typeof fc.front === 'string' &&
              fc.front.trim() &&
              typeof fc.back === 'string' &&
              fc.back.trim()
          )
          .map((fc) => ({
            front: String(fc.front).trim(),
            back: String(fc.back).trim(),
            hint: typeof fc.hint === 'string' && fc.hint.trim() ? fc.hint.trim() : undefined,
          }))
      : [];

    const cleanQuizzes = Array.isArray(parsed.quizzes)
      ? parsed.quizzes
          .filter(
            (qz) =>
              qz &&
              typeof qz.question === 'string' &&
              qz.question.trim() &&
              Array.isArray(qz.options) &&
              qz.options.length === 4 &&
              qz.options.every((o) => typeof o === 'string' && o.trim())
          )
          .map((qz) => {
            const idx =
              typeof qz.correctIndex === 'number' &&
              qz.correctIndex >= 0 &&
              qz.correctIndex <= 3
                ? (Math.floor(qz.correctIndex) as 0 | 1 | 2 | 3)
                : 0;
            return {
              question: String(qz.question).trim(),
              options: qz.options!.map((o) => o.trim()) as [string, string, string, string],
              correctIndex: idx,
              explanation:
                typeof qz.explanation === 'string' && qz.explanation.trim()
                  ? qz.explanation.trim()
                  : undefined,
            };
          })
      : [];

    res.json({
      source: 'ai',
      attempts: result.attempts,
      deckTitle:
        typeof parsed.deckTitle === 'string' && parsed.deckTitle.trim()
          ? parsed.deckTitle.trim().slice(0, 80)
          : 'Bộ thẻ AI tạo',
      deckDescription:
        typeof parsed.deckDescription === 'string' && parsed.deckDescription.trim()
          ? parsed.deckDescription.trim()
          : undefined,
      flashcards: cleanFlashcards,
      quizzes: cleanQuizzes,
    });
  });

  app.post('/api/ai/explain-card', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const front = typeof body.front === 'string' ? body.front.trim() : '';
    const back = typeof body.back === 'string' ? body.back.trim() : '';
    const hint = typeof body.hint === 'string' ? body.hint.trim() : '';
    const deckTitle = typeof body.deckTitle === 'string' ? body.deckTitle.trim() : '';
    const mode = body.mode === 'eli5' ? 'eli5' : 'standard';

    if (!front || !back) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Thiếu nội dung thẻ cần giải thích.',
      });
      return;
    }

    const prompt =
      mode === 'eli5'
        ? [
            deckTitle ? `Bộ thẻ: ${deckTitle}` : '',
            `Nội dung cần nhớ (Mặt trước / Câu hỏi): ${front}`,
            `Đáp án gốc: ${back}`,
            hint ? `Gợi ý gốc: ${hint}` : '',
            '',
            'Người học đã bấm "Chưa nhớ" thẻ này nhiều lần vì cách diễn đạt gốc hơi khó hoặc dễ quên.',
            'Hãy giảng lại theo phương pháp Feynman / ELI5 (như đang giải thích cho học sinh mới bắt đầu):',
            '- Dùng ngôn ngữ đời thường, tránh thuật ngữ hàn lâm khó hiểu.',
            '- Đưa ra 1 phép so sánh / hình ảnh ví dụ quen thuộc trong đời sống hàng ngày (simpleAnalogy).',
            '- Giải thích cốt lõi vấn đề trong 2–3 câu thật ngắn gọn (summary).',
            '- Đưa ra 1 mẹo liên tưởng / câu nhớ nhanh (memoryTip).',
            '- Kèm 2 ví dụ thực tế cực kỳ dễ hiểu (examples).',
          ]
            .filter(Boolean)
            .join('\n')
        : [
            deckTitle ? `Bộ thẻ: ${deckTitle}` : '',
            `Mặt trước / Câu hỏi: ${front}`,
            `Mặt sau / Đáp án: ${back}`,
            hint ? `Gợi ý sẵn có: ${hint}` : '',
            '',
            'Hãy giải thích dễ hiểu bằng tiếng Việt, đưa ra 1 mẹo ghi nhớ nhanh và 2 ví dụ minh họa thực tế.',
          ]
            .filter(Boolean)
            .join('\n');

    const systemInstruction =
      mode === 'eli5'
        ? 'Bạn là gia sư kiên nhẫn bậc nhất, chuyên giảng kiến thức khó theo phương pháp Feynman (ELI5). Luôn dùng hình ảnh ví von đời thường tại Việt Nam, cực kỳ dễ hiểu cho người mới.'
        : 'Bạn là gia sư ôn thi thân thiện. Giải thích súc tích, rõ ràng, thực tế bằng tiếng Việt. Nếu là từ vựng tiếng Anh, hãy kèm ví dụ tiếng Anh và dịch nghĩa tiếng Việt.';

    const result = await callGeminiJsonWithRetry<{
      simpleAnalogy?: string;
      summary?: string;
      memoryTip?: string;
      examples?: string[];
    }>('explain-card', ai, {
      model: MODEL_NAME,
      input: prompt,
      system_instruction: systemInstruction,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            simpleAnalogy: {
              type: 'string',
              description:
                'Hình ảnh ví von đời thường dễ hiểu (bắt buộc ở chế độ Feynman/ELI5, chuỗi rỗng nếu không cần).',
            },
            summary: { type: 'string' },
            memoryTip: { type: 'string' },
            examples: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: ['simpleAnalogy', 'summary', 'memoryTip', 'examples'],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    res.json({
      source: 'ai',
      attempts: result.attempts,
      simpleAnalogy: typeof parsed.simpleAnalogy === 'string' ? parsed.simpleAnalogy.trim() : '',
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
      memoryTip: typeof parsed.memoryTip === 'string' ? parsed.memoryTip.trim() : '',
      examples: Array.isArray(parsed.examples)
        ? parsed.examples.filter((ex) => typeof ex === 'string' && ex.trim()).slice(0, 3)
        : [],
    });
  });

  app.post('/api/ai/grade-answer', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const front = typeof body.front === 'string' ? body.front.trim() : '';
    const expectedBack = typeof body.expectedBack === 'string' ? body.expectedBack.trim() : '';
    const hint = typeof body.hint === 'string' ? body.hint.trim() : '';
    const userAnswer = typeof body.userAnswer === 'string' ? body.userAnswer.trim() : '';
    const deckTitle = typeof body.deckTitle === 'string' ? body.deckTitle.trim() : '';

    if (!front || !expectedBack) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Thiếu nội dung thẻ để chấm điểm.',
      });
      return;
    }
    if (!userAnswer) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Vui lòng nhập câu trả lời của bạn trước khi chấm điểm.',
      });
      return;
    }
    if (userAnswer.length > 2000) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Câu trả lời tối đa 2.000 ký tự.',
      });
      return;
    }

    const prompt = [
      deckTitle ? `Môn / Bộ thẻ: ${deckTitle}` : '',
      `Câu hỏi / Mặt trước: ${front}`,
      `Đáp án chuẩn (Mặt sau): ${expectedBack}`,
      hint ? `Gợi ý thêm: ${hint}` : '',
      '',
      `Câu trả lời của người học: """${userAnswer}"""`,
      '',
      'Hãy chấm điểm câu trả lời của người học theo thang 0–10 dựa trên MỨC ĐỘ ĐÚNG Ý CHÍNH (không bắt bẻ lỗi chính tả nhỏ hay cách diễn đạt khác từ nếu đúng bản chất; với từ vựng tiếng Anh, chấp nhận nghĩa tiếng Việt tương đương sát nghĩa).',
      '- score: số nguyên 0..10 (9-10: đầy đủ & chính xác; 5-8: đúng một phần hoặc thiếu ý phụ; 0-4: sai trọng tâm hoặc thiếu ý chính).',
      '- verdict: "excellent" (>=8), "partial" (5..7), hoặc "needs_work" (<=4).',
      '- verdictLabel: nhãn tiếng Việt ngắn gọn ("Đạt yêu cầu", "Đúng một phần", hoặc "Cần ôn lại").',
      '- coveredPoints: liệt kê các ý chính người học đã trả lời đúng (mảng string, có thể rỗng nếu sai hoàn toàn).',
      '- missingPoints: liệt kê các ý còn thiếu hoặc hiểu nhầm cần bổ sung (mảng string, rỗng nếu đã đủ ý).',
      '- suggestedAnswer: 1 câu trả lời mẫu chuẩn mực, súc tích, dễ nhớ để người học đối chiếu.',
      '- feedback: nhận xét ngắn gọn 1–2 câu khích lệ và chỉ rõ điểm cần chỉnh.',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiJsonWithRetry<{
      score?: number;
      verdict?: string;
      verdictLabel?: string;
      coveredPoints?: string[];
      missingPoints?: string[];
      suggestedAnswer?: string;
      feedback?: string;
    }>('grade-answer', ai, {
      model: MODEL_NAME,
      input: prompt,
      system_instruction:
        'Bạn là giám khảo và gia sư ôn thi công tâm. Chấm theo ý chính (Grading Rubric), phản hồi rõ ràng, súc tích bằng tiếng Việt tự nhiên.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            score: { type: 'integer' },
            verdict: { type: 'string' },
            verdictLabel: { type: 'string' },
            coveredPoints: {
              type: 'array',
              items: { type: 'string' },
            },
            missingPoints: {
              type: 'array',
              items: { type: 'string' },
            },
            suggestedAnswer: { type: 'string' },
            feedback: { type: 'string' },
          },
          required: [
            'score',
            'verdict',
            'verdictLabel',
            'coveredPoints',
            'missingPoints',
            'suggestedAnswer',
            'feedback',
          ],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    const score =
      typeof parsed.score === 'number'
        ? Math.min(10, Math.max(0, Math.round(parsed.score)))
        : 0;
    const verdict =
      parsed.verdict === 'excellent' ||
      parsed.verdict === 'partial' ||
      parsed.verdict === 'needs_work'
        ? parsed.verdict
        : score >= 8
        ? 'excellent'
        : score >= 5
        ? 'partial'
        : 'needs_work';
    const defaultLabel =
      verdict === 'excellent'
        ? 'Đạt yêu cầu'
        : verdict === 'partial'
        ? 'Đúng một phần'
        : 'Cần ôn lại';

    res.json({
      source: 'ai',
      attempts: result.attempts,
      score,
      verdict,
      verdictLabel:
        typeof parsed.verdictLabel === 'string' && parsed.verdictLabel.trim()
          ? parsed.verdictLabel.trim()
          : defaultLabel,
      coveredPoints: Array.isArray(parsed.coveredPoints)
        ? parsed.coveredPoints.filter((p) => typeof p === 'string' && p.trim()).slice(0, 5)
        : [],
      missingPoints: Array.isArray(parsed.missingPoints)
        ? parsed.missingPoints.filter((p) => typeof p === 'string' && p.trim()).slice(0, 5)
        : [],
      suggestedAnswer:
        typeof parsed.suggestedAnswer === 'string' && parsed.suggestedAnswer.trim()
          ? parsed.suggestedAnswer.trim()
          : expectedBack,
      feedback: typeof parsed.feedback === 'string' ? parsed.feedback.trim() : '',
    });
  });

  // Batched Error Debrief: analyzes the entire list of wrong answers in ONE single Gemini request
  app.post('/api/ai/error-debrief', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const deckTitle = typeof body.deckTitle === 'string' ? body.deckTitle.trim() : '';
    const rawWrongItems = Array.isArray(body.wrongItems) ? body.wrongItems : [];

    interface WrongInput {
      prompt: string;
      userChoice: string;
      correctChoice: string;
      explanation?: string;
    }

    const seenKeys = new Set<string>();
    const wrongItems: WrongInput[] = [];
    for (const raw of rawWrongItems.slice(0, 25)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const promptText = typeof item.prompt === 'string' ? item.prompt.trim() : '';
      const userChoice = typeof item.userChoice === 'string' ? item.userChoice.trim() : '';
      const correctChoice = typeof item.correctChoice === 'string' ? item.correctChoice.trim() : '';
      const explanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';
      if (!promptText || !userChoice || !correctChoice) continue;

      const dedupeKey = `${promptText}||${userChoice}||${correctChoice}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      wrongItems.push({ prompt: promptText, userChoice, correctChoice, explanation });
    }

    if (wrongItems.length === 0) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Không có câu làm sai nào để phân tích.',
      });
      return;
    }

    const formattedMistakes = wrongItems
      .map(
        (w, i) =>
          `${i + 1}. Câu hỏi: ${w.prompt}\n   - Người học chọn sai: ${w.userChoice}\n   - Đáp án đúng: ${w.correctChoice}${
            w.explanation ? `\n   - Ghi chú gốc: ${w.explanation}` : ''
          }`
      )
      .join('\n\n');

    const prompt = [
      deckTitle ? `Bộ thẻ kiểm tra: ${deckTitle}` : '',
      `Phân tích GỘP toàn bộ ${wrongItems.length} câu người học vừa làm sai trong MỘT lượt duy nhất:`,
      formattedMistakes,
      '',
      'Hãy đóng vai gia sư phân tích "Tại sao sai?":',
      '1. overallPattern: Tóm tắt ngắn gọn 1-2 câu về lỗ hổng kiến thức chính hoặc thói quen dễ nhầm của người học.',
      '2. clusters: Gom các câu sai có cùng chủ đề / cùng kiểu nhầm lẫn thành 1 đến 3 nhóm. Với mỗi nhóm:',
      '   - topic: Tên chủ đề / cặp khái niệm hay nhầm.',
      '   - confusionSummary: Giải thích ngắn gọn đúng kiểu "Bạn đang nhầm khái niệm A với B vì..." (chỉ thẳng sự nhầm lẫn giữa đáp án đã chọn và đáp án đúng).',
      '   - distinctionTip: Mẹo phân biệt nhanh A và B để không lặp lại lỗi.',
      '   - relatedPrompts: Liệt kê vắn tắt nội dung các câu sai thuộc nhóm này.',
      '3. checkQuestion: Tạo ĐÚNG 1 câu hỏi trắc nghiệm 4 đáp án A-B-C-D hoàn toàn mới (nhưng xoáy đúng vào điểm nhầm lẫn lớn nhất ở trên) để người học kiểm tra lại ngay, kèm correctIndex (0..3) và explanation.',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiJsonWithRetry<{
      overallPattern?: string;
      clusters?: Array<{
        topic?: string;
        confusionSummary?: string;
        distinctionTip?: string;
        relatedPrompts?: string[];
      }>;
      checkQuestion?: {
        question?: string;
        options?: string[];
        correctIndex?: number;
        explanation?: string;
      };
    }>('error-debrief', ai, {
      model: MODEL_NAME,
      input: prompt,
      system_instruction:
        'Bạn là gia sư ôn thi sắc bén của StudyDeck. Nhiệm vụ của bạn là chẩn đoán chính xác vì sao học sinh nhầm giữa A và B, giải thích ngắn gọn trúng trọng tâm bằng tiếng Việt tự nhiên, và đặt 1 câu hỏi kiểm tra lại ngay.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallPattern: { type: 'string' },
            clusters: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  topic: { type: 'string' },
                  confusionSummary: { type: 'string' },
                  distinctionTip: { type: 'string' },
                  relatedPrompts: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: ['topic', 'confusionSummary', 'distinctionTip', 'relatedPrompts'],
              },
            },
            checkQuestion: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                options: {
                  type: 'array',
                  items: { type: 'string' },
                },
                correctIndex: { type: 'integer' },
                explanation: { type: 'string' },
              },
              required: ['question', 'options', 'correctIndex', 'explanation'],
            },
          },
          required: ['overallPattern', 'clusters', 'checkQuestion'],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    const clusters = Array.isArray(parsed.clusters)
      ? parsed.clusters
          .filter(
            (c) =>
              c &&
              typeof c.topic === 'string' &&
              c.topic.trim() &&
              typeof c.confusionSummary === 'string' &&
              c.confusionSummary.trim()
          )
          .slice(0, 4)
          .map((c) => ({
            topic: c.topic!.trim(),
            confusionSummary: c.confusionSummary!.trim(),
            distinctionTip: typeof c.distinctionTip === 'string' ? c.distinctionTip.trim() : '',
            relatedPrompts: Array.isArray(c.relatedPrompts)
              ? c.relatedPrompts.filter((p) => typeof p === 'string' && p.trim()).slice(0, 5)
              : [],
          }))
      : [];

    const rawCheck = parsed.checkQuestion;
    const validCheck =
      rawCheck &&
      typeof rawCheck.question === 'string' &&
      rawCheck.question.trim() &&
      Array.isArray(rawCheck.options) &&
      rawCheck.options.length === 4 &&
      rawCheck.options.every((o) => typeof o === 'string' && o.trim())
        ? {
            question: rawCheck.question.trim(),
            options: rawCheck.options.map((o) => o.trim()) as [string, string, string, string],
            correctIndex:
              typeof rawCheck.correctIndex === 'number' &&
              rawCheck.correctIndex >= 0 &&
              rawCheck.correctIndex <= 3
                ? (Math.floor(rawCheck.correctIndex) as 0 | 1 | 2 | 3)
                : 0,
            explanation: typeof rawCheck.explanation === 'string' ? rawCheck.explanation.trim() : '',
          }
        : null;

    res.json({
      source: 'ai',
      attempts: result.attempts,
      batchedCount: wrongItems.length,
      overallPattern: typeof parsed.overallPattern === 'string' ? parsed.overallPattern.trim() : '',
      clusters,
      checkQuestion: validCheck,
    });
  });

  app.post('/api/ai/detect-blind-spots', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const deckTitle = typeof body.deckTitle === 'string' ? body.deckTitle.trim() : '';
    const rawItems = Array.isArray(body.items) ? body.items : [];

    interface BlindSpotInput {
      id: string;
      label: string;
      type: string;
      mastery: string;
      forgottenCount: number;
      quizAttempts: number;
      quizWrong: number;
      avgResponseSec: number;
      slowCorrectCount: number;
    }

    const items: BlindSpotInput[] = [];
    for (const raw of rawItems.slice(0, 60)) {
      if (!raw || typeof raw !== 'object') continue;
      const it = raw as Record<string, unknown>;
      const id = typeof it.id === 'string' ? it.id.trim() : '';
      const label = typeof it.label === 'string' ? it.label.trim() : '';
      if (!id || !label) continue;
      items.push({
        id,
        label: label.slice(0, 120),
        type: it.type === 'quiz' ? 'Trắc nghiệm' : 'Flashcard',
        mastery: typeof it.mastery === 'string' ? it.mastery : 'new',
        forgottenCount: typeof it.forgottenCount === 'number' ? it.forgottenCount : 0,
        quizAttempts: typeof it.quizAttempts === 'number' ? it.quizAttempts : 0,
        quizWrong: typeof it.quizWrong === 'number' ? it.quizWrong : 0,
        avgResponseSec: typeof it.avgResponseSec === 'number' ? it.avgResponseSec : 0,
        slowCorrectCount: typeof it.slowCorrectCount === 'number' ? it.slowCorrectCount : 0,
      });
    }

    if (items.length === 0) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Bộ thẻ chưa có dữ liệu thẻ để phân tích điểm mù.',
      });
      return;
    }

    const formattedItems = items
      .map(
        (it) =>
          `- id="${it.id}" | "${it.label}" (${it.type}) | mức=${it.mastery} | quên=${it.forgottenCount} lần | thi=${it.quizAttempts} lần (sai ${it.quizWrong}) | thời gian TB=${it.avgResponseSec}s | đúng nhưng chậm (>=8s)=${it.slowCorrectCount} lần`
      )
      .join('\n');

    const prompt = [
      deckTitle ? `Bộ thẻ: ${deckTitle}` : '',
      `Dữ liệu học tập của ${items.length} thẻ:`,
      formattedItems,
      '',
      'Hãy phân tích "điểm mù" để phát hiện các thẻ "Mong manh" (cần đẩy lên đầu phiên ôn tiếp theo):',
      '- Ưu tiên gắn nhãn "Mong manh" cho: (1) thẻ trả lời đúng nhưng mất thời gian lâu (avgResponseSec >= 7s hoặc slowCorrectCount > 0), (2) thẻ có tỷ lệ sai cao trong quiz, (3) thẻ bấm Chưa nhớ nhiều lần hoặc đang ở mức forgotten.',
      '- Nếu chưa có dữ liệu thi/học nhiều, chọn những thẻ khái niệm dễ gây nhầm lẫn nhất hoặc mới học để cảnh báo nhẹ.',
      '- Chỉ trả về tối đa 12 thẻ "Mong manh" quan trọng nhất, dùng đúng `itemId` từ danh sách trên.',
      '- Viết `summary` (1-2 câu tổng kết tình trạng điểm mù của deck) và `studyAdvice` (lời khuyên hành động cụ thể).',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiJsonWithRetry<{
      summary?: string;
      studyAdvice?: string;
      fragileItems?: Array<{ itemId?: string; reason?: string; priority?: string }>;
    }>('detect-blind-spots', ai, {
      model: MODEL_NAME,
      input: prompt,
      system_instruction:
        'Bạn là chuyên gia phân tích dữ liệu học tập của StudyDeck. Chẩn đoán chính xác các thẻ có trí nhớ mong manh (sai nhiều hoặc trả lời đúng nhưng do dự lâu), trả về JSON đúng schema bằng tiếng Việt tự nhiên.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            studyAdvice: { type: 'string' },
            fragileItems: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  itemId: { type: 'string' },
                  reason: { type: 'string' },
                  priority: { type: 'string' },
                },
                required: ['itemId', 'reason', 'priority'],
              },
            },
          },
          required: ['summary', 'studyAdvice', 'fragileItems'],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    const validIds = new Set(items.map((i) => i.id));
    const fragileItems = Array.isArray(parsed.fragileItems)
      ? parsed.fragileItems
          .filter(
            (f) =>
              f &&
              typeof f.itemId === 'string' &&
              validIds.has(f.itemId.trim()) &&
              typeof f.reason === 'string' &&
              f.reason.trim()
          )
          .slice(0, 12)
          .map((f) => ({
            itemId: f.itemId!.trim(),
            reason: f.reason!.trim(),
            priority: f.priority === 'high' ? 'high' : 'medium',
          }))
      : [];

    res.json({
      source: 'ai',
      attempts: result.attempts,
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
      studyAdvice: typeof parsed.studyAdvice === 'string' ? parsed.studyAdvice.trim() : '',
      fragileItems,
    });
  });

  app.post('/api/ai/exam-plan', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      sendMissingKeyError(res);
      return;
    }

    const body = req.body as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : 'Kế hoạch ôn thi';
    const todayDate = typeof body.todayDate === 'string' ? body.todayDate.trim() : '';
    const examDate = typeof body.examDate === 'string' ? body.examDate.trim() : '';
    const daysRemaining =
      typeof body.daysRemaining === 'number'
        ? Math.max(1, Math.min(60, Math.round(body.daysRemaining)))
        : 7;
    const dailyMinutes =
      typeof body.dailyMinutes === 'number'
        ? Math.max(10, Math.min(360, Math.round(body.dailyMinutes)))
        : 30;
    const isRebalance = Boolean(body.isRebalance);
    const missedDaysCount =
      typeof body.missedDaysCount === 'number' ? Math.max(0, Math.round(body.missedDaysCount)) : 0;

    const rawDecks = Array.isArray(body.decksSummary) ? body.decksSummary : [];
    const decksSummary = rawDecks
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .slice(0, 20)
      .map((d) => ({
        title: typeof d.title === 'string' ? d.title.trim() : 'Bộ thẻ',
        total: typeof d.total === 'number' ? d.total : 0,
        hardCount: typeof d.hardCount === 'number' ? d.hardCount : 0,
        mediumCount: typeof d.mediumCount === 'number' ? d.mediumCount : 0,
        easyCount: typeof d.easyCount === 'number' ? d.easyCount : 0,
        fragileCount: typeof d.fragileCount === 'number' ? d.fragileCount : 0,
      }));

    if (decksSummary.length === 0 || !todayDate || !examDate) {
      res.status(400).json({
        code: 'VALIDATION_ERROR' satisfies AIErrorCode,
        error: 'Thiếu thông tin ngày thi hoặc bộ thẻ tham gia kế hoạch.',
      });
      return;
    }

    const totalHard = decksSummary.reduce((a, d) => a + d.hardCount, 0);
    const totalMedium = decksSummary.reduce((a, d) => a + d.mediumCount, 0);
    const totalEasy = decksSummary.reduce((a, d) => a + d.easyCount, 0);
    const totalCards = decksSummary.reduce((a, d) => a + d.total, 0);

    const deckDesc = decksSummary
      .map(
        (d) =>
          `- ${d.title}: tổng ${d.total} thẻ (Khó/Chưa nhớ/Mong manh: ${d.hardCount}, Trung bình/Mới: ${d.mediumCount}, Đã thuộc: ${d.easyCount})`
      )
      .join('\n');

    const scheduleLength = Math.min(daysRemaining, 21);

    const prompt = [
      `Mục tiêu: ${title}`,
      `Hôm nay: ${todayDate} | Ngày thi: ${examDate} | Còn ${daysRemaining} ngày ôn (lập chi tiết ${scheduleLength} ngày tới).`,
      `Thời gian rảnh mỗi ngày: ${dailyMinutes} phút.`,
      isRebalance
        ? `LƯU Ý QUAN TRỌNG: Người học vừa bị TRỄ LỊCH ${missedDaysCount} ngày. Hãy điều chỉnh lại lộ trình từ hôm nay (${todayDate}) đến ngày thi (${examDate}), dồn hợp lý lượng thẻ khó còn lại mà vẫn khả thi trong ${dailyMinutes} phút/ngày.`
        : '',
      `Tổng khối lượng hiện tại: ${totalCards} thẻ (Khó: ${totalHard}, Trung bình: ${totalMedium}, Đã thuộc: ${totalEasy}).`,
      'Chi tiết từng bộ thẻ:',
      deckDesc,
      '',
      'Hãy lập kế hoạch ôn thi ngược từ ngày thi:',
      '- Đầu lộ trình: ưu tiên giải quyết thẻ Khó (Chưa nhớ / Mong manh) với tốc độ chậm hơn (~1.5–2 phút/thẻ).',
      '- Giữa lộ trình: xử lý thẻ Trung bình + ôn lại thẻ Khó.',
      '- 1-2 ngày cuối sát ngày thi: Tổng ôn thẻ dễ & làm đề thi mô phỏng toàn diện.',
      '- Trả về `aiNote` (tóm tắt chiến lược 2 câu) và mảng `days` có đúng ' +
        scheduleLength +
        ' phần tử tương ứng từ ngày 1 đến ngày ' +
        scheduleLength +
        ' (mỗi phần tử ghi rõ phaseLabel, focusNote, hardCount, mediumCount, easyCount, estimatedMinutes <= ' +
        dailyMinutes +
        ' và deckFocus).',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiJsonWithRetry<{
      aiNote?: string;
      days?: Array<{
        dayNumber?: number;
        phaseLabel?: string;
        focusNote?: string;
        hardCount?: number;
        mediumCount?: number;
        easyCount?: number;
        estimatedMinutes?: number;
        deckFocus?: string[];
      }>;
    }>('exam-plan', ai, {
      model: MODEL_NAME,
      input: prompt,
      system_instruction:
        'Bạn là cố vấn lập kế hoạch ôn thi khoa học (Spaced Repetition & Backward Planning). Chia tải hợp lý theo mức độ khó và quỹ thời gian mỗi ngày, dùng tiếng Việt tự nhiên.',
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            aiNote: { type: 'string' },
            days: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  dayNumber: { type: 'integer' },
                  phaseLabel: { type: 'string' },
                  focusNote: { type: 'string' },
                  hardCount: { type: 'integer' },
                  mediumCount: { type: 'integer' },
                  easyCount: { type: 'integer' },
                  estimatedMinutes: { type: 'integer' },
                  deckFocus: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: [
                  'dayNumber',
                  'phaseLabel',
                  'focusNote',
                  'hardCount',
                  'mediumCount',
                  'easyCount',
                  'estimatedMinutes',
                  'deckFocus',
                ],
              },
            },
          },
          required: ['aiNote', 'days'],
        },
      },
    });

    if (!result.ok) {
      sendClassifiedError(res, result.classified, result.attempts);
      return;
    }

    const parsed = result.data;
    const start = new Date(`${todayDate}T00:00:00`);
    const normalizedDays = Array.from({ length: scheduleLength }, (_, idx) => {
      const d = new Date(start);
      d.setDate(start.getDate() + idx);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const dateStr = `${yyyy}-${mm}-${dd}`;

      const aiDay = Array.isArray(parsed.days) ? parsed.days[idx] : undefined;
      const hardCount = Math.max(
        0,
        Math.round(aiDay?.hardCount ?? Math.ceil(totalHard / scheduleLength))
      );
      const mediumCount = Math.max(
        0,
        Math.round(aiDay?.mediumCount ?? Math.ceil(totalMedium / scheduleLength))
      );
      const easyCount = Math.max(
        0,
        Math.round(aiDay?.easyCount ?? Math.ceil(totalEasy / scheduleLength))
      );
      const targetCards = Math.max(1, hardCount + mediumCount + easyCount);
      const estimatedMinutes = Math.min(
        dailyMinutes,
        Math.max(10, Math.round(aiDay?.estimatedMinutes ?? dailyMinutes))
      );

      return {
        date: dateStr,
        dayNumber: idx + 1,
        phaseLabel:
          typeof aiDay?.phaseLabel === 'string' && aiDay.phaseLabel.trim()
            ? aiDay.phaseLabel.trim()
            : idx === scheduleLength - 1
            ? 'Tổng ôn & thi thử'
            : 'Ôn tập trọng tâm',
        focusNote:
          typeof aiDay?.focusNote === 'string' && aiDay.focusNote.trim()
            ? aiDay.focusNote.trim()
            : 'Ưu tiên thẻ khó và củng cố kiến thức nền.',
        targetCards,
        hardCount,
        mediumCount,
        easyCount,
        estimatedMinutes,
        deckFocus:
          Array.isArray(aiDay?.deckFocus) && aiDay.deckFocus.length > 0
            ? aiDay.deckFocus.filter((x) => typeof x === 'string' && x.trim()).slice(0, 3)
            : decksSummary.slice(0, 2).map((dk) => dk.title),
      };
    });

    res.json({
      source: 'ai',
      attempts: result.attempts,
      aiNote:
        typeof parsed.aiNote === 'string' && parsed.aiNote.trim()
          ? parsed.aiNote.trim()
          : 'Ưu tiên xử lý thẻ khó trước, sau đó tăng tốc tổng ôn sát ngày thi.',
      days: normalizedDays,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StudyDeck server listening on http://0.0.0.0:${PORT} (model=${MODEL_NAME})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
