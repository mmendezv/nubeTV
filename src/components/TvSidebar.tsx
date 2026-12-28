import type { ComponentType } from 'react';
import {
  Cloud,
  FileText,
  Film,
  FolderOpen,
  Home,
  Image as ImageIcon,
  LogOut,
  Search,
  Settings,
  Users,
} from 'lucide-react';
import type { TvSection, UserProfile } from '../types.ts';

interface NavEntry {
  id: TvSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavEntry[] = [
  { id: 'home', label: 'Inicio', icon: Home },
  { id: 'files', label: 'Mis archivos', icon: FolderOpen },
  { id: 'photos', label: 'Fotos', icon: ImageIcon },
  { id: 'videos', label: 'Videos', icon: Film },
  { id: 'documents', label: 'Documentos', icon: FileText },
  { id: 'shared', label: 'Compartidos', icon: Users },
  { id: 'search', label: 'Buscar', icon: Search },
  { id: 'settings', label: 'Ajustes', icon: Settings },
];

interface TvSidebarProps {
  activeSection: TvSection;
  user: UserProfile | null;
  onSelectSection: (section: TvSection) => void;
  onSignOut: () => void;
}

export function TvSidebar({
  activeSection,
  user,
  onSelectSection,
  onSignOut,
}: TvSidebarProps) {
  return (
    <aside
      aria-label="Navegación principal"
      className="flex flex-col w-60 xl:w-64 shrink-0 border-r border-slate-800/80 bg-[#080D18] px-4 py-7 select-none"
    >
      <div className="flex items-center gap-3 px-3 mb-9">
        <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-sky-500/15 text-sky-400">
          <Cloud className="w-5 h-5" />
        </div>
        <span className="font-display text-xl font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          NubeTV
        </span>
      </div>

      <nav className="flex-1 flex flex-col gap-1" data-tv-zone="sidebar">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeSection === id;
          return (
            <button
              key={id}
              type="button"
              data-tv-nav={id}
              onClick={() => onSelectSection(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex items-center gap-3.5 w-full px-3.5 py-3 rounded-xl text-left text-[15px] font-medium whitespace-nowrap transition-all duration-150 focus-visible:outline-2 focus-visible:outline-sky-400 focus-visible:outline-offset-2 ${
                isActive
                  ? 'bg-slate-800/90 text-white'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
              }`}
            >
              <Icon
                className={`w-5 h-5 shrink-0 transition-colors ${
                  isActive ? 'text-sky-400' : 'text-slate-500 group-hover:text-slate-300'
                }`}
              />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="pt-5 mt-5 border-t border-slate-800/80">
        {user && (
          <div className="px-3 mb-3">
            <p className="text-sm font-medium text-slate-200 truncate">{user.displayName}</p>
            {user.email && (
              <p className="text-xs text-slate-500 truncate mt-0.5">{user.email}</p>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={onSignOut}
          className="flex items-center gap-3 w-full px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Cerrar sesión</span>
        </button>
      </div>
    </aside>
  );
}
