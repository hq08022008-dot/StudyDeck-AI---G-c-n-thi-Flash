import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { FlashcardItem } from '../types';
import { generateId } from '../utils/storage';

interface BulkImportModalProps {
  open: boolean;
  deckTitle: string;
  onImport: (cards: FlashcardItem[]) => void;
  onClose: () => void;
}

interface ParsedLine {
  lineNumber: number;
  raw: string;
  front: string;
  back: string;
  hint?: string;
  valid: boolean;
}

function parseBulkText(text: string): ParsedLine[] {
  const lines = text.split(/\r?\n/);
  const result: ParsedLine[] = [];

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    // Priority separators: " - ", " – ", "\t", " : ", "-"
    let separatorIndex = -1;
    let sepLength = 1;

    const candidates = [' - ', ' – ', ' — ', '\t', ' : ', ' | '];
    for (const sep of candidates) {
      const found = trimmed.indexOf(sep);
      if (found > 0) {
        separatorIndex = found;
        sepLength = sep.length;
        break;
      }
    }

    if (separatorIndex === -1) {
      const dashIdx = trimmed.indexOf('-');
      if (dashIdx > 0 && dashIdx < trimmed.length - 1) {
        separatorIndex = dashIdx;
        sepLength = 1;
      }
    }

    if (separatorIndex === -1) {
      result.push({
        lineNumber: idx + 1,
        raw: trimmed,
        front: trimmed,
        back: '',
        valid: false,
      });
      return;
    }

    const front = trimmed.slice(0, separatorIndex).trim();
    const rest = trimmed.slice(separatorIndex + sepLength).trim();

    // Optional third segment with " | " for hint
    const hintSep = rest.indexOf(' | ');
    const back = hintSep > 0 ? rest.slice(0, hintSep).trim() : rest;
    const hint = hintSep > 0 ? rest.slice(hintSep + 3).trim() : undefined;

    result.push({
      lineNumber: idx + 1,
      raw: trimmed,
      front,
      back,
      hint: hint || undefined,
      valid: Boolean(front && back),
    });
  });

  return result;
}

const EXAMPLE_BULK = `Algorithm - Thuật toán, tập hợp các bước giải quyết vấn đề
Latency - Độ trễ truyền tải dữ liệu | Đơn vị thường tính bằng ms
Caching - Bộ nhớ đệm giúp truy xuất dữ liệu nhanh hơn`;

export const BulkImportModal: React.FC<BulkImportModalProps> = ({
  open,
  deckTitle,
  onImport,
  onClose,
}) => {
  const [rawText, setRawText] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setRawText('');
      setError('');
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const parsed = useMemo(() => parseBulkText(rawText), [rawText]);
  const validLines = parsed.filter((p) => p.valid);
  const invalidLines = parsed.filter((p) => !p.valid);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (validLines.length === 0) {
      setError('Chưa có dòng nào đúng định dạng "thuật ngữ - nghĩa". Vui lòng kiểm tra lại.');
      return;
    }

    const now = Date.now();
    const cards: FlashcardItem[] = validLines.map((line) => ({
      id: generateId('fc'),
      type: 'flashcard',
      front: line.front,
      back: line.back,
      hint: line.hint,
      mastery: 'new',
      updatedAt: now,
    }));

    onImport(cards);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="bulk-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Nhập nhanh hàng loạt vào "{deckTitle}"
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Mỗi dòng 1 thẻ theo dạng <span className="font-medium text-slate-700 dark:text-slate-300">thuật ngữ - nghĩa</span> (có thể thêm <span className="font-medium text-slate-700 dark:text-slate-300">| gợi ý</span> ở cuối).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="bulk-textarea"
              className="text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Dán danh sách thẻ
            </label>
            <button
              type="button"
              onClick={() => {
                setRawText(EXAMPLE_BULK);
                setError('');
              }}
              className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Chèn dữ liệu mẫu
            </button>
          </div>

          <textarea
            id="bulk-textarea"
            rows={7}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              if (error) setError('');
            }}
            placeholder={`Ví dụ:\nPhotosynthesis - Quá trình quang hợp ở thực vật\nMitosis - Nguyên phân tế bào\nOsmosis - Sự thẩm thấu qua màng bán thấm | Gợi ý: Dung môi di chuyển`}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
          />

          {error && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          {parsed.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span className="font-mono-num">{validLines.length}</span> thẻ hợp lệ
                  </span>
                  {invalidLines.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span className="font-mono-num">{invalidLines.length}</span> dòng thiếu dấu phân cách "-"
                    </span>
                  )}
                </div>
                <span className="text-slate-500 dark:text-slate-400">
                  Xem trước {Math.min(parsed.length, 4)} dòng đầu
                </span>
              </div>

              <div className="mt-2.5 space-y-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                {parsed.slice(0, 4).map((line) => (
                  <div
                    key={line.lineNumber}
                    className={`flex items-baseline justify-between gap-3 text-xs ${
                      line.valid
                        ? 'text-slate-700 dark:text-slate-300'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {line.valid ? (
                      <>
                        <span className="truncate font-medium">{line.front}</span>
                        <span className="shrink-0 text-slate-400">→</span>
                        <span className="truncate text-slate-600 dark:text-slate-400">
                          {line.back}
                        </span>
                      </>
                    ) : (
                      <span className="truncate">
                        Dòng {line.lineNumber}: Không tìm thấy dấu "-" trong "{line.raw}"
                      </span>
                    )}
                  </div>
                ))}
              </div>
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
              disabled={validLines.length === 0}
              className="min-h-[40px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              Nhập {validLines.length > 0 ? `${validLines.length} thẻ` : 'thẻ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
