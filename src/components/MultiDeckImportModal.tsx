import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Layers,
  ListPlus,
  Sparkles,
  X,
} from 'lucide-react';
import { createSampleDecks } from '../data/sampleDecks';
import { Deck, FlashcardItem } from '../types';
import { generateId } from '../utils/storage';

interface MultiDeckImportModalProps {
  open: boolean;
  existingDecks: Deck[];
  initialMode?: 'structured' | 'titles' | 'presets';
  onImportDecks: (
    decksToAdd: Deck[],
    mergeIntoExisting: boolean
  ) => void;
  onClose: () => void;
}

interface ParsedDeckBlock {
  title: string;
  description?: string;
  cards: FlashcardItem[];
  invalidLines: { lineNumber: number; raw: string }[];
}

function parseCardLine(raw: string): { front: string; back: string; hint?: string } | null {
  const candidates = [' - ', ' – ', ' — ', '\t', ' : ', ' | '];
  let separatorIndex = -1;
  let sepLength = 1;

  for (const sep of candidates) {
    const found = raw.indexOf(sep);
    if (found > 0) {
      separatorIndex = found;
      sepLength = sep.length;
      break;
    }
  }

  if (separatorIndex === -1) {
    const dashIdx = raw.indexOf('-');
    if (dashIdx > 0 && dashIdx < raw.length - 1) {
      separatorIndex = dashIdx;
      sepLength = 1;
    }
  }

  if (separatorIndex === -1) return null;

  const front = raw.slice(0, separatorIndex).trim();
  const rest = raw.slice(separatorIndex + sepLength).trim();
  if (!front || !rest) return null;

  const hintSep = rest.indexOf(' | ');
  const back = hintSep > 0 ? rest.slice(0, hintSep).trim() : rest;
  const hint = hintSep > 0 ? rest.slice(hintSep + 3).trim() : undefined;

  if (!back) return null;
  return { front, back, hint: hint || undefined };
}

function parseStructuredDecks(text: string): {
  blocks: ParsedDeckBlock[];
  orphanLines: number;
} {
  const lines = text.split(/\r?\n/);
  const blocks: ParsedDeckBlock[] = [];
  let current: ParsedDeckBlock | null = null;
  let orphanLines = 0;
  const now = Date.now();

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    // Header detection: "# Title" or "## Title" or "== Title =="
    const hashMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    const eqMatch = trimmed.match(/^={2,}\s*(.+?)\s*={2,}$/);
    const headerTitle = hashMatch?.[1]?.trim() || eqMatch?.[1]?.trim();

    if (headerTitle) {
      current = {
        title: headerTitle.slice(0, 80),
        cards: [],
        invalidLines: [],
      };
      blocks.push(current);
      return;
    }

    if (!current) {
      orphanLines++;
      return;
    }

    // Optional description line starting with "> "
    if (trimmed.startsWith('>') && current.cards.length === 0 && !current.description) {
      const desc = trimmed.slice(1).trim();
      if (desc) {
        current.description = desc;
        return;
      }
    }

    const parsedCard = parseCardLine(trimmed);
    if (parsedCard) {
      current.cards.push({
        id: generateId('fc'),
        type: 'flashcard',
        front: parsedCard.front,
        back: parsedCard.back,
        hint: parsedCard.hint,
        mastery: 'new',
        updatedAt: now,
      });
    } else {
      current.invalidLines.push({ lineNumber: idx + 1, raw: trimmed });
    }
  });

  return { blocks, orphanLines };
}

function parseDeckTitlesList(text: string): { title: string; description?: string }[] {
  const lines = text.split(/\r?\n/);
  const results: { title: string; description?: string }[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const pipeIdx = trimmed.indexOf('|');
    const title = (pipeIdx > 0 ? trimmed.slice(0, pipeIdx) : trimmed).trim().slice(0, 80);
    const description = pipeIdx > 0 ? trimmed.slice(pipeIdx + 1).trim() : undefined;
    if (!title || title.length < 2) continue;

    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({ title, description: description || undefined });
  }

  return results;
}

