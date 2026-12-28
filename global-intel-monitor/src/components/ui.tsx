'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { FeedStatus } from '@/lib/types';

export function StatusPill({ status, className }: { status: FeedStatus | 'LOADING' | 'CLOSED'; className?: string }) {
  const styles: Record<string, string> = {
    LIVE: 'border-up/50 text-up bg-up/10',
    CACHED: 'border-warn/50 text-warn bg-warn/10',
    DOWN: 'border-threat/50 text-threat bg-threat/10',
    CLOSED: 'border-edge text-muted bg-panel2',
    LOADING: 'border-edge text-muted bg-panel2',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-sm border px-1.5 py-px font-mono text-[9px] font-semibold tracking-wider', styles[status], className)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', status === 'LIVE' ? 'bg-up animate-blink' : status === 'CACHED' ? 'bg-warn' : status === 'DOWN' ? 'bg-threat' : 'bg-muted')} />
      {status}
    </span>
  );
}

export function Panel({ title, right, children, className, bodyClassName }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('flex min-h-0 flex-col rounded border border-edge bg-panel', className)}>
      <header className="flex items-center justify-between gap-2 border-b border-edge px-3 py-2">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-300">{title}</h2>
        {right}
      </header>
      <div className={cn('min-h-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  );
}

export function Pill({ active, onClick, children, color }: { active: boolean; onClick: () => void; children: ReactNode; color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'whitespace-nowrap rounded-sm border px-2 py-1 font-mono text-[10px] font-semibold tracking-wider transition-colors',
        active ? 'border-cyan/70 bg-cyan/10 text-cyan' : 'border-edge bg-panel2/60 text-slate-400 hover:border-slate-500 hover:text-slate-200',
      )}
      style={active && color ? { borderColor: color, color, backgroundColor: `${color}1A` } : undefined}
    >
      {children}
    </button>
  );
}

export function SeverityGauge({ value }: { value: number }) {
  const color = value >= 8 ? '#FF3B5C' : value >= 6 ? '#F59E0B' : value >= 4 ? '#00F0FF' : '#64748B';
  return (
    <div className="flex items-center gap-2">
      <div className="flex gap-0.5">
        {Array.from({ length: 10 }, (_, i) => (
          <span key={i} className="h-3 w-2 rounded-[1px]" style={{ backgroundColor: i < value ? color : '#1E293B' }} />
        ))}
      </div>
      <span className="font-mono text-xs font-bold" style={{ color }}>
        {value}/10
      </span>
    </div>
  );
}
