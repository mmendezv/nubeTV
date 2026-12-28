import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  Monitor,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import type { AuthConfig, DeviceCodeStartResponse } from '../types.ts';
import { isTrustedOAuthOrigin } from '../lib/format.ts';
import { TvClock } from './TvClock.tsx';

interface SignInViewProps {
  authConfig: AuthConfig | null;
  onAuthenticated: () => void;
}

type DeviceStatus = 'idle' | 'starting' | 'waiting' | 'authorized' | 'expired' | 'declined' | 'error';

export function SignInView({ authConfig, onAuthenticated }: SignInViewProps) {
  const [popupLoading, setPopupLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus>('idle');
  const [deviceFlow, setDeviceFlow] = useState<DeviceCodeStartResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const popupRef = useRef<Window | null>(null);
  const popupPollRef = useRef<number | null>(null);
  const devicePollRef = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);

  const stopPopupPolling = useCallback(() => {
    if (popupPollRef.current !== null) {
      window.clearInterval(popupPollRef.current);
      popupPollRef.current = null;
    }
  }, []);

  const stopDeviceTimers = useCallback(() => {
    if (devicePollRef.current !== null) {
      window.clearTimeout(devicePollRef.current);
      devicePollRef.current = null;
    }
    if (countdownRef.current !== null) {
      window.clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPopupPolling();
        popupRef.current = null;
        setPopupLoading(false);
        setError(null);
        onAuthenticated();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPopupPolling();
        popupRef.current = null;
        setPopupLoading(false);
        setError(event.data?.error || 'No se pudo iniciar sesión en Microsoft.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPopupPolling();
      stopDeviceTimers();
    };
  }, [onAuthenticated, stopDeviceTimers, stopPopupPolling]);

  const handlePopupLogin = async () => {
    setError(null);
    if (!authConfig?.configured) {
      setShowSetupGuide(true);
      setError('Configura MICROSOFT_CLIENT_ID en Ajustes > Secretos para conectar tu cuenta.');
      return;
    }

    setPopupLoading(true);
    try {
      const resp = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || 'No se pudo generar la URL de acceso.');
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        setPopupLoading(false);
        setError('El navegador bloqueó la ventana emergente. Permite las ventanas emergentes o usa el código QR.');
        return;
      }

      popupRef.current = popup;
      stopPopupPolling();
      popupPollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPopupPolling();
        popupRef.current = null;
        setPopupLoading(false);
        try {
          const statusRes = await fetch('/api/auth/status', { credentials: 'include' });
          if (statusRes.ok) {
            const status = (await statusRes.json()) as { connected?: boolean };
            if (status.connected) onAuthenticated();
          }
        } catch {
          // Ignore transient network errors when checking post-close status
        }
      }, 500);
    } catch (err) {
      setPopupLoading(false);
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión.');
    }
  };

  const startDeviceFlow = async () => {
    setError(null);
    if (!authConfig?.configured) {
      setShowSetupGuide(true);
      setError('Configura MICROSOFT_CLIENT_ID en Ajustes > Secretos para usar el código QR en TV.');
      return;
    }

    stopDeviceTimers();
    setDeviceStatus('starting');
    setDeviceFlow(null);

    try {
      const resp = await fetch('/api/auth/device/start', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await resp.json()) as DeviceCodeStartResponse & { error?: string };
      if (!resp.ok || !data.deviceFlowId) {
        throw new Error(data.error || 'No se pudo generar el código de dispositivo.');
      }

      setDeviceFlow(data);
      setDeviceStatus('waiting');
      setSecondsLeft(data.expiresIn);

      countdownRef.current = window.setInterval(() => {
        setSecondsLeft((prev) => {
          if (prev <= 1) {
            stopDeviceTimers();
            setDeviceStatus('expired');
            return 0;
          }
          return prev - 1;
        });
      }, 1000);

      let pollDelayMs = Math.max(data.interval, 3) * 1000;
      const poll = async () => {
        try {
          const pollResp = await fetch('/api/auth/device/poll', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceFlowId: data.deviceFlowId }),
          });
          const result = (await pollResp.json()) as {
            status?: string;
            interval?: number;
            error?: string;
          };

          if (result.status === 'authorized') {
            stopDeviceTimers();
            setDeviceStatus('authorized');
            onAuthenticated();
            return;
          }
          if (result.status === 'expired') {
            stopDeviceTimers();
            setDeviceStatus('expired');
            return;
          }
          if (result.status === 'declined') {
            stopDeviceTimers();
            setDeviceStatus('declined');
            return;
          }
          if (result.status === 'error') {
            stopDeviceTimers();
            setDeviceStatus('error');
            setError(result.error || 'Error de autorización.');
            return;
          }
          if (result.status === 'slow_down' && result.interval) {
            pollDelayMs = result.interval * 1000;
          }
        } catch {
          // Retry gently on transient failures
        }
        devicePollRef.current = window.setTimeout(poll, pollDelayMs);
      };

      devicePollRef.current = window.setTimeout(poll, pollDelayMs);
    } catch (err) {
      setDeviceStatus('error');
      setError(err instanceof Error ? err.message : 'Error al generar el código QR.');
    }
  };

  const cancelDeviceFlow = () => {
    stopDeviceTimers();
    setDeviceStatus('idle');
    setDeviceFlow(null);
  };

  const exactCallbackUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : authConfig?.redirectUri || '';

  const copyToClipboard = async (value: string, type: 'uri' | 'code') => {
    try {
      await navigator.clipboard.writeText(value);
      if (type === 'uri') {
        setCopiedUri(true);
        window.setTimeout(() => setCopiedUri(false), 2000);
      } else {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 2000);
      }
    } catch {
      // Clipboard may be unavailable inside restricted WebViews
    }
  };

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#060A12] text-slate-100 flex flex-col">
      {/* Ambient OLED Cinema Backdrop */}
      <img
        src="/src/assets/images/tv_cinema_backdrop_1798475719468.jpg"
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-55"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#060A12] via-[#060A12]/88 to-[#060A12]/55"
      />

      {/* Minimal Top Bar */}
      <header className="relative z-10 flex items-center justify-between gap-8 px-8 lg:px-14 py-7">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-sky-500/15 text-sky-400">
            <Cloud className="w-5 h-5" />
          </div>
          <span className="font-display text-2xl font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            NubeTV
          </span>
        </div>

        <div className="flex items-center gap-6 shrink-0">
          <button
            type="button"
            onClick={() => setShowSetupGuide(true)}
            className="flex items-center gap-2 text-sm font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <HelpCircle className="w-4 h-4 text-slate-400" />
            <span>Configurar app</span>
          </button>
          <TvClock className="text-base" />
        </div>
      </header>

      {/* Main Two-Column 10-Foot Sign-In Split */}
      <main className="relative z-10 flex-1 grid grid-cols-1 lg:grid-cols-12 items-center gap-10 lg:gap-12 px-8 lg:px-14 pb-12 max-w-[1440px] w-full mx-auto">
        {/* Left Column: Value Copy & Sign-In Actions */}
        <section className="lg:col-span-7 flex flex-col gap-7">
          <div className="flex flex-col gap-4 max-w-2xl">
            <p className="text-sm font-medium text-sky-400 tracking-wide">
              OneDrive para Android TV
            </p>
            <h1 className="font-display text-4xl sm:text-5xl xl:text-[56px] font-semibold tracking-tight text-white leading-[1.08] [text-wrap:balance]">
              Tus archivos de OneDrive en pantalla grande
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              Explora carpetas, reproduce videos y presenta tus fotos directamente desde tu televisor usando el control remoto o tu teléfono.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="max-w-xl rounded-xl border border-rose-500/35 bg-rose-950/45 px-4 py-3 text-sm text-rose-200 leading-relaxed"
            >
              {error}
            </div>
          )}

          {!authConfig?.configured && authConfig !== null && (
            <div className="max-w-xl rounded-xl border border-amber-500/30 bg-amber-950/30 px-4 py-3.5 text-sm text-amber-100 leading-relaxed">
              Para conectar cuentas reales de OneDrive, agrega <span className="font-mono text-amber-300">MICROSOFT_CLIENT_ID</span> en los secretos del proyecto y registra la URL de redirección en Microsoft Entra ID.
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <button
              type="button"
              onClick={startDeviceFlow}
              disabled={deviceStatus === 'starting'}
              className="tv-tile flex items-center gap-3 px-6 py-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-[15px] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {deviceStatus === 'starting' ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <QrCode className="w-5 h-5" />
              )}
              <span>Conectar con código QR (TV)</span>
            </button>

            <button
              type="button"
              onClick={handlePopupLogin}
              disabled={popupLoading}
              className="tv-tile flex items-center gap-3 px-6 py-4 rounded-xl bg-slate-800/90 hover:bg-slate-700/90 border border-slate-700 text-white font-medium text-[15px] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {popupLoading ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <ExternalLink className="w-5 h-5 text-sky-400" />
              )}
              <span>Iniciar sesión en navegador</span>
            </button>
          </div>

          {/* Unboxed TV Capability Metadata */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-3 text-sm text-slate-400">
            <span>Control remoto D-pad</span>
            <span aria-hidden="true">·</span>
            <span>Presentación de fotos</span>
            <span aria-hidden="true">·</span>
            <span>Streaming de video</span>
            <span aria-hidden="true">·</span>
            <span>Lector de PDF y texto</span>
          </div>
        </section>

        {/* Right Column: Active QR Device Code Card OR Architectural Cloud Preview */}
        <section className="lg:col-span-5 w-full">
          {deviceStatus === 'waiting' && deviceFlow ? (
            <div className="rounded-2xl border border-slate-700/80 bg-[#0B1220]/95 p-7 flex flex-col gap-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-xl font-semibold text-white">
                    Escanea para iniciar sesión
                  </h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Expira en <span className="font-mono tabular-nums text-slate-200">{formatCountdown(secondsLeft)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={cancelDeviceFlow}
                  aria-label="Cancelar inicio de sesión por código"
                  className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-6">
                <div className="p-3 rounded-xl bg-slate-50 shrink-0">
                  <img
                    src={deviceFlow.qrDataUrl}
                    alt="Código QR para iniciar sesión en Microsoft"
                    className="w-36 h-36 block"
                  />
                </div>

                <div className="flex flex-col gap-3 flex-1 min-w-0 text-center sm:text-left">
                  <p className="text-xs text-slate-400 leading-relaxed">
                    1. Abre <span className="text-sky-300 font-medium">{deviceFlow.verificationUri.replace('https://', '')}</span> en tu teléfono o escanea el QR.
                  </p>
                  <p className="text-xs text-slate-400">2. Ingresa este código:</p>
                  <div className="flex items-center justify-center sm:justify-start gap-2.5">
                    <span className="font-mono tabular-nums text-3xl font-semibold tracking-widest text-white select-all">
                      {deviceFlow.userCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(deviceFlow.userCode, 'code')}
                      aria-label="Copiar código"
                      className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                    >
                      {copiedCode ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 pt-4 border-t border-slate-800 text-sm text-slate-300">
                <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                <span>Esperando confirmación en tu cuenta de Microsoft...</span>
              </div>
            </div>
          ) : deviceStatus === 'expired' || deviceStatus === 'declined' ? (
            <div className="rounded-2xl border border-slate-700/80 bg-[#0B1220]/95 p-8 flex flex-col items-start gap-5">
              <Monitor className="w-10 h-10 text-amber-400" />
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  {deviceStatus === 'expired' ? 'El código expiró' : 'Acceso cancelado'}
                </h2>
                <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
                  {deviceStatus === 'expired'
                    ? 'Genera un nuevo código para completar el inicio de sesión en este televisor.'
                    : 'Se rechazó la autorización en el teléfono. Puedes intentarlo nuevamente.'}
                </p>
              </div>
              <button
                type="button"
                onClick={startDeviceFlow}
                className="flex items-center gap-2 px-5 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Generar nuevo código</span>
              </button>
            </div>
          ) : (
            <div className="relative aspect-[16/10] w-full rounded-2xl overflow-hidden border border-slate-800/80 bg-[#0B1220]">
              <img
                src="/src/assets/images/tv_cloud_preview_1798475721150.jpg"
                alt="Vista de almacenamiento en la nube"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#060A12]/90 via-transparent to-transparent flex flex-col justify-end p-6">
                <p className="font-display text-lg font-medium text-white">
                  Sin app nativa, sin cables
                </p>
                <p className="text-sm text-slate-300 mt-1">
                  Conecta tu OneDrive personal o laboral de forma segura mediante Microsoft OAuth 2.0.
                </p>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Microsoft Entra ID Setup Guide Drawer */}
      {showSetupGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
          onClick={() => setShowSetupGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="setup-guide-title"
            className="w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-[#0B1220] p-7 sm:p-8 flex flex-col gap-6 max-h-[90vh] overflow-y-auto tv-scrollbar"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="setup-guide-title" className="font-display text-2xl font-semibold text-white">
                  Configuración de Microsoft Entra ID
                </h2>
                <p className="text-sm text-slate-400 mt-1">
                  Registra una aplicación gratuita para acceder a tu cuenta real de OneDrive.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSetupGuide(false)}
                aria-label="Cerrar guía"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl border border-sky-500/25 bg-sky-950/25 px-4 py-3 text-sm text-sky-100 leading-relaxed">
              Si tu cuenta laboral o de gobierno bloquea el registro de aplicaciones, entra con una cuenta personal gratuita (<span className="font-medium text-white">@outlook.com</span> o <span className="font-medium text-white">@hotmail.com</span>) para crear el registro; no requiere tarjeta ni suscripción de pago.
            </div>

            <ol className="flex flex-col gap-4 text-sm text-slate-300 leading-relaxed list-decimal list-inside">
              <li>
                Abre directamente{' '}
                <a
                  href="https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-300 hover:text-sky-200 underline underline-offset-2 font-medium"
                >
                  Registros de aplicaciones en Microsoft
                </a>{' '}
                y pulsa <span className="text-white font-medium">Nuevo registro</span>.
              </li>
              <li>
                En <span className="text-white font-medium">Tipos de cuenta admitidos</span>, elige{' '}
                <span className="text-white font-medium">
                  Cuentas en cualquier directorio organizativo y cuentas personales de Microsoft
                </span>
                .
              </li>
              <li>
                En <span className="text-white font-medium">URI de redirección</span>, elige plataforma{' '}
                <span className="text-white font-medium">Web</span> y pega esta URL exacta:
                <div className="mt-2 flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/90 px-3.5 py-2.5">
                  <code className="flex-1 text-xs font-mono text-sky-300 break-all">
                    {exactCallbackUri}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(exactCallbackUri, 'uri')}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {copiedUri ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUri ? 'Copiada' : 'Copiar'}</span>
                  </button>
                </div>
              </li>
              <li>
                Para el <span className="text-white font-medium">código QR en TV</span>: ve a{' '}
                <span className="text-white font-medium">Autenticación</span> → activa{' '}
                <span className="text-white font-medium">Permitir flujos de cliente público</span> y guarda.
              </li>
              <li>
                En <span className="text-white font-medium">Permisos de API</span> → <span className="text-white font-medium">Microsoft Graph</span> → <span className="text-white font-medium">Permisos delegados</span>, agrega:{' '}
                <span className="font-mono text-xs text-slate-200">User.Read</span>,{' '}
                <span className="font-mono text-xs text-slate-200">Files.Read</span>,{' '}
                <span className="font-mono text-xs text-slate-200">Files.Read.All</span> y{' '}
                <span className="font-mono text-xs text-slate-200">offline_access</span>.
              </li>
              <li>
                En <span className="text-white font-medium">Información general</span>, copia el{' '}
                <span className="text-white font-medium">Id. de aplicación (cliente)</span> y guárdalo en{' '}
                <span className="text-white font-medium">Settings &gt; Secrets</span> de esta app:
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-xs">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-slate-200">
                    MICROSOFT_CLIENT_ID
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-slate-400">
                    MICROSOFT_CLIENT_SECRET (opcional)
                  </div>
                </div>
              </li>
            </ol>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowSetupGuide(false)}
                className="px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
