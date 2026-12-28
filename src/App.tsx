import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  LogOut,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  AuthConfig,
  Breadcrumb,
  DriveItem,
  DriveQuota,
  SortDir,
  SortField,
  TvSection,
  UserProfile,
  ViewMode,
} from './types.ts';
import { formatBytes } from './lib/format.ts';
import { TvSidebar } from './components/TvSidebar.tsx';
import { TvClock } from './components/TvClock.tsx';
import { FileCard } from './components/FileCard.tsx';
import { SignInView } from './components/SignInView.tsx';
import { MediaViewerModal } from './components/MediaViewerModal.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';

const SECTION_TITLES: Record<TvSection, string> = {
  home: 'Inicio',
  files: 'Mis archivos',
  photos: 'Fotos',
  videos: 'Videos',
  documents: 'Documentos',
  shared: 'Compartidos',
  search: 'Buscar',
  settings: 'Ajustes',
};

const STORAGE_VIEW_MODE_KEY = 'nubetv_view_mode';

function SkeletonGrid({ viewMode }: { viewMode: ViewMode }) {
  const placeholders = Array.from({ length: viewMode === 'grid' ? 8 : 6 }, (_, i) => i);
  if (viewMode === 'list') {
    return (
      <div className="flex flex-col gap-2.5">
        {placeholders.map((i) => (
          <div
            key={i}
            className="h-[72px] rounded-xl bg-slate-900/50 border border-slate-800/70 animate-pulse"
          />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
      {placeholders.map((i) => (
        <div
          key={i}
          className="rounded-2xl overflow-hidden bg-slate-900/50 border border-slate-800/70 animate-pulse"
        >
          <div className="aspect-[16/10] bg-slate-800/45" />
          <div className="p-4 flex flex-col gap-2">
            <div className="h-4 w-3/4 rounded bg-slate-800/70" />
            <div className="h-3 w-1/2 rounded bg-slate-800/50" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [quota, setQuota] = useState<DriveQuota | null>(null);

  const [activeSection, setActiveSection] = useState<TvSection>('home');
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_VIEW_MODE_KEY);
      return saved === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [sortBy, setSortBy] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([{ id: null, name: 'Raíz' }]);
  const [items, setItems] = useState<DriveItem[]>([]);
  const [recentItems, setRecentItems] = useState<DriveItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [viewerItem, setViewerItem] = useState<DriveItem | null>(null);

  const currentFolder = breadcrumbs[breadcrumbs.length - 1];

  const persistViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(STORAGE_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage restrictions
    }
  };

  const handleUnauthorized = useCallback(() => {
    setConnected(false);
    setUser(null);
    setQuota(null);
    setItems([]);
    setRecentItems([]);
    setViewerItem(null);
  }, []);

  const checkAuthAndConfig = useCallback(async () => {
    try {
      const [cfgRes, statusRes] = await Promise.all([
        fetch('/api/auth/config', { credentials: 'include' }),
        fetch('/api/auth/status', { credentials: 'include' }),
      ]);
      if (cfgRes.ok) {
        setAuthConfig((await cfgRes.json()) as AuthConfig);
      }
      if (statusRes.ok) {
        const status = (await statusRes.json()) as {
          connected?: boolean;
          user?: UserProfile | null;
        };
        setConnected(Boolean(status.connected));
        setUser(status.user || null);
      }
    } catch {
      setError('No se pudo conectar con el servidor.');
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthAndConfig();
  }, [checkAuthAndConfig]);

  const loadSectionData = useCallback(async () => {
    if (!connected) return;
    if (activeSection === 'settings') return;

    setLoading(true);
    setError(null);

    try {
      if (activeSection === 'home') {
        const resp = await fetch('/api/onedrive/summary', { credentials: 'include' });
        if (resp.status === 401) {
          handleUnauthorized();
          return;
        }
        const data = (await resp.json()) as {
          user?: UserProfile | null;
          quota?: DriveQuota | null;
          recent?: DriveItem[];
          error?: string;
        };
        if (!resp.ok) throw new Error(data.error || 'No se pudo cargar tu cuenta de OneDrive.');
        if (data.user) setUser(data.user);
        if (data.quota) setQuota(data.quota);
        setRecentItems(data.recent || []);
        setItems(data.recent || []);
        return;
      }

      if (activeSection === 'files') {
        const params = new URLSearchParams({ sort: sortBy, dir: sortDir });
        if (currentFolder.id) params.set('folderId', currentFolder.id);
        if (currentFolder.driveId) params.set('driveId', currentFolder.driveId);
        const resp = await fetch(`/api/onedrive/items?${params.toString()}`, {
          credentials: 'include',
        });
        if (resp.status === 401) {
          handleUnauthorized();
          return;
        }
        const data = (await resp.json()) as { items?: DriveItem[]; error?: string };
        if (!resp.ok) throw new Error(data.error || 'No se pudo abrir esta carpeta.');
        setItems(data.items || []);
        return;
      }

      if (activeSection === 'search') {
        if (!submittedQuery.trim()) {
          setItems([]);
          return;
        }
        const resp = await fetch(
          `/api/onedrive/search?q=${encodeURIComponent(submittedQuery.trim())}`,
          { credentials: 'include' },
        );
        if (resp.status === 401) {
          handleUnauthorized();
          return;
        }
        const data = (await resp.json()) as { items?: DriveItem[]; error?: string };
        if (!resp.ok) throw new Error(data.error || 'Error en la búsqueda.');
        setItems(data.items || []);
        return;
      }

      const endpointMap: Record<string, string> = {
        photos: '/api/onedrive/photos',
        videos: '/api/onedrive/videos',
        documents: '/api/onedrive/documents',
        shared: '/api/onedrive/shared',
      };
      const endpoint = endpointMap[activeSection];
      if (!endpoint) return;

      const resp = await fetch(endpoint, { credentials: 'include' });
      if (resp.status === 401) {
        handleUnauthorized();
        return;
      }
      const data = (await resp.json()) as { items?: DriveItem[]; error?: string };
      if (!resp.ok) throw new Error(data.error || 'No se pudieron cargar los archivos.');
      setItems(data.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al consultar OneDrive.');
    } finally {
      setLoading(false);
    }
  }, [activeSection, connected, currentFolder, handleUnauthorized, sortBy, sortDir, submittedQuery]);

  useEffect(() => {
    void loadSectionData();
  }, [loadSectionData]);

  const handleSelectSection = (section: TvSection) => {
    setActiveSection(section);
    setError(null);
    if (section === 'search') {
      window.setTimeout(() => searchInputRef.current?.focus(), 80);
    }
  };

  const handleOpenItem = (item: DriveItem) => {
    if (item.isFolder) {
      setActiveSection('files');
      setBreadcrumbs((prev) => {
        if (activeSection !== 'files') {
          return [
            { id: null, name: 'Raíz' },
            { id: item.id, driveId: item.driveId, name: item.name },
          ];
        }
        return [...prev, { id: item.id, driveId: item.driveId, name: item.name }];
      });
      return;
    }
    setViewerItem(item);
  };

  const handleBreadcrumbClick = (index: number) => {
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleGoUpFolder = useCallback(() => {
    if (activeSection === 'files' && breadcrumbs.length > 1) {
      setBreadcrumbs((prev) => prev.slice(0, -1));
      return true;
    }
    return false;
  }, [activeSection, breadcrumbs.length]);

  const handleSignOut = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      // Clear local state regardless
    }
    handleUnauthorized();
    setActiveSection('home');
    setBreadcrumbs([{ id: null, name: 'Raíz' }]);
  };

  const toggleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir(field === 'date' ? 'desc' : 'asc');
    }
  };

  // Spatial Android TV D-pad remote control navigation
  useEffect(() => {
    if (!connected || viewerItem) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === 'Escape' || (e.key === 'Backspace' && !isTyping)) {
        if (handleGoUpFolder()) {
          e.preventDefault();
        }
        return;
      }

      if ((e.key === 's' || e.key === 'S') && !isTyping) {
        e.preventDefault();
        setActiveSection('search');
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
        return;
      }

      if (
        isTyping ||
        !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
      ) {
        return;
      }

      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled])',
        ),
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && el.offsetParent !== null;
      });

      if (focusables.length === 0) return;

      const current = document.activeElement as HTMLElement | null;
      if (!current || !focusables.includes(current)) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }

      const originRect = current.getBoundingClientRect();
      const ox = originRect.left + originRect.width / 2;
      const oy = originRect.top + originRect.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of focusables) {
        if (el === current) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = cx - ox;
        const dy = cy - oy;

        if (e.key === 'ArrowRight' && dx <= 6) continue;
        if (e.key === 'ArrowLeft' && dx >= -6) continue;
        if (e.key === 'ArrowDown' && dy <= 6) continue;
        if (e.key === 'ArrowUp' && dy >= -6) continue;

        const isHorizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        const primary = isHorizontal ? Math.abs(dx) : Math.abs(dy);
        const secondary = isHorizontal ? Math.abs(dy) : Math.abs(dx);

        // Favor elements aligned along the same row/column
        const score = primary + secondary * 2.4;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (best) {
        e.preventDefault();
        best.focus();
        best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [connected, handleGoUpFolder, viewerItem]);

  const sortedItems = useMemo(() => {
    if (activeSection === 'files') return items; // Already sorted on server
    return items;
  }, [activeSection, items]);

  const quotaPct =
    quota && quota.total > 0 ? Math.min(100, Math.round((quota.used / quota.total) * 100)) : 0;

  if (booting) {
    return (
      <div className="min-h-screen w-full bg-[#060A12] flex flex-col items-center justify-center gap-4 text-slate-300">
        <Loader2 className="w-8 h-8 text-sky-400 animate-spin" />
        <p className="text-sm">Iniciando NubeTV...</p>
      </div>
    );
  }

  if (!connected) {
    return (
      <SignInView
        authConfig={authConfig}
        onAuthenticated={() => {
          setConnected(true);
          void checkAuthAndConfig();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen w-full flex bg-[#060A12] text-slate-100">
      <TvSidebar
        activeSection={activeSection}
        user={user}
        onSelectSection={handleSelectSection}
        onSignOut={() => void handleSignOut()}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Clean TV Header */}
        <header className="flex items-center justify-between gap-6 px-8 lg:px-10 py-6 border-b border-slate-800/70 shrink-0">
          <div className="min-w-0 flex-1 flex items-center gap-3">
            {activeSection === 'files' && breadcrumbs.length > 1 && (
              <button
                type="button"
                onClick={handleGoUpFolder}
                aria-label="Carpeta anterior"
                className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}

            {activeSection === 'files' ? (
              <nav aria-label="Ruta de carpetas" className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <div key={`${crumb.id || 'root'}-${idx}`} className="flex items-center gap-1.5 shrink-0">
                      {idx > 0 && <ChevronRight className="w-4 h-4 text-slate-600" />}
                      <button
                        type="button"
                        onClick={() => handleBreadcrumbClick(idx)}
                        className={`text-lg lg:text-2xl font-display tracking-tight whitespace-nowrap transition-colors ${
                          isLast
                            ? 'font-semibold text-white'
                            : 'font-normal text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </div>
                  );
                })}
              </nav>
            ) : (
              <h1 className="font-display text-2xl lg:text-3xl font-semibold tracking-tight text-white truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            )}
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {activeSection !== 'settings' && (
              <button
                type="button"
                onClick={() => void loadSectionData()}
                disabled={loading}
                aria-label="Actualizar"
                className="p-2.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
            <TvClock className="text-base" />
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 px-8 lg:px-10 py-8 overflow-y-auto tv-scrollbar">
          {error && (
            <div
              role="alert"
              className="mb-6 rounded-xl border border-rose-500/35 bg-rose-950/40 px-5 py-4 text-sm text-rose-200 flex items-center justify-between gap-4"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadSectionData()}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 text-xs font-medium whitespace-nowrap"
              >
                Reintentar
              </button>
            </div>
          )}

          {/* HOME SECTION */}
          {activeSection === 'home' && (
            <div className="flex flex-col gap-10 max-w-[1400px]">
              {/* Quick Access Category Tiles */}
              <section>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    {
                      id: 'files' as TvSection,
                      title: 'Mis archivos',
                      subtitle: 'Carpetas y raíz',
                      icon: FolderOpen,
                      tint: 'text-sky-400',
                    },
                    {
                      id: 'photos' as TvSection,
                      title: 'Fotos',
                      subtitle: 'Galería y presentación',
                      icon: ImageIcon,
                      tint: 'text-emerald-400',
                    },
                    {
                      id: 'videos' as TvSection,
                      title: 'Videos',
                      subtitle: 'Reproducción directa',
                      icon: Film,
                      tint: 'text-amber-400',
                    },
                    {
                      id: 'documents' as TvSection,
                      title: 'Documentos',
                      subtitle: 'PDF, Office y texto',
                      icon: FileText,
                      tint: 'text-rose-400',
                    },
                  ].map(({ id, title, subtitle, icon: Icon, tint }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSelectSection(id)}
                      className="tv-tile flex flex-col items-start gap-3 p-5 rounded-2xl bg-slate-900/70 border border-slate-800/80 hover:bg-slate-800/80 hover:border-slate-600/80 text-left"
                    >
                      <Icon className={`w-7 h-7 ${tint}`} />
                      <div>
                        <p className="font-display text-lg font-medium text-white">{title}</p>
                        <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              {/* Storage Quota Inline Strip */}
              {quota && quota.total > 0 && (
                <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 border-y border-slate-800/70">
                  <div className="flex items-center gap-3">
                    <HardDrive className="w-5 h-5 text-slate-400 shrink-0" />
                    <span className="text-sm text-slate-300 tabular-nums">
                      Almacenamiento de OneDrive: <strong className="text-white font-medium">{formatBytes(quota.used)}</strong> de {formatBytes(quota.total)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 w-full sm:w-64">
                    <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-sky-500 rounded-full transition-all"
                        style={{ width: `${quotaPct}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-400 w-10 text-right">
                      {quotaPct}%
                    </span>
                  </div>
                </section>
              )}

              {/* Recent Files */}
              <section className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-medium text-white">
                    Archivos recientes
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleSelectSection('files')}
                    className="text-sm text-sky-400 hover:text-sky-300 transition-colors"
                  >
                    Ver todos
                  </button>
                </div>

                {loading ? (
                  <SkeletonGrid viewMode="grid" />
                ) : recentItems.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-10 text-center">
                    <p className="text-base text-slate-300">No hay archivos recientes en esta cuenta.</p>
                    <button
                      type="button"
                      onClick={() => handleSelectSection('files')}
                      className="mt-4 px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors"
                    >
                      Explorar carpetas
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                    {recentItems.slice(0, 12).map((item) => (
                      <FileCard
                        key={item.id}
                        item={item}
                        viewMode="grid"
                        onOpen={handleOpenItem}
                      />
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* SEARCH BAR */}
          {activeSection === 'search' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSubmittedQuery(searchQuery.trim());
              }}
              className="mb-7 max-w-2xl flex items-center gap-3"
            >
              <div className="relative flex-1">
                <Search className="w-5 h-5 text-slate-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar fotos, videos o documentos..."
                  className="w-full pl-12 pr-10 py-3.5 rounded-xl bg-slate-900/80 border border-slate-700 text-base text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => {
                      setSearchQuery('');
                      setSubmittedQuery('');
                      setItems([]);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-6 py-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
              >
                Buscar
              </button>
            </form>
          )}

          {/* FILE / MEDIA LISTING TOOLBAR */}
          {['files', 'photos', 'videos', 'documents', 'shared', 'search'].includes(activeSection) && (
            <div className="flex flex-col gap-6 max-w-[1400px]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-slate-400 tabular-nums">
                  {loading
                    ? 'Cargando...'
                    : `${sortedItems.length} ${sortedItems.length === 1 ? 'elemento' : 'elementos'}`}
                </p>

                <div className="flex items-center gap-3">
                  {activeSection === 'files' && (
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
                      {(
                        [
                          { id: 'name' as SortField, label: 'Nombre' },
                          { id: 'date' as SortField, label: 'Fecha' },
                          { id: 'size' as SortField, label: 'Tamaño' },
                        ]
                      ).map(({ id, label }) => {
                        const active = sortBy === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            onClick={() => toggleSort(id)}
                            className={`flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            <span>{label}</span>
                            {active &&
                              (sortDir === 'asc' ? (
                                <ArrowUp className="w-3 h-3" />
                              ) : (
                                <ArrowDown className="w-3 h-3" />
                              ))}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-900 border border-slate-800">
                    <button
                      type="button"
                      onClick={() => persistViewMode('grid')}
                      aria-label="Vista en cuadrícula"
                      className={`p-1.5 rounded-md transition-colors ${
                        viewMode === 'grid'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => persistViewMode('list')}
                      aria-label="Vista en lista"
                      className={`p-1.5 rounded-md transition-colors ${
                        viewMode === 'list'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <List className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {loading ? (
                <SkeletonGrid viewMode={viewMode} />
              ) : sortedItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-12 text-center">
                  <p className="text-base text-slate-300">
                    {activeSection === 'search' && !submittedQuery
                      ? 'Escribe un término para buscar dentro de tu OneDrive.'
                      : 'No se encontraron archivos en esta sección.'}
                  </p>
                </div>
              ) : viewMode === 'list' ? (
                <div className="flex flex-col gap-2.5">
                  {sortedItems.map((item) => (
                    <FileCard
                      key={item.id}
                      item={item}
                      viewMode="list"
                      onOpen={handleOpenItem}
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {sortedItems.map((item) => (
                    <FileCard
                      key={item.id}
                      item={item}
                      viewMode="grid"
                      onOpen={handleOpenItem}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SETTINGS SECTION */}
          {activeSection === 'settings' && (
            <div className="max-w-3xl flex flex-col gap-8">
              <section className="rounded-2xl border border-slate-800 bg-slate-900/55 p-6 flex flex-col gap-4">
                <h2 className="font-display text-lg font-medium text-white">Cuenta conectada</h2>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-base font-medium text-white">
                      {user?.displayName || 'Cuenta de Microsoft'}
                    </p>
                    {user?.email && <p className="text-sm text-slate-400 mt-0.5">{user.email}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Cerrar sesión</span>
                  </button>
                </div>

                {quota && quota.total > 0 && (
                  <div className="pt-4 border-t border-slate-800 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-sm text-slate-300 tabular-nums">
                      <span>Espacio usado</span>
                      <span>
                        {formatBytes(quota.used)} / {formatBytes(quota.total)} ({quotaPct}%)
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-sky-500 rounded-full"
                        style={{ width: `${quotaPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/55 p-6 flex flex-col gap-4">
                <h2 className="font-display text-lg font-medium text-white">Preferencias de pantalla</h2>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-slate-200">Vista predeterminada</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Cuadrícula ofrece miniaturas grandes para TV; lista muestra más archivos a la vez.
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800">
                    <button
                      type="button"
                      onClick={() => persistViewMode('grid')}
                      className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors ${
                        viewMode === 'grid'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Cuadrícula
                    </button>
                    <button
                      type="button"
                      onClick={() => persistViewMode('list')}
                      className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors ${
                        viewMode === 'list'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Lista
                    </button>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/55 p-6 flex flex-col gap-3">
                <h2 className="font-display text-lg font-medium text-white">
                  Atajos del control remoto
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-300">
                  <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                    <span className="text-slate-400">Navegar</span>
                    <span className="font-mono text-xs">Flechas ▲ ▼ ◄ ►</span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                    <span className="text-slate-400">Abrir archivo o carpeta</span>
                    <span className="font-mono text-xs">OK / Enter</span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                    <span className="text-slate-400">Subir o cerrar visor</span>
                    <span className="font-mono text-xs">Atrás / ESC</span>
                  </div>
                  <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                    <span className="text-slate-400">Buscar rápido</span>
                    <span className="font-mono text-xs">Tecla S</span>
                  </div>
                </div>
              </section>

              <section className="rounded-2xl border border-slate-800 bg-slate-900/55 p-6 flex flex-col gap-4">
                <div>
                  <h2 className="font-display text-lg font-medium text-white">
                    Instalar en Android TV
                  </h2>
                  <p className="text-sm text-slate-400 mt-1">
                    Instala NubeTV directamente o genera un archivo APK gratuito desde la versión publicada.
                  </p>
                </div>
                <PWAInstallButton />
              </section>
            </div>
          )}
        </main>

        {/* Unobtrusive Remote Shortcut Bar */}
        <footer className="px-8 lg:px-10 py-3 border-t border-slate-800/70 bg-[#060A12] flex flex-wrap items-center gap-6 text-xs text-slate-500 select-none shrink-0">
          <span>▲ ▼ ◄ ► Mover</span>
          <span>OK Abrir</span>
          <span>ESC Volver</span>
          <span>S Buscar</span>
        </footer>
      </div>

      {/* Fullscreen Media & Document Lightbox */}
      {viewerItem && (
        <MediaViewerModal
          item={viewerItem}
          siblings={items}
          onClose={() => setViewerItem(null)}
          onSelectItem={(next) => setViewerItem(next)}
        />
      )}
    </div>
  );
}
