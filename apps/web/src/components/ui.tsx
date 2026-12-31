'use client';

import clsx from 'clsx';
import type { ReactNode } from 'react';

/* ------------------------------------------------------------------ layout -- */

export function Card({ children, className, as: Tag = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' }) {
  return <Tag className={clsx('card', className)}>{children}</Tag>;
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </header>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Grid({ children, cols = 4, className }: { children: ReactNode; cols?: 2 | 3 | 4; className?: string }) {
  return (
    <div
      className={clsx(
        'grid gap-4',
        cols === 2 && 'sm:grid-cols-2',
        cols === 3 && 'sm:grid-cols-2 lg:grid-cols-3',
        cols === 4 && 'sm:grid-cols-2 xl:grid-cols-4',
        className,
      )}
    >
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ status -- */

const TONES = {
  neutral: 'border-slate-200 bg-slate-50 text-slate-700',
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warn: 'border-amber-200 bg-amber-50 text-amber-800',
  danger: 'border-rose-200 bg-rose-50 text-rose-800',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
  brand: 'border-brand-100 bg-brand-50 text-brand-800',
} as const;

export type Tone = keyof typeof TONES;

export function Badge({ children, tone = 'neutral', title }: { children: ReactNode; tone?: Tone; title?: string }) {
  return (
    <span
      title={title}
      className={clsx('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium', TONES[tone])}
    >
      {children}
    </span>
  );
}

const STATUS_TONES: Record<string, Tone> = {
  APPROVED: 'ok',
  POSTED: 'ok',
  SUBMITTED: 'ok',
  PAID: 'ok',
  SETTLED: 'ok',
  MATCHED: 'ok',
  ACTIVE: 'ok',
  CALCULATED: 'info',
  NEEDS_REVIEW: 'warn',
  PARTIAL: 'warn',
  OVERDUE: 'danger',
  REJECTED: 'danger',
  OPEN: 'warn',
  DRAFT: 'neutral',
  VOID: 'neutral',
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const value = String(status ?? '—');
  return <Badge tone={STATUS_TONES[value] ?? 'neutral'}>{value.replace(/_/g, ' ').toLowerCase()}</Badge>;
}

const SEVERITY_TONES: Record<string, Tone> = { HIGH: 'danger', MEDIUM: 'warn', LOW: 'info', INFO: 'neutral' };

export function SeverityBadge({ severity }: { severity: string }) {
  return <Badge tone={SEVERITY_TONES[severity] ?? 'neutral'}>{severity.toLowerCase()}</Badge>;
}

export function Confidence({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="text-xs text-muted">—</span>;
  const dots = Math.round(Math.max(0, Math.min(1, value)) * 5);
  const tone = value >= 0.9 ? 'text-emerald-700' : value >= 0.75 ? 'text-amber-700' : 'text-rose-700';
  return (
    <span className={clsx('inline-flex items-center gap-1.5 text-xs font-medium', tone)} title={`${Math.round(value * 100)}%`}>
      <span aria-hidden className="tracking-tighter">
        {'●'.repeat(dots)}
        <span className="text-slate-300">{'●'.repeat(5 - dots)}</span>
      </span>
      {Math.round(value * 100)}%
    </span>
  );
}

/* -------------------------------------------------------------------- data -- */

export function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
  emphasis = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  emphasis?: boolean;
}) {
  return (
    <div className={clsx('card p-4', emphasis && 'ring-1 ring-brand-100')}>
      <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className={clsx('money mt-2 text-2xl font-semibold tracking-tight', tone === 'danger' ? 'text-rose-700' : 'text-ink')}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint ? <p className="max-w-md text-xs text-muted">{hint}</p> : null}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4" aria-busy="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton h-6 w-full" />
      ))}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-control border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
      {message}
    </div>
  );
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' | 'neutral' }) {
  const classes = {
    info: 'border-sky-200 bg-sky-50 text-sky-900',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    neutral: 'border-line bg-canvas text-muted',
  } as const;
  return <div className={clsx('rounded-control border px-3 py-2 text-xs leading-relaxed', classes[tone])}>{children}</div>;
}

/* ------------------------------------------------------------------ charts -- */

export function Sparkline({ points, width = 132, height = 34, label }: { points: number[]; width?: number; height?: number; label?: string }) {
  if (!points.length) return null;
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const range = max - min || 1;
  const step = points.length > 1 ? width / (points.length - 1) : width;
  const path = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${(index * step).toFixed(1)} ${(height - ((point - min) / range) * (height - 4) - 2).toFixed(1)}`)
    .join(' ');
  return (
    <svg width={width} height={height} role="img" aria-label={label ?? 'Trend'} className="text-brand">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function Bar({ value, max, tone = 'brand' }: { value: number; max: number; tone?: 'brand' | 'danger' | 'warn' }) {
  const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const colour = tone === 'danger' ? 'bg-rose-500' : tone === 'warn' ? 'bg-amber-500' : 'bg-brand';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200" role="presentation">
      <div className={clsx('h-full rounded-full', colour)} style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ tables -- */

export function Table({ head, children, caption }: { head: ReactNode[]; children: ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="table">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr>
            {head.map((cell, index) => (
              <th key={index} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ inputs -- */

export function Button({
  children,
  variant = 'primary',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  const variants = {
    primary: 'btn-primary',
    secondary: 'btn-secondary',
    ghost: 'btn-ghost',
    danger: 'btn-danger',
  } as const;
  return (
    <button className={clsx(variants[variant], className)} {...props}>
      {children}
    </button>
  );
}

export function Modal({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg rounded-card border border-line bg-white shadow-xl">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} className="btn-ghost px-2" aria-label="Close">
            ✕
          </button>
        </header>
        <div className="max-h-[60vh] overflow-y-auto px-4 py-3 text-sm">{children}</div>
        {footer ? <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {items.map(([key, value]) => (
        <div key={key} className="flex items-baseline justify-between gap-3 border-b border-line/60 py-1">
          <dt className="text-xs text-muted">{key}</dt>
          <dd className="text-sm font-medium text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
