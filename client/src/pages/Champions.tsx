import { useState } from 'react';
import { Counter, Marquee, Reveal, SpeedCanvas, useParallax } from '../components/fx';
import { CHAMPIONS, CHAMPIONS_MARQUEE, type Champion } from '../data/champions';

function ChampionCard({ champion, delay }: { champion: Champion; delay: number }) {
  const [open, setOpen] = useState(false);

  return (
    <Reveal delay={delay}>
      <div className="group flex h-full flex-col overflow-hidden rounded-2xl border border-line/70 bg-panel transition hover:border-accent/40">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex h-full flex-col text-left"
        >
          <div className="relative aspect-[4/5] overflow-hidden bg-graphite/60">
            <img
              src={`/api/images/champions/${champion.slug}.jpg`}
              alt={champion.name}
              loading="lazy"
              className="h-full w-full object-cover object-top grayscale transition duration-500 group-hover:grayscale-0"
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.src.endsWith('.svg')) img.src = `/api/images/champions/${champion.slug}.svg`;
              }}
            />
            <span className="absolute top-3 right-3 rounded-full bg-carbon/80 px-2.5 py-1 text-[10px] font-bold tracking-widest text-snow uppercase backdrop-blur">
              {champion.titles.length} {champion.titles.length === 1 ? 'title' : 'titles'}
            </span>
          </div>
          <div className="flex flex-1 flex-col p-5">
            <p className="text-[10px] font-semibold tracking-[0.25em] text-accent uppercase">
              {champion.titles.join(' · ')}
            </p>
            <h3 className="font-display mt-1.5 text-lg leading-tight uppercase">{champion.name}</h3>
            <p className="mt-0.5 text-[11px] text-muted">
              {champion.flag} {champion.country} · {champion.born}
              {champion.died ? `–${champion.died}` : ''}
            </p>
            <div className="mt-auto grid grid-cols-3 gap-2 border-t border-line/40 pt-4 text-center">
              <div>
                <p className="font-display text-base text-snow">{champion.titles.length}</p>
                <p className="text-[9px] font-semibold tracking-[0.15em] text-muted uppercase">Titles</p>
              </div>
              <div>
                <p className="font-display text-base text-snow">{champion.wins}</p>
                <p className="text-[9px] font-semibold tracking-[0.15em] text-muted uppercase">Wins</p>
              </div>
              <div>
                <p className="font-display text-base text-snow">{champion.poles}</p>
                <p className="text-[9px] font-semibold tracking-[0.15em] text-muted uppercase">Poles</p>
              </div>
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.2em] text-muted uppercase transition group-hover:text-accent">
              {open ? 'Close biography' : 'Read biography'}
              <svg
                width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
                className={`transition-transform duration-300 ${open ? 'rotate-180' : ''}`} aria-hidden
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
            </p>
          </div>
        </button>
        {open && (
          <div className="space-y-3 border-t border-line/40 px-5 pt-4 pb-5 text-[13px] leading-relaxed text-muted">
            <p className="text-[10px] font-semibold tracking-[0.2em] text-accent uppercase">
              Champion with {champion.titleTeams}
            </p>
            {champion.bio.map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>
        )}
      </div>
    </Reveal>
  );
}

export function Champions() {
  const parallaxRef = useParallax(20);

  return (
    <div>
      {/* ── Hero ── */}
      <section className="relative flex min-h-[55vh] items-center overflow-hidden bg-carbon">
        <div
          className="absolute inset-0 opacity-30"
          aria-hidden
          style={{ backgroundImage: 'radial-gradient(900px 500px at 60% 60%, rgba(225,6,0,0.28), transparent 65%)' }}
        />
        <SpeedCanvas className="absolute inset-0 h-full w-full" />
        <div className="relative mx-auto w-full max-w-7xl px-4 py-24 sm:px-6">
          <div ref={parallaxRef}>
            <p className="animate-fade-up flex items-center gap-3 text-[11px] font-semibold tracking-[0.35em] text-muted uppercase">
              <span className="inline-block h-px w-10 bg-accent" aria-hidden />
              The roll of honour, 1950 – present
            </p>
            <h1 className="font-display animate-fade-up mt-6 text-5xl leading-[1.04] font-bold uppercase md:text-7xl" style={{ animationDelay: '90ms' }}>
              The World<br />
              <span className="text-outline">Champions</span><span className="text-accent">.</span>
            </h1>
            <p className="animate-fade-up mt-7 max-w-xl text-base leading-relaxed text-muted" style={{ animationDelay: '180ms' }}>
              Thirty-five drivers have won the Formula 1 World Drivers' Championship.
              From Farina's inaugural crown to Norris's two-point epic — every one of
              them is here. Select a driver to read their full story.
            </p>
          </div>
        </div>

        {/* stats strip */}
        <div className="absolute inset-x-0 bottom-0 border-t border-line/60 bg-carbon/70 backdrop-blur">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 px-4 py-5 sm:px-6 md:grid-cols-4">
            {([
              [35, '', 'world champions'],
              [15, '', 'nations'],
              [7, '', 'titles — the record'],
              [76, '', 'seasons of racing'],
            ] as [number, string, string][]).map(([value, suffix, label]) => (
              <div key={label}>
                <p className="font-display text-2xl text-snow md:text-3xl">
                  <Counter value={value} suffix={suffix} />
                </p>
                <p className="mt-1 text-[10px] font-semibold tracking-[0.22em] text-muted uppercase">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Champions marquee ── */}
      <Marquee items={CHAMPIONS_MARQUEE} />

      {/* ── The grid ── */}
      <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6">
        <Reveal>
          <p className="text-[11px] font-semibold tracking-[0.3em] text-accent uppercase">Every World Champion</p>
          <h2 className="font-display mt-3 text-3xl uppercase md:text-4xl">Farina to Norris</h2>
          <p className="mt-4 mb-12 max-w-2xl text-sm leading-relaxed text-muted">
            Chronological by first title. Career statistics for active drivers are
            correct to July 2026.
          </p>
        </Reveal>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {CHAMPIONS.map((champion, i) => (
            <ChampionCard key={champion.slug} champion={champion} delay={(i % 4) * 60} />
          ))}
        </div>
      </section>
    </div>
  );
}