const SAMPLE_STRUCTURED_TEXT = `# Tiếng Anh Du lịch & Sân bay
> Từ vựng cần thiết khi làm thủ tục bay và đặt phòng khách sạn
Itinerary - Lịch trình chi tiết chuyến đi | Ví dụ: Please print your travel itinerary.
Boarding pass - Thẻ lên máy bay
Accommodation - Chỗ ở, nơi lưu trú
Customs - Hải quan (khu vực kiểm tra hành lý)

# Tiếng Anh Phỏng vấn xin việc
> Mẫu từ vựng chuyên nghiệp để trả lời phỏng vấn
Strengths - Điểm mạnh của bản thân
Qualification - Bằng cấp, trình độ chuyên môn
Probation - Thời gian thử việc | Ví dụ: The probation period lasts two months.
Compensation - Chế độ đãi ngộ, lương thưởng`;

const SAMPLE_TITLES_TEXT = `Từ vựng IELTS Chủ đề Môi trường | Các từ vựng Band 7.0+ về biến đổi khí hậu
Từ vựng Tiếng Anh Thương mại | Giao dịch, hợp đồng và đàm phán
Thành ngữ Tiếng Anh (Idioms) | Thành ngữ thông dụng trong giao tiếp
Ngữ pháp Tiếng Anh B1–B2 | Cấu trúc câu và thì tiếng Anh`;

