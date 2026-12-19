import React from 'react';

const LOGO_SRC = '/assets/aistudio/957140724_2435993773873054_4150578849211953606_n_f6b89f7e.jpg';

interface BrandLogoProps {
  /** 'icon' zooms cleanly onto the glowing layered flashcard mark; 'full' shows icon + StudyDeck AI wordmark */
  variant?: 'icon' | 'full';
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  variant = 'icon',
  className = '',
}) => {
  if (variant === 'full') {
    return (
      <div
        className={`relative overflow-hidden bg-[#0e192a] ring-1 ring-slate-900/10 dark:ring-white/10 ${className}`}
      >
        <img
          src={LOGO_SRC}
          alt="StudyDeck AI — Smart Flashcards"
          className="h-full w-full select-none object-cover object-center scale-[1.35]"
          draggable={false}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-[#0e192a] ring-1 ring-slate-900/10 dark:ring-white/10 ${className}`}
    >
      <img
        src={LOGO_SRC}
        alt="StudyDeck AI"
        className="h-full w-full select-none object-cover object-center translate-y-[17%] scale-[2.0]"
        draggable={false}
      />
    </div>
  );
};
