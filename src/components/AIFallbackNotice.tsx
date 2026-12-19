import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { AIErrorMeta } from '../utils/aiClient';

interface AIFallbackNoticeProps {
  meta: AIErrorMeta;
  isFallbackActive?: boolean;
  onRetry?: () => void;
  retryDisabled?: boolean;
  className?: string;
}

export const AIFallbackNotice: React.FC<AIFallbackNoticeProps> = ({
  meta,
  isFallbackActive = true,
  onRetry,
  retryDisabled = false,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50/75 px-3.5 py-2.5 text-xs leading-relaxed text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-200 sm:flex-row sm:items-start sm:justify-between ${className}`}
      role="status"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="space-y-0.5">
          <p className="font-semibold">
            {isFallbackActive ? 'Đã bật chế độ dự phòng cục bộ' : meta.label}
            <span aria-hidden="true"> · </span>
            <span className="font-mono-num font-medium">{meta.code}</span>
            {meta.attempts > 1 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="font-mono-num">đã thử {meta.attempts} lần</span>
              </>
            )}
          </p>
          <p className="opacity-90">
            {meta.message} {meta.hint}
          </p>
        </div>
      </div>

      {onRetry && (
        <button
          type="button"
          disabled={retryDisabled}
          onClick={onRetry}
          className="inline-flex min-h-[30px] shrink-0 items-center justify-center gap-1 rounded-lg border border-amber-400/70 bg-white/80 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200 dark:hover:bg-amber-950 whitespace-nowrap"
        >
          <RefreshCw className="h-3 w-3" />
          Thử lại AI
        </button>
      )}
    </div>
  );
};
