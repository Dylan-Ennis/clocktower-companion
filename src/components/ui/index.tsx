import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** A centred screen with safe-area padding. */
export function Screen({ children, wide = false, className }: { children: ReactNode; wide?: boolean; className?: string }) {
  return (
    <main className={cx(
      'mx-auto flex min-h-dvh w-full flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]',
      wide ? 'max-w-5xl' : 'max-w-md',
      className,
    )}>
      {children}
    </main>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'quiet'; block?: boolean };

export function Button({ variant = 'primary', block = true, className, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      className={cx(
        'min-h-12 rounded-xl px-5 font-display text-base tracking-wider transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40',
        block && 'w-full',
        variant === 'primary' && 'border border-gold/60 bg-gradient-to-b from-blood-bright to-blood text-parchment shadow-[0_0_24px_-6px_rgb(139_26_26/0.8)] hover:border-gold',
        variant === 'ghost' && 'border border-gold/40 bg-dusk/60 text-parchment hover:border-gold/80',
        variant === 'quiet' && 'text-mist underline-offset-4 hover:text-parchment hover:underline',
        className,
      )}
    />
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-2xl border border-gold/25 bg-night/85 p-5 shadow-[0_10px_40px_-12px_rgb(0_0_0/0.8)] backdrop-blur-sm', className)}>
      {children}
    </section>
  );
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block font-display text-xs uppercase tracking-[0.2em] text-gold">
      {children}
    </label>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...rest}
      className={cx('min-h-12 w-full rounded-xl border border-gold/30 bg-ink/70 px-4 text-lg text-parchment placeholder:text-mist/60 focus:border-gold focus:outline-none', className)}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={cx('min-h-12 w-full rounded-lg border border-gold/30 bg-ink/80 px-3 text-base text-parchment focus:border-gold focus:outline-none', className)}
    >
      {children}
    </select>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="mt-3 rounded-lg border border-blood-bright/50 bg-blood/20 px-3 py-2 text-base text-parchment">{children}</p>;
}

export function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <header className="mb-6 text-center">
      <h1 className="text-2xl font-bold text-parchment sm:text-3xl">{children}</h1>
      {sub && <p className="mt-1 text-mist">{sub}</p>}
    </header>
  );
}

/** The app's mark: a clock tower under a crescent moon, gold and parchment, with a gentle candle flicker. */
export function Sigil({ size = 96, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden className={cx('flicker', className)}>
      <defs>
        <radialGradient id="sigil-glow" cx="50%" cy="55%" r="55%">
          <stop offset="0%" stopColor="#c9a227" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#c9a227" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="56" r="44" fill="url(#sigil-glow)" />
      <path d="M60 10 a13 13 0 1 0 13 17 a10 10 0 1 1 -13 -17z" fill="#efe6d2" fillOpacity="0.92" />
      <path d="M38 92 V44 L50 26 L62 44 V92 Z" fill="none" stroke="#c9a227" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="50" cy="56" r="8" fill="none" stroke="#c9a227" strokeWidth="2" />
      <path d="M50 56 V51 M50 56 L54 58" stroke="#efe6d2" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="50" cy="56" r="1.3" fill="#b3261e" />
      <path d="M45 92 V80 a5 5 0 0 1 10 0 V92" fill="none" stroke="#c9a227" strokeWidth="2" />
      <path d="M30 92 H70" stroke="#c9a227" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export const teamStyle: Record<string, string> = {
  townsfolk: 'text-azure',
  outsider: 'text-sky-300',
  minion: 'text-ember',
  demon: 'text-blood-bright',
  traveller: 'text-violet-300',
};

export const teamLabel: Record<string, string> = {
  townsfolk: 'Townsfolk',
  outsider: 'Outsider',
  minion: 'Minion',
  demon: 'Demon',
  traveller: 'Traveller',
};