export const MultiDeckImportModal: React.FC<MultiDeckImportModalProps> = ({
  open,
  existingDecks,
  initialMode = 'structured',
  onImportDecks,
  onClose,
}) => {
  const [tab, setTab] = useState<'structured' | 'titles' | 'presets'>(initialMode);
  const [structuredText, setStructuredText] = useState('');
  const [titlesText, setTitlesText] = useState('');
  const [mergeIfDuplicate, setMergeIfDuplicate] = useState(true);
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>([]);
  const [error, setError] = useState('');

  const presetDecks = useMemo(() => createSampleDecks(), []);
  const existingTitleSet = useMemo(
    () => new Set(existingDecks.map((d) => d.title.trim().toLowerCase())),
    [existingDecks]
  );

  useEffect(() => {
    if (!open) return;
    setTab(initialMode);
    setStructuredText('');
    setTitlesText('');
    setError('');
    // Pre-select presets that aren't in the user's library yet
    const missingIds = presetDecks
      .filter((p) => !existingDecks.some((d) => d.id === p.id || d.title.trim().toLowerCase() === p.title.trim().toLowerCase()))
      .map((p) => p.id);
    setSelectedPresetIds(missingIds);
  }, [open, initialMode, presetDecks, existingDecks]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const parsedStructured = useMemo(
    () => parseStructuredDecks(structuredText),
    [structuredText]
  );

  const parsedTitles = useMemo(() => parseDeckTitlesList(titlesText), [titlesText]);

  if (!open) return null;

  const totalStructuredCards = parsedStructured.blocks.reduce(
    (sum, b) => sum + b.cards.length,
    0
  );
  const totalStructuredInvalid = parsedStructured.blocks.reduce(
    (sum, b) => sum + b.invalidLines.length,
    0
  );

  const handleSubmitStructured = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedStructured.blocks.length === 0) {
      setError('Vui lòng bắt đầu mỗi bộ thẻ bằng dấu # (ví dụ: # Tiếng Anh Du lịch).');
      return;
    }

    const now = Date.now();
    const decksToAdd: Deck[] = parsedStructured.blocks.map((block, idx) => ({
      id: generateId('deck'),
      title: block.title,
      description: block.description,
      items: block.cards,
      createdAt: now + idx,
      updatedAt: now + idx,
    }));

    onImportDecks(decksToAdd, mergeIfDuplicate);
  };

  const handleSubmitTitles = (e: React.FormEvent) => {
    e.preventDefault();
    const filtered = parsedTitles.filter(
      (item) => !existingTitleSet.has(item.title.toLowerCase())
    );
    if (parsedTitles.length === 0) {
      setError('Vui lòng nhập ít nhất 1 tên bộ thẻ (mỗi dòng 1 bộ).');
      return;
    }
    if (filtered.length === 0) {
      setError('Tất cả tên bộ thẻ bạn nhập đều đã tồn tại trong thư viện.');
      return;
    }

    const now = Date.now();
    const decksToAdd: Deck[] = filtered.map((item, idx) => ({
      id: generateId('deck'),
      title: item.title,
      description: item.description,
      items: [],
      createdAt: now + idx,
      updatedAt: now + idx,
    }));

    onImportDecks(decksToAdd, false);
  };

  const handleTogglePreset = (id: string) => {
    setSelectedPresetIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    if (error) setError('');
  };

  const handleAddSelectedPresets = () => {
    const chosen = presetDecks.filter((p) => selectedPresetIds.includes(p.id));
    if (chosen.length === 0) {
      setError('Hãy chọn ít nhất 1 bộ thẻ mẫu để thêm vào thư viện.');
      return;
    }
    const now = Date.now();
    const cloned: Deck[] = chosen.map((p, idx) => {
      const alreadyExists = existingDecks.some((d) => d.id === p.id);
      return {
        ...p,
        id: alreadyExists ? generateId('deck') : p.id,
        createdAt: now + idx,
        updatedAt: now + idx,
        items: p.items.map((it) => ({
          ...it,
          id: alreadyExists ? generateId(it.type === 'flashcard' ? 'fc' : 'qz') : it.id,
        })),
      };
    });
    onImportDecks(cloned, false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="multi-deck-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="multi-deck-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Nhập &amp; thêm nhiều bộ thẻ cùng lúc
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Dán văn bản để tạo hàng loạt bộ thẻ kèm từ vựng, tạo danh sách bộ mới, hoặc thêm từ kho mẫu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="mt-4 overflow-x-auto">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setTab('structured');
                setError('');
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'structured'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Nhập nhiều bộ kèm thẻ
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('titles');
                setError('');
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'titles'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <ListPlus className="h-3.5 w-3.5" />
              Tạo nhanh nhiều bộ
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('presets');
                setError('');
              }}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'presets'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Kho bộ mẫu ({presetDecks.length})
            </button>
          </div>
        </div>

        {/* Tab 1: Structured Multi-Deck + Cards Import */}
        {tab === 'structured' && (
          <form onSubmit={handleSubmitStructured} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="multi-structured-textarea"
                className="text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Dán nội dung các bộ thẻ (mỗi bộ bắt đầu bằng <span className="font-mono text-blue-600 dark:text-blue-400"># Tên bộ thẻ</span>)
              </label>
              <button
                type="button"
                onClick={() => {
                  setStructuredText(SAMPLE_STRUCTURED_TEXT);
                  setError('');
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Chèn mẫu 2 bộ tiếng Anh
              </button>
            </div>

            <textarea
              id="multi-structured-textarea"
              rows={9}
              value={structuredText}
              onChange={(e) => {
                setStructuredText(e.target.value);
                if (error) setError('');
              }}
              placeholder={`# Tiếng Anh Du lịch\n> Mô tả ngắn (không bắt buộc, bắt đầu bằng dấu >)\nItinerary - Lịch trình chuyến đi | Ví dụ minh họa\nBoarding pass - Thẻ lên máy bay\n\n# Tiếng Anh Phỏng vấn\nStrengths - Điểm mạnh\nProbation - Thời gian thử việc`}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={mergeIfDuplicate}
                onChange={(e) => setMergeIfDuplicate(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600 dark:bg-slate-800"
              />
              <span>Gộp thêm thẻ vào bộ đã có nếu trùng tên bộ thẻ</span>
            </label>

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            {(parsedStructured.blocks.length > 0 || parsedStructured.orphanLines > 0) && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span className="font-mono-num">{parsedStructured.blocks.length}</span> bộ thẻ ·{' '}
                    <span className="font-mono-num">{totalStructuredCards}</span> thẻ hợp lệ
                  </span>
                  {(totalStructuredInvalid > 0 || parsedStructured.orphanLines > 0) && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span className="font-mono-num">
                        {totalStructuredInvalid + parsedStructured.orphanLines}
                      </span>{' '}
                      dòng bị bỏ qua (chưa đúng định dạng)
                    </span>
                  )}
                </div>

                {parsedStructured.blocks.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                    {parsedStructured.blocks.map((b, i) => {
                      const isExisting = existingTitleSet.has(b.title.toLowerCase());
                      return (
                        <div
                          key={`${b.title}-${i}`}
                          className="flex items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-300"
                        >
                          <span className="truncate font-medium">
                            {b.title}
                            {isExisting && mergeIfDuplicate && (
                              <span className="ml-1.5 text-blue-600 dark:text-blue-400">
                                (gộp vào bộ sẵn có)
                              </span>
                            )}
                          </span>
                          <span className="font-mono-num shrink-0 text-slate-500 dark:text-slate-400">
                            {b.cards.length} thẻ
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={parsedStructured.blocks.length === 0}
                className="min-h-[40px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Nhập{' '}
                {parsedStructured.blocks.length > 0
                  ? `${parsedStructured.blocks.length} bộ thẻ`
                  : 'bộ thẻ'}
              </button>
            </div>
          </form>
        )}

        {/* Tab 2: Quick Batch-Create Empty Decks */}
        {tab === 'titles' && (
          <form onSubmit={handleSubmitTitles} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="multi-titles-textarea"
                className="text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                Danh sách tên bộ thẻ (mỗi dòng 1 bộ, thêm <span className="font-mono text-blue-600 dark:text-blue-400">| mô tả</span> nếu muốn)
              </label>
              <button
                type="button"
                onClick={() => {
                  setTitlesText(SAMPLE_TITLES_TEXT);
                  setError('');
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Chèn danh sách mẫu
              </button>
            </div>

            <textarea
              id="multi-titles-textarea"
              rows={7}
              value={titlesText}
              onChange={(e) => {
                setTitlesText(e.target.value);
                if (error) setError('');
              }}
              placeholder={`Ví dụ:\nTừ vựng IELTS Chủ đề Giáo dục | Từ vựng Band 7.0+\nTừ vựng Tiếng Anh Thương mại\nNgữ pháp Tiếng Anh B2\nGiải tích 1 - Chương Giới hạn`}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            {parsedTitles.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Sẽ tạo{' '}
                  <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                    {
                      parsedTitles.filter(
                        (t) => !existingTitleSet.has(t.title.toLowerCase())
                      ).length
                    }
                  </span>{' '}
                  bộ thẻ mới
                  {parsedTitles.some((t) => existingTitleSet.has(t.title.toLowerCase())) && (
                    <span className="text-amber-700 dark:text-amber-400">
                      {' '}
                      (bỏ qua các tên đã trùng)
                    </span>
                  )}
                </p>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={parsedTitles.length === 0}
                className="min-h-[40px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Tạo hàng loạt
              </button>
            </div>
          </form>
        )}

        {/* Tab 3: Preset English & General Decks Library */}
        {tab === 'presets' && (
          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Chọn các bộ thẻ có sẵn để thêm vào thư viện của bạn:</span>
              <button
                type="button"
                onClick={() => setSelectedPresetIds(presetDecks.map((p) => p.id))}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Chọn tất cả
              </button>
            </div>

            <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {presetDecks.map((preset) => {
                const isSelected = selectedPresetIds.includes(preset.id);
                const alreadyInLibrary = existingDecks.some(
                  (d) =>
                    d.id === preset.id ||
                    d.title.trim().toLowerCase() === preset.title.trim().toLowerCase()
                );

                return (
                  <label
                    key={preset.id}
                    className={`flex cursor-pointer items-start justify-between gap-3 p-3.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : 'bg-white dark:bg-slate-950'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          isSelected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleTogglePreset(preset.id)}
                        className="sr-only"
                      />
                      <div>
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {preset.title}
                        </p>
                        {preset.description && (
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {preset.description}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono-num">{preset.items.length} mục</span>
                          {alreadyInLibrary && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Đã có trong thư viện
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {error && (
              <p className="text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleAddSelectedPresets}
                className="min-h-[40px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                Thêm {selectedPresetIds.length > 0 ? `${selectedPresetIds.length} bộ đã chọn` : 'bộ mẫu'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
