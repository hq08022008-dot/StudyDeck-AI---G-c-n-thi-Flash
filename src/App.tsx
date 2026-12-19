import React, { useCallback, useEffect, useState } from 'react';
import { Flame, Moon, Plus, Sun } from 'lucide-react';
import { AIGeneratorModal, AIGeneratorMode } from './components/AIGeneratorModal';
import { BrandLogo } from './components/BrandLogo';
import { BulkImportModal } from './components/BulkImportModal';
import { ConfirmModal } from './components/ConfirmModal';
import { DashboardView } from './components/DashboardView';
import { DeckFormModal } from './components/DeckFormModal';
import { DecksView } from './components/DecksView';
import { FlipStudyView } from './components/FlipStudyView';
import { ItemFormModal } from './components/ItemFormModal';
import { MultiDeckImportModal } from './components/MultiDeckImportModal';
import { PlannerView } from './components/PlannerView';
import { QuizView } from './components/QuizView';
import { ToastContainer } from './components/Toast';
import { createSampleDecks } from './data/sampleDecks';
import {
  ActiveTab,
  AppData,
  Deck,
  ExamPlan,
  FlashcardItem,
  GeneratedQuizQuestion,
  MasteryLevel,
  QuizAttempt,
  StudyItem,
  ThemeMode,
  ToastMessage,
} from './types';
import {
  exportAppDataToJson,
  generateId,
  getActiveStreakCount,
  getInitialAppData,
  getInitialTheme,
  isValidAppData,
  recordStudyToday,
  saveAppData,
  saveTheme,
} from './utils/storage';

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'dashboard', label: 'Tổng quan' },
  { id: 'decks', label: 'Bộ thẻ' },
  { id: 'study', label: 'Học thẻ' },
  { id: 'quiz', label: 'Kiểm tra' },
  { id: 'planner', label: 'Lộ trình' },
];

