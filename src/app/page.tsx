import Link from 'next/link';
import { Sky } from '@/components/sky/Sky';
import { Screen, Sigil } from '@/components/ui';

export default function Home() {
  return (
    <Screen>
      <Sky kind="night" />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Sigil size={132} />
        <h1 className="mt-6 text-3xl font-bold leading-tight text-parchment">
          Clocktower
          <span className="block text-gold">Companion</span>
        </h1>
        <p className="mt-3 max-w-xs text-mist">Keep your eyes open. The night happens on your phone.</p>
      </div>
      <nav className="flex flex-col gap-3">
        <Link href="/join" className="flex min-h-14 items-center justify-center rounded-xl border border-gold/60 bg-gradient-to-b from-blood-bright to-blood font-display text-lg tracking-wider text-parchment shadow-[0_0_28px_-6px_rgb(139_26_26/0.9)]">
          Join a game
        </Link>
        <Link href="/st" className="flex min-h-14 items-center justify-center rounded-xl border border-gold/40 bg-dusk/60 font-display text-lg tracking-wider text-parchment">
          I&apos;m the Storyteller
        </Link>
        <p className="mt-4 text-center text-xs text-mist/70">
          A fan-made companion for in-person Blood on the Clocktower. Not affiliated with The Pandemonium Institute.
        </p>
      </nav>
    </Screen>
  );
}
