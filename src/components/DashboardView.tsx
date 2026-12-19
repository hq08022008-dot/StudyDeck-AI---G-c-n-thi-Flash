import React, { useRef } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  Download,
  Flame,
  FolderPlus,
  Layers,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { AppData, Deck } from '../types';
import { AIGeneratorMode } from './AIGeneratorModal';
import { BrandLogo } from './BrandLogo';
import {
  formatDateTimeVN,
  formatDuration,
  getActiveStreakCount,
  getDeckStats,
  summarizeHistory,
} from '../utils/storage';

interface DashboardViewProps {
  data: AppData;
  onCreateDeck: () => void;
  onOpenMultiDeckImport: (mode?: 'structured' | 'titles' | 'presets') => void;
  onOpenAIGenerator: (mode?: AIGeneratorMode) => void;
  onOpenPlanner?: () => void;
  onOpenDeck: (deckId: string) => void;
  onStartStudy: (deckId: string) => void;
  onStartQuiz: (deckId: string) => void;
  onExportJson: () => void;
  onImportJsonFile: (file: File) => void;
  onRestoreSamples: () => void;
  onClearHistory: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onCreateDeck,
  onOpenMultiDeckImport,
  onOpenAIGenerator,
  onOpenPlanner,
  onOpenDeck,
  onStartStudy,
  onStartQuiz,
  onExportJson,
  onImportJsonFile,
  onRestoreSamples,
  onClearHistory,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const totalDecks = data.decks.length;
  const totalItems = data.decks.reduce((acc, d) => acc + d.items.length, 0);
  const totalMastered = data.decks.reduce(
    (acc, d) => acc + d.items.filter((i) => i.mastery === 'mastered').length,
    0
  );
  const masteredPct = totalItems > 0 ? Math.round((totalMastered / totalItems) * 100) : 0;
  const activeStreak = getActiveStreakCount(data.streak);
  const historySummary = summarizeHistory(data.quizHistory);
  const recentHistory = data.quizHistory.slice(0, 8);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportJsonFile(file);
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-8">
      {/* Page Heading & Backup Controls */}
      <section className="flex flex-col gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-center gap-4">
          <BrandLogo
            variant="full"
            className="hidden h-16 w-16 shrink-0 rounded-2xl shadow-sm sm:block"
          />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl">
              Tổng quan ôn tập
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Theo dõi mức độ ghi nhớ từng bộ thẻ, chuỗi ngày học liên tiếp và kết quả kiểm tra.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            Xuất JSON
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Upload className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            Nhập JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </section>

