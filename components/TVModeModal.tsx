import React from 'react';
import {
  X, Tv, Maximize, ChevronDown, Eraser, EyeOff, Type, ZoomIn, Palette, RotateCcw, Play, LogOut
} from 'lucide-react';
import { TVModeConfig, ThemeMode, ReadingTheme } from '../types';

export const DEFAULT_TV_MODE_CONFIG: TVModeConfig = {
  useFullScreen: true,
  collapseBar: true,
  removeBackground: true,
  hideChrome: true,
  epubFontScale: 2.1,
  pdfZoomScale: 0, // 0 = Auto fit TV width
  preferredTheme: 'keep',
};

interface TVModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  isActive: boolean;
  config: TVModeConfig;
  onChangeConfig: (updates: Partial<TVModeConfig>) => void;
  onResetConfig: () => void;
  onActivateTVMode: () => void;
  onExitTVMode: () => void;
  theme?: ThemeMode;
}

export const TVModeModal: React.FC<TVModeModalProps> = ({
  isOpen,
  onClose,
  isActive,
  config,
  onChangeConfig,
  onResetConfig,
  onActivateTVMode,
  onExitTVMode,
  theme = 'clean',
}) => {
  if (!isOpen) return null;

  const isDark = theme === 'dark';
  const isSepia = theme === 'sepia';

  const cardBg = isDark
    ? 'bg-[#20232a] border-slate-800'
    : isSepia
    ? 'bg-[#ebd8b7] border-[#dcc59f]'
    : 'bg-slate-50/80 border-slate-200/80';

  const mutedText = isDark ? 'text-slate-400' : isSepia ? 'text-[#735c44]' : 'text-slate-500';
  const titleText = isDark ? 'text-slate-100' : isSepia ? 'text-[#382613]' : 'text-slate-900';

  const toggleItems: Array<{
    key: 'useFullScreen' | 'collapseBar' | 'removeBackground' | 'hideChrome';
    label: string;
    desc: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'useFullScreen',
      label: 'Tela cheia (sem barra do navegador)',
      desc: 'Expande o leitor para ocupar 100% da tela ou TV.',
      icon: <Maximize size={15} />,
    },
    {
      key: 'collapseBar',
      label: 'Retrair barra de controle automaticamente',
      desc: 'Recolhe os botões inferiores deixando a tela limpa (puxe para revelar).',
      icon: <ChevronDown size={15} />,
    },
    {
      key: 'removeBackground',
      label: 'Remover cor de fundo da página (EPUB)',
      desc: 'Retira o cartão e cores de fundo embutidas, destacando apenas o texto.',
      icon: <Eraser size={15} />,
    },
    {
      key: 'hideChrome',
      label: 'Ocultar cabeçalho e botões extras na tela',
      desc: 'Esconde título, índice e botões de rodapé para projeção sem interferências.',
      icon: <EyeOff size={15} />,
    },
  ];

  const themeOptions: Array<{ id: 'keep' | ReadingTheme; label: string }> = [
    { id: 'keep', label: 'Manter atual' },
    { id: 'dark', label: 'Escuro (TV)' },
    { id: 'sepia', label: 'Sépia' },
    { id: 'clean', label: 'Claro' },
  ];

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tv-mode-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`rounded-3xl shadow-2xl border w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh] transition-colors ${
          isDark
            ? 'bg-[#181a20] border-slate-800 text-slate-100'
            : isSepia
            ? 'bg-[#f4ecd8] border-[#dfcca8] text-[#3d2c1b]'
            : 'bg-white border-slate-100 text-slate-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-6 py-4 border-b flex items-center justify-between shrink-0 ${
            isDark
              ? 'border-slate-800 bg-[#121418]'
              : isSepia
              ? 'border-[#e2cfab] bg-[#ede0c8]'
              : 'border-slate-100 bg-slate-50/80'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shadow-md ${
                isActive
                  ? 'bg-emerald-600 text-white'
                  : isDark
                  ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                  : isSepia
                  ? 'bg-[#d8c09a] text-[#422c16] border border-[#c5a97d]'
                  : 'bg-blue-600 text-white'
              }`}
            >
              <Tv size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="tv-mode-modal-title" className={`text-base sm:text-lg font-bold leading-tight ${titleText}`}>
                  Modo TV / Projeção
                </h2>
                {isActive && (
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-500 border border-emerald-500/30">
                    Ativo
                  </span>
                )}
              </div>
              <p className={`text-xs ${mutedText}`}>
                Configure o mix ideal de projeção limpa para TV ou leitura imersiva (Alt+T)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-full transition ${
              isDark
                ? 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                : isSepia
                ? 'text-[#735c44] hover:text-[#382613] hover:bg-[#e4d4b8]'
                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60'
            }`}
            aria-label="Fechar configurações do Modo TV"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Mix Checkboxes */}
          <div className={`rounded-2xl p-4 border space-y-3 ${cardBg}`}>
            <h3 className={`text-xs font-bold uppercase tracking-wider ${mutedText}`}>
              Ajustes aplicados ao ativar
            </h3>
            {toggleItems.map((item) => {
              const checked = config[item.key];
              return (
                <label
                  key={item.key}
                  className="flex items-start justify-between gap-3 cursor-pointer select-none"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${
                        checked
                          ? isDark
                            ? 'bg-blue-500/20 text-blue-400'
                            : isSepia
                            ? 'bg-[#8c6536]/20 text-[#6e481f]'
                            : 'bg-blue-100 text-blue-700'
                          : isDark
                          ? 'bg-slate-800 text-slate-500'
                          : 'bg-black/5 text-slate-400'
                      }`}
                    >
                      {item.icon}
                    </span>
                    <div>
                      <span className={`block text-xs sm:text-sm font-semibold ${titleText}`}>
                        {item.label}
                      </span>
                      <span className={`block text-[11px] leading-snug ${mutedText}`}>
                        {item.desc}
                      </span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onChangeConfig({ [item.key]: e.target.checked })}
                    className="mt-1.5 w-4 h-4 rounded accent-blue-600 cursor-pointer shrink-0"
                  />
                </label>
              );
            })}
          </div>

          {/* EPUB Font Size for TV */}
          <div className={`rounded-2xl p-4 border space-y-2.5 ${cardBg}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Type size={15} className="text-blue-500" />
                <span className={`text-xs sm:text-sm font-bold ${titleText}`}>
                  Tamanho da Fonte na TV (EPUB)
                </span>
              </div>
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-blue-600/15 text-blue-500">
                {Math.round(config.epubFontScale * 105)}%
              </span>
            </div>
            <input
              type="range"
              min="1.3"
              max="3.2"
              step="0.1"
              value={config.epubFontScale}
              onChange={(e) => onChangeConfig({ epubFontScale: parseFloat(e.target.value) })}
              className="w-full h-2 rounded-lg appearance-none cursor-pointer bg-slate-300 dark:bg-slate-700 accent-blue-600"
              aria-label="Tamanho da fonte no Modo TV"
            />
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { label: '160%', val: 1.52 },
                { label: '210%', val: 2.0 },
                { label: '250%', val: 2.38 },
                { label: '300%', val: 2.86 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onChangeConfig({ epubFontScale: preset.val })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                    Math.abs(config.epubFontScale - preset.val) < 0.08
                      ? 'bg-blue-600 text-white border-blue-600'
                      : isDark
                      ? 'bg-[#181a20] border-slate-700 text-slate-300 hover:bg-slate-800'
                      : isSepia
                      ? 'bg-[#fbf5e8] border-[#d8c5a4] text-[#3d2c1b]'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* PDF Zoom for TV */}
          <div className={`rounded-2xl p-4 border space-y-2.5 ${cardBg}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ZoomIn size={15} className="text-indigo-500" />
                <span className={`text-xs sm:text-sm font-bold ${titleText}`}>
                  Zoom na TV (PDF)
                </span>
              </div>
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">
                {config.pdfZoomScale === 0 ? 'Auto (Largura TV)' : `${Math.round(config.pdfZoomScale * 100)}%`}
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onChangeConfig({ pdfZoomScale: 0 })}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                  config.pdfZoomScale === 0
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : isDark
                    ? 'bg-[#181a20] border-slate-700 text-slate-300 hover:bg-slate-800'
                    : isSepia
                    ? 'bg-[#fbf5e8] border-[#d8c5a4] text-[#3d2c1b]'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                Auto (Preencher TV)
              </button>
              {[1.5, 2.0, 2.5, 3.0].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => onChangeConfig({ pdfZoomScale: z })}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                    Math.abs(config.pdfZoomScale - z) < 0.05
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : isDark
                      ? 'bg-[#181a20] border-slate-700 text-slate-300 hover:bg-slate-800'
                      : isSepia
                      ? 'bg-[#fbf5e8] border-[#d8c5a4] text-[#3d2c1b]'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {Math.round(z * 100)}%
                </button>
              ))}
            </div>
          </div>

          {/* Theme Preference */}
          <div className={`rounded-2xl p-4 border space-y-2.5 ${cardBg}`}>
            <div className="flex items-center gap-2">
              <Palette size={15} className="text-amber-500" />
              <span className={`text-xs sm:text-sm font-bold ${titleText}`}>
                Tema durante a Projeção
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {themeOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeConfig({ preferredTheme: opt.id })}
                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition ${
                    config.preferredTheme === opt.id
                      ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                      : isDark
                      ? 'bg-[#181a20] border-slate-700 text-slate-300 hover:bg-slate-800'
                      : isSepia
                      ? 'bg-[#fbf5e8] border-[#d8c5a4] text-[#3d2c1b]'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className={`px-5 py-4 border-t flex items-center justify-between gap-2 shrink-0 ${
            isDark
              ? 'border-slate-800 bg-[#121418]'
              : isSepia
              ? 'border-[#e2cfab] bg-[#ede0c8]'
              : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          <button
            type="button"
            onClick={onResetConfig}
            className={`text-xs font-medium flex items-center gap-1.5 py-1.5 px-2.5 rounded-lg transition ${mutedText} hover:opacity-100`}
          >
            <RotateCcw size={14} />
            <span>Padrão</span>
          </button>

          <div className="flex items-center gap-2">
            {isActive && (
              <button
                type="button"
                onClick={() => {
                  onExitTVMode();
                  onClose();
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 transition shadow-sm"
              >
                <LogOut size={14} />
                <span>Sair do Modo TV</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onActivateTVMode();
                onClose();
              }}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5 transition shadow-sm"
            >
              <Play size={14} className="fill-current" />
              <span>{isActive ? 'Aplicar Ajustes' : 'Ativar Modo TV'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
