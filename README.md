<p align="center">
  <img src="docs/assets/banner.png" alt="Sonus — Samohostowalna platforma muzyczna z AI, trybem offline i Sonus Connect" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.5-FF6A3D?style=flat-square&labelColor=1B1A22" alt="Version v1.5" />
  <img src="https://img.shields.io/badge/Spring_Boot-3_%7C_Java_21-6DB33F?style=flat-square&labelColor=1B1A22" alt="Spring Boot 3 / Java 21" />
  <img src="https://img.shields.io/badge/FastAPI-Python_3.12-009688?style=flat-square&labelColor=1B1A22" alt="FastAPI / Python 3.12" />
  <img src="https://img.shields.io/badge/PostgreSQL_16-pgvector_+_LAION--CLAP-336791?style=flat-square&labelColor=1B1A22" alt="PostgreSQL pgvector + LAION-CLAP" />
  <img src="https://img.shields.io/badge/Clients-Electron_%7C_React_Native-FF9166?style=flat-square&labelColor=1B1A22" alt="Electron & React Native" />
  <img src="https://img.shields.io/badge/Storage-MinIO_S3_%7C_Cloudflare_R2-538D63?style=flat-square&labelColor=1B1A22" alt="MinIO S3 / Cloudflare R2" />
  <img src="https://img.shields.io/badge/Access-Tailscale_Funnel_%7C_Caddy-4A78D0?style=flat-square&labelColor=1B1A22" alt="Tailscale Funnel / Caddy" />
</p>

**Sonus** to kompletna, samohostowalna platforma streamingowa łącząca **YouTube Music**, **SoundCloud** oraz Twoją **lokalną bibliotekę audio** w jeden spójny katalog. Posiada hybrydowy silnik rekomendacji AI oparty na `pgvector` i modelu **LAION-CLAP**, pełny **tryb offline**, zsynchronizowane teksty piosenek (LRC), profile artystów i albumów oraz bezproblemowe zdalne sterowanie **Sonus Connect** między komputerem, telefonem i telewizorem w sieci Wi-Fi.

---

## Spis treści

