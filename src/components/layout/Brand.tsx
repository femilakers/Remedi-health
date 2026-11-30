import { cn } from '@/lib/format';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('h-8 w-8', className)} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#0b1f3a" />
      <path d="M16 6l8 3v6c0 5.2-3.4 9.4-8 11-4.6-1.6-8-5.8-8-11V9l8-3z" fill="none" stroke="#2dd4bf" strokeWidth="2" />
      <path d="M12 16h8M16 12v8" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ dark, compact }: { dark?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark className={dark ? 'ring-1 ring-white/10 rounded-lg' : ''} />
      {!compact && (
        <div className="leading-tight">
          <p className={cn('text-sm font-semibold tracking-tight', dark ? 'text-white' : 'text-navy-900')}>ReMedi Health</p>
          <p className={cn('text-[11px]', dark ? 'text-navy-100/60' : 'text-ink-3')}>Pharmaceutical intelligence</p>
        </div>
      )}
      {compact && <p className="text-sm font-semibold text-navy-900">ReMedi Health</p>}
    </div>
  );
}
