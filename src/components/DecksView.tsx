import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ClipboardCheck,
  Edit3,
  FileUp,
  FolderPlus,
  Layers,
  ListPlus,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { Deck, MasteryLevel, StudyItem } from '../types';
import { getDeckStats, getMasteryLabel } from '../utils/storage';
import { AIGeneratorMode } from './AIGeneratorModal';

interface DecksViewProps {
  decks: Deck[];
  selectedDeckId: string | null;
  onSelectDeck: (deckId: string | null) => void;
  onCreateDeck: () => void;
  onOpenMultiDeckImport: (mode?: 'structured' | 'titles' | 'presets') => void;
  onOpenAIGenerator: (targetDeck: Deck | null, mode?: AIGeneratorMode) => void;
  onRenameDeck: (deck: Deck) => void;
  onDeleteDeck: (deck: Deck) => void;
  onAddItem: (deckId: string) => void;
  onEditItem: (deckId: string, item: StudyItem) => void;
  onDeleteItem: (deckId: string, item: StudyItem) => void;
  onOpenBulkImport: (deckId: string) => void;
  onStartStudy: (deckId: string) => void;
  onStartQuiz: (deckId: string) => void;
  onRestoreSamples: () => void;
}

type ItemFilter = 'all' | 'flashcard' | 'quiz' | 'forgotten';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function getMasteryTextClass(mastery: MasteryLevel): string {
  switch (mastery) {
    case 'mastered':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'familiar':
      return 'text-amber-700 dark:text-amber-400';
    case 'forgotten':
      return 'text-red-600 dark:text-red-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export const DecksView: React.FC<DecksViewProps> = ({
  decks,
  selectedDeckId,
  onSelectDeck,
  onCreateDeck,
  onOpenMultiDeckImport,
  onOpenAIGenerator,
  onRenameDeck,
  onDeleteDeck,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onOpenBulkImport,
  onStartStudy,
  onStartQuiz,
  onRestoreSamples,
}) => {
  const [deckQuery, setDeckQuery] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const [itemFilter, setItemFilter] = useState<ItemFilter>('all');

  const selectedDeck = useMemo(
    () => decks.find((d) => d.id === selectedDeckId) || null,
    [decks, selectedDeckId]
  );

  const filteredDecks = useMemo(() => {
    const q = deckQuery.trim().toLowerCase();
    if (!q) return decks;
    return decks.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.description && d.description.toLowerCase().includes(q))
    );
  }, [decks, deckQuery]);

  const filteredItems = useMemo(() => {
    if (!selectedDeck) return [];
    const q = itemQuery.trim().toLowerCase();
    return selectedDeck.items.filter((item) => {
      if (itemFilter === 'flashcard' && item.type !== 'flashcard') return false;
      if (itemFilter === 'quiz' && item.type !== 'quiz') return false;
      if (itemFilter === 'forgotten' && item.mastery !== 'forgotten') return false;

      if (!q) return true;
      if (item.type === 'flashcard') {
        return (
          item.front.toLowerCase().includes(q) ||
          item.back.toLowerCase().includes(q) ||
          (item.hint && item.hint.toLowerCase().includes(q))
        );
      }
      return (
        item.question.toLowerCase().includes(q) ||
        item.options.some((o) => o.toLowerCase().includes(q))
      );
    });
  }, [selectedDeck, itemFilter, itemQuery]);

  // Deck Detail View
  if (selectedDeck) {
    const stats = getDeckStats(selectedDeck);

    return (
      <div className="space-y-6">
        {/* Breadcrumb & Header */}
        <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <button
              type="button"
              onClick={() => {
                onSelectDeck(null);
                setItemQuery('');
                setItemFilter('all');
              }}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <ArrowLeft className="h-4 w-4" />
              Danh sách bộ thẻ
            </button>

            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
              {selectedDeck.title}
            </h1>
            {selectedDeck.description && (
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                {selectedDeck.description}
              </p>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono-num">{stats.total} mục</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{stats.flashcardCount} Flashcard</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num">{stats.quizCount} Trắc nghiệm</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-num font-medium text-emerald-700 dark:text-emerald-400">
                {stats.mastered} đã thuộc ({stats.percentage}%)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={stats.total === 0}
              onClick={() => onStartStudy(selectedDeck.id)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <BookOpen className="h-4 w-4" />
              Học lật thẻ
            </button>
            <button
              type="button"
              disabled={stats.total === 0}
              onClick={() => onStartQuiz(selectedDeck.id)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <ClipboardCheck className="h-4 w-4" />
              Kiểm tra trắc nghiệm
            </button>
            <button
              type="button"
              onClick={() => onRenameDeck(selectedDeck)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              title="Đổi tên bộ thẻ"
            >
              <Edit3 className="h-4 w-4" />
              Đổi tên
            </button>
            <button
              type="button"
              onClick={() => onDeleteDeck(selectedDeck)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:border-slate-700 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
              title="Xóa bộ thẻ"
            >
              <Trash2 className="h-4 w-4" />
              Xóa
            </button>
          </div>
        </div>

        {/* Item Toolbar: Add, Bulk Import, Search & Filter */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onAddItem(selectedDeck.id)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Thêm thẻ / câu hỏi
            </button>
            <button
              type="button"
              onClick={() => onOpenBulkImport(selectedDeck.id)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FileUp className="h-4 w-4" />
              Nhập hàng loạt
            </button>
            <button
              type="button"
              onClick={() => onOpenAIGenerator(selectedDeck, 'document')}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70 whitespace-nowrap"
            >
              <Wand2 className="h-4 w-4" />
              Sinh từ tài liệu / AI
            </button>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={itemQuery}
                onChange={(e) => setItemQuery(e.target.value)}
                placeholder="Tìm trong bộ thẻ..."
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 sm:w-56"
              />
            </div>

            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'flashcard', label: 'Flashcard' },
                  { id: 'quiz', label: 'Trắc nghiệm' },
                  { id: 'forgotten', label: 'Chưa nhớ' },
                ] as { id: ItemFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setItemFilter(tab.id)}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    itemFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Item List / Empty States */}
        {selectedDeck.items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
            <BookOpen className="mx-auto h-10 w-10 text-slate-400" />
            <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
              Bộ thẻ này chưa có nội dung nào
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Thêm từng thẻ Flashcard, câu hỏi trắc nghiệm hoặc dán nhanh danh sách từ vựng.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onAddItem(selectedDeck.id)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Thêm thẻ đầu tiên
              </button>
              <button
                type="button"
                onClick={() => onOpenBulkImport(selectedDeck.id)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FileUp className="h-4 w-4" />
                Nhập nhanh hàng loạt
              </button>
              <button
                type="button"
                onClick={() => onOpenAIGenerator(selectedDeck, 'document')}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70"
              >
                <Wand2 className="h-4 w-4" />
                Tách từ ghi chú / Ảnh
              </button>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Không tìm thấy thẻ hoặc câu hỏi nào khớp với bộ lọc hiện tại.
            </p>
            <button
              type="button"
              onClick={() => {
                setItemQuery('');
                setItemFilter('all');
              }}
              className="mt-3 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Xóa bộ lọc
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
            {filteredItems.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-col gap-4 p-5 transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/30 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono-num text-slate-400">#{idx + 1}</span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      {item.type === 'flashcard' ? 'Flashcard' : 'Trắc nghiệm'}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                    <span className={`font-medium ${getMasteryTextClass(item.mastery)}`}>
                      {getMasteryLabel(item.mastery)}
                    </span>
                    {item.fragile && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="font-semibold text-amber-700 dark:text-amber-400">
                          Mong manh
                        </span>
                      </>
                    )}
                  </div>

                  {item.type === 'flashcard' ? (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <p className="text-xs text-slate-400 dark:text-slate-500">Mặt trước</p>
                        <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {item.front}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400 dark:text-slate-500">Mặt sau</p>
                        <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">
                          {item.back}
                        </p>
                        {item.hint && (
                          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                            Gợi ý: {item.hint}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.question}
                      </p>
                      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {item.options.map((opt, optIdx) => {
                          const isCorrect = optIdx === item.correctIndex;
                          return (
                            <div
                              key={optIdx}
                              className={`text-xs ${
                                isCorrect
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              <span className="font-mono-num mr-1.5">
                                {OPTION_LETTERS[optIdx]}.
                              </span>
                              {opt}
                              {isCorrect && ' (Đúng)'}
                            </div>
                          );
                        })}
                      </div>
                      {item.explanation && (
                        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                          Giải thích: {item.explanation}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onEditItem(selectedDeck.id, item)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    title="Chỉnh sửa"
                    aria-label="Chỉnh sửa mục này"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteItem(selectedDeck.id, item)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                    title="Xóa"
                    aria-label="Xóa mục này"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Deck Library List View
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
            Quản lý bộ thẻ
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Tạo bộ thẻ theo môn học, kết hợp linh hoạt Flashcard và câu hỏi trắc nghiệm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={deckQuery}
              onChange={(e) => setDeckQuery(e.target.value)}
              placeholder="Tìm tên bộ thẻ..."
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 sm:w-52"
            />
          </div>

          <button
            type="button"
            onClick={() => onOpenMultiDeckImport('presets')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Sparkles className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            Kho bộ mẫu
          </button>

          <button
            type="button"
            onClick={() => onOpenMultiDeckImport('structured')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ListPlus className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            Nhập nhiều bộ
          </button>

          <button
            type="button"
            onClick={() => onOpenAIGenerator(null, 'document')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70 whitespace-nowrap"
          >
            <Wand2 className="h-4 w-4" />
            Sinh từ tài liệu / AI
          </button>

          <button
            type="button"
            onClick={onCreateDeck}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4" />
            Tạo bộ thẻ mới
          </button>
        </div>
      </div>

      {decks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900">
          <Layers className="mx-auto h-10 w-10 text-slate-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            Bạn chưa có bộ thẻ nào
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Bắt đầu bằng cách tạo bộ thẻ mới, nhập nhiều bộ cùng lúc, hoặc thêm từ kho bộ mẫu.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onCreateDeck}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              <FolderPlus className="h-4 w-4" />
              Tạo bộ thẻ mới
            </button>
            <button
              type="button"
              onClick={() => onOpenMultiDeckImport('structured')}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ListPlus className="h-4 w-4" />
              Nhập nhiều bộ cùng lúc
            </button>
            <button
              type="button"
              onClick={onRestoreSamples}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-4 w-4" />
              Khôi phục kho bộ mẫu
            </button>
          </div>
        </div>
      ) : filteredDecks.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Không tìm thấy bộ thẻ nào phù hợp với từ khóa "{deckQuery}".
          </p>
          <button
            type="button"
            onClick={() => setDeckQuery('')}
            className="mt-2 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
          >
            Xem tất cả bộ thẻ
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {filteredDecks.map((deck) => {
            const stats = getDeckStats(deck);
            return (
              <article
                key={deck.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectDeck(deck.id)}
                      className="text-left text-lg font-semibold leading-snug text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                    >
                      {deck.title}
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onRenameDeck(deck)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        title="Đổi tên"
                        aria-label={`Đổi tên ${deck.title}`}
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteDeck(deck)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                        title="Xóa bộ thẻ"
                        aria-label={`Xóa ${deck.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {deck.description && (
                    <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                      {deck.description}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-mono-num">{stats.total} mục</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">{stats.flashcardCount} thẻ</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">{stats.quizCount} trắc nghiệm</span>
                  </div>

                  <div className="mt-4 flex items-center gap-2.5">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-blue-600 transition-all duration-300 dark:bg-blue-500"
                        style={{ width: `${stats.percentage}%` }}
                      />
                    </div>
                    <span className="font-mono-num text-xs font-medium text-slate-600 dark:text-slate-300">
                      {stats.percentage}%
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onSelectDeck(deck.id)}
                    className="min-h-[38px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    Chi tiết
                  </button>
                  <button
                    type="button"
                    disabled={stats.total === 0}
                    onClick={() => onStartStudy(deck.id)}
                    className="min-h-[38px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                  >
                    Học thẻ
                  </button>
                  <button
                    type="button"
                    disabled={stats.total === 0}
                    onClick={() => onStartQuiz(deck.id)}
                    className="min-h-[38px] flex-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                  >
                    Kiểm tra
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
