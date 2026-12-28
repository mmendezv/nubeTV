import { useEffect, useState } from 'react';

export function TvClock({ className = '' }: { className?: string }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const time = new Intl.DateTimeFormat('es', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);

  return (
    <span className={`font-mono tabular-nums tracking-tight text-slate-300 ${className}`}>
      {time}
    </span>
  );
}
