import {
  ArrowRight,
  CloudOff,
  Download,
  Github,
  Heart,
  Laptop,
  ListMusic,
  Mic2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Smartphone,
  Sparkles,
  Tv,
  Wifi,
} from 'lucide-react';
import { LANDING_CONFIG } from '../config';

interface HeroSectionProps {
  version: string | null;
  releaseUrl: string;
  /** Optional real screenshot path (e.g. via publicAssetUrl('screenshots/desktop.png')) to replace HTML/CSS mockup */
  desktopScreenshotUrl?: string;
}

export function HeroSection({
  version,
  releaseUrl,
  desktopScreenshotUrl,
}: HeroSectionProps) {
  return (
    <section className="sonus-hero-glow relative overflow-hidden border-b border-sonus-border/50">
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-14 sm:px-6 sm:pb-24 sm:pt-20">
        {/* Top headline & CTA */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-sonus-accent-border bg-sonus-accent-surface/80 px-3.5 py-1.5 text-xs font-semibold text-sonus-accent-soft">
            <Sparkles className="h-3.5 w-3.5 text-sonus-accent" aria-hidden="true" />
            <span>
              {version ? `Wydanie ${version} już dostępne` : 'Sonus v2.0 · Self-Hosted Music Hub'}
            </span>
          </div>

          <h1 className="text-4xl font-extrabold tracking-tight text-sonus-text sm:text-5xl lg:text-6xl">
            Twoja muzyka z każdego źródła.{' '}
            <span className="bg-gradient-to-r from-sonus-accent via-sonus-accent-soft to-amber-300 bg-clip-text text-transparent">
              Na każdym urządzeniu.
            </span>
          </h1>

          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-sonus-secondary sm:text-lg">
            Self-hosted ekosystem muzyczny łączący <strong>YouTube</strong>,{' '}
            <strong>SoundCloud</strong> i <strong>lokalną bibliotekę</strong> z rekomendacjami AI,
            płynnym przełączaniem <strong>Sonus Connect 2.0</strong>, trybem Offline, aplikacją TV
            oraz natywnym wsparciem dla <strong>Arch Linux</strong>.
          </p>

          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="#pobierz"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-sonus-accent px-7 py-3.5 text-sm font-bold text-sonus-base shadow-lg shadow-sonus-accent/25 transition hover:bg-sonus-accent-hover sm:w-auto"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Pobierz Sonusa
            </a>
            <a
              href={releaseUrl || LANDING_CONFIG.githubReleasesLatestUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-sonus-border bg-sonus-surface px-6 py-3.5 text-sm font-semibold text-sonus-text transition hover:border-sonus-dim hover:bg-sonus-elevated sm:w-auto"
            >
              <Github className="h-4 w-4" aria-hidden="true" />
              Zobacz kod / Releases
              <ArrowRight className="h-4 w-4 text-sonus-muted" aria-hidden="true" />
            </a>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-sonus-muted">
            <span className="inline-flex items-center gap-1.5">
              <Laptop className="h-3.5 w-3.5 text-sonus-accent-soft" aria-hidden="true" />
              Windows &amp; Arch Linux
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Smartphone className="h-3.5 w-3.5 text-sonus-accent-soft" aria-hidden="true" />
              Android (Offline + Pilot)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Tv className="h-3.5 w-3.5 text-sonus-accent-soft" aria-hidden="true" />
              Sonus TV (PIN / QR)
            </span>
          </div>
        </div>

        {/* Product UI Showcase (HTML/CSS mockup with optional real screenshot drop-in) */}
        <div className="relative mx-auto mt-14 max-w-5xl">
          {desktopScreenshotUrl ? (
            <img
              src={desktopScreenshotUrl}
              alt="Podgląd aplikacji Sonus Desktop"
              className="w-full rounded-2xl border border-sonus-border shadow-2xl"
            />
          ) : (
            <div className="relative grid grid-cols-1 items-end gap-5 lg:grid-cols-12">
              {/* Desktop Electron Window Mockup */}
              <div
                aria-label="Podgląd interfejsu aplikacji Sonus Desktop"
                className="sonus-card overflow-hidden rounded-2xl shadow-2xl shadow-black/50 lg:col-span-9"
              >
                {/* Window bar */}
                <div className="flex items-center justify-between border-b border-sonus-border/70 bg-sonus-base/90 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-sonus-danger/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
                    <span className="h-2.5 w-2.5 rounded-full bg-sonus-success/80" />
                    <span className="ml-2 text-xs font-medium text-sonus-muted">
                      Sonus Desktop · Arch Linux (Wayland)
                    </span>
                  </div>
                  <div className="hidden items-center gap-2 text-[11px] text-sonus-muted sm:flex">
                    <span className="inline-flex items-center gap-1 rounded-full border border-sonus-accent-border bg-sonus-accent-surface px-2.5 py-0.5 text-sonus-accent-soft">
                      <Wifi className="h-3 w-3" aria-hidden="true" />
                      Connect 2.0 Aktywne
                    </span>
                  </div>
                </div>

                {/* Desktop main layout */}
                <div className="grid grid-cols-1 md:grid-cols-12">
                  {/* Sidebar */}
                  <div className="hidden border-r border-sonus-border/60 bg-sonus-base/60 p-4 md:col-span-3 md:block">
                    <div className="space-y-1 text-xs">
                      <div className="rounded-lg bg-sonus-elevated px-2.5 py-2 font-semibold text-sonus-text">
                        Start · Dla Ciebie
                      </div>
                      <div className="px-2.5 py-1.5 text-sonus-muted">Odkrywaj</div>
                      <div className="px-2.5 py-1.5 text-sonus-muted">Biblioteka</div>
                      <div className="flex items-center justify-between px-2.5 py-1.5 text-sonus-muted">
                        <span>Pobrane Offline</span>
                        <span className="rounded-full bg-sonus-control px-1.5 py-0.5 text-[10px] text-sonus-text">
                          48
                        </span>
                      </div>
                    </div>

                    <div className="mt-5 border-t border-sonus-border/50 pt-4">
                      <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-sonus-dim">
                        Twoje playlisty
                      </p>
                      <div className="mt-2 space-y-1.5 px-2 text-xs text-sonus-secondary">
                        <div className="truncate">Nocna jazda (Import CSV)</div>
                        <div className="truncate">Synthwave &amp; Focus</div>
                        <div className="truncate">Ulubione utwory</div>
                      </div>
                    </div>

                    <div className="mt-5 flex items-center gap-1.5 rounded-lg border border-sonus-border/60 bg-sonus-surface px-2.5 py-1.5 text-[11px] text-sonus-muted">
                      <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Tryb Offline: Gotowy
                    </div>
                  </div>

                  {/* Center Now Playing + Queue */}
                  <div className="p-4 sm:p-5 md:col-span-5">
                    <div className="flex items-center gap-3.5">
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sonus-accent via-orange-500 to-purple-900 shadow-lg shadow-sonus-accent/20">
                        <ListMusic className="h-7 w-7 text-sonus-base" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <span className="inline-block rounded-md bg-sonus-accent/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sonus-accent-soft">
                          AI · pgvector 96%
                        </span>
                        <p className="mt-1 truncate text-base font-bold text-sonus-text">
                          Midnight City
                        </p>
                        <p className="truncate text-xs text-sonus-muted">
                          M83 · Hurry Up, We&apos;re Dreaming
                        </p>
                      </div>
                    </div>

                    {/* Mini queue */}
                    <div className="mt-5 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-sonus-dim">
                        Następne w kolejce
                      </p>
                      {[
                        { title: 'Nightcall', artist: 'Kavinsky', src: 'LOCAL', dur: '4:18' },
                        { title: 'Instant Crush', artist: 'Daft Punk', src: 'YOUTUBE', dur: '5:37' },
                        { title: 'Resonance', artist: 'HOME', src: 'SOUNDCLOUD', dur: '3:32' },
                      ].map((row) => (
                        <div
                          key={row.title}
                          className="flex items-center justify-between rounded-lg bg-sonus-base/60 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-sonus-text">{row.title}</p>
                            <p className="truncate text-[11px] text-sonus-muted">{row.artist}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="rounded bg-sonus-control px-1.5 py-0.5 text-[9px] font-semibold text-sonus-secondary">
                              {row.src}
                            </span>
                            <span className="tabular-nums text-[11px] text-sonus-dim">
                              {row.dur}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right Synced LRC Lyrics Pane */}
                  <div className="border-t border-sonus-border/60 bg-sonus-base/40 p-4 sm:p-5 md:col-span-4 md:border-l md:border-t-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sonus-accent-soft">
                      <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Tekst LRC na żywo
                    </div>
                    <div className="mt-3 space-y-2.5 text-sm leading-snug">
                      <p className="text-sonus-dim">Waiting in a car</p>
                      <p className="text-sonus-dim">Waiting for a ride in the dark</p>
                      <p className="font-bold text-sonus-text">
                        The night city grows, look and see her eyes, they glow
                      </p>
                      <p className="text-sonus-muted">Waiting in a car</p>
                      <p className="text-sonus-dim">Waiting for the right time</p>
                    </div>
                  </div>
                </div>

                {/* Desktop Player Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sonus-border/70 bg-sonus-base/95 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <Heart className="h-4 w-4 fill-sonus-accent text-sonus-accent" aria-hidden="true" />
                    <span className="text-xs font-semibold text-sonus-text">Midnight City</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <SkipBack className="h-4 w-4 text-sonus-secondary" aria-hidden="true" />
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sonus-accent text-sonus-base">
                      <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                    </span>
                    <SkipForward className="h-4 w-4 text-sonus-secondary" aria-hidden="true" />
                  </div>
                  <div className="hidden w-40 items-center gap-2 sm:flex">
                    <span className="text-[10px] tabular-nums text-sonus-dim">1:42</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sonus-control">
                      <div className="h-full w-2/5 rounded-full bg-sonus-accent" />
                    </div>
                    <span className="text-[10px] tabular-nums text-sonus-dim">4:03</span>
                  </div>
                </div>
              </div>

              {/* Mobile Remote Companion Mockup */}
              <div
                aria-label="Podgląd aplikacji Sonus Mobile jako pilota"
                className="sonus-card-highlight mx-auto w-full max-w-[270px] rounded-[28px] p-4 shadow-2xl shadow-black/60 lg:col-span-3 lg:max-w-none"
              >
                <div className="mx-auto mb-3 h-1 w-12 rounded-full bg-sonus-border" />
                <div className="flex items-center justify-between text-[11px] text-sonus-accent-soft">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <span className="h-2 w-2 rounded-full bg-sonus-success" />
                    Pilot LTE
                  </span>
                  <span className="text-sonus-muted">Sonus Mobile</span>
                </div>

                <div className="mt-3 flex aspect-square items-center justify-center rounded-2xl bg-gradient-to-br from-sonus-accent/90 via-rose-500/80 to-indigo-950 p-4 shadow-inner">
                  <div className="text-center">
                    <p className="text-xs font-bold uppercase tracking-widest text-sonus-base/80">
                      Odtwarzanie na
                    </p>
                    <p className="mt-1 text-base font-extrabold text-sonus-base">
                      Arch Desktop
                    </p>
                  </div>
                </div>

                <div className="mt-3">
                  <p className="truncate text-sm font-bold text-sonus-text">Midnight City</p>
                  <p className="truncate text-xs text-sonus-muted">M83</p>
                </div>

                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sonus-control">
                  <div className="h-full w-2/5 rounded-full bg-sonus-accent" />
                </div>

                <div className="mt-4 flex items-center justify-around">
                  <SkipBack className="h-4 w-4 text-sonus-secondary" aria-hidden="true" />
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sonus-accent text-sonus-base">
                    <Play className="ml-0.5 h-4 w-4 fill-current" aria-hidden="true" />
                  </span>
                  <SkipForward className="h-4 w-4 text-sonus-secondary" aria-hidden="true" />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
