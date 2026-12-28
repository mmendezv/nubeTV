import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Play,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DriveItem } from '../types.ts';
import {
  buildContentUrl,
  formatBytes,
  formatDateLong,
  getCategoryLabel,
} from '../lib/format.ts';

interface MediaViewerModalProps {
  item: DriveItem;
  siblings: DriveItem[];
  onClose: () => void;
  onSelectItem: (item: DriveItem) => void;
}

export function MediaViewerModal({
  item,
  siblings,
  onClose,
  onSelectItem,
}: MediaViewerModalProps) {
  const [zoom, setZoom] = useState(1);
  const [slideshow, setSlideshow] = useState(false);
  const [slideshowSec, setSlideshowSec] = useState(6);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textTruncated, setTextTruncated] = useState(false);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  const [officePreviewUrl, setOfficePreviewUrl] = useState<string | null>(null);
  const [officeLoading, setOfficeLoading] = useState(false);
  const [officeError, setOfficeError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewerContainerRef = useRef<HTMLDivElement | null>(null);

  const navigableSiblings = siblings.filter((s) => !s.isFolder && s.category === item.category);
  const currentIndex = navigableSiblings.findIndex((s) => s.id === item.id);
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < navigableSiblings.length - 1;

  const goPrev = useCallback(() => {
    if (hasPrev) {
      setZoom(1);
      onSelectItem(navigableSiblings[currentIndex - 1]);
    }
  }, [currentIndex, hasPrev, navigableSiblings, onSelectItem]);

  const goNext = useCallback(() => {
    if (hasNext) {
      setZoom(1);
      onSelectItem(navigableSiblings[currentIndex + 1]);
    } else if (slideshow && navigableSiblings.length > 1) {
      setZoom(1);
      onSelectItem(navigableSiblings[0]);
    }
  }, [currentIndex, hasNext, navigableSiblings, onSelectItem, slideshow]);

  // Reset per-item states and load text previews when needed
  useEffect(() => {
    setZoom(1);
    setTextContent(null);
    setTextTruncated(false);
    setTextError(null);
    setOfficePreviewUrl(null);
    setOfficeError(null);

    if (item.category === 'text') {
      let cancelled = false;
      setTextLoading(true);
      const query = item.driveId ? `?driveId=${encodeURIComponent(item.driveId)}` : '';
      fetch(`/api/onedrive/text/${encodeURIComponent(item.id)}${query}`, {
        credentials: 'include',
      })
        .then(async (r) => {
          const data = (await r.json()) as {
            content?: string;
            truncated?: boolean;
            error?: string;
          };
          if (!r.ok) throw new Error(data.error || 'No se pudo cargar el archivo.');
          if (!cancelled) {
            setTextContent(data.content ?? '');
            setTextTruncated(Boolean(data.truncated));
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setTextError(err instanceof Error ? err.message : 'Error al leer el archivo.');
          }
        })
        .finally(() => {
          if (!cancelled) setTextLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (
      item.category === 'document' ||
      item.category === 'spreadsheet' ||
      item.category === 'presentation'
    ) {
      let cancelled = false;
      setOfficeLoading(true);
      fetch(`/api/onedrive/preview-url/${encodeURIComponent(item.id)}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driveId: item.driveId }),
      })
        .then(async (r) => {
          const data = (await r.json()) as { previewUrl?: string; error?: string };
          if (!r.ok || !data.previewUrl) {
            throw new Error(data.error || 'Vista previa embebida no disponible.');
          }
          if (!cancelled) setOfficePreviewUrl(data.previewUrl);
        })
        .catch((err) => {
          if (!cancelled) {
            setOfficeError(err instanceof Error ? err.message : 'Vista previa no disponible.');
          }
        })
        .finally(() => {
          if (!cancelled) setOfficeLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [item]);

  // Automatic photo slideshow
  useEffect(() => {
    if (!slideshow || item.category !== 'image' || navigableSiblings.length <= 1) return;
    const id = window.setInterval(() => {
      goNext();
    }, slideshowSec * 1000);
    return () => window.clearInterval(id);
  }, [goNext, item.category, navigableSiblings.length, slideshow, slideshowSec]);

  // Android TV remote / keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (item.category === 'video' && videoRef.current) {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          if (videoRef.current.paused) {
            void videoRef.current.play();
          } else {
            videoRef.current.pause();
          }
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          videoRef.current.currentTime = Math.min(
            videoRef.current.duration || Infinity,
            videoRef.current.currentTime + 10,
          );
          return;
        }
        if (e.key === 'm' || e.key === 'M') {
          videoRef.current.muted = !videoRef.current.muted;
          return;
        }
        if (e.key === 'f' || e.key === 'F') {
          void videoRef.current.requestFullscreen?.();
          return;
        }
      }

      if (item.category === 'image') {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPrev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          goNext();
        } else if (e.key === ' ') {
          e.preventDefault();
          setSlideshow((prev) => !prev);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [goNext, goPrev, item.category, onClose]);

  const inlineUrl = buildContentUrl(item.id, { driveId: item.driveId });
  const downloadUrl = buildContentUrl(item.id, { driveId: item.driveId, download: true });

  const toggleFullscreen = () => {
    const el = viewerContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void el.requestFullscreen?.();
    }
  };

  return (
    <div
      ref={viewerContainerRef}
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      className="fixed inset-0 z-50 flex flex-col bg-[#04070D] text-slate-100"
    >
      {/* Top Viewer Toolbar */}
      <header className="flex items-center justify-between gap-4 px-6 lg:px-10 py-4 border-b border-slate-800/80 bg-[#070B14]/95 shrink-0">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg sm:text-xl font-medium text-white truncate">
            {item.name}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 truncate mt-0.5 tabular-nums">
            {getCategoryLabel(item.category)}
            {' · '}
            {formatBytes(item.size)}
            {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
            {item.lastModifiedDateTime ? ` · ${formatDateLong(item.lastModifiedDateTime)}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {item.category === 'image' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                aria-label="Reducir zoom"
                className="p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 transition-colors"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.5).toFixed(1))))}
                aria-label="Ampliar zoom"
                className="p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 transition-colors"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {navigableSiblings.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSlideshow((prev) => !prev)}
                  className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    slideshow
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200'
                  }`}
                >
                  {slideshow ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  <span className="hidden sm:inline">
                    {slideshow ? 'Pausar presentación' : 'Presentación'}
                  </span>
                </button>
              )}
              {slideshow && (
                <select
                  aria-label="Intervalo de presentación"
                  value={slideshowSec}
                  onChange={(e) => setSlideshowSec(Number(e.target.value))}
                  className="px-2.5 py-2.5 rounded-lg bg-slate-800/80 text-sm text-slate-200 border border-slate-700"
                >
                  <option value={4}>4 s</option>
                  <option value={6}>6 s</option>
                  <option value={10}>10 s</option>
                </select>
              )}
            </>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Pantalla completa"
            className="hidden sm:flex p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          <a
            href={downloadUrl}
            download={item.name}
            aria-label="Descargar archivo"
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-sm text-slate-200 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span className="hidden md:inline">Descargar</span>
          </a>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar visor"
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-slate-100 hover:bg-white text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap"
          >
            <X className="w-4 h-4" />
            <span>Cerrar</span>
          </button>
        </div>
      </header>

      {/* Main Viewer Stage */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-[#04070D]">
        {item.category === 'image' && (
          <>
            <div className="w-full h-full overflow-auto flex items-center justify-center p-4 lg:p-8">
              <img
                src={inlineUrl}
                alt={item.name}
                referrerPolicy="no-referrer"
                style={{ transform: `scale(${zoom})` }}
                className="max-w-full max-h-full object-contain transition-transform duration-200 select-none"
              />
            </div>

            {hasPrev && (
              <button
                type="button"
                onClick={goPrev}
                aria-label="Imagen anterior"
                className="absolute left-4 top-1/2 -translate-y-1/2 p-3.5 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white transition-colors"
              >
                <ChevronLeft className="w-6 h-6" />
              </button>
            )}
            {hasNext && (
              <button
                type="button"
                onClick={goNext}
                aria-label="Siguiente imagen"
                className="absolute right-4 top-1/2 -translate-y-1/2 p-3.5 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white transition-colors"
              >
                <ChevronRight className="w-6 h-6" />
              </button>
            )}
          </>
        )}

        {item.category === 'video' && (
          <video
            ref={videoRef}
            src={inlineUrl}
            controls
            autoPlay
            playsInline
            className="max-w-full max-h-full w-full h-full bg-black object-contain"
          />
        )}

        {item.category === 'audio' && (
          <div className="w-full max-w-xl mx-auto p-10 rounded-2xl border border-slate-800 bg-[#0B1220] flex flex-col items-center gap-6 text-center">
            <div className="w-24 h-24 rounded-2xl bg-sky-500/15 flex items-center justify-center text-sky-400">
              <Music className="w-12 h-12" />
            </div>
            <div>
              <h3 className="font-display text-2xl font-semibold text-white">{item.name}</h3>
              <p className="text-sm text-slate-400 mt-1 tabular-nums">{formatBytes(item.size)}</p>
            </div>
            <audio src={inlineUrl} controls autoPlay className="w-full mt-2" />
          </div>
        )}

        {item.category === 'pdf' && (
          <iframe
            src={inlineUrl}
            title={item.name}
            className="w-full h-full border-0 bg-white"
          />
        )}

        {item.category === 'text' && (
          <div className="w-full h-full overflow-y-auto tv-scrollbar p-8 lg:p-12">
            <div className="max-w-4xl mx-auto">
              {textLoading && (
                <div className="flex items-center gap-3 text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Cargando contenido...</span>
                </div>
              )}
              {textError && <p className="text-rose-300">{textError}</p>}
              {textContent !== null && (
                <>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[15px] leading-relaxed text-slate-200 bg-slate-950/80 border border-slate-800 rounded-2xl p-6 lg:p-8">
                    {textContent}
                  </pre>
                  {textTruncated && (
                    <p className="mt-4 text-sm text-slate-400">
                      Se muestra el primer 1 MB del archivo para lectura rápida en TV. Usa «Descargar» para ver el archivo completo.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {(item.category === 'document' ||
          item.category === 'spreadsheet' ||
          item.category === 'presentation') && (
          <>
            {officeLoading && (
              <div className="flex items-center gap-3 text-slate-300">
                <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                <span>Generando vista previa de Microsoft...</span>
              </div>
            )}
            {!officeLoading && officePreviewUrl && (
              <iframe
                src={officePreviewUrl}
                title={item.name}
                sandbox="allow-scripts allow-same-origin allow-forms"
                className="w-full h-full border-0 bg-white"
              />
            )}
            {!officeLoading && !officePreviewUrl && (
              <div className="max-w-md text-center p-8 rounded-2xl border border-slate-800 bg-[#0B1220] flex flex-col items-center gap-4">
                <FileText className="w-12 h-12 text-sky-400" />
                <h3 className="font-display text-xl font-semibold text-white">{item.name}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  {officeError || 'Este archivo no tiene vista previa directa en el televisor.'}
                </p>
                <div className="flex items-center gap-3 pt-2">
                  <a
                    href={downloadUrl}
                    download={item.name}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>Descargar</span>
                  </a>
                  {item.webUrl && (
                    <a
                      href={item.webUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>Abrir en OneDrive</span>
                    </a>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {(item.category === 'archive' || item.category === 'other') && (
          <div className="max-w-md text-center p-8 rounded-2xl border border-slate-800 bg-[#0B1220] flex flex-col items-center gap-4">
            <FileText className="w-12 h-12 text-slate-400" />
            <h3 className="font-display text-xl font-semibold text-white">{item.name}</h3>
            <p className="text-sm text-slate-400">
              {getCategoryLabel(item.category)} · {formatBytes(item.size)}
            </p>
            <a
              href={downloadUrl}
              download={item.name}
              className="mt-2 flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Descargar archivo</span>
            </a>
          </div>
        )}
      </div>

      {/* Subtle Bottom Remote Guide */}
      <footer className="px-6 lg:px-10 py-2.5 border-t border-slate-800/80 bg-[#070B14] flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 shrink-0">
        <div className="flex items-center gap-4">
          {item.category === 'image' && (
            <>
              <span>◄ ► Cambiar foto</span>
              <span>Espacio Presentación</span>
            </>
          )}
          {item.category === 'video' && (
            <>
              <span>OK / Espacio Reproducir</span>
              <span>◄ ► Saltar 10s</span>
              <span>F Pantalla completa</span>
            </>
          )}
          <span>ESC Volver</span>
        </div>
        {item.category === 'image' && currentIndex >= 0 && (
          <span className="font-mono tabular-nums text-slate-400">
            {currentIndex + 1} / {navigableSiblings.length}
          </span>
        )}
      </footer>
    </div>
  );
}