      {/* 4-Column KPI Row */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Tổng số bộ thẻ</span>
            <Layers className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <p className="font-mono-num mt-2 text-3xl font-bold text-slate-900 dark:text-slate-100">
            {totalDecks}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono-num">{totalItems}</span> thẻ & câu hỏi
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Thẻ đã thuộc</span>
            <BookOpen className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="font-mono-num mt-2 text-3xl font-bold text-slate-900 dark:text-slate-100">
            {totalMastered}
            <span className="text-base font-normal text-slate-400 dark:text-slate-500">
              /{totalItems}
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Đạt <span className="font-mono-num font-medium text-emerald-600 dark:text-emerald-400">{masteredPct}%</span> hoàn thành
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Chuỗi ngày học</span>
            <Flame className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="font-mono-num mt-2 text-3xl font-bold text-slate-900 dark:text-slate-100">
            {activeStreak}
            <span className="ml-1.5 text-sm font-normal text-slate-500 dark:text-slate-400">
              ngày
            </span>
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {activeStreak > 0 ? 'Duy trì ôn tập mỗi ngày' : 'Học 1 thẻ hôm nay để mở chuỗi'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Điểm TB kiểm tra</span>
            <ClipboardCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <p className="font-mono-num mt-2 text-3xl font-bold text-slate-900 dark:text-slate-100">
            {historySummary.avgPercentage !== null ? `${historySummary.avgPercentage}%` : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {historySummary.count > 0
              ? `Qua ${historySummary.count} lần làm bài`
              : 'Chưa có bài kiểm tra nào'}
          </p>
        </div>
      </section>

      {/* Main Content Split: Deck Progress & Quiz History */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left 7 Cols: Deck Completion Progress */}
        <section className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Tiến độ từng bộ thẻ
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              {onOpenPlanner && (
                <>
                  <button
                    type="button"
                    onClick={onOpenPlanner}
                    className="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline dark:text-slate-300 dark:hover:text-slate-100 whitespace-nowrap"
                  >
                    Lộ trình &amp; Điểm mù
                  </button>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    ·
                  </span>
                </>
              )}
              <button
                type="button"
                onClick={() => onOpenAIGenerator('document')}
                className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                Sinh từ tài liệu / AI
              </button>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <button
                type="button"
                onClick={() => onOpenMultiDeckImport('structured')}
                className="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline dark:text-slate-300 dark:hover:text-slate-100 whitespace-nowrap"
              >
                Nhập nhiều bộ
              </button>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <button
                type="button"
                onClick={onCreateDeck}
                className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
              >
                + Thêm bộ thẻ
              </button>
            </div>
          </div>

          {data.decks.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
              <Layers className="mx-auto h-9 w-9 text-slate-400" />
              <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                Chưa có bộ thẻ nào
              </h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Hãy tạo bộ thẻ mới hoặc khôi phục 2 bộ thẻ mẫu để bắt đầu ôn tập ngay.
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onCreateDeck}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  <FolderPlus className="h-4 w-4" />
                  Tạo bộ thẻ đầu tiên
                </button>
                <button
                  type="button"
                  onClick={onRestoreSamples}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  Khôi phục 2 bộ mẫu
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {data.decks.map((deck: Deck) => {
                const stats = getDeckStats(deck);
                return (
                  <div
                    key={deck.id}
                    className="flex flex-col gap-3 p-5 transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onOpenDeck(deck.id)}
                        className="text-left text-base font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                      >
                        {deck.title}
                      </button>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono-num">{stats.total} mục</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                          {stats.mastered} đã thuộc
                        </span>
                        {stats.forgotten > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num text-red-600 dark:text-red-400">
                              {stats.forgotten} chưa nhớ
                            </span>
                          </>
                        )}
                      </div>

                      <div className="mt-3 flex items-center gap-3">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-blue-600 transition-all duration-300 dark:bg-blue-500"
                            style={{ width: `${stats.percentage}%` }}
                          />
                        </div>
                        <span className="font-mono-num w-10 text-right text-xs font-medium text-slate-700 dark:text-slate-300">
                          {stats.percentage}%
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 sm:pl-4">
                      <button
                        type="button"
                        disabled={stats.total === 0}
                        onClick={() => onStartStudy(deck.id)}
                        className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                      >
                        Học thẻ
                      </button>
                      <button
                        type="button"
                        disabled={stats.total === 0}
                        onClick={() => onStartQuiz(deck.id)}
                        className="min-h-[38px] rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                      >
                        Kiểm tra
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right 5 Cols: Recent Quiz History */}
        <section className="lg:col-span-5">
          <div className="flex items-center justify-between gap-4 pb-4">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Lịch sử điểm gần nhất
            </h2>
            {recentHistory.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa lịch sử
              </button>
            )}
          </div>

          {recentHistory.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900">
              <ClipboardCheck className="mx-auto h-9 w-9 text-slate-400" />
              <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                Chưa có lịch sử kiểm tra
              </h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Hoàn thành một bài kiểm tra trắc nghiệm để lưu điểm và xem lại các câu làm sai.
              </p>
              {data.decks.some((d) => d.items.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    const firstWithItems = data.decks.find((d) => d.items.length > 0);
                    if (firstWithItems) onStartQuiz(firstWithItems.id);
                  }}
                  className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  Làm bài kiểm tra ngay
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {recentHistory.map((attempt) => {
                const isHigh = attempt.percentage >= 80;
                const isMid = attempt.percentage >= 50 && attempt.percentage < 80;
                return (
                  <div
                    key={attempt.id}
                    className="flex items-center justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {attempt.deckTitle}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{formatDateTimeVN(attempt.timestamp)}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono-num">{formatDuration(attempt.durationSec)}</span>
                        {attempt.isRetry && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span>Ôn câu sai</span>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`font-mono-num text-sm font-semibold ${
                          isHigh
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : isMid
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {attempt.percentage}%
                      </p>
                      <p className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                        {attempt.score}/{attempt.total} câu
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Restore samples & preset library utility link */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Dữ liệu được lưu tự động trên trình duyệt.</span>
            <button
              type="button"
              onClick={() => onOpenMultiDeckImport('presets')}
              className="font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Mở kho bộ thẻ mẫu
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
