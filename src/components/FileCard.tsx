import { useState } from 'react';
import {
  Archive,
  File,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  Image as ImageIcon,
  Music,
  Presentation,
} from 'lucide-react';
import type { DriveItem, MediaCategory, ViewMode } from '../types.ts';
import {
  buildThumbnailUrl,
  formatBytes,
  formatDateShort,
  formatDuration,
  getCategoryLabel,
} from '../lib/format.ts';

function CategoryVisual({ category }: { category: MediaCategory }) {
  const map: Record<MediaCategory, { icon: typeof Folder; color: string }> = {
    folder: { icon: Folder, color: 'text-sky-400' },
    image: { icon: ImageIcon, color: 'text-emerald-400' },
    video: { icon: Film, color: 'text-amber-400' },
    audio: { icon: Music, color: 'text-indigo-300' },
    pdf: { icon: FileText, color: 'text-rose-400' },
    document: { icon: FileText, color: 'text-blue-400' },
    spreadsheet: { icon: FileSpreadsheet, color: 'text-emerald-400' },
    presentation: { icon: Presentation, color: 'text-orange-400' },
    text: { icon: FileCode2, color: 'text-slate-300' },
    archive: { icon: Archive, color: 'text-amber-300' },
    other: { icon: File, color: 'text-slate-400' },
  };
  const { icon: Icon, color } = map[category] || map.other;
  return <Icon className={`w-10 h-10 ${color}`} />;
}

interface FileCardProps {
  item: DriveItem;
  viewMode: ViewMode;
  onOpen: (item: DriveItem) => void;
}

export function FileCard({ item, viewMode, onOpen }: FileCardProps) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const showThumb = item.hasThumbnail && !thumbFailed && !item.isFolder;

  const metaParts: string[] = [];
  if (item.isFolder) {
    const count = item.childCount ?? 0;
    metaParts.push(`${count} ${count === 1 ? 'elemento' : 'elementos'}`);
  } else {
    metaParts.push(getCategoryLabel(item.category));
    if (item.durationMs) {
      metaParts.push(formatDuration(item.durationMs));
    } else if (item.size > 0) {
      metaParts.push(formatBytes(item.size));
    }
  }
  const dateText = formatDateShort(item.lastModifiedDateTime);
  if (dateText) metaParts.push(dateText);

  if (viewMode === 'list') {
    return (
      <button
        type="button"
        data-tv-card={item.id}
        onClick={() => onOpen(item)}
        className="tv-tile w-full flex items-center gap-4 px-4 py-3 rounded-xl bg-slate-900/55 border border-slate-800/80 hover:bg-slate-800/75 hover:border-slate-700 text-left focus-visible:bg-slate-800"
      >
        <div className="w-12 h-12 rounded-lg overflow-hidden bg-slate-950/90 flex items-center justify-center shrink-0">
          {showThumb ? (
            <img
              src={buildThumbnailUrl(item.id, item.driveId, 'medium')}
              alt={item.name}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setThumbFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="scale-65">
              <CategoryVisual category={item.category} />
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-[15px] font-medium text-slate-100 truncate">{item.name}</p>
          <p className="text-[13px] text-slate-400 truncate mt-0.5 tabular-nums">
            {metaParts.join(' · ')}
          </p>
        </div>

        <div className="hidden sm:block text-right shrink-0 w-24 text-[13px] text-slate-400 font-mono tabular-nums">
          {item.isFolder ? '—' : formatBytes(item.size)}
        </div>

        <div className="hidden md:block text-right shrink-0 w-28 text-[13px] text-slate-500 tabular-nums">
          {dateText || '—'}
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-tv-card={item.id}
      onClick={() => onOpen(item)}
      className="tv-tile group flex flex-col w-full rounded-2xl overflow-hidden bg-slate-900/65 border border-slate-800/80 hover:border-slate-600/80 text-left focus-visible:bg-slate-800/90"
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0B1220] flex items-center justify-center">
        {showThumb ? (
          <img
            src={buildThumbnailUrl(item.id, item.driveId, 'large')}
            alt={item.name}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setThumbFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-4">
            <CategoryVisual category={item.category} />
            {item.extension && !item.isFolder && (
              <span className="text-xs font-mono text-slate-500 tracking-wide">
                .{item.extension}
              </span>
            )}
          </div>
        )}
        {item.category === 'video' && item.durationMs ? (
          <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex items-end justify-end px-3 pb-2">
            <span className="text-xs font-mono tabular-nums text-white font-medium">
              {formatDuration(item.durationMs)}
            </span>
          </div>
        ) : null}
      </div>

      <div className="px-4 py-3.5 flex flex-col gap-1 min-w-0 w-full">
        <p className="text-[15px] font-medium text-slate-100 truncate leading-snug">
          {item.name}
        </p>
        <p className="text-[12.5px] text-slate-400 truncate tabular-nums">
          {metaParts.join(' · ')}
        </p>
      </div>
    </button>
  );
}
