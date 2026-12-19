import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileText,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { Deck, FlashcardItem, QuizItem, StudyItem } from '../types';
import {
  AIErrorMeta,
  buildLocalStudyItems,
  callAIEndpoint,
  LocalGenerateStudyPayload,
} from '../utils/aiClient';
import { generateId } from '../utils/storage';
import { AIFallbackNotice } from './AIFallbackNotice';

export type AIGeneratorMode = 'document' | 'topic';

interface AIGeneratorModalProps {
  open: boolean;
  targetDeck: Deck | null;
  initialMode?: AIGeneratorMode;
  onSaveAsNewDeck: (title: string, description: string | undefined, items: StudyItem[]) => void;
  onAddToExistingDeck: (deckId: string, items: StudyItem[]) => void;
  onClose: () => void;
}

interface GeneratedPreviewItem {
  tempId: string;
  selected: boolean;
  item: StudyItem;
}

interface AttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  data: string; // raw base64 without data: prefix
  previewUrl?: string;
  sizeLabel: string;
}

const QUICK_PROMPTS = [
  'Từ vựng IELTS chủ đề Công nghệ & Môi trường',
  'Tiếng Anh giao tiếp khi đi du lịch & khách sạn',
  'Công thức Đạo hàm & Nguyên hàm Giải tích 1',
  'Các mốc lịch sử Việt Nam giai đoạn 1945–1975',
];

const SAMPLE_RAW_NOTES = `Chương: Quang hợp và Hô hấp tế bào
- Quang hợp diễn ra ở lục lạp của tế bào thực vật, gồm 2 pha: pha sáng (ở màng thylakoid) và pha tối / chu trình Calvin (ở chất nền stroma).
- Phương trình tổng quát: 6CO2 + 6H2O + ánh sáng -> C6H12O6 + 6O2.
- Pha sáng tạo ra ATP, NADPH và giải phóng khí O2 từ quá trình quang phân ly nước.
- Chu trình Calvin sử dụng ATP và NADPH để cố định CO2 tạo thành đường glucozơ (enzyme chủ chốt là RuBisCO).
- Hô hấp tế bào diễn ra chủ yếu tại ti thể, chuyển hóa năng lượng trong glucozơ thành ATP (khoảng 30–32 ATP cho mỗi phân tử glucozơ qua đường phân, chu trình Krebs và chuỗi chuyền electron).`;

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;
const MAX_ATTACHMENTS = 4;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function processFileToAttachment(file: File): Promise<AttachmentItem> {
  const isPdf = file.type === 'application/pdf';
  const isImage = file.type.startsWith('image/');

  if (!isPdf && !isImage) {
    throw new Error(`Tệp "${file.name}" không phải ảnh (JPG/PNG/WEBP) hoặc PDF.`);
  }

  if (isPdf) {
    if (file.size > 9 * 1024 * 1024) {
      throw new Error(`Tệp PDF "${file.name}" vượt quá 9 MB.`);
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không thể đọc tệp PDF.'));
      reader.readAsDataURL(file);
    });
    const base64 = dataUrl.split(',')[1] || '';
    return {
      id: generateId('att'),
      name: file.name,
      mimeType: 'application/pdf',
      data: base64,
      sizeLabel: formatFileSize(file.size),
    };
  }

  // Image: resize if > 1600px to keep mobile photos crisp & fast
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
    reader.readAsDataURL(file);
  });

  const compressed = await new Promise<{ dataUrl: string; mimeType: string }>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && file.size <= 1.2 * 1024 * 1024) {
        const mime =
          file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/jpeg'
            ? file.type
            : 'image/jpeg';
        resolve({ dataUrl: rawDataUrl, mimeType: mime });
        return;
      }

      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: rawDataUrl, mimeType: file.type || 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outUrl = canvas.toDataURL('image/jpeg', 0.86);
      resolve({ dataUrl: outUrl, mimeType: 'image/jpeg' });
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, mimeType: file.type || 'image/jpeg' });
    img.src = rawDataUrl;
  });

  const base64 = compressed.dataUrl.split(',')[1] || '';
  const estimatedBytes = Math.round((base64.length * 3) / 4);

  return {
    id: generateId('att'),
    name: file.name || 'anh-chup-trang-vo.jpg',
    mimeType: compressed.mimeType,
    data: base64,
    previewUrl: compressed.dataUrl,
    sizeLabel: formatFileSize(estimatedBytes),
  };
}

