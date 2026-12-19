import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { StudyItem } from '../types';
import { generateId } from '../utils/storage';

interface ItemFormModalProps {
  open: boolean;
  initialItem?: StudyItem | null;
  onSave: (item: StudyItem, isEdit: boolean) => void;
  onClose: () => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

export const ItemFormModal: React.FC<ItemFormModalProps> = ({
  open,
  initialItem,
  onSave,
  onClose,
}) => {
  const isEdit = Boolean(initialItem);
  const [itemType, setItemType] = useState<'flashcard' | 'quiz'>('flashcard');

  // Flashcard state
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [hint, setHint] = useState('');

  // Quiz state
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState<0 | 1 | 2 | 3>(0);
  const [explanation, setExplanation] = useState('');

  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (initialItem) {
      setItemType(initialItem.type);
      if (initialItem.type === 'flashcard') {
        setFront(initialItem.front);
        setBack(initialItem.back);
        setHint(initialItem.hint || '');
        setQuestion('');
        setOptions(['', '', '', '']);
        setCorrectIndex(0);
        setExplanation('');
      } else {
        setQuestion(initialItem.question);
        setOptions([...initialItem.options] as [string, string, string, string]);
        setCorrectIndex(initialItem.correctIndex);
        setExplanation(initialItem.explanation || '');
        setFront('');
        setBack('');
        setHint('');
      }
    } else {
      setItemType('flashcard');
      setFront('');
      setBack('');
      setHint('');
      setQuestion('');
      setOptions(['', '', '', '']);
      setCorrectIndex(0);
      setExplanation('');
    }
  }, [open, initialItem]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleOptionChange = (idx: number, val: string) => {
    const next = [...options] as [string, string, string, string];
    next[idx] = val;
    setOptions(next);
    if (errors[`option-${idx}`]) {
      setErrors((prev) => {
        const copy = { ...prev };
        delete copy[`option-${idx}`];
        return copy;
      });
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};
    const now = Date.now();

    if (itemType === 'flashcard') {
      if (!front.trim()) {
        nextErrors.front = 'Vui lòng nhập nội dung mặt trước (thuật ngữ / câu hỏi).';
      }
      if (!back.trim()) {
        nextErrors.back = 'Vui lòng nhập nội dung mặt sau (định nghĩa / đáp án).';
      }
      if (Object.keys(nextErrors).length > 0) {
        setErrors(nextErrors);
        return;
      }

      const item: StudyItem = {
        id: initialItem?.id || generateId('fc'),
        type: 'flashcard',
        front: front.trim(),
        back: back.trim(),
        hint: hint.trim() || undefined,
        mastery: initialItem?.mastery || 'new',
        updatedAt: now,
      };
      onSave(item, isEdit);
      return;
    }

    // Quiz validation
    if (!question.trim()) {
      nextErrors.question = 'Vui lòng nhập nội dung câu hỏi trắc nghiệm.';
    }
    options.forEach((opt, idx) => {
      if (!opt.trim()) {
        nextErrors[`option-${idx}`] = `Vui lòng nhập đáp án ${OPTION_LABELS[idx]}.`;
      }
    });

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const item: StudyItem = {
      id: initialItem?.id || generateId('qz'),
      type: 'quiz',
      question: question.trim(),
      options: options.map((o) => o.trim()) as [string, string, string, string],
      correctIndex,
      explanation: explanation.trim() || undefined,
      mastery: initialItem?.mastery || 'new',
      updatedAt: now,
    };
    onSave(item, isEdit);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
          <h2
            id="item-modal-title"
            className="text-lg font-semibold text-slate-900 dark:text-slate-100"
          >
            {isEdit ? 'Chỉnh sửa nội dung học' : 'Thêm thẻ hoặc câu hỏi mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented Type Selector */}
        <div className="mt-4">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => {
                setItemType('flashcard');
                setErrors({});
              }}
              className={`min-h-[36px] rounded-lg px-4 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                itemType === 'flashcard'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Thẻ Flashcard
            </button>
            <button
              type="button"
              onClick={() => {
                setItemType('quiz');
                setErrors({});
              }}
              className={`min-h-[36px] rounded-lg px-4 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                itemType === 'quiz'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Câu hỏi trắc nghiệm
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {itemType === 'flashcard' ? (
            <>
              <div>
                <label
                  htmlFor="fc-front"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Mặt trước (Thuật ngữ / Khái niệm) <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="fc-front"
                  rows={2}
                  value={front}
                  onChange={(e) => {
                    setFront(e.target.value);
                    if (errors.front) setErrors((p) => ({ ...p, front: '' }));
                  }}
                  placeholder="Ví dụ: Ubiquitous (adj) hoặc Đạo hàm của sin(x)"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {errors.front && (
                  <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                    {errors.front}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="fc-back"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Mặt sau (Nghĩa / Đáp án) <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="fc-back"
                  rows={3}
                  value={back}
                  onChange={(e) => {
                    setBack(e.target.value);
                    if (errors.back) setErrors((p) => ({ ...p, back: '' }));
                  }}
                  placeholder="Ví dụ: Phổ biến khắp nơi, có mặt ở mọi chỗ"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {errors.back && (
                  <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                    {errors.back}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="fc-hint"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Ghi chú gợi ý (không bắt buộc)
                </label>
                <input
                  id="fc-hint"
                  type="text"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  placeholder="Ví dụ câu minh họa hoặc mẹo ghi nhớ..."
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label
                  htmlFor="qz-question"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Câu hỏi trắc nghiệm <span className="text-red-500">*</span>
                </label>
                <textarea
                  id="qz-question"
                  rows={2}
                  value={question}
                  onChange={(e) => {
                    setQuestion(e.target.value);
                    if (errors.question) setErrors((p) => ({ ...p, question: '' }));
                  }}
                  placeholder="Nhập nội dung câu hỏi..."
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                {errors.question && (
                  <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">
                    {errors.question}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <span className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                  4 đáp án A–D & chọn đáp án đúng <span className="text-red-500">*</span>
                </span>
                {OPTION_LABELS.map((label, idx) => {
                  const isCorrect = correctIndex === idx;
                  return (
                    <div key={label}>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setCorrectIndex(idx as 0 | 1 | 2 | 3)}
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-sm font-semibold transition-colors ${
                            isCorrect
                              ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-600'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title={`Đặt ${label} là đáp án đúng`}
                          aria-label={`Đặt ${label} là đáp án đúng`}
                        >
                          {label}
                        </button>
                        <input
                          type="text"
                          value={options[idx]}
                          onChange={(e) => handleOptionChange(idx, e.target.value)}
                          placeholder={`Nội dung đáp án ${label}${isCorrect ? ' (Đáp án đúng)' : ''}`}
                          className={`w-full rounded-xl border px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 ${
                            isCorrect
                              ? 'border-emerald-400 bg-emerald-50/30 focus:border-emerald-500 focus:ring-emerald-500/20 dark:border-emerald-700 dark:bg-emerald-950/20'
                              : 'border-slate-200 bg-white focus:border-blue-500 focus:ring-blue-500/20 dark:border-slate-700'
                          }`}
                        />
                      </div>
                      {errors[`option-${idx}`] && (
                        <p className="mt-1 pl-12 text-xs font-medium text-red-600 dark:text-red-400">
                          {errors[`option-${idx}`]}
                        </p>
                      )}
                    </div>
                  );
                })}
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Mẹo: Bấm vào chữ cái A, B, C hoặc D bên trái để chọn đáp án đúng (màu xanh).
                </p>
              </div>

              <div>
                <label
                  htmlFor="qz-explanation"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Giải thích đáp án (không bắt buộc)
                </label>
                <textarea
                  id="qz-explanation"
                  rows={2}
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  placeholder="Giải thích ngắn gọn tại sao đáp án đó đúng..."
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </>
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
              className="min-h-[40px] rounded-xl bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {isEdit ? 'Lưu cập nhật' : 'Thêm vào bộ thẻ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
