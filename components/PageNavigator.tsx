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

  return (
    <div className="flex items-center gap-1">
      {/* Previous Page Button */}
      <button
        type="button"
        onClick={onPrevPage}
        disabled={currentPage <= 1}
        className={`p-1.5 rounded-lg border transition active:scale-95 disabled:opacity-30 disabled:pointer-events-none ${
          theme === 'dark'
            ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
            : theme === 'sepia'
            ? 'bg-[#f4e6cf] hover:bg-[#ebd8bd] text-[#4a3825] border-[#d8c5a6]'
            : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
        }`}
        title="Página Anterior (Page Up ou [)"
        aria-label="Página anterior"
      >
        <ChevronLeft size={16} />
      </button>

      {/* Interactive Page Display / Direct Jump Input */}
      <div
        onClick={() => {
          if (onPageChange && !isEditing) setIsEditing(true);
        }}
        className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 shadow-2xs transition ${
          onPageChange ? 'cursor-pointer' : ''
        } ${
          theme === 'dark'
            ? 'bg-slate-800 text-slate-200 border-slate-700 hover:border-blue-500/60'
            : theme === 'sepia'
            ? 'bg-[#f4e6cf] text-[#4a3825] border-[#d8c5a6] hover:border-[#8c6536]'
            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-400'
        }`}
        title="Clique para digitar o número da página"
      >
        <span>Pág.</span>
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
            className={`w-11 text-center font-mono font-bold rounded px-0.5 outline-none ring-1 ${
              theme === 'dark'
                ? 'bg-slate-900 text-blue-400 ring-blue-500'
                : theme === 'sepia'
                ? 'bg-[#fbf5e8] text-[#4a3825] ring-[#8c6536]'
                : 'bg-white text-blue-600 ring-blue-500'
            }`}
            aria-label="Ir para página número"
          />
        ) : (
          <span className="font-mono font-bold text-blue-600 dark:text-blue-400 min-w-[1.25rem] text-center">
            {currentPage}
          </span>
        )}
        <span className="opacity-40">/</span>
        <span className="font-mono opacity-80">{totalPages || 1}</span>
      </div>

      {/* Next Page Button */}
      <button
        type="button"
        onClick={onNextPage}
        disabled={currentPage >= totalPages && totalPages > 0}
        className={`p-1.5 rounded-lg border transition active:scale-95 disabled:opacity-30 disabled:pointer-events-none ${
          theme === 'dark'
            ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
            : theme === 'sepia'
            ? 'bg-[#f4e6cf] hover:bg-[#ebd8bd] text-[#4a3825] border-[#d8c5a6]'
            : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
        }`}
        title="Próxima Página (Page Down ou ])"
        aria-label="Próxima página"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
};