export const AIGeneratorModal: React.FC<AIGeneratorModalProps> = ({
  open,
  targetDeck,
  initialMode = 'document',
  onSaveAsNewDeck,
  onAddToExistingDeck,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<AIGeneratorMode>(initialMode);
  const [topic, setTopic] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [itemType, setItemType] = useState<'flashcard' | 'quiz' | 'mixed'>('mixed');
  const [count, setCount] = useState<number>(8);
  const [difficulty, setDifficulty] = useState<'basic' | 'intermediate' | 'advanced'>('intermediate');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [fallbackMeta, setFallbackMeta] = useState<AIErrorMeta | null>(null);

  const [generatedTitle, setGeneratedTitle] = useState('');
  const [generatedDescription, setGeneratedDescription] = useState('');
  const [previewItems, setPreviewItems] = useState<GeneratedPreviewItem[]>([]);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setTopic(initialMode === 'topic' && targetDeck ? targetDeck.title : '');
    setAttachments([]);
    setIsDragging(false);
    setItemType('mixed');
    setCount(8);
    setDifficulty('intermediate');
    setIsLoading(false);
    setError('');
    setFallbackMeta(null);
    setGeneratedTitle('');
    setGeneratedDescription('');
    setPreviewItems([]);
  }, [open, targetDeck, initialMode]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, isLoading, onClose]);

  const addFiles = useCallback(
    async (files: FileList | File[]) => {
      const incoming = Array.from(files);
      if (incoming.length === 0) return;

      const remainingSlots = MAX_ATTACHMENTS - attachments.length;
      if (remainingSlots <= 0) {
        setError(`Chỉ hỗ trợ tối đa ${MAX_ATTACHMENTS} ảnh hoặc tệp PDF mỗi lần.`);
        return;
      }

      setError('');
      const slice = incoming.slice(0, remainingSlots);

      try {
        const processed = await Promise.all(slice.map(processFileToAttachment));
        setAttachments((prev) => [...prev, ...processed].slice(0, MAX_ATTACHMENTS));
        if (incoming.length > remainingSlots) {
          setError(`Đã thêm ${remainingSlots} tệp (tối đa ${MAX_ATTACHMENTS} tệp mỗi lần).`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Không thể xử lý tệp tải lên.');
      }
    },
    [attachments.length]
  );

  // Support pasting screenshots directly inside the modal
  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      if (mode !== 'document') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const f = items[i].getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void addFiles(imageFiles);
      }
    },
    [mode, addFiles]
  );

  if (!open) return null;

  const runGenerate = async () => {
    if (isLoading) return;
    const trimmed = topic.trim();

    if (mode === 'document') {
      if (attachments.length === 0 && trimmed.length < 10) {
        setError('Vui lòng dán đoạn ghi chú (ít nhất 10 ký tự) hoặc tải lên ít nhất 1 ảnh chụp / PDF.');
        return;
      }
    } else if (trimmed.length < 2) {
      setError('Vui lòng nhập chủ đề ôn thi (ít nhất 2 ký tự).');
      return;
    }

    setError('');
    setFallbackMeta(null);
    setIsLoading(true);
    setPreviewItems([]);

    const outcome = await callAIEndpoint<LocalGenerateStudyPayload>(
      '/api/ai/generate-study-items',
      {
        mode,
        topic: trimmed,
        attachments:
          mode === 'document'
            ? attachments.map((a) => ({ mimeType: a.mimeType, data: a.data }))
            : [],
        itemType,
        count,
        difficulty,
      },
      {
        lockKey: 'generate-study-items',
        timeoutMs: 60000,
        fallback: () =>
          buildLocalStudyItems({
            topic: trimmed,
            itemType,
            count,
            hasAttachments: mode === 'document' && attachments.length > 0,
          }),
      }
    );

    setIsLoading(false);

    if (outcome.locked) return;

    if (!outcome.ok || !outcome.data) {
      if (outcome.error) {
        setFallbackMeta(outcome.error);
        setError('');
      } else {
        setError('Không thể tạo nội dung từ AI. Vui lòng thử lại.');
      }
      return;
    }

    if (outcome.source === 'fallback' && outcome.error) {
      setFallbackMeta(outcome.error);
    }

    const payload = outcome.data;
    const now = Date.now();
    const built: GeneratedPreviewItem[] = [];

    if (Array.isArray(payload.flashcards)) {
      payload.flashcards.forEach((fc) => {
        const card: FlashcardItem = {
          id: generateId('fc'),
          type: 'flashcard',
          front: fc.front,
          back: fc.back,
          hint: fc.hint,
          mastery: 'new',
          updatedAt: now,
        };
        built.push({ tempId: card.id, selected: true, item: card });
      });
    }

    if (Array.isArray(payload.quizzes)) {
      payload.quizzes.forEach((qz) => {
        const quiz: QuizItem = {
          id: generateId('qz'),
          type: 'quiz',
          question: qz.question,
          options: qz.options,
          correctIndex: qz.correctIndex,
          explanation: qz.explanation,
          mastery: 'new',
          updatedAt: now,
        };
        built.push({ tempId: quiz.id, selected: true, item: quiz });
      });
    }

    if (built.length === 0) {
      setError('Chưa tách được thẻ hợp lệ. Bạn hãy thử ảnh rõ nét hơn hoặc dán nội dung theo dạng "thuật ngữ - nghĩa".');
      return;
    }

    setGeneratedTitle(payload.deckTitle || trimmed.slice(0, 60) || 'Bộ thẻ từ tài liệu');
    setGeneratedDescription(payload.deckDescription || '');
    setPreviewItems(built);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runGenerate();
  };

  const selectedItems = previewItems.filter((p) => p.selected).map((p) => p.item);

  const handleToggleItem = (tempId: string) => {
    setPreviewItems((prev) =>
      prev.map((p) => (p.tempId === tempId ? { ...p, selected: !p.selected } : p))
    );
  };

  const handleConfirmSave = () => {
    if (selectedItems.length === 0) {
      setError('Hãy chọn ít nhất 1 thẻ hoặc câu hỏi để lưu.');
      return;
    }

    if (targetDeck) {
      onAddToExistingDeck(targetDeck.id, selectedItems);
    } else {
      const finalTitle = generatedTitle.trim() || 'Bộ thẻ AI tạo';
      onSaveAsNewDeck(
        finalTitle.slice(0, 80),
        generatedDescription.trim() || undefined,
        selectedItems
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-generator-title"
      onClick={() => {
        if (!isLoading) onClose();
      }}
    >
      <div
        onPaste={handlePaste}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="ai-generator-title"
              className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              <Wand2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              {targetDeck
                ? `AI sinh thêm thẻ cho "${targetDeck.title}"`
                : 'Sinh nội dung thông minh bằng AI'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tự động tách Flashcard &amp; câu hỏi A/B/C/D kèm giải thích từ tài liệu thô, ảnh chụp trang vở hoặc chủ đề ôn thi.
            </p>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="mt-4">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setMode('document');
                setError('');
                setFallbackMeta(null);
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap ${
                mode === 'document'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              Từ tài liệu thô &amp; Ảnh chụp
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setMode('topic');
                setError('');
                setFallbackMeta(null);
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap ${
                mode === 'topic'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Từ chủ đề ôn thi
            </button>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleGenerate} className="mt-5 space-y-4">
          {mode === 'document' ? (
            <>
              {/* Multimodal File Dropzone (Notebook Photos / Slide Images / PDF) */}
              <div>
                <div className="flex items-center justify-between">
                  <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                    Ảnh chụp trang vở, slide hoặc PDF (tùy chọn, tối đa {MAX_ATTACHMENTS} tệp)
                  </span>
                  <span className="font-mono-num text-xs text-slate-400 dark:text-slate-500">
                    {attachments.length}/{MAX_ATTACHMENTS}
                  </span>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files?.length) {
                      void addFiles(e.dataTransfer.files);
                    }
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`mt-1.5 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
                    isDragging
                      ? 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
                      : 'border-slate-300 bg-slate-50/60 hover:border-blue-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-blue-600'
                  }`}
                >
                  <ImagePlus className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                  <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                    Bấm để chọn ảnh chụp trang vở / slide, kéo thả vào đây, hoặc dán ảnh (<span className="font-mono">Ctrl+V</span>)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
                    Hỗ trợ JPG, PNG, WEBP và PDF
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                  multiple
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void addFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                {attachments.length > 0 && (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {att.previewUrl ? (
                            <img
                              src={att.previewUrl}
                              alt={att.name}
                              className="h-10 w-10 shrink-0 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400">
                              <FileText className="h-5 w-5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                              {att.name}
                            </p>
                            <p className="font-mono-num text-xs text-slate-400 dark:text-slate-500">
                              {att.sizeLabel}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                          }
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                          aria-label={`Gỡ ${att.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Raw Text / Slide Summary Paste Area */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="ai-doc-textarea"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Dán đoạn ghi chú hoặc nội dung slide tóm tắt
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setTopic(SAMPLE_RAW_NOTES);
                      if (error) setError('');
                    }}
                    className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    Chèn mẫu ghi chú
                  </button>
                </div>
                <textarea
                  id="ai-doc-textarea"
                  rows={5}
                  value={topic}
                  onChange={(e) => {
                    setTopic(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Dán đoạn văn bản từ giáo trình, slide bài giảng, ghi chép trên lớp... (hoặc chỉ cần tải ảnh trang vở ở trên)"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </>
          ) : (
            /* Topic Mode */
            <div>
              <label
                htmlFor="ai-topic-input"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Chủ đề hoặc yêu cầu ôn tập <span className="text-red-500">*</span>
              </label>
              <textarea
                id="ai-topic-input"
                rows={3}
                value={topic}
                onChange={(e) => {
                  setTopic(e.target.value);
                  if (error) setError('');
                }}
                placeholder="Ví dụ: 10 từ vựng tiếng Anh chủ đề Môi trường (IELTS 7.0), hoặc Công thức Giải tích 1..."
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
              {!targetDeck && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-slate-400 dark:text-slate-500">Gợi ý nhanh:</span>
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setTopic(q);
                        if (error) setError('');
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 transition-colors hover:border-blue-300 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-blue-700 dark:hover:text-blue-400"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Generation Options */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="ai-type-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Định dạng tách ra
              </label>
              <select
                id="ai-type-select"
                value={itemType}
                onChange={(e) => setItemType(e.target.value as 'flashcard' | 'quiz' | 'mixed')}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="mixed">Flashcard + Trắc nghiệm A–D</option>
                <option value="flashcard">Chỉ thẻ Flashcard</option>
                <option value="quiz">Chỉ câu hỏi trắc nghiệm</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="ai-count-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Số lượng mục
              </label>
              <select
                id="ai-count-select"
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value={5}>5 mục</option>
                <option value={8}>8 mục</option>
                <option value={10}>10 mục</option>
                <option value={12}>12 mục</option>
                <option value={15}>15 mục</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="ai-diff-select"
                className="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Mức độ
              </label>
              <select
                id="ai-diff-select"
                value={difficulty}
                onChange={(e) =>
                  setDifficulty(e.target.value as 'basic' | 'intermediate' | 'advanced')
                }
                className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="basic">Cơ bản</option>
                <option value="intermediate">Trung bình (Ôn thi)</option>
                <option value="advanced">Nâng cao</option>
              </select>
            </div>
          </div>

          {fallbackMeta && (
            <AIFallbackNotice
              meta={fallbackMeta}
              isFallbackActive={previewItems.length > 0}
              onRetry={() => void runGenerate()}
              retryDisabled={isLoading}
            />
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Đang phân tích &amp; tách thẻ...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  {previewItems.length > 0
                    ? 'Tách lại nội dung mới'
                    : mode === 'document'
                    ? 'Tách thẻ & Trắc nghiệm từ tài liệu'
                    : 'Tạo bằng AI'}
                </>
              )}
            </button>
          </div>
        </form>

        {/* Preview & Save Results */}
        {previewItems.length > 0 && (
          <div className="mt-6 space-y-4 border-t border-slate-200 pt-5 dark:border-slate-800">
            {!targetDeck && (
              <div>
                <label
                  htmlFor="ai-generated-title"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  Tên bộ thẻ mới
                </label>
                <input
                  id="ai-generated-title"
                  type="text"
                  value={generatedTitle}
                  onChange={(e) => setGeneratedTitle(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>
                Đã tách{' '}
                <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                  {previewItems.length}
                </span>{' '}
                mục · Đã chọn{' '}
                <span className="font-mono-num font-semibold text-blue-600 dark:text-blue-400">
                  {selectedItems.length}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  const allSelected = selectedItems.length === previewItems.length;
                  setPreviewItems((prev) =>
                    prev.map((p) => ({ ...p, selected: !allSelected }))
                  );
                }}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {selectedItems.length === previewItems.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>

            <div className="max-h-72 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {previewItems.map(({ tempId, selected, item }) => (
                <label
                  key={tempId}
                  className={`flex cursor-pointer items-start gap-3 p-3.5 text-xs transition-colors ${
                    selected
                      ? 'bg-white dark:bg-slate-950'
                      : 'bg-slate-50 opacity-60 dark:bg-slate-900/50'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                    }`}
                  >
                    {selected && <Check className="h-3.5 w-3.5" />}
                  </span>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => handleToggleItem(tempId)}
                    className="sr-only"
                  />

                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="font-medium text-slate-400 dark:text-slate-500">
                      {item.type === 'flashcard' ? 'Flashcard' : 'Trắc nghiệm'}
                    </span>

                    {item.type === 'flashcard' ? (
                      <>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {item.front}
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">{item.back}</p>
                        {item.hint && (
                          <p className="text-slate-500 dark:text-slate-400">
                            Gợi ý: {item.hint}
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {item.question}
                        </p>
                        <p className="text-emerald-700 dark:text-emerald-400">
                          Đáp án đúng: {OPTION_LETTERS[item.correctIndex]}.{' '}
                          {item.options[item.correctIndex]}
                        </p>
                        {item.explanation && (
                          <p className="text-slate-500 dark:text-slate-400">
                            Giải thích: {item.explanation}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </label>
              ))}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmSave}
                disabled={selectedItems.length === 0}
                className="min-h-[40px] rounded-xl bg-emerald-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {targetDeck
                  ? `Thêm ${selectedItems.length} mục vào bộ thẻ`
                  : `Lưu bộ thẻ (${selectedItems.length} mục)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
