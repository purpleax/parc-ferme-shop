// A lightweight, in-character 2026 race calendar. Fictional-but-plausible — used
// only for the "Next up" banner, so it lives client-side (no endpoint needed).
interface Race {
  name: string;
  city: string;
  date: string; // ISO, race day
}

const CALENDAR_2026: Race[] = [
  { name: 'Bahrain Grand Prix', city: 'Sakhir', date: '2026-03-08' },
  { name: 'Saudi Arabian Grand Prix', city: 'Jeddah', date: '2026-03-22' },
  { name: 'Australian Grand Prix', city: 'Melbourne', date: '2026-04-05' },
  { name: 'Miami Grand Prix', city: 'Miami', date: '2026-05-03' },
  { name: 'Monaco Grand Prix', city: 'Monte Carlo', date: '2026-05-24' },
  { name: 'Canadian Grand Prix', city: 'Montréal', date: '2026-06-14' },
  { name: 'British Grand Prix', city: 'Silverstone', date: '2026-07-05' },
  { name: 'Hungarian Grand Prix', city: 'Budapest', date: '2026-07-26' },
  { name: 'Belgian Grand Prix', city: 'Spa-Francorchamps', date: '2026-08-30' },
  { name: 'Italian Grand Prix', city: 'Monza', date: '2026-09-06' },
  { name: 'Singapore Grand Prix', city: 'Marina Bay', date: '2026-09-20' },
  { name: 'United States Grand Prix', city: 'Austin', date: '2026-10-25' },
  { name: 'Brazilian Grand Prix', city: 'São Paulo', date: '2026-11-08' },
  { name: 'Abu Dhabi Grand Prix', city: 'Yas Marina', date: '2026-12-06' },
];

function nextRace(now: Date): { race: Race; days: number } | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const race of CALENDAR_2026) {
    const raceDay = new Date(`${race.date}T00:00:00`).getTime();
    if (raceDay >= today) {
      return { race, days: Math.round((raceDay - today) / 86_400_000) };
    }
  }
  return null;
}

export function RaceCalendarBanner() {
  const upcoming = nextRace(new Date());

  return (
    <div className="border-b border-line/60 bg-graphite/40">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5 text-sm sm:px-6">
        <span aria-hidden className="text-base leading-none">🏁</span>
        {upcoming ? (
          <p className="truncate text-muted">
            <span className="font-semibold tracking-wide text-accent uppercase">Next up</span>
            <span className="mx-2 text-line">·</span>
            <span className="font-medium text-snow">{upcoming.race.name}</span>
            <span className="text-muted"> — {upcoming.race.city}</span>
            <span className="mx-2 text-line">·</span>
            <span className="text-snow">
              {upcoming.days === 0 ? 'lights out today' : upcoming.days === 1 ? 'tomorrow' : `${upcoming.days} days to go`}
            </span>
          </p>
        ) : (
          <p className="truncate text-muted">
            <span className="font-semibold tracking-wide text-accent uppercase">That's a wrap</span>
            <span className="mx-2 text-line">·</span>
            <span className="text-snow">the 2026 season is done — see you on the grid next year.</span>
          </p>
        )}
      </div>
    </div>
  );
}
