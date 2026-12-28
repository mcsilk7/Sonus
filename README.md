# Sonus

Monorepo aplikacji muzycznej **Sonus** — samohostowalnej platformy streamingowej łączącej YouTube, SoundCloud i lokalną bibliotekę audio w jeden spójny katalog z rekomendacjami AI, trybem offline i zdalnym sterowaniem po Wi-Fi.

## Struktura repozytorium

```text
Sonus/
├── docker-compose.yml            # Środowisko lokalne (PostgreSQL pgvector, Redis, MinIO, Spring, FastAPI, ML Worker)
├── docker-compose.prod.yml       # Środowisko produkcyjne (Caddy Auto-HTTPS + Cloudflare R2, brak wystawionych portów wewnętrznych)
├── Caddyfile                     # Reverse proxy (Let's Encrypt, unbuffered audio streaming, security headers)
├── .env.example                  # Szablon konfiguracji lokalnej
├── .env.prod.example             # Szablon konfiguracji produkcyjnej (VPS + Cloudflare R2)
├── backend/
│   ├── core-spring/              # Spring Boot 3 (Java 21, Maven, JWT, Flyway V1–V4, REST API, Redis Streams)
│   └── media-ai-fastapi/         # Python 3.12 + FastAPI (wewnętrzny silnik: yt-dlp, ytmusicapi, R2/S3, LAION-CLAP Worker, LRU Cleaner)
├── clients/
│   ├── packages/shared/          # @sonus/shared — typy TS, SonusApiClient, kolejka + Autoplay, Sonus Connect, silnik Offline
│   └── apps/
│       ├── desktop/              # Electron + React + Vite + TypeScript (mDNS/WS, Chromecast/DLNA TV Cast, sonus-offline://)
│       └── mobile/               # React Native + TypeScript (react-native-track-player, Expo Dev Client, tryb offline)
├── docs/
│   ├── design/                   # Mockup interfejsu aplikacji
│   └── postman/                  # Kolekcje Postmana (Spring Boot + FastAPI internal) i środowisko lokalne
└── scripts/
    └── legacy-migration/         # Skrypt importu lokalnych plików audio (SHA-256 + mutagen), polubień i playlist
```

## Kluczowe zasady architektoniczne

- **Jedyny punkt wejścia:** Klienci komunikują się wyłącznie ze Spring Bootem (w produkcji wyłącznie przez **Caddy** na portach `80`/`443`). FastAPI oraz ML Worker działają wyłącznie w prywatnej sieci Dockera (`sonus-internal`) chronione nagłówkiem `X-Internal-Api-Key`.
- **Baza danych i `pgvector`:** Schemat zarządzany wyłącznie przez **Flyway** (`ddl-auto: validate`). Kolumny `audio_embedding vector(512)` i `taste_embedding vector(512)` są obsługiwane wyłącznie przez FastAPI/ML Worker.
- **Zdarzenia i AI:** Spring Boot publikuje `TRACK_PLAYED` na Redis Streams (`sonus:events`). Niezależny kontener `media-ai-worker` generuje wektory LAION-CLAP, aktualizuje profil gustu użytkownika i pilnuje limitu cache'u LRU (nigdy nie usuwa utworów `LOCAL`).
- **Cache metadanych:** Agresywny cache w Redisie dla `ytmusicapi` (teksty piosenek 7 dni / brak tekstu 24h, artyści i albumy 24h, listy przebojów i nastroje 6h, podpowiedzi 1h).

## Szybki start — Development (lokalnie)

```bash
cp .env.example .env

# 1. Start pełnego backendu + lokalny MinIO (emulacja R2)
docker compose --profile dev-storage up -d --build

# 2. Frontend (Electron Desktop)
cd clients
pnpm install
pnpm build --filter @sonus/shared
pnpm --filter @sonus/desktop dev

# 3. Frontend (Mobile — Expo Dev Client)
pnpm --filter @sonus/mobile start -- -c
```

## Szybki start — Produkcja (VPS + Caddy + Cloudflare R2)

```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
# Uzupełnij domenę, klucze Cloudflare R2 oraz silne hasła w .env.prod

docker compose -f docker-compose.prod.yml --env-file .env.prod config --quiet
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
