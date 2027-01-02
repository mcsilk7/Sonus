import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'apk-install',
    question: 'Jak zainstalować plik .apk na telefonie z Androidem oraz na Android TV?',
    answer:
      'Na telefonie pobierz plik .apk z sekcji Pobierz i stuknij go — system jednorazowo poprosi o włączenie opcji „Zezwalaj na instalację z tego źródła” dla przeglądarki. Na Android TV / Google TV najprościej przesłać plik aplikacją Send Files to TV, pobrać go w aplikacji Downloader albo zainstalować z komputera komendą adb install sonus-tv.apk.',
  },
  {
    id: 'smartscreen-playprotect',
    question: 'Dlaczego Windows SmartScreen lub Play Protect wyświetla ostrzeżenie?',
    answer:
      'Sonus jest otwartym projektem self-hosted bez płatnego certyfikatu Code Signing EV ani publikacji w płatnym Google Play. Windows SmartScreen domyślnie ostrzega przed każdym nowym plikiem .exe bez historii reputacji — wybierz „Więcej informacji → Uruchom mimo to”. Wszystkie pliki budowane są jawnie w GitHub Actions, a w sekcji Releases udostępniamy sumy kontrolne SHA256.',
  },
  {
    id: 'connect-and-tv-login',
    question: 'Jak działa Sonus Connect 2.0 i logowanie na telewizorze kodem PIN / QR?',
    answer:
      'Sonus Connect 2.0 działa w oparciu o centralny Cloud Session Hub (WebSocket STOMP + Redis w Twoim backendzie Spring Boot). Wszystkie urządzenia zalogowane na Twoje konto widzą się niezależnie od tego, czy są w domowym Wi-Fi, czy na LTE — bez żadnych lokalnych usług wykrywania w sieci. Na telewizorze nie musisz wpisywać hasła pilotem: TV wyświetla 6-znakowy kod PIN i kod QR, które zatwierdzasz jednym kliknięciem na telefonie lub komputerze.',
  },
  {
    id: 'self-hosting',
    question: 'Czy Sonus wymaga własnego serwera (self-hosting)? Jakie są wymagania?',
    answer:
      'Tak — aplikacje klienckie łączą się z Twoim prywatnym backendem Sonus (Spring Boot + FastAPI + PostgreSQL z pgvector + Redis + MinIO/R2). Cały stos uruchomisz jednym poleceniem docker compose up -d na domowym serwerze, starym laptopie (np. przez Tailscale Funnel bez otwierania portów) lub na VPS-ie z 2–4 GB RAM.',
  },
  {
    id: 'arch-linux-wayland',
    question: 'Jak skonfigurować Wayland, playerctl i skróty na Arch Linux (Hyprland / Sway)?',
    answer:
      'Paczka sonus-bin instaluje wrapper /usr/bin/sonus, który automatycznie wykrywa Wayland (Ozone) i wczytuje własne flagi z ~/.config/sonus-flags.conf. Sonus wystawia pojedynczy odtwarzacz MPRIS2 (org.mpris.MediaPlayer2.sonus), więc w Hyprland lub Sway podepniesz klawisze multimedialne przez „playerctl -p sonus play-pause” albo bezpośrednio przez CLI „sonus --toggle / --next / --prev”.',
  },
  {
    id: 'playlist-import',
    question: 'Jak zaimportować swoje playlisty ze Spotify lub plików lokalnych?',
    answer:
      'Wyeksportuj playlistę do pliku .csv (np. przez Exportify), przygotuj plik .m3u/.m3u8 lub backup .json, a następnie otwórz Biblioteka → „Importuj z pliku” na komputerze lub telefonie. Worker w tle (Redis Streams) najpierw sprawdza Twoją lokalną bazę, potem wyszukuje oficjalne wersje audio w YouTube Music i opcjonalnie SoundCloud, pokazując pasek postępu na żywo oraz listę ewentualnych niedopasowanych pozycji.',
  },
];

export function FaqSection() {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  const toggle = (id: string) => {
    setOpenId((curr) => (curr === id ? null : id));
  };

  return (
    <section
      id="faq"
      className="scroll-mt-20 border-b border-sonus-border/50 bg-sonus-surface/35 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-sonus-accent">FAQ</p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-sonus-text sm:text-4xl">
            Najczęstsze pytania
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-sonus-secondary sm:text-base">
            Krótkie i konkretne odpowiedzi o instalacji, Arch Linuksie, Sonus Connect 2.0 i
            self-hostingu.
          </p>
        </div>

        <div className="mt-10 divide-y divide-sonus-border/60 overflow-hidden rounded-2xl border border-sonus-border bg-sonus-base/80">
          {FAQ_ITEMS.map((item) => {
            const isOpen = openId === item.id;
            const panelId = `faq-panel-${item.id}`;
            const buttonId = `faq-btn-${item.id}`;
            return (
              <div key={item.id}>
                <h3>
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggle(item.id)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-sonus-text transition hover:bg-sonus-elevated/60 sm:px-6 sm:text-base"
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-sonus-accent-soft transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </h3>
                {isOpen && (
                  <div
                    id={panelId}
                    role="region"
                    aria-labelledby={buttonId}
                    className="px-5 pb-5 pt-1 text-sm leading-relaxed text-sonus-secondary sm:px-6"
                  >
                    {item.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
