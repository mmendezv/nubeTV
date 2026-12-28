import { useState } from 'react';
import { Check, Copy, Download, ExternalLink, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard may be restricted in iframe
    }
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {isInstallable && (
          <button
            type="button"
            onClick={() => void install()}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Instalar app</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-medium text-sm transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4 text-sky-400" />
          <span>{isIOS ? 'Instalar en iOS' : 'Generar APK para Android TV'}</span>
        </button>
      </div>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="apk-guide-title"
            className="w-full max-w-xl rounded-2xl border border-slate-700/80 bg-[#0B1220] p-7 flex flex-col gap-5 max-h-[90vh] overflow-y-auto tv-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="apk-guide-title" className="font-display text-xl font-semibold text-white">
                  {isIOS ? 'Instalar en iPhone / iPad' : 'Obtener el APK para Android TV'}
                </h3>
                <p className="text-sm text-slate-400 mt-1">
                  {isIOS
                    ? 'Agrégala a la pantalla de inicio desde Safari.'
                    : 'Convierte la versión publicada de NubeTV en un instalador APK gratuito.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Cerrar guía"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="flex flex-col gap-3 text-sm text-slate-300 leading-relaxed list-decimal list-inside">
                <li>Pulsa el botón <strong className="text-white">Compartir</strong> en Safari.</li>
                <li>Elige <strong className="text-white">Añadir a la pantalla de inicio</strong>.</li>
              </ol>
            ) : (
              <ol className="flex flex-col gap-3.5 text-sm text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Publica la app para obtener tu URL permanente y cópiala:
                  <div className="mt-2 flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/90 px-3 py-2">
                    <code className="flex-1 text-xs font-mono text-sky-300 break-all">{appUrl}</code>
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0"
                    >
                      {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUrl ? 'Copiada' : 'Copiar'}</span>
                    </button>
                  </div>
                </li>
                <li>
                  Abre{' '}
                  <a
                    href="https://www.pwabuilder.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 underline underline-offset-2 font-medium"
                  >
                    pwabuilder.com
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>{' '}
                  y pega esa URL.
                </li>
                <li>
                  Pulsa <strong className="text-white">Package for Stores</strong> →{' '}
                  <strong className="text-white">Android</strong> →{' '}
                  <strong className="text-white">Generate Package</strong> y descarga el archivo{' '}
                  <code className="font-mono text-xs text-slate-200">.apk</code>.
                </li>
                <li>
                  Instálalo en tu Android TV usando <strong className="text-white">Send Files to TV</strong>,{' '}
                  <strong className="text-white">Downloader</strong> o{' '}
                  <code className="font-mono text-xs text-slate-200">adb install NubeTV.apk</code>.
                </li>
              </ol>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
