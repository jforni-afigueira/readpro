import React, { useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ThemeMode } from '../types';

interface PageNavigatorProps {
  currentPage: number;
  totalPages: number;
  theme: ThemeMode;
  onPrevPage: () => void;
  onNextPage: () => void;
  onPageChange?: (page: number) => void;
}

export const PageNavigator: React.FC<PageNavigatorProps> = ({
  currentPage,
  totalPages,
  theme,
  onPrevPage,
  onNextPage,
  onPageChange,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [inputVal, setInputVal] = useState(currentPage.toString());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEditing) {
      setInputVal(currentPage.toString());
    }
  }, [currentPage, isEditing]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const commitJump = () => {
    setIsEditing(false);
    const parsed = parseInt(inputVal, 10);
    if (!isNaN(parsed) && onPageChange) {
      const clamped = totalPages > 0 ? Math.max(1, Math.min(parsed, totalPages)) : Math.max(1, parsed);
      onPageChange(clamped);
      setInputVal(clamped.toString());
    } else {
      setInputVal(currentPage.toString());
    }
  };

  const navBtn =
    theme === 'dark'
      ? 'text-stone-300 hover:text-white hover:bg-white/10'
      : theme === 'sepia'
      ? 'text-[#4c3823] hover:text-[#24160a] hover:bg-[#9a5b25]/15'
      : 'text-stone-600 hover:text-stone-950 hover:bg-stone-900/8';

  return (
    <div
      className={`flex items-center rounded-full px-1 py-0.5 border ${
        theme === 'dark'
          ? 'bg-white/[0.04] border-white/10 text-stone-200'
          : theme === 'sepia'
          ? 'bg-[#e6d7bd]/70 border-[#d5c19e] text-[#2e2115]'
          : 'bg-stone-900/[0.04] border-stone-200 text-stone-800'
      }`}
    >
      <button
        type="button"
        onClick={onPrevPage}
        disabled={currentPage <= 1}
        className={`p-1.5 rounded-full transition active:scale-95 disabled:opacity-25 disabled:pointer-events-none ${navBtn}`}
        title="Página Anterior (Page Up ou [)"
        aria-label="Página anterior"
      >
        <ChevronLeft size={15} />
      </button>

      <div
        onClick={() => {
          if (onPageChange && !isEditing) setIsEditing(true);
        }}
        className={`px-1.5 py-0.5 text-xs font-medium flex items-center gap-1 select-none ${
          onPageChange ? 'cursor-pointer' : ''
        }`}
        title="Clique para digitar o número da página"
      >
        {isEditing ? (
          <input
            ref={inputRef}
            type="number"
            min={1}
            max={totalPages || undefined}
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            onBlur={commitJump}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitJump();
              } else if (e.key === 'Escape') {
                setIsEditing(false);
                setInputVal(currentPage.toString());
              }
            }}
            className={`w-11 text-center font-mono font-bold rounded-md px-0.5 outline-none ring-1 ${
              theme === 'dark'
                ? 'bg-[#090a0e] text-amber-400 ring-amber-400'
                : theme === 'sepia'
                ? 'bg-[#faf2e1] text-[#8a4d19] ring-[#9a5b25]'
                : 'bg-white text-stone-900 ring-stone-900'
            }`}
            aria-label="Ir para página número"
          />
        ) : (
          <span
            className={`font-mono font-bold min-w-[1.2rem] text-center ${
              theme === 'dark' ? 'text-amber-400' : theme === 'sepia' ? 'text-[#8a4d19]' : 'text-stone-900'
            }`}
          >
            {currentPage}
          </span>
        )}
        <span className="opacity-35">/</span>
        <span className="font-mono opacity-70">{totalPages || 1}</span>
      </div>

      <button
        type="button"
        onClick={onNextPage}
        disabled={currentPage >= totalPages && totalPages > 0}
        className={`p-1.5 rounded-full transition active:scale-95 disabled:opacity-25 disabled:pointer-events-none ${navBtn}`}
        title="Próxima Página (Page Down ou ])"
        aria-label="Próxima página"
      >
        <ChevronRight size={15} />
      </button>
    </div>
  );
};
