import React, { useEffect, useRef, useState, useCallback } from 'react';
import { TextMapItem, SmartTTSHook, ReadingTheme } from '../types';

interface PDFViewerProps {
  file: File;
  tts: SmartTTSHook;
  onPageChange: (pageNum: number, total: number) => void;
  onPageMetrics?: (baseWidth: number) => void;
  currentPage: number;
  scale: number;
  theme?: ReadingTheme;
}

interface LineRegion {
  start: number;
  end: number;
  rect: { top: number; left: number; width: number; height: number };
}

export const PDFViewer: React.FC<PDFViewerProps> = ({ 
  file, 
  tts, 
  onPageChange, 
  onPageMetrics,
  currentPage, 
  scale,
  theme = 'clean' 
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<any>(null);
  const [numPages, setNumPages] = useState(0);
  
  // Maps
  const [textMap, setTextMap] = useState<TextMapItem[]>([]);
  const [lineRegions, setLineRegions] = useState<LineRegion[]>([]);
  const [pageText, setPageText] = useState<string>("");
  
  const renderIdRef = useRef(0);
  const renderTaskRef = useRef<any>(null);
  
  // Touch gesture zoom and pan states for mobile
  const [localScale, setLocalScale] = useState(1);
  const [localTranslate, setLocalTranslate] = useState({ x: 0, y: 0 });
  const [isGestureActive, setIsGestureActive] = useState(false);

  const touchStateRef = useRef({
    scale: 1,
    translate: { x: 0, y: 0 },
    startX: 0,
    startY: 0,
    lastY: 0,
    startDist: 0,
    startScale: 1,
    startTranslate: { x: 0, y: 0 },
    isPinching: false,
    isPanning: false
  });
  
  // Logic Control Refs
  const autoPlayPageRef = useRef<number | null>(null);
  const onPageChangeRef = useRef(onPageChange);
  const onPageMetricsRef = useRef(onPageMetrics);
  const currentPageRef = useRef(currentPage);
  const numPagesRef = useRef(numPages);
  const pdfDocRef = useRef(pdfDoc);
  const ttsPlayRef = useRef(tts.play);
  const ttsSetPageContextRef = useRef(tts.setPageContext);
  
  useEffect(() => {
    pdfDocRef.current = pdfDoc;
  }, [pdfDoc]);
  
  const lastScrolledElementRef = useRef<HTMLElement | null>(null);
  const lastPageRef = useRef<number | null>(null);
  
  useEffect(() => {
    lastPageRef.current = null;
    autoPlayPageRef.current = null;
  }, [file]);
  
  useEffect(() => {
    onPageChangeRef.current = onPageChange;
    onPageMetricsRef.current = onPageMetrics;
    currentPageRef.current = currentPage;
    numPagesRef.current = numPages;
    ttsPlayRef.current = tts.play;
    ttsSetPageContextRef.current = tts.setPageContext;
  }, [onPageChange, onPageMetrics, currentPage, numPages, tts.play, tts.setPageContext]);

  // 1. Load Document
  useEffect(() => {
    let isCancelled = false;
    const loadPdf = async () => {
      try {
        autoPlayPageRef.current = null;
        
        const arrayBuffer = await file.arrayBuffer();
        if (isCancelled) return;
        if (!window.pdfjsLib) {
          throw new Error("Biblioteca PDF.js não encontrada.");
        }
        if (window.pdfjsLib.GlobalWorkerOptions && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
        const loadingTask = window.pdfjsLib.getDocument({ data: arrayBuffer });
        const doc = await loadingTask.promise;
        if (isCancelled) return;

        setPdfDoc(doc);
        setNumPages(doc.numPages);
        const initialPage = currentPageRef.current && currentPageRef.current <= doc.numPages ? currentPageRef.current : 1;
        onPageChangeRef.current(initialPage, doc.numPages);

        // Measure natural page width (scale = 1) so Fit-to-Screen and mobile auto-fit are exact
        try {
          const firstPage = await doc.getPage(initialPage);
          if (!isCancelled) {
            const baseViewport = firstPage.getViewport({ scale: 1 });
            if (baseViewport.width > 0) {
              onPageMetricsRef.current?.(baseViewport.width);
            }
          }
        } catch {}
      } catch (error) {
        console.error("Error loading PDF:", error);
      }
    };
    loadPdf();
    return () => { isCancelled = true; };
  }, [file]);

  const handlePageComplete = useCallback(() => {
    const curr = currentPageRef.current;
    const total = numPagesRef.current;

    if (curr < total) {
      const nextPage = curr + 1;
      autoPlayPageRef.current = nextPage;
      onPageChangeRef.current(nextPage, total);
    } else {
      autoPlayPageRef.current = null;
    }
  }, []);

  // 2. Render Page
  useEffect(() => {
    if (!pdfDoc || !containerRef.current) return;
    
    const currentRenderId = ++renderIdRef.current;
    let isCancelled = false;

    const renderPage = async () => {
      // Cancel any in-flight PDF.js canvas render cleanly before starting the new page/zoom
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }

      try {
        const page = await pdfDoc.getPage(currentPage);
        if (isCancelled || currentRenderId !== renderIdRef.current) return;

        const viewport = page.getViewport({ scale: scale });
        
        if (containerRef.current) containerRef.current.innerHTML = '';
        
        const pageWrapper = document.createElement('div');
        pageWrapper.className = `relative shadow-lg mx-auto transition-all duration-200 ${
          theme === 'dark' ? 'bg-[#181a20]' : theme === 'sepia' ? 'bg-[#fbf0d9]' : 'bg-white'
        }`;
        pageWrapper.style.width = `${viewport.width}px`;
        pageWrapper.style.height = `${viewport.height}px`;
        pageWrapper.style.setProperty('--scale-factor', String(viewport.scale));
        
        if (containerRef.current) containerRef.current.appendChild(pageWrapper);

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        
        if (theme === 'dark') {
          canvas.style.filter = 'invert(0.88) hue-rotate(180deg) contrast(0.92)';
        } else if (theme === 'sepia') {
          canvas.style.filter = 'sepia(0.35) contrast(0.95)';
        } else {
          canvas.style.filter = 'none';
        }

        pageWrapper.appendChild(canvas);

        const renderContext = {
          canvasContext: ctx!,
          viewport: viewport
        };
        const renderTask = page.render(renderContext);
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        renderTaskRef.current = null;

        if (isCancelled || currentRenderId !== renderIdRef.current) return;

        // Highlight Layer (Subtle, theme-aware tint)
        const highlightDiv = document.createElement('div');
        highlightDiv.id = 'tts-highlight';
        highlightDiv.className = 'absolute z-0 pointer-events-none transition-all duration-100 ease-out';
        
        if (theme === 'dark') {
          highlightDiv.style.backgroundColor = 'rgba(245, 158, 11, 0.3)';
        } else if (theme === 'sepia') {
          highlightDiv.style.backgroundColor = 'rgba(217, 119, 6, 0.28)';
        } else {
          highlightDiv.style.backgroundColor = 'rgba(251, 191, 36, 0.35)';
        }

        highlightDiv.style.borderRadius = '3px';
        highlightDiv.style.opacity = '0';
        pageWrapper.appendChild(highlightDiv);

        // Text Layer
        const textDiv = document.createElement('div');
        textDiv.className = 'textLayer absolute inset-0 leading-none origin-top-left z-10';
        textDiv.style.setProperty('--scale-factor', String(viewport.scale));
        pageWrapper.appendChild(textDiv);

        const textContent = await page.getTextContent();
        if (isCancelled || currentRenderId !== renderIdRef.current) return;

        await window.pdfjsLib.renderTextLayer({
          textContentSource: textContent,
          container: textDiv,
          viewport: viewport,
          textDivs: []
        }).promise;
        if (isCancelled || currentRenderId !== renderIdRef.current) return;

        // Text Extraction with clean paragraph breaks (\n\n) and smart line-break dehyphenation
        const spans = Array.from(textDiv.querySelectorAll('span')) as HTMLElement[];
        let accumulatedText = "";
        const mapItems: TextMapItem[] = [];

        let lastTop = -1;
        let lastHeight = 16;

        spans.forEach((span, idx) => {
          const rawContent = span.textContent || "";
          if (!rawContent) return;
          const rect = span.getBoundingClientRect();

          if (lastTop > 0 && rect.top - lastTop > lastHeight * 1.6) {
            if (accumulatedText.length > 0 && !accumulatedText.endsWith('\n\n')) {
              accumulatedText += '\n\n';
            }
          }

          // Rejoin hyphenated words broken across lines (e.g. "inter-" + "pretação" -> "interpretação")
          const trimmedEnd = rawContent.trimEnd();
          const endsWithLineHyphen =
            /[a-zA-ZÀ-ÿ][-\u00AD]$/.test(trimmedEnd) && !trimmedEnd.endsWith('--');

          let joinsNextLineWord = false;
          if (endsWithLineHyphen && idx + 1 < spans.length) {
            const nextSpan = spans[idx + 1];
            const nextRect = nextSpan.getBoundingClientRect();
            const nextText = (nextSpan.textContent || "").trimStart();
            const isNextLine = nextRect.top > rect.top + (rect.height || 12) * 0.4;
            const isSameParagraph = nextRect.top - rect.top <= (rect.height || 16) * 1.6;
            joinsNextLineWord = isNextLine && isSameParagraph && /^[a-zà-ÿ]/.test(nextText);
          }

          const start = accumulatedText.length;
          if (joinsNextLineWord) {
            accumulatedText += trimmedEnd.slice(0, -1);
          } else {
            accumulatedText += rawContent + (rawContent.endsWith(' ') ? '' : ' ');
          }
          const end = accumulatedText.length;

          mapItems.push({
            start,
            end,
            element: span
          });

          lastTop = rect.top;
          if (rect.height > 0) lastHeight = rect.height;
        });

        // Group tokens into line regions
        const groups: LineRegion[] = [];
        if (mapItems.length > 0) {
            const pageRect = pageWrapper.getBoundingClientRect();
            let currentGroup: TextMapItem[] = [mapItems[0]];
            
            const finalizeGroup = (group: TextMapItem[]) => {
                if (group.length === 0) return;
                const startIdx = group[0].start;
                const endIdx = group[group.length - 1].end;
                
                let minL = Infinity;
                let minT = Infinity;
                let maxR = -Infinity;
                let maxB = -Infinity;
                
                group.forEach(it => {
                    const el = it.element;
                    const r = el.getBoundingClientRect();
                    const l = r.left - pageRect.left;
                    const t = r.top - pageRect.top;
                    const right = l + r.width;
                    const b = t + r.height;
                    
                    if (l < minL) minL = l;
                    if (t < minT) minT = t;
                    if (right > maxR) maxR = right;
                    if (b > maxB) maxB = b;
                });
                
                groups.push({
                    start: startIdx,
                    end: endIdx,
                    rect: {
                        top: minT - 1,
                        left: minL - 2,
                        width: (maxR - minL) + 4,
                        height: (maxB - minT) + 2
                    }
                });
            };

            for (let i = 1; i < mapItems.length; i++) {
                const prev = mapItems[i-1];
                const curr = mapItems[i];
                const prevR = prev.element.getBoundingClientRect();
                const currR = curr.element.getBoundingClientRect();
                
                const prevMidY = prevR.top + (prevR.height / 2);
                const currMidY = currR.top + (currR.height / 2);
                const isSameLine = Math.abs(prevMidY - currMidY) < (prevR.height * 0.5);
                const isGap = (currR.left - prevR.right) > (50 * (scale/1.5)); 

                if (isSameLine && !isGap) {
                    currentGroup.push(curr);
                } else {
                    finalizeGroup(currentGroup);
                    currentGroup = [curr];
                }
            }
            finalizeGroup(currentGroup);
        }

        setPageText(accumulatedText);
        setTextMap(mapItems);
        setLineRegions(groups);

        // Always sync TTS page context so Play, Progress Bar & Prev/Next Paragraph work immediately
        ttsSetPageContextRef.current(accumulatedText, handlePageComplete);

        // Text Layer Click Handler to start narrating from clicked sentence beginning
        textDiv.addEventListener('click', (e) => {
          const target = e.target as HTMLElement;
          if (target && target.tagName === 'SPAN') {
            const item = mapItems.find(it => it.element === target);
            if (item) {
              autoPlayPageRef.current = null;
              const sentenceStartIdx = findSentenceStart(accumulatedText, item.start);
              ttsPlayRef.current(accumulatedText, sentenceStartIdx, handlePageComplete);
            }
          }
        });

        // Seamless autoplay when advancing automatically from the previous page
        if (autoPlayPageRef.current === currentPage) {
          autoPlayPageRef.current = null;
          if (accumulatedText.trim()) {
            ttsPlayRef.current(accumulatedText, 0, handlePageComplete);
          } else if (currentPage < numPagesRef.current) {
            // Skip blank/image-only pages automatically during continuous narration
            handlePageComplete();
          }
        }
        
        lastPageRef.current = currentPage;

      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error("Page render error:", err);
        }
      }
    };

    renderPage();

    return () => {
      isCancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, currentPage, scale, theme, handlePageComplete]);

  // 3. Highlight Updates
  useEffect(() => {
    const idx = tts.currentGlobalIndex;
    const isActive = tts.state.isPlaying || tts.state.isPaused;
    const highlightDiv = containerRef.current?.querySelector('#tts-highlight') as HTMLElement;
    
    if (!highlightDiv) return;

    if (!isActive) {
      highlightDiv.style.opacity = '0';
      return;
    }

    let activeRegion = lineRegions.find(r => idx >= r.start && idx < r.end);
    if (!activeRegion && lineRegions.length > 0 && idx > 0) {
      for (let i = lineRegions.length - 1; i >= 0; i--) {
        if (lineRegions[i].start <= idx) {
          activeRegion = lineRegions[i];
          break;
        }
      }
    }

    if (activeRegion) {
       const r = activeRegion.rect;
       highlightDiv.style.top = `${r.top}px`;
       highlightDiv.style.left = `${r.left}px`;
       highlightDiv.style.width = `${r.width}px`;
       highlightDiv.style.height = `${r.height}px`;
       highlightDiv.style.opacity = '1';

       const mapItem = textMap.find(m => idx >= m.start && idx < m.end);
       if (mapItem && lastScrolledElementRef.current !== mapItem.element) {
           mapItem.element.scrollIntoView({ 
               behavior: 'smooth', 
               block: 'center',
               inline: 'center'
           });
           lastScrolledElementRef.current = mapItem.element;
       }
    } else {
       highlightDiv.style.opacity = '0';
    }
  }, [tts.currentGlobalIndex, tts.state.isPlaying, tts.state.isPaused, lineRegions, textMap]);

  // Reset local zoom/pan when scale prop changes from control bar
  useEffect(() => {
    const state = touchStateRef.current;
    state.scale = 1;
    state.translate = { x: 0, y: 0 };
    setLocalScale(1);
    setLocalTranslate({ x: 0, y: 0 });
  }, [scale]);

  // Touch Gestures for mobile zoom and pan
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    const state = touchStateRef.current;
    
    if (e.touches.length === 1) {
      // Single touch = Panning / Window scrolling
      const touch = e.touches[0];
      state.startX = touch.clientX;
      state.startY = touch.clientY;
      state.lastY = touch.clientY; // Track last touch position for scrolling delta
      state.startTranslate = { ...state.translate };
      state.isPanning = true;
      state.isPinching = false;
    } else if (e.touches.length === 2) {
      // Two touches = Pinching (+ optional panning)
      const touch1 = e.touches[0];
      const touch2 = e.touches[1];
      
      const dx = touch1.clientX - touch2.clientX;
      const dy = touch1.clientY - touch2.clientY;
      state.startDist = Math.sqrt(dx * dx + dy * dy);
      
      state.startScale = state.scale;
      state.startX = (touch1.clientX + touch2.clientX) / 2;
      state.startY = (touch1.clientY + touch2.clientY) / 2;
      state.startTranslate = { ...state.translate };
      
      state.isPinching = true;
      state.isPanning = false;
    }
    
    setIsGestureActive(true);
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const state = touchStateRef.current;
    if (!state.isPanning && !state.isPinching) return;
    
    if (state.isPanning && e.touches.length === 1) {
      const touch = e.touches[0];
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;
      
      if (state.scale > 1) {
        if (e.cancelable) e.preventDefault();
        state.translate = {
          x: state.startTranslate.x + dx / state.scale,
          y: state.startTranslate.y + dy / state.scale
        };
        setLocalTranslate({ ...state.translate });
      } else {
        // When not zoomed in, vertical drag scrolls the <main> container manually
        // since we use touch-action: none to block default browser zooming.
        if (state.lastY !== undefined) {
          const deltaY = state.lastY - touch.clientY;
          state.lastY = touch.clientY;
          if (deltaY !== 0) {
            const scrollParent = containerRef.current?.closest('main');
            if (scrollParent) {
              scrollParent.scrollTop += deltaY;
            } else {
              window.scrollBy(0, deltaY);
            }
          }
        }
      }
    } else if (state.isPinching && e.touches.length === 2) {
      if (e.cancelable) e.preventDefault();
      
      const touch1 = e.touches[0];
      const touch2 = e.touches[1];
      
      const dx = touch1.clientX - touch2.clientX;
      const dy = touch1.clientY - touch2.clientY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      
      if (state.startDist > 0) {
        const scaleFactor = dist / state.startDist;
        const newScale = Math.max(0.75, Math.min(state.startScale * scaleFactor, 4.0));
        state.scale = newScale;
        setLocalScale(newScale);
        
        const centerX = (touch1.clientX + touch2.clientX) / 2;
        const centerY = (touch1.clientY + touch2.clientY) / 2;
        const panX = centerX - state.startX;
        const panY = centerY - state.startY;
        
        state.translate = {
          x: state.startTranslate.x + panX / newScale,
          y: state.startTranslate.y + panY / newScale
        };
        setLocalTranslate({ ...state.translate });
      }
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    const state = touchStateRef.current;
    state.isPanning = false;
    state.isPinching = false;
    setIsGestureActive(false);
  }, []);

  const lastTapRef = useRef<number>(0);
  const handleTouchStartWithDoubleTap = useCallback((e: React.TouchEvent) => {
    const state = touchStateRef.current;
    const now = Date.now();
    if (e.touches.length === 1 && now - lastTapRef.current < 300) {
      const clickX = e.touches[0].clientX;
      const sideWidth = window.innerWidth * 0.15;
      const isSideZone = clickX < sideWidth || clickX > window.innerWidth - sideWidth;

      // Only reset local zoom on double tap in the center zone when zoomed;
      // leave side zones to App.tsx double-tap page navigation.
      if (!isSideZone && state.scale !== 1) {
        state.scale = 1;
        state.translate = { x: 0, y: 0 };
        setLocalScale(1);
        setLocalTranslate({ x: 0, y: 0 });
        setIsGestureActive(false);
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = 0;
      handleTouchStart(e);
    } else {
      lastTapRef.current = e.touches.length === 1 ? now : 0;
      handleTouchStart(e);
    }
  }, [handleTouchStart]);

  return (
    <div className={`w-full flex justify-center py-8 min-h-[calc(100vh-8rem)] overflow-visible transition-colors duration-200 ${
      theme === 'dark' ? 'bg-[#0f1115]' : theme === 'sepia' ? 'bg-[#ede0c8]' : 'bg-slate-100'
    }`}>
      <style>{`
        .textLayer {
          opacity: 1 !important;
          mix-blend-mode: normal !important;
        }
        .textLayer span {
          color: transparent;
        }
      `}</style>
      <div 
        ref={containerRef} 
        style={{ 
          '--scale-factor': scale,
          transform: `scale(${localScale}) translate(${localTranslate.x}px, ${localTranslate.y}px)`,
          transformOrigin: 'center center',
          transition: isGestureActive ? 'none' : 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
          touchAction: 'none',
          cursor: isGestureActive ? 'grabbing' : 'grab'
        } as React.CSSProperties}
        onTouchStart={handleTouchStartWithDoubleTap}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />
      {/* Data bridge for App.tsx */}
      <div id="pdf-data-bridge" data-text={pageText} className="hidden"></div>
    </div>
  );
};

function findSentenceStart(text: string, index: number): number {
  if (index <= 0) return 0;
  let pos = index - 1;
  while (pos >= 0) {
    const char = text[pos];
    if (/[.!?\n]/.test(char)) {
      let start = pos + 1;
      while (start < index && /\s/.test(text[start])) {
        start++;
      }
      return start;
    }
    pos--;
  }
  return 0;
}
