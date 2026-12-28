'use client';

import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useIntel } from './IntelProvider';
import { Sparkline } from './Sparkline';
import { StatusPill } from './ui';
import { useNow } from '@/hooks/useNow';
import { cn, fmtPrice, fmtSigned } from '@/lib/utils';
import type { Quote } from '@/lib/types';

function Ticker({ q }: { q: Quote }) {
  const pos = !q.changePct ? null : q.changePct >= 0;
  const dp = q.dp ?? (q.key === 'BTC' ? 0 : q.key === 'DXY' ? 3 : 2);
  return (
    <div
      className={cn('flex min-w-[230px] flex-1 items-center justify-between gap-3 rounded border bg-panel px-3 py-2', q.volatilityAlert ? 'border-warn/60' : 'border-edge')}
      title={`${q.marketClosed ? 'Market closed: last price shown · ' : ''}${q.source} · change basis: ${q.changeBasis || 'n/a'}${q.volatilityReason ? ' · ' + q.volatilityReason : ''}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] font-bold tracking-[0.16em] text-slate-300">{q.label}</span>
          <StatusPill status={q.marketClosed ? 'CLOSED' : q.status} />
          {q.volatilityAlert && (
            <span className="inline-flex items-center gap-0.5 rounded-sm border border-warn/60 bg-warn/10 px-1 py-px font-mono text-[9px] font-bold text-warn">
              <AlertTriangle className="h-2.5 w-2.5" /> VOL
            </span>
          )}
        </div>
        <div className="font-mono text-[9px] text-muted">{q.symbol}</div>
        <div className="mt-0.5 font-mono text-lg font-bold leading-tight text-slate-50">
          {q.unit}
          {fmtPrice(q.price, dp)}
        </div>
        <div className={cn('font-mono text-[11px] font-semibold', pos == null ? 'text-muted' : pos ? 'text-up' : 'text-threat')}>
          {fmtSigned(q.change, dp)} ({fmtSigned(q.changePct, 2, '%')})
        </div>
      </div>
      <Sparkline data={q.sparkline} positive={pos} />
    </div>
  );
}

export function TelemetryBar() {
  const { markets } = useIntel();
  const now = useNow(1000);
  const secs = markets.nextAt && now ? Math.max(0, Math.ceil((markets.nextAt - now) / 1000)) : null;
  const quotes = markets.data?.quotes ?? [];

  return (
    <div className="sticky top-0 z-30 border-b border-edge bg-obsidian/95 px-4 py-2 backdrop-blur">
      <div className="flex items-stretch gap-2 overflow-x-auto">
        {quotes.length
          ? quotes.map((q) => <Ticker key={q.key} q={q} />)
          : Array.from({ length: 5 }, (_, i) => <div key={i} className="h-[78px] min-w-[230px] flex-1 animate-pulse rounded border border-edge bg-panel" />)}
        <div className="flex min-w-[96px] flex-col items-center justify-center rounded border border-edge bg-panel px-2 font-mono">
          <span className="text-[9px] tracking-[0.16em] text-muted">NEXT SWEEP</span>
          <span className="text-lg font-bold text-cyan" suppressHydrationWarning>
            {secs == null ? '--' : `${secs}s`}
          </span>
          <button type="button" onClick={markets.refresh} className="flex items-center gap-1 text-[9px] text-slate-400 hover:text-cyan">
            <RefreshCw className={cn('h-2.5 w-2.5', markets.loading && 'animate-spin')} /> NOW
          </button>
        </div>
      </div>
      {markets.error && <p className="mt-1 font-mono text-[10px] text-threat">Market sweep failed: {markets.error} — showing last known quotes.</p>}
    </div>
  );
}
