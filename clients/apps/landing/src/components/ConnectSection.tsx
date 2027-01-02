import { useState } from 'react';
import {
  BatteryCharging,
  BellOff,
  Globe,
  Laptop,
  Radio,
  Smartphone,
  Tv,
  Wifi,
} from 'lucide-react';

type ConnectDemoDeviceId = 'mobile' | 'desktop' | 'tv';

interface DemoDevice {
  id: ConnectDemoDeviceId;
  name: string;
  subtitle: string;
  network: string;
  roleWhenActive: string;
  icon: typeof Smartphone;
}

const DEMO_DEVICES: DemoDevice[] = [
  {
    id: 'mobile',
    name: 'Telefon (Android)',
    subtitle: 'Sonus Mobile · LTE / Wi-Fi',
    network: '5G / LTE',
    roleWhenActive: 'Odtwarza bezpośrednio na słuchawkach z kolejki w chmurze',
    icon: Smartphone,
  },
  {
    id: 'desktop',
    name: 'Komputer (Desktop)',
    subtitle: 'Arch Linux / Windows · PipeWire',
    network: 'Ethernet / Wi-Fi',
    roleWhenActive: 'Odtwarza natywnie na głośnikach biurkowych z obsługą MPRIS2',
    icon: Laptop,
  },
  {
    id: 'tv',
    name: 'Telewizor (Salon)',
    subtitle: 'Sonus TV · Logowanie PIN / QR',
    network: 'Wi-Fi',
    roleWhenActive: 'Odtwarza bezpośrednio na kinie domowym z pełnoekranowym tekstem LRC',
    icon: Tv,
  },
];

const CONNECT_BENEFITS = [
  {
    title: 'Brak przerw na powiadomienia',
    desc: 'Docelowy sprzęt sam pobiera strumień audio ze Spring Boota / R2. Dźwięki z telefonu nigdy nie przerywają muzyki w salonie.',
    icon: BellOff,
  },
  {
    title: 'Oszczędność baterii',
    desc: 'Gdy odtwarzaczem jest komputer lub TV, telefon działa wyłącznie jako lekki pilot — możesz zablokować ekran albo wyłączyć aplikację.',
    icon: BatteryCharging,
  },
  {
    title: 'Wyższa jakość przez Wi-Fi',
    desc: 'Strumień audio trafia prosto na docelowe urządzenie bez stratnej rekompresji Bluetooth i bez ograniczeń zasięgu.',
    icon: Wifi,
  },
  {
    title: 'Sterowanie z dowolnej sieci (też LTE)',
    desc: 'Centralny Cloud Session Hub (Spring Boot STOMP + Redis) łączy Twoje urządzenia nawet poza jedną siecią domową.',
    icon: Globe,
  },
];

export function ConnectSection() {
  const [activeId, setActiveId] = useState<ConnectDemoDeviceId>('tv');
  const [handoffCount, setHandoffCount] = useState(0);

  const activeDevice =
    DEMO_DEVICES.find((d) => d.id === activeId) ?? DEMO_DEVICES[0];

  const handleSelect = (id: ConnectDemoDeviceId) => {
    if (id === activeId) return;
    setActiveId(id);
    setHandoffCount((c) => c + 1);
  };

  return (
    <section
      id="connect"
      className="scroll-mt-20 border-b border-sonus-border/50 bg-sonus-surface/35 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-widest text-sonus-accent">
            Sonus Connect 2.0
          </p>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-sonus-text sm:text-4xl">
            Jedno kliknięcie — muzyka płynnie przechodzi na kolejne urządzenie
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-sonus-secondary sm:text-base">
            Architektura w stylu Spotify Connect oparta o centralny{' '}
            <strong>Cloud Session Hub</strong> (WebSocket STOMP + Redis). Kliknij dowolną kartę
            poniżej, aby zobaczyć, jak działa błyskawiczny transfer sesji:
          </p>
        </div>

        {/* Interactive switcher */}
        <div className="mt-10 rounded-2xl border border-sonus-border bg-sonus-base/80 p-5 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sonus-border/60 pb-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sonus-accent/15 text-sonus-accent">
                <Radio className="h-4 w-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-sonus-accent-soft">
                  Cloud Session Hub · WebSocket STOMP + Redis
                </p>
                <p className="text-sm font-semibold text-sonus-text" aria-live="polite">
                  Aktywny odtwarzacz:{' '}
                  <span className="text-sonus-accent">{activeDevice.name}</span>
                  {handoffCount > 0 ? ' · transfer w tej samej milisekundzie (01:42)' : ''}
                </p>
              </div>
            </div>
            <span className="rounded-full border border-sonus-border bg-sonus-surface px-3 py-1 text-xs text-sonus-muted">
              Kliknij urządzenie, aby przełączyć
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="Wybierz aktywne urządzenie w podglądzie Sonus Connect 2.0"
            className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3"
          >
            {DEMO_DEVICES.map((device) => {
              const Icon = device.icon;
              const isActive = device.id === activeId;
              return (
                <button
                  key={device.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => handleSelect(device.id)}
                  className={`group flex flex-col items-start rounded-xl p-4 text-left transition ${
                    isActive
                      ? 'sonus-card-highlight'
                      : 'sonus-card hover:border-sonus-dim hover:bg-sonus-elevated/80'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div
                      className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                        isActive
                          ? 'bg-sonus-accent text-sonus-base'
                          : 'bg-sonus-control text-sonus-secondary group-hover:text-sonus-text'
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isActive
                          ? 'bg-sonus-success/20 text-emerald-300'
                          : 'bg-sonus-control text-sonus-muted'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isActive ? 'bg-sonus-success' : 'bg-sonus-dim'
                        }`}
                      />
                      {isActive ? 'Odtwarza teraz' : 'Tryb pilota'}
                    </span>
                  </div>

                  <h3 className="mt-4 text-base font-bold text-sonus-text">{device.name}</h3>
                  <p className="text-xs text-sonus-muted">{device.subtitle}</p>
                  <p className="mt-3 text-xs leading-relaxed text-sonus-secondary">
                    {isActive
                      ? device.roleWhenActive
                      : `Steruje urządzeniem „${activeDevice.name}” przez ${device.network} bez pobierania audio.`}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* 4 Key Benefits */}
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CONNECT_BENEFITS.map((benefit) => {
            const Icon = benefit.icon;
            return (
              <div key={benefit.title} className="sonus-card rounded-2xl p-5">
                <Icon className="h-5 w-5 text-sonus-accent" aria-hidden="true" />
                <h3 className="mt-3 text-sm font-bold text-sonus-text">{benefit.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-sonus-secondary">
                  {benefit.desc}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