- [Podgląd aplikacji](#podgląd-aplikacji)
- [Najważniejsze funkcje](#najważniejsze-funkcje)
- [Architektura](#architektura)
- [Stack technologiczny](#stack-technologiczny)
- [Struktura repozytorium](#struktura-repozytorium)
- [Szybki start — Development](#szybki-start--development)
- [Testy i weryfikacja](#testy-i-weryfikacja)
- [Wdrożenie produkcyjne (stary laptop / VPS)](#wdrożenie-produkcyjne-stary-laptop--vps)

---

## Podgląd aplikacji

### Aplikacja Desktop (Electron + React + Vite)

Ciemny, responsywny interfejs z panelem bocznym, dynamicznymi kolażami okładek 2×2 dla playlist, spersonalizowanym banerem **Dla Ciebie (AI)**, panelem zsynchronizowanych tekstów LRC, obsługą trybu offline (`sonus-offline://`) oraz sterowaniem urządzeniami Wi-Fi i telewizorami (Chromecast / DLNA).

<p align="center">
  <img src="docs/assets/desktop-preview.png" alt="Podgląd aplikacji desktopowej Sonus (Electron)" width="100%" />
</p>

### Aplikacja Mobilna (React Native + TrackPlayer)

Natywny odtwarzacz Android z obsługą ekranu blokady, trybem offline opartym o `expo-file-system`, zakładką **Odkrywaj** (Top Listy, Nastroje i Popularne Playlisty), profilami artystów i albumów oraz automatycznym parowaniem **Sonus Connect** po Wi-Fi.

<p align="center">
  <img src="docs/assets/mobile-preview.png" alt="Podgląd aplikacji mobilnej Sonus (React Native — Start, Odtwarzacz, Odkrywaj i Sonus Connect)" width="100%" />
</p>

---

## Najważniejsze funkcje

| Obszar | Możliwości |
| :--- | :--- |
| **Zunifikowany katalog + Cache S3** | Jedno wyszukiwanie i jedna biblioteka dla `YOUTUBE`, `SOUNDCLOUD` i plików `LOCAL`. Streaming na żywo z automatycznym zapisem do lokalnego **MinIO** (lub Cloudflare R2) przez Presigned URLs i inteligentnym **LRU Cleanerem**, który kontroluje limit dysku i **nigdy nie usuwa** utworów `LOCAL`. |
| **Rekomendacje AI + Autoplay** | Niezależny worker ML generuje 512-wymiarowe wektory audio (**LAION-CLAP**), BPM i energię oraz utrzymuje ważony wektor gustu użytkownika w `pgvector` (indeks HNSW). Sekcja **„Dla Ciebie”** łączy 70% podobieństwa wektorowego, 20% odkryć `ytmusicapi` i 10% zapomnianych polubień z dywersyfikacją artystów. **Autoplay** płynnie dobiera kolejne utwory po końcu kolejki/playlisty. |
| **Odkrywaj, Artyści, Albumy i LRC** | Zakładka **Odkrywaj** (Top Listy PL/Global, kategorie nastrojów, popularne playlisty z zapisem do biblioteki), pełne profile artystów (baner, top utwory, dyskografia, podobni artyści), widoki albumów z zapisywaniem do biblioteki, podpowiedzi wyszukiwania (debounce 250 ms) oraz zsynchronizowane teksty piosenek (LRC) z klikalnymi linijkami. |
| **Sonus Connect (Wi-Fi) & TV Cast** | Automatyczne łączenie urządzeń zalogowanych na to samo konto w tej samej sieci Wi-Fi (mDNS + WebSocket, weryfikacja po `userId` — zero ręcznego parowania). Dwukierunkowy handoff **Desktop ↔ Mobile** (tryb pilota bez przesyłania audio przez telefon) oraz przesyłanie dźwięku na **Chromecast i Smart TV (DLNA)** z lokalnym proxy transkodującym do kompatybilnego strumienia MP3 CBR. |
| **Pobieranie i Tryb Offline** | Pobieranie pojedynczych utworów i całych playlist (max 2 równoległe zadania, postęp %, sprzątanie plików `.part`). Odtwarzacz zawsze preferuje lokalny plik (`sonus-offline://` z obsługą `Range` 206 w Electronie, `file://` w React Native). Odsłuchania offline buforują się lokalnie i po powrocie sieci synchronizują przez `/api/v1/history/sync`, zasilając rekomendacje AI. |
| **Gotowość produkcyjna (Laptop / VPS)** | Izolowana sieć Dockera, **Tailscale Funnel + lokalny MinIO** (0 zł, bez karty, bez domeny i bez VPN-a na telefonie — idealne pod stary domowy laptop) lub **Caddy + Cloudflare R2** pod VPS, obsługa `cookies.txt` + sidecar **PO Token Provider** oraz codzienne backupy PostgreSQL z retencją 14 dni. |

---

## Architektura

<p align="center">
  <img src="docs/assets/architecture.png" alt="Diagram architektury systemu Sonus" width="100%" />
</p>

### Kluczowe zasady architektoniczne

1. **Jedna brama API:** Klienci (`clients/`) komunikują się wyłącznie ze **Spring Bootem** (w homelabie wystawionym z `127.0.0.1:8080` przez **Tailscale Funnel** na `:443`, a na VPS przez **Caddy**). FastAPI, PostgreSQL, Redis i ML Worker działają wyłącznie w prywatnej sieci Dockera (`sonus-internal`), a ruch Spring → FastAPI jest chroniony nagłówkiem `X-Internal-Api-Key`. Lokalny MinIO (`127.0.0.1:9000`) udostępnia wyłącznie podpisane Presigned URLs na `:8443`.
2. **Separacja ML i JPA:** Schemat bazy zarządzany jest wyłącznie przez **Flyway** (`V1`–`V4`, `ddl-auto: validate`). Encje JPA Springa nie mapują kolumn `vector(512)` — całą logikę `pgvector` i modelu LAION-CLAP realizuje wyłącznie Python (`media-ai-fastapi` / `media-ai-worker`).
3. **Asynchroniczne zdarzenia:** Spring Boot publikuje zdarzenia `TRACK_PLAYED` na **Redis Streams** (`sonus:events`). Worker ML konsumuje je w Consumer Group (`sonus-ml-group`), analizuje 30-sekundowy wycinek ze środka utworu i aktualizuje wektor gustu użytkownika.
4. **Agresywny cache metadanych w Redisie** (ochrona przed limitami YouTube):

| Zasób `ytmusicapi` | TTL w Redisie |
| :--- | :--- |
| Teksty piosenek (`lyrics`) | **7 dni** (brak tekstu `NOT_FOUND`: **24 h**) |
| Profile artystów i albumy (`artist`, `album`) | **24 godziny** |
| Listy przebojów, nastroje i popularne playlisty (`charts`, `moods`, `playlist`) | **6 godzin** |
| Podpowiedzi wyszukiwania (`suggestions`) | **1 godzina** (+ debounce 250 ms na froncie) |

---

## Stack technologiczny

- **Backend Gateway (`backend/core-spring`):** Java 21, Spring Boot 3, Spring Security (JWT Access + Refresh), JPA/Hibernate, Flyway, Spring Data Redis Streams, Maven.
- **Silnik Mediów i AI (`backend/media-ai-fastapi`):** Python 3.12, FastAPI, `yt-dlp`, `ytmusicapi`, `boto3` (Cloudflare R2 / MinIO), `asyncpg`, `pgvector`, PyTorch CPU + **LAION-CLAP**, `ffmpeg`.
- **Baza i storage:** PostgreSQL 16 + `pgvector` (indeks HNSW), Redis 7 (`volatile-lru` + Streams), **MinIO** (S3 na dysku serwera) lub opcjonalnie **Cloudflare R2**.
- **Klienci (`clients/`):** Turborepo + pnpm, TypeScript, Zustand (`@sonus/shared`), **Electron + React + Vite** (`apps/desktop`, paczki Windows `.exe` i Linux `AppImage`/`.deb`), **React Native + `react-native-track-player`** (`apps/mobile`, samodzielny Android Release APK).
- **Produkcja i Ops:** Docker Compose, **Tailscale Funnel** (darmowy HTTPS bez karty i bez VPN-a na telefonie), Caddy 2 (Auto-HTTPS), `bgutil-ytdlp-pot-provider`, `scripts/ops/backup-db.sh`.

---

## Struktura repozytorium

```text
Sonus/
├── docker-compose.yml              # Środowisko lokalne (Postgres pgvector, Redis, MinIO, Spring, FastAPI, ML Worker)
├── docker-compose.homelab.yml      # Stary laptop w domu (lokalny MinIO + Tailscale Funnel — 0 zł, bez karty i domeny)
├── docker-compose.prod.yml         # Środowisko produkcyjne VPS (Caddy / Cloudflare Tunnel, Cloudflare R2, limity RAM)
├── Caddyfile                       # Reverse proxy (Let's Encrypt, unbuffered audio streaming, security headers)
├── DEPLOY.md                       # Przewodnik wdrożenia krok po kroku (stary laptop w domu / VPS + R2 + Tailscale)
├── .env.example                    # Szablon zmiennych środowiskowych (development)
├── .env.homelab.example            # Szablon zmiennych środowiskowych (stary laptop + Tailscale Funnel + MinIO)
├── .env.prod.example               # Szablon zmiennych środowiskowych (produkcja VPS + Cloudflare R2)
├── backend/
│   ├── core-spring/                # Spring Boot 3 (Java 21, JWT, Flyway V1–V4, REST API, Redis Streams)
│   └── media-ai-fastapi/           # FastAPI + ML Worker (yt-dlp, ytmusicapi, R2/S3, LAION-CLAP, LRU Cleaner)
├── clients/
│   ├── packages/shared/            # @sonus/shared — typy DTO, SonusApiClient, kolejka + Autoplay, Connect, Offline
│   └── apps/
│       ├── desktop/                # Electron + React + Vite (mDNS/WS, Chromecast/DLNA TV Cast, sonus-offline://)
│       └── mobile/                 # React Native (TrackPlayer, Expo Prebuild, Android, Offline FileSystem)
├── docs/
│   ├── assets/                     # Grafiki i diagramy używane w README
│   ├── design/                     # Mockup interfejsu aplikacji
│   └── postman/                    # Kolekcje Postmana (Spring Boot + FastAPI internal) i środowisko lokalne
├── secrets/                        # Katalog na opcjonalny cookies.txt dla yt-dlp (ignorowany przez git)
└── scripts/
    ├── legacy-migration/           # Import lokalnych plików audio (SHA-256 + mutagen), polubień i playlist
    └── ops/
        └── backup-db.sh            # Codzienny backup pg_dump (gzip) + opcjonalny upload do Cloudflare R2 (14d)
```

---

## Szybki start — Development

### 1. Uruchomienie backendu (Docker Compose + lokalne MinIO)

```bash
cp .env.example .env
docker compose --profile dev-storage up -d --build
```

Po starcie dostępne są:
- **Spring Boot API:** `http://localhost:8080/api/v1` (healthcheck: `http://localhost:8080/actuator/health`)
- **MinIO Console (emulacja R2):** `http://localhost:9001`
- **FastAPI** działa wewnętrznie w sieci Dockera (w dev również pod `http://localhost:8000` z nagłówkiem `X-Internal-Api-Key`).

### 2. Aplikacja Desktop (Electron)

```bash
cd clients
pnpm install
pnpm --filter @sonus/shared build
pnpm --filter @sonus/desktop dev
```

### 3. Aplikacja Mobilna (React Native / Android)

Uruchomienie z fizycznym telefonem w tej samej sieci Wi-Fi (lub przez kabel USB z `adb reverse`):

```bash
cd clients
# Przez Wi-Fi — podaj lokalne IP komputera (np. 192.168.1.100):
EXPO_PUBLIC_API_BASE_URL=http://192.168.1.100:8080/api/v1 \
  pnpm --filter @sonus/mobile start -- -c
```

---

## Testy i weryfikacja

```bash
# 1. Testy jednostkowe i integracyjne Spring Boot (Java 21)
cd backend/core-spring && mvn test

# 2. Testy jednostkowe FastAPI + ML Worker + Rekomendacje + LRU Cleaner
docker compose exec -e PYTHONPATH=/app media-ai-fastapi pytest -q

# 3. Weryfikacja typów TypeScript w całym monorepo frontendowym
cd clients && pnpm run typecheck

# 4. Jednorazowe przeliczenie wektorów AI dla zaimportowanych utworów LOCAL
docker compose exec media-ai-worker python -m app.ml.backfill

# 5. Kolekcje Postmana (end-to-end z asercjami pm.test)
#    docs/postman/Sonus-MVP-1.0.postman_collection.json
#    docs/postman/Sonus-FastAPI-Internal.postman_collection.json
```

---

## Wdrożenie produkcyjne (stary laptop / VPS)

Projekt ma dwa gotowe warianty wdrożenia (pełna instrukcja krok po kroku w **[DEPLOY.md](./DEPLOY.md)**):

### Wariant A — Stary laptop w domu (0 zł, bez karty, bez domeny): **Lokalny MinIO + Tailscale Funnel**
```bash
cp .env.homelab.example .env.homelab
chmod 600 .env.homelab
# Uzupełnij TAILSCALE_DOMAIN i wygenerowane hasła (instrukcja 1-komendowa w DEPLOY.md)

docker compose -f docker-compose.homelab.yml --env-file .env.homelab up -d --build
tailscale funnel --bg --https=443 http://127.0.0.1:8080
tailscale funnel --bg --https=8443 http://127.0.0.1:9000
```

### Wariant B — VPS z publicznym IP: **Caddy Auto-HTTPS + Cloudflare R2**
```bash
cp .env.prod.example .env.prod
chmod 600 .env.prod
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Automatyczne codzienne kopie zapasowe bazy PostgreSQL (z weryfikacją `gzip -t` i retencją 14 dni) realizuje skrypt **[scripts/ops/backup-db.sh](./scripts/ops/backup-db.sh)**.