export default function App() {
  const [data, setData] = useState<AppData>(() => getInitialAppData());
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [studyDeckId, setStudyDeckId] = useState<string | null>(null);
  const [quizDeckId, setQuizDeckId] = useState<string | null>(null);
  const [externalMockSession, setExternalMockSession] = useState<{
    key: string;
    title: string;
    questions: GeneratedQuizQuestion[];
  } | null>(null);

  // Modals state
  const [deckModal, setDeckModal] = useState<{
    open: boolean;
    mode: 'create' | 'rename';
    deck: Deck | null;
  }>({ open: false, mode: 'create', deck: null });

  const [itemModal, setItemModal] = useState<{
    open: boolean;
    deckId: string | null;
    item: StudyItem | null;
  }>({ open: false, deckId: null, item: null });

  const [bulkModalDeckId, setBulkModalDeckId] = useState<string | null>(null);

  const [multiDeckModal, setMultiDeckModal] = useState<{
    open: boolean;
    mode: 'structured' | 'titles' | 'presets';
  }>({ open: false, mode: 'structured' });

  const [aiModal, setAiModal] = useState<{
    open: boolean;
    targetDeck: Deck | null;
    mode: AIGeneratorMode;
  }>({ open: false, targetDeck: null, mode: 'document' });

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    destructive: boolean;
    onConfirm: () => void;
  }>({
    open: false,
    title: '',
    message: '',
    confirmLabel: 'Xác nhận',
    destructive: true,
    onConfirm: () => {},
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Persist app data on every change
  useEffect(() => {
    saveAppData(data);
  }, [data]);

  // Sync HTML .dark class and persist theme
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  // Keep selected deck references valid if decks change
  useEffect(() => {
    if (selectedDeckId && !data.decks.some((d) => d.id === selectedDeckId)) {
      setSelectedDeckId(null);
    }
    if (studyDeckId && !data.decks.some((d) => d.id === studyDeckId)) {
      setStudyDeckId(data.decks[0]?.id || null);
    }
    if (quizDeckId && !data.decks.some((d) => d.id === quizDeckId)) {
      setQuizDeckId(data.decks[0]?.id || null);
    }
  }, [data.decks, selectedDeckId, studyDeckId, quizDeckId]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  // Deck CRUD
  const handleSubmitDeckModal = (title: string, description: string) => {
    const now = Date.now();
    if (deckModal.mode === 'create') {
      const newDeck: Deck = {
        id: generateId('deck'),
        title,
        description: description || undefined,
        items: [],
        createdAt: now,
        updatedAt: now,
      };
      setData((prev) => ({
        ...prev,
        decks: [newDeck, ...prev.decks],
      }));
      setDeckModal({ open: false, mode: 'create', deck: null });
      setActiveTab('decks');
      setSelectedDeckId(newDeck.id);
      pushToast('success', `Đã tạo bộ thẻ "${title}".`);
    } else if (deckModal.deck) {
      const targetId = deckModal.deck.id;
      setData((prev) => ({
        ...prev,
        decks: prev.decks.map((d) =>
          d.id === targetId
            ? { ...d, title, description: description || undefined, updatedAt: now }
            : d
        ),
      }));
      setDeckModal({ open: false, mode: 'create', deck: null });
      pushToast('success', `Đã cập nhật tên bộ thẻ thành "${title}".`);
    }
  };

  const requestDeleteDeck = (deck: Deck) => {
    setConfirmState({
      open: true,
      title: 'Xóa bộ thẻ?',
      message: `Bạn có chắc muốn xóa bộ thẻ "${deck.title}" cùng toàn bộ ${deck.items.length} thẻ/câu hỏi bên trong? Hành động này không thể hoàn tác.`,
      confirmLabel: 'Xóa bộ thẻ',
      destructive: true,
      onConfirm: () => {
        setData((prev) => ({
          ...prev,
          decks: prev.decks.filter((d) => d.id !== deck.id),
        }));
        setConfirmState((prev) => ({ ...prev, open: false }));
        if (selectedDeckId === deck.id) setSelectedDeckId(null);
        pushToast('info', `Đã xóa bộ thẻ "${deck.title}".`);
      },
    });
  };

  // Item CRUD
  const handleSaveItem = (item: StudyItem, isEdit: boolean) => {
    if (!itemModal.deckId) return;
    const deckId = itemModal.deckId;
    const now = Date.now();

    setData((prev) => ({
      ...prev,
      decks: prev.decks.map((d) => {
        if (d.id !== deckId) return d;
        const nextItems = isEdit
          ? d.items.map((it) => (it.id === item.id ? item : it))
          : [...d.items, item];
        return { ...d, items: nextItems, updatedAt: now };
      }),
    }));

    setItemModal({ open: false, deckId: null, item: null });
    pushToast('success', isEdit ? 'Đã lưu chỉnh sửa.' : 'Đã thêm mục mới vào bộ thẻ.');
  };

  const requestDeleteItem = (deckId: string, item: StudyItem) => {
    const label = item.type === 'flashcard' ? item.front : item.question;
    setConfirmState({
      open: true,
      title: 'Xóa nội dung học?',
      message: `Bạn có chắc muốn xóa "${label.slice(0, 80)}${label.length > 80 ? '...' : ''}" khỏi bộ thẻ này?`,
      confirmLabel: 'Xóa mục này',
      destructive: true,
      onConfirm: () => {
        const now = Date.now();
        setData((prev) => ({
          ...prev,
          decks: prev.decks.map((d) =>
            d.id === deckId
              ? { ...d, items: d.items.filter((it) => it.id !== item.id), updatedAt: now }
              : d
          ),
        }));
        setConfirmState((prev) => ({ ...prev, open: false }));
        pushToast('info', 'Đã xóa khỏi bộ thẻ.');
      },
    });
  };

  // Bulk Import
  const handleBulkImport = (cards: FlashcardItem[]) => {
    if (!bulkModalDeckId) return;
    const targetId = bulkModalDeckId;
    const now = Date.now();
    setData((prev) => ({
      ...prev,
      decks: prev.decks.map((d) =>
        d.id === targetId
          ? { ...d, items: [...d.items, ...cards], updatedAt: now }
          : d
      ),
    }));
    setBulkModalDeckId(null);
    pushToast('success', `Đã nhập nhanh ${cards.length} thẻ Flashcard.`);
  };

  // Multi-deck import / batch create / preset library
  const handleImportMultiDecks = (decksToAdd: Deck[], mergeIntoExisting: boolean) => {
    const now = Date.now();
    let addedCount = 0;
    let mergedCount = 0;
    let addedCardsCount = 0;

    setData((prev) => {
      const nextDecks = [...prev.decks];

      for (const incoming of decksToAdd) {
        const key = incoming.title.trim().toLowerCase();
        const existingIdx = nextDecks.findIndex(
          (d) => d.title.trim().toLowerCase() === key
        );

        if (mergeIntoExisting && existingIdx !== -1) {
          const target = nextDecks[existingIdx];
          nextDecks[existingIdx] = {
            ...target,
            description: target.description || incoming.description,
            items: [...target.items, ...incoming.items],
            updatedAt: now,
          };
          mergedCount++;
          addedCardsCount += incoming.items.length;
        } else {
          nextDecks.unshift(incoming);
          addedCount++;
          addedCardsCount += incoming.items.length;
        }
      }

      return {
        ...prev,
        decks: nextDecks,
      };
    });

    setMultiDeckModal((prev) => ({ ...prev, open: false }));

    const parts: string[] = [];
    if (addedCount > 0) parts.push(`tạo ${addedCount} bộ mới`);
    if (mergedCount > 0) parts.push(`gộp vào ${mergedCount} bộ sẵn có`);
    if (addedCardsCount > 0) parts.push(`${addedCardsCount} thẻ`);
    pushToast('success', `Đã ${parts.join(', ')}.`);
    setActiveTab('decks');
    setSelectedDeckId(null);
  };

  // AI Deck / Card generation save handlers
  const handleSaveAIDeck = (
    title: string,
    description: string | undefined,
    items: StudyItem[]
  ) => {
    const now = Date.now();
    const newDeck: Deck = {
      id: generateId('deck'),
      title,
      description,
      items,
      createdAt: now,
      updatedAt: now,
    };
    setData((prev) => ({
      ...prev,
      decks: [newDeck, ...prev.decks],
    }));
    setAiModal((prev) => ({ ...prev, open: false, targetDeck: null }));
    setActiveTab('decks');
    setSelectedDeckId(newDeck.id);
    pushToast('success', `AI đã tạo bộ thẻ "${title}" gồm ${items.length} mục.`);
  };

  const handleAddAIItemsToDeck = (deckId: string, items: StudyItem[]) => {
    const now = Date.now();
    setData((prev) => ({
      ...prev,
      decks: prev.decks.map((d) =>
        d.id === deckId ? { ...d, items: [...d.items, ...items], updatedAt: now } : d
      ),
    }));
    setAiModal((prev) => ({ ...prev, open: false, targetDeck: null }));
    pushToast('success', `Đã thêm ${items.length} mục do AI tạo vào bộ thẻ.`);
  };

  // Study rating & streak update
  const handleRateItem = useCallback(
    (deckId: string, itemId: string, mastery: MasteryLevel) => {
      const now = Date.now();
      setData((prev) => ({
        ...prev,
        streak: recordStudyToday(prev.streak),
        decks: prev.decks.map((d) => {
          if (d.id !== deckId) return d;
          return {
            ...d,
            updatedAt: now,
            items: d.items.map((it) => {
              if (it.id !== itemId) return it;
              const prevForgotten = it.forgottenCount ?? 0;
              const nextForgotten =
                mastery === 'forgotten'
                  ? prevForgotten + 1
                  : mastery === 'mastered'
                  ? 0
                  : prevForgotten;
              return {
                ...it,
                mastery,
                forgottenCount: nextForgotten,
                fragile: mastery === 'mastered' ? false : it.fragile,
                fragileReason: mastery === 'mastered' ? undefined : it.fragileReason,
                updatedAt: now,
              };
            }),
          };
        }),
      }));
    },
    []
  );

  // Per-question quiz response telemetry for blind-spot & weighted mock analytics
  const handleRecordItemOutcome = useCallback(
    (deckId: string, itemId: string, isCorrect: boolean, responseMs: number) => {
      const now = Date.now();
      const isSlowCorrect = isCorrect && responseMs >= 8000;
      setData((prev) => ({
        ...prev,
        decks: prev.decks.map((d) => {
          if (d.id !== deckId) return d;
          return {
            ...d,
            items: d.items.map((it) => {
              if (it.id !== itemId) return it;
              const prevStats = it.stats || {
                quizAttempts: 0,
                quizWrong: 0,
                totalResponseMs: 0,
                slowCorrectCount: 0,
              };
              const nextAttempts = prevStats.quizAttempts + 1;
              const nextWrong = prevStats.quizWrong + (isCorrect ? 0 : 1);
              const nextSlowCorrect = prevStats.slowCorrectCount + (isSlowCorrect ? 1 : 0);
              return {
                ...it,
                stats: {
                  quizAttempts: nextAttempts,
                  quizWrong: nextWrong,
                  totalResponseMs: prevStats.totalResponseMs + responseMs,
                  lastResponseMs: responseMs,
                  slowCorrectCount: nextSlowCorrect,
                  lastTestedAt: now,
                },
              };
            }),
          };
        }),
      }));
    },
    []
  );

  // Apply AI blind-spot labels ("Mong manh") to a deck
  const handleApplyBlindSpots = useCallback(
    (deckId: string, fragileMap: Record<string, string>) => {
      const now = Date.now();
      const flaggedCount = Object.keys(fragileMap).length;
      setData((prev) => ({
        ...prev,
        decks: prev.decks.map((d) => {
          if (d.id !== deckId) return d;
          return {
            ...d,
            updatedAt: now,
            items: d.items.map((it) => {
              const reason = fragileMap[it.id];
              return {
                ...it,
                fragile: Boolean(reason),
                fragileReason: reason || undefined,
              };
            }),
          };
        }),
      }));
      pushToast(
        'info',
        flaggedCount > 0
          ? `Đã gắn nhãn "Mong manh" cho ${flaggedCount} thẻ và ưu tiên lên đầu phiên ôn.`
          : 'Không phát hiện thẻ điểm mù nào cần cảnh báo.'
      );
    },
    [pushToast]
  );

  const handleToggleItemFragile = useCallback(
    (deckId: string, itemId: string, nextFragile: boolean) => {
      setData((prev) => ({
        ...prev,
        decks: prev.decks.map((d) => {
          if (d.id !== deckId) return d;
          return {
            ...d,
            items: d.items.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    fragile: nextFragile,
                    fragileReason: nextFragile
                      ? it.fragileReason || 'Được đánh dấu ưu tiên ôn tập'
                      : undefined,
                  }
                : it
            ),
          };
        }),
      }));
    },
    []
  );

  const handleSaveExamPlan = useCallback(
    (plan: ExamPlan | null) => {
      setData((prev) => ({
        ...prev,
        examPlan: plan,
      }));
      if (plan) {
        pushToast('success', 'Đã lưu lộ trình ôn thi theo ngày thi.');
      }
    },
    [pushToast]
  );

  // Quiz attempt & streak update
  const handleRecordQuizAttempt = useCallback((attempt: QuizAttempt) => {
    setData((prev) => ({
      ...prev,
      streak: recordStudyToday(prev.streak),
      quizHistory: [attempt, ...prev.quizHistory].slice(0, 50),
    }));
  }, []);

  // Export & Import JSON
  const handleExportJson = () => {
    exportAppDataToJson(data);
    pushToast('success', 'Đã tải xuống tệp sao lưu JSON.');
  };

  const handleImportJsonFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (!isValidAppData(parsed)) {
          pushToast('error', 'Tệp JSON không đúng cấu trúc dữ liệu StudyDeck.');
          return;
        }
        setConfirmState({
          open: true,
          title: 'Khôi phục dữ liệu từ JSON?',
          message: `Tệp chứa ${parsed.decks.length} bộ thẻ và ${parsed.quizHistory.length} lịch sử làm bài. Dữ liệu hiện tại trên trình duyệt sẽ được thay thế bằng bản sao lưu này.`,
          confirmLabel: 'Nhập dữ liệu',
          destructive: false,
          onConfirm: () => {
            setData(parsed);
            setSelectedDeckId(null);
            setConfirmState((prev) => ({ ...prev, open: false }));
            pushToast('success', `Đã nhập thành công ${parsed.decks.length} bộ thẻ.`);
          },
        });
      } catch {
        pushToast('error', 'Không thể đọc tệp JSON. Vui lòng kiểm tra lại định dạng tệp.');
      }
    };
    reader.readAsText(file);
  };

  const handleRestoreSamples = () => {
    const samples = createSampleDecks();
    setData((prev) => {
      const existingIds = new Set(prev.decks.map((d) => d.id));
      const toAdd = samples.filter((s) => !existingIds.has(s.id));
      if (toAdd.length === 0) {
        return {
          ...prev,
          decks: [
            ...prev.decks,
            ...samples.map((s) => ({ ...s, id: generateId('sample') })),
          ],
        };
      }
      return {
        ...prev,
        decks: [...prev.decks, ...toAdd],
      };
    });
    pushToast('success', 'Đã thêm bộ thẻ mẫu vào thư viện của bạn.');
  };

  const requestClearHistory = () => {
    setConfirmState({
      open: true,
      title: 'Xóa toàn bộ lịch sử kiểm tra?',
      message: 'Toàn bộ điểm số các lần kiểm tra trước đây sẽ bị xóa khỏi trình duyệt.',
      confirmLabel: 'Xóa lịch sử',
      destructive: true,
      onConfirm: () => {
        setData((prev) => ({ ...prev, quizHistory: [] }));
        setConfirmState((prev) => ({ ...prev, open: false }));
        pushToast('info', 'Đã xóa lịch sử kiểm tra.');
      },
    });
  };

  const activeStreak = getActiveStreakCount(data.streak);
  const bulkTargetDeck = data.decks.find((d) => d.id === bulkModalDeckId) || null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar: Strict 3-Zone Contract */}
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Brand Logo + Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('dashboard');
            }}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 group"
          >
            <BrandLogo
              variant="icon"
              className="h-9 w-9 rounded-xl shadow-xs transition-transform group-hover:scale-105"
            />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              StudyDeck <span className="text-teal-600 dark:text-teal-400">AI</span>
            </span>
          </a>

          {/* Zone 2: Single-line Navigation Links */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Điều hướng chính">
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-blue-600 text-slate-900 dark:border-blue-400 dark:text-slate-100'
                      : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setDeckModal({ open: true, mode: 'create', deck: null })}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0 sm:px-4 sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              Tạo bộ thẻ
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Utility Strip (Light/Dark toggle, Streak text, Mobile Nav) */}
      <div className="border-b border-slate-200/80 bg-white/70 dark:border-slate-800/80 dark:bg-slate-900/50">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          {/* Mobile Navigation Segmented Links */}
          <nav className="flex items-center gap-1 md:hidden" aria-label="Điều hướng di động">
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Desktop context text */}
          <p className="hidden text-xs text-slate-500 dark:text-slate-400 md:block">
            Góc ôn thi &amp; Flashcard thông minh
            <span aria-hidden="true"> · </span>
            Lưu tự động trên thiết bị
          </p>

          {/* Right Utilities: Streak + Light/Dark Switch */}
          <div className="ml-auto flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap">
              <Flame className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>Chuỗi học:</span>
              <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                {activeStreak} ngày
              </span>
            </span>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
              aria-label={theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng'}
            >
              {theme === 'light' ? (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  <span>Giao diện tối</span>
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  <span>Giao diện sáng</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Main Viewport */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {activeTab === 'dashboard' && (
          <DashboardView
            data={data}
            onCreateDeck={() => setDeckModal({ open: true, mode: 'create', deck: null })}
            onOpenMultiDeckImport={(mode = 'structured') =>
              setMultiDeckModal({ open: true, mode })
            }
            onOpenAIGenerator={(mode = 'document') =>
              setAiModal({ open: true, targetDeck: null, mode })
            }
            onOpenPlanner={() => setActiveTab('planner')}
            onOpenDeck={(deckId) => {
              setSelectedDeckId(deckId);
              setActiveTab('decks');
            }}
            onStartStudy={(deckId) => {
              setStudyDeckId(deckId);
              setActiveTab('study');
            }}
            onStartQuiz={(deckId) => {
              setQuizDeckId(deckId);
              setActiveTab('quiz');
            }}
            onExportJson={handleExportJson}
            onImportJsonFile={handleImportJsonFile}
            onRestoreSamples={handleRestoreSamples}
            onClearHistory={requestClearHistory}
          />
        )}

        {activeTab === 'decks' && (
          <DecksView
            decks={data.decks}
            selectedDeckId={selectedDeckId}
            onSelectDeck={setSelectedDeckId}
            onCreateDeck={() => setDeckModal({ open: true, mode: 'create', deck: null })}
            onOpenMultiDeckImport={(mode = 'structured') =>
              setMultiDeckModal({ open: true, mode })
            }
            onOpenAIGenerator={(targetDeck, mode = 'document') =>
              setAiModal({ open: true, targetDeck, mode })
            }
            onRenameDeck={(deck) => setDeckModal({ open: true, mode: 'rename', deck })}
            onDeleteDeck={requestDeleteDeck}
            onAddItem={(deckId) => setItemModal({ open: true, deckId, item: null })}
            onEditItem={(deckId, item) => setItemModal({ open: true, deckId, item })}
            onDeleteItem={requestDeleteItem}
            onOpenBulkImport={(deckId) => setBulkModalDeckId(deckId)}
            onStartStudy={(deckId) => {
              setStudyDeckId(deckId);
              setActiveTab('study');
            }}
            onStartQuiz={(deckId) => {
              setQuizDeckId(deckId);
              setActiveTab('quiz');
            }}
            onRestoreSamples={handleRestoreSamples}
          />
        )}

        {activeTab === 'study' && (
          <FlipStudyView
            decks={data.decks}
            activeDeckId={studyDeckId}
            onSelectDeck={(deckId) => setStudyDeckId(deckId)}
            onRateItem={handleRateItem}
            onGoToDeckDetail={(deckId) => {
              setSelectedDeckId(deckId);
              setActiveTab('decks');
            }}
          />
        )}

        {activeTab === 'quiz' && (
          <QuizView
            decks={data.decks}
            activeDeckId={quizDeckId}
            onSelectDeck={(deckId) => setQuizDeckId(deckId)}
            onRecordAttempt={handleRecordQuizAttempt}
            onRecordItemOutcome={handleRecordItemOutcome}
            externalMockSession={externalMockSession}
            onClearExternalMock={() => setExternalMockSession(null)}
            onGoToDeckDetail={(deckId) => {
              setSelectedDeckId(deckId);
              setActiveTab('decks');
            }}
            onBackToDashboard={() => {
              setExternalMockSession(null);
              setActiveTab('dashboard');
            }}
          />
        )}

        {activeTab === 'planner' && (
          <PlannerView
            decks={data.decks}
            examPlan={data.examPlan || null}
            onApplyBlindSpots={handleApplyBlindSpots}
            onToggleItemFragile={handleToggleItemFragile}
            onSaveExamPlan={handleSaveExamPlan}
            onStartStudy={(deckId) => {
              setStudyDeckId(deckId);
              setActiveTab('study');
            }}
            onLaunchMockExam={(title, questions) => {
              setExternalMockSession({
                key: generateId('mock'),
                title,
                questions,
              });
              setActiveTab('quiz');
            }}
          />
        )}
      </main>

      {/* Subtle Brand Footer */}
      <footer className="mt-10 border-t border-slate-200/80 bg-white/60 dark:border-slate-800/80 dark:bg-slate-900/40">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-6 sm:flex-row sm:px-6">
          <div className="flex items-center gap-3">
            <BrandLogo variant="full" className="h-11 w-11 shrink-0 rounded-xl shadow-xs" />
            <div>
              <p className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                StudyDeck <span className="text-teal-600 dark:text-teal-400">AI</span>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Góc ôn thi &amp; Flashcard thông minh
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lưu tiến độ tự động trên trình duyệt
            <span aria-hidden="true"> · </span>
            Hỗ trợ xuất/nhập JSON sao lưu
          </p>
        </div>
      </footer>

      {/* Modals */}
      <DeckFormModal
        open={deckModal.open}
        mode={deckModal.mode}
        initialTitle={deckModal.deck?.title || ''}
        initialDescription={deckModal.deck?.description || ''}
        existingTitles={data.decks.map((d) => d.title)}
        onSubmit={handleSubmitDeckModal}
        onClose={() => setDeckModal({ open: false, mode: 'create', deck: null })}
      />

      <ItemFormModal
        open={itemModal.open}
        initialItem={itemModal.item}
        onSave={handleSaveItem}
        onClose={() => setItemModal({ open: false, deckId: null, item: null })}
      />

      <BulkImportModal
        open={Boolean(bulkModalDeckId && bulkTargetDeck)}
        deckTitle={bulkTargetDeck?.title || ''}
        onImport={handleBulkImport}
        onClose={() => setBulkModalDeckId(null)}
      />

      <MultiDeckImportModal
        open={multiDeckModal.open}
        existingDecks={data.decks}
        initialMode={multiDeckModal.mode}
        onImportDecks={handleImportMultiDecks}
        onClose={() => setMultiDeckModal((prev) => ({ ...prev, open: false }))}
      />

      <AIGeneratorModal
        open={aiModal.open}
        targetDeck={aiModal.targetDeck}
        initialMode={aiModal.mode}
        onSaveAsNewDeck={handleSaveAIDeck}
        onAddToExistingDeck={handleAddAIItemsToDeck}
        onClose={() => setAiModal((prev) => ({ ...prev, open: false, targetDeck: null }))}
      />

      <ConfirmModal
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        destructive={confirmState.destructive}
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState((prev) => ({ ...prev, open: false }))}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
