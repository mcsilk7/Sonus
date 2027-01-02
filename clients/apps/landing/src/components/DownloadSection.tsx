import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Info,
  Laptop,
  Monitor,
  ShieldCheck,
  Smartphone,
  Terminal,
  Tv,
} from 'lucide-react';
import { LANDING_CONFIG } from '../config';
import {
  formatFileSize,
  formatPolishDate,
  type ReleaseFetchResult,
  type UserPlatform,
} from '../lib/releases';

interface DownloadSectionProps {
  release: ReleaseFetchResult | null;
  loading: boolean;
  detectedPlatform: UserPlatform;
}

type AurHelper = 'yay' | 'paru';

function RecommendedBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sonus-accent px-2.5 py-0.5 text-[11px] font-bold text-sonus-base">
      Polecane dla Ciebie
    </span>
  );
}

export function DownloadSection({
  release,
  loading,
  detectedPlatform,
}: DownloadSectionProps) {
  const [aurHelper, setAurHelper] = useState<AurHelper>('yay');
  const [copiedAur, setCopiedAur] = useState(false);
  const [androidTipOpen, setAndroidTipOpen] = useState(false);
  const [tvTipOpen, setTvTipOpen] = useState(false);

  const fallbackUrl = release?.releaseUrl || LANDING_CONFIG.githubReleasesLatestUrl;
  const assets = release?.assets;
  const publishedDate = formatPolishDate(release?.publishedAt);
  const aurCommand = `${aurHelper} -S ${LANDING_CONFIG.aurPackage}`;

  const handleCopyAur = async () => {
    try {
      await navigator.clipboard.writeText(aurCommand);
      setCopiedAur(true);
      window.setTimeout(() => setCopiedAur(false), 2000);
    } catch {
      // Fallback for non-HTTPS local preview if clipboard API is unavailable
      setCopiedAur(false);
    }
  };

  const fallbackBannerText = (() => {
    if (!release || release.status !== 'fallback') return null;
    switch (release.fallbackReason) {
      case 'unconfigured':
        return 'Repozytorium GitHub nie zostało jeszcze skonfigurowane w zmiennych środowiskowych — przyciski kierują do strony Releases.';
      case 'rate_limited':
        return 'Chwilowo osiągnięto limit zapytań GitHub API — sprawdź listę plików bezpośrednio na stronie wydania.';
      case 'not_found':
        return 'Brak opublikowanego wydania (Release) w repozytorium — sprawdź stronę Releases na GitHubie.';
      default:
        return 'Nie udało się pobrać metadanych najnowszego wydania — wszystkie pliki są dostępne bezpośrednio w GitHub Releases.';
    }
  })();

  const isWinRec = detectedPlatform === 'windows';
  const isLinuxRec = detectedPlatform === 'linux';
  const isAndroidRec = detectedPlatform === 'android';
  const isTvRec = detectedPlatform === 'tv';

  return (
    <section id="pobierz" className="scroll-mt-20 border-b border-sonus-border/50 py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-widest text-sonus-accent">
              Centrum Pobrań
            </p>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-sonus-text sm:text-4xl">
              Pobierz Sonusa na swoje urządzenia
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-sonus-secondary sm:text-base">
              Wszystkie pakiety pochodzą bezpośrednio z oficjalnych wydań GitHub Releases.
              Zaloguj się tym samym kontem na komputerze, telefonie i telewizorze.
            </p>
          </div>

          {/* Release Metadata Pill */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {loading ? (
              <span className="rounded-full border border-sonus-border bg-sonus-surface px-3.5 py-2 text-sonus-muted">
                Sprawdzanie najnowszego wydania…
              </span>
            ) : (
              <>
                {release?.version && (
                  <span className="rounded-full border border-sonus-accent-border bg-sonus-accent-surface px-3.5 py-1.5 font-bold text-sonus-accent-soft">
                    Wersja {release.version}
                    {publishedDate ? ` · ${publishedDate}` : ''}
                  </span>
                )}
                <a
                  href={fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-sonus-border bg-sonus-surface px-3.5 py-1.5 font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
                >
                  Release Notes
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                {assets?.checksums && (
                  <a
                    href={assets.checksums.browser_download_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-sonus-border bg-sonus-surface px-3.5 py-1.5 font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-sonus-success" aria-hidden="true" />
                    SHA256
                  </a>
                )}
              </>
            )}
          </div>
        </div>

        {fallbackBannerText && (
          <div
            role="status"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-sonus-border bg-sonus-surface/80 px-4 py-3 text-xs text-sonus-secondary"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-sonus-accent-soft" aria-hidden="true" />
            <span>{fallbackBannerText}</span>
          </div>
        )}

        {/* 4 Platform Cards */}
        <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* 1. WINDOWS */}
          <article
            className={`flex flex-col justify-between rounded-2xl p-6 ${
              isWinRec ? 'sonus-card-highlight' : 'sonus-card'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sonus-control text-sonus-accent">
                    <Monitor className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-sonus-text">Windows</h3>
                    <p className="text-xs text-sonus-muted">Windows 10 / 11 · x64 (NSIS + Portable)</p>
                  </div>
                </div>
                {isWinRec && <RecommendedBadge />}
              </div>

              <p className="mt-4 text-sm leading-relaxed text-sonus-secondary">
                Pełny klient desktopowy z trybem Offline, importem playlist z plików, ikoną w
                zasobniku oraz synchronizacją Sonus Connect 2.0.
              </p>

              <div className="mt-5 flex flex-wrap gap-2.5">
                <a
                  href={assets?.windowsInstaller?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-sonus-accent px-5 py-2.5 text-sm font-bold text-sonus-base transition hover:bg-sonus-accent-hover"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {assets?.windowsInstaller
                    ? `Pobierz instalator (.exe)${
                        formatFileSize(assets.windowsInstaller.size)
                          ? ` · ${formatFileSize(assets.windowsInstaller.size)}`
                          : ''
                      }`
                    : 'Pobierz dla Windows (.exe)'}
                </a>

                {assets?.windowsPortable && (
                  <a
                    href={assets.windowsPortable.browser_download_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-full border border-sonus-border bg-sonus-base px-4 py-2.5 text-xs font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
                  >
                    Wersja Portable (.exe)
                  </a>
                )}
              </div>
            </div>

            <p className="mt-5 border-t border-sonus-border/50 pt-4 text-xs leading-relaxed text-sonus-muted">
              <strong className="text-sonus-secondary">SmartScreen:</strong> jako niezależny projekt
              open-source bez płatnego certyfikatu EV, Windows może wyświetlić ostrzeżenie przy
              pierwszym uruchomieniu — kliknij <em>Więcej informacji → Uruchom mimo to</em>.
            </p>
          </article>

          {/* 2. ARCH LINUX + OTHER LINUX */}
          <article
            className={`flex flex-col justify-between rounded-2xl p-6 ${
              isLinuxRec ? 'sonus-card-highlight' : 'sonus-card'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sonus-control text-sonus-accent">
                    <Terminal className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-sonus-text">Arch Linux &amp; Linux</h3>
                    <p className="text-xs text-sonus-muted">
                      x64 · Wayland / Ozone · PipeWire · MPRIS2 · AUR
                    </p>
                  </div>
                </div>
                {isLinuxRec && <RecommendedBadge />}
              </div>

              {/* AUR Copy Command Block */}
              <div className="mt-4 rounded-xl border border-sonus-border bg-sonus-base p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-sonus-muted">
                    Instalacja z AUR
                  </span>
                  <div
                    role="group"
                    aria-label="Wybierz helper AUR"
                    className="inline-flex rounded-full border border-sonus-border bg-sonus-surface p-0.5 text-[11px]"
                  >
                    {(['yay', 'paru'] as const).map((helper) => (
                      <button
                        key={helper}
                        type="button"
                        onClick={() => setAurHelper(helper)}
                        className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                          aurHelper === helper
                            ? 'bg-sonus-accent text-sonus-base'
                            : 'text-sonus-muted hover:text-sonus-text'
                        }`}
                      >
                        {helper}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-sonus-surface px-3 py-2">
                  <code className="overflow-x-auto font-mono text-xs text-sonus-text">
                    {aurCommand}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyAur()}
                    aria-label={`Skopiuj komendę ${aurCommand}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sonus-border bg-sonus-elevated px-2.5 py-1 text-[11px] font-semibold text-sonus-text transition hover:border-sonus-accent"
                  >
                    {copiedAur ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-sonus-success" aria-hidden="true" />
                        Skopiowano!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        Kopiuj
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Direct binary downloads */}
              <div className="mt-4 flex flex-wrap gap-2">
                <a
                  href={assets?.archPacman?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full bg-sonus-accent px-4 py-2 text-xs font-bold text-sonus-base transition hover:bg-sonus-accent-hover"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Pobierz .pacman
                  {assets?.archPacman && formatFileSize(assets.archPacman.size)
                    ? ` (${formatFileSize(assets.archPacman.size)})`
                    : ''}
                </a>

                <a
                  href={assets?.archTarGz?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-sonus-border bg-sonus-base px-3.5 py-2 text-xs font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
                >
                  Archiwum .tar.gz
                </a>

                <a
                  href={assets?.linuxAppImage?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-sonus-border bg-sonus-base px-3.5 py-2 text-xs font-semibold text-sonus-secondary transition hover:border-sonus-dim hover:text-sonus-text"
                >
                  <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                  Inne distro (.AppImage)
                </a>
              </div>
            </div>

            <p className="mt-5 border-t border-sonus-border/50 pt-4 text-xs leading-relaxed text-sonus-muted">
              Obsługuje <code className="font-mono text-sonus-secondary">playerctl -p sonus</code>,
              flagi CLI (<code className="font-mono text-sonus-secondary">sonus --toggle</code>)
              oraz własne flagi Electrona w{' '}
              <code className="font-mono text-sonus-secondary">~/.config/sonus-flags.conf</code>.
            </p>
          </article>

          {/* 3. ANDROID MOBILE */}
          <article
            className={`flex flex-col justify-between rounded-2xl p-6 ${
              isAndroidRec ? 'sonus-card-highlight' : 'sonus-card'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sonus-control text-sonus-accent">
                    <Smartphone className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-sonus-text">Android (Mobile)</h3>
                    <p className="text-xs text-sonus-muted">Android 8.0+ · arm64-v8a (.apk)</p>
                  </div>
                </div>
                {isAndroidRec && <RecommendedBadge />}
              </div>

              <p className="mt-4 text-sm leading-relaxed text-sonus-secondary">
                Natywny odtwarzacz w tle (ekran blokady, Bluetooth w aucie), pobieranie Offline,
                import playlist z pamięci telefonu oraz pilot Sonus Connect 2.0 działający przez
                Wi-Fi i LTE.
              </p>

              <div className="mt-5 flex flex-wrap gap-2.5">
                <a
                  href={assets?.androidMobileApk?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-sonus-accent px-5 py-2.5 text-sm font-bold text-sonus-base transition hover:bg-sonus-accent-hover"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {assets?.androidMobileApk
                    ? `Pobierz Android (.apk)${
                        formatFileSize(assets.androidMobileApk.size)
                          ? ` · ${formatFileSize(assets.androidMobileApk.size)}`
                          : ''
                      }`
                    : 'Pobierz na Androida (.apk)'}
                </a>
              </div>
            </div>

            <div className="mt-5 border-t border-sonus-border/50 pt-3">
              <button
                type="button"
                aria-expanded={androidTipOpen}
                onClick={() => setAndroidTipOpen((prev) => !prev)}
                className="flex w-full items-center justify-between text-left text-xs font-semibold text-sonus-secondary transition hover:text-sonus-text"
              >
                <span>Jak zainstalować plik .apk? („Nieznane źródła”)</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${androidTipOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {androidTipOpen && (
                <ol className="mt-2.5 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-sonus-muted">
                  <li>Pobierz plik `.apk` bezpośrednio na telefon i stuknij go na pasku powiadomień.</li>
                  <li>
                    Jeśli Android zapyta o uprawnienie, włącz opcję{' '}
                    <em>Zezwalaj na instalację z tego źródła</em> dla swojej przeglądarki lub
                    menedżera plików.
                  </li>
                  <li>Po instalacji zaloguj się adresem swojego serwera Sonus.</li>
                </ol>
              )}
            </div>
          </article>

          {/* 4. TELEWIZOR (TV) */}
          <article
            className={`flex flex-col justify-between rounded-2xl p-6 ${
              isTvRec ? 'sonus-card-highlight' : 'sonus-card'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-sonus-control text-sonus-accent">
                    <Tv className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-sonus-text">Telewizor (Sonus TV)</h3>
                    <p className="text-xs text-sonus-muted">
                      Android TV / Google TV (.apk) · Logowanie PIN / QR
                    </p>
                  </div>
                </div>
                {isTvRec && <RecommendedBadge />}
              </div>

              <p className="mt-4 text-sm leading-relaxed text-sonus-secondary">
                Interfejs 10-foot zaprojektowany pod pilota D-pad, pełnoekranowy widok{' '}
                <em>Now Playing</em> z tekstem LRC oraz błyskawiczne parowanie kodem{' '}
                <strong>PIN / QR</strong> bez wpisywania hasła pilotem.
              </p>

              <div className="mt-5 flex flex-wrap gap-2.5">
                <a
                  href={assets?.androidTvApk?.browser_download_url ?? fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-sonus-accent px-5 py-2.5 text-sm font-bold text-sonus-base transition hover:bg-sonus-accent-hover"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {assets?.androidTvApk
                    ? `Pobierz Sonus TV (.apk)${
                        formatFileSize(assets.androidTvApk.size)
                          ? ` · ${formatFileSize(assets.androidTvApk.size)}`
                          : ''
                      }`
                    : 'Pobierz Sonus TV (sonus-tv.apk)'}
                </a>

                {LANDING_CONFIG.webTvUrl && (
                  <a
                    href={LANDING_CONFIG.webTvUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-full border border-sonus-border bg-sonus-base px-4 py-2.5 text-xs font-semibold text-sonus-text transition hover:border-sonus-accent"
                  >
                    Otwórz Web-TV
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>

            <div className="mt-5 border-t border-sonus-border/50 pt-3">
              <button
                type="button"
                aria-expanded={tvTipOpen}
                onClick={() => setTvTipOpen((prev) => !prev)}
                className="flex w-full items-center justify-between text-left text-xs font-semibold text-sonus-secondary transition hover:text-sonus-text"
              >
                <span>Jak wgrać aplikację na Android TV / Google TV?</span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${tvTipOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {tvTipOpen && (
                <ul className="mt-2.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-sonus-muted">
                  <li>
                    Prześlij plik przez <strong>Send Files to TV</strong>, pobierz w aplikacji{' '}
                    <strong>Downloader</strong> albo zainstaluj z komputera przez{' '}
                    <code className="font-mono text-sonus-secondary">adb install sonus-tv.apk</code>.
                  </li>
                  <li>
                    Po uruchomieniu zeskanuj kod QR telefonem lub wpisz 6-znakowy PIN w{' '}
                    <em>Ustawienia → Połącz telewizor</em>.
                  </li>
                </ul>
              )}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
