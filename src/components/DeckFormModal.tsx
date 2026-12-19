import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';

interface DeckFormModalProps {
  open: boolean;
  mode: 'create' | 'rename';
  initialTitle?: string;
  initialDescription?: string;
  existingTitles: string[];
  onSubmit: (title: string, description: string) => void;
  onClose: () => void;
}

export const DeckFormModal: React.FC<DeckFormModalProps> = ({
  open,
  mode,
  initialTitle = '',
  initialDescription = '',
  existingTitles,
  onSubmit,
  onClose,
}) => {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(initialDescription);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setTitle(initialTitle);
      setDescription(initialDescription);
      setError('');
    }
  }, [open, initialTitle, initialDescription]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên bộ thẻ.');
      return;
    }
    if (trimmed.length < 2) {
      setError('Tên bộ thẻ cần ít nhất 2 ký tự.');
      return;
    }
    if (trimmed.length > 80) {
      setError('Tên bộ thẻ không được vượt quá 80 ký tự.');
      return;
    }
    const isDuplicate = existingTitles.some(
      (t) =>
        t.trim().toLowerCase() === trimmed.toLowerCase() &&
        t.trim().toLowerCase() !== initialTitle.trim().toLowerCase()
    );
    if (isDuplicate) {
      setError('Đã tồn tại bộ thẻ với tên này. Vui lòng chọn tên khác.');
      return;
    }

    onSubmit(trimmed, description.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deck-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 dark:border-slate-800">
          <h2
            id="deck-modal-title"
            className="text-lg font-semibold text-slate-900 dark:text-slate-100"
          >
            {mode === 'create' ? 'Tạo bộ thẻ mới' : 'Chỉnh sửa thông tin bộ thẻ'}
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

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="deck-title-input"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Tên bộ thẻ <span className="text-red-500">*</span>
            </label>
            <input
              id="deck-title-input"
              type="text"
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError('');
              }}
              placeholder="Ví dụ: Tiếng Anh IELTS, Giải tích 1, Lịch sử Việt Nam..."
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            {error && (
              <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="deck-desc-input"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Mô tả ngắn (không bắt buộc)
            </label>
            <textarea
              id="deck-desc-input"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú phạm vi kiến thức hoặc mục tiêu ôn tập..."
              className="mt-1.5 w-full resize-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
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
              {mode === 'create' ? 'Tạo bộ thẻ' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
