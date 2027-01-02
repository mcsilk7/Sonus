import {
  CloudOff,
  FileUp,
  Layers,
  Mic2,
  Sparkles,
  Terminal,
} from 'lucide-react';

interface FeatureCardItem {
  title: string;
  tag: string;
  description: string;
  bullets: string[];
  icon: typeof Layers;
  accent?: boolean;
}

const FEATURES: FeatureCardItem[] = [
  {
    title: '3 źródła muzyki w jednym odtwarzaczu',
    tag: 'YouTube · SoundCloud · Local',
    description:
      'Przeszukuj YouTube Music, SoundCloud i własną bibliotekę plików na serwerze (R2 / MinIO) z jednego paska — i mieszaj utwory w jednej kolejce.',
    bullets: [
      'Jednolity katalog i inteligentne cachowanie audio',
      'Automatyczna transkodacja HLS (.m3u8) bez błędów dekodera',
    ],
    icon: Layers,
    accent: true,
  },
  {
    title: 'Rekomendacje AI (LAION-CLAP + pgvector)',
    tag: '512-dim Audio Embeddings',
    description:
      'Niezależny worker ML analizuje brzmienie utworów i buduje wektor Twojego gustu, dopasowując sekcję „Dla Ciebie” oraz nieskończony Autoplay.',
    bullets: [
      'Wyszukiwanie podobieństwa akustycznego w pgvector',
      'Powrót do zapomnianych ulubionych i miksy nastrojów',
    ],
    icon: Sparkles,
  },
  {
    title: 'Tryb Offline z synchronizacją',
    tag: 'Desktop & Mobile',
    description:
      'Pobieraj pojedyncze utwory i całe playlisty razem z okładkami do pamięci urządzenia. Słuchaj w samolocie lub bez zasięgu — historia zsynchronizuje się sama.',
    bullets: [
      'Natywny protokół sonus-offline:// z przewijaniem Range',
      'Automatyczna kolejka zdarzeń dla silnika rekomendacji AI',
    ],
    icon: CloudOff,
  },
  {
    title: 'Teksty LRC, Artyści i Albumy',
    tag: 'Bogate metadane',
    description:
      'Zsynchronizowane teksty piosenek przewijające się w rytm utworu, pełne profile artystów, dyskografie albumów oraz sekcja Odkrywaj z popularnymi playlistami.',
    bullets: [
      'Podświetlane wersy LRC na komputerze, telefonie i TV',
      'Zapisywanie ulubionych artystów i albumów w bibliotece',
    ],
    icon: Mic2,
  },
  {
    title: 'Import playlist z pliku w tle',
    tag: '.csv · .m3u/.m3u8 · .json',
    description:
      'Przenieś kolekcję ze Spotify (Exportify CSV), lokalnych list M3U lub backupu JSON. Kolejka Redis Streams dopasuje nawet 500 utworów bez blokowania aplikacji.',
    bullets: [
      'Priorytet: baza lokalna → YouTube Music → opcjonalny SoundCloud',
      'Raport niedopasowanych pozycji z szybkim wyszukiwaniem ręcznym',
    ],
    icon: FileUp,
  },
  {
    title: 'Natywne wsparcie dla Arch Linux',
    tag: 'Wayland · MPRIS2 · AUR',
    description:
      'Zbudowany z myślą o Hyprland, Sway, KDE Plasma i GNOME: natywny Wayland/Ozone, pełny MPRIS2 (playerctl), System Tray, ścieżki XDG oraz paczka sonus-bin.',
    bullets: [
      'Własne flagi użytkownika w ~/.config/sonus-flags.conf',
      'Flagi CLI (--toggle, --next, --prev, --show) i etykieta PipeWire',
    ],
    icon: Terminal,
  },
];

export function FeaturesSection() {
  return (
    <section id="funkcje" className="scroll-mt-20 border-b border-sonus-border/50 py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-widest text-sonus-accent">
            Możliwości
          </p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-sonus-text sm:text-4xl">
            Wszystko, czego oczekujesz od nowoczesnego streamingu — pod Twoją kontrolą
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-sonus-secondary sm:text-base">
            Jedno spójne środowisko open-source od backendu Spring Boot i FastAPI aż po natywne
            aplikacje na komputer, telefon i telewizor.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className={`flex flex-col justify-between rounded-2xl p-6 transition hover:border-sonus-dim ${
                  item.accent ? 'sonus-card-highlight' : 'sonus-card'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-sonus-accent-border bg-sonus-accent-surface text-sonus-accent">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <span className="rounded-full border border-sonus-border bg-sonus-base/80 px-2.5 py-1 text-[11px] font-medium text-sonus-muted">
                      {item.tag}
                    </span>
                  </div>

                  <h3 className="mt-5 text-lg font-bold text-sonus-text">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-sonus-secondary">
                    {item.description}
                  </p>
                </div>

                <ul className="mt-5 space-y-2 border-t border-sonus-border/50 pt-4 text-xs text-sonus-muted">
                  {item.bullets.map((bullet) => (
                    <li key={bullet} className="flex items-start gap-2">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sonus-accent"
                        aria-hidden="true"
                      />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
