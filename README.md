# Sonus (MVP 1.0)

Monorepo aplikacji muzycznej **Sonus** z podziałem na domenowy backend (Spring Boot), wewnętrzny silnik mediów/AI (FastAPI), współdzieloną warstwę kliencką (Turborepo + pnpm) oraz skrypty migracyjne.

## Architektura i struktura repozytorium

```text
Sonus/
├── docker-compose.yml            # PostgreSQL (pgvector), Redis, MinIO (dev-storage), Spring Boot, FastAPI
├── .env.example                  # Szablon zmiennych środowiskowych
├── backend/
│   ├── core-spring/              # Spring Boot 3 (Java 21) — jedyny punkt wejścia dla klientów, JWT, domena, Flyway
│   └── media-ai-fastapi/         # Python 3.12 + FastAPI — wewnętrzny serwis wyszukiwania, yt-dlp, R2/S3, wektory ML
├── clients/
│   ├── packages/shared/          # Współdzielone typy TS, klient API, kolejka odtwarzania (Zustand)
│   └── apps/
│       ├── desktop/              # Electron + React + Vite + TypeScript
│       └── mobile/               # React Native + TypeScript (react-native-track-player)
└── scripts/
    └── legacy-migration/         # Skrypt importujący lokalne pliki audio, polubienia i playlisty
```

## Zasady architektoniczne

- **Jedyny punkt wejścia:** Klienci komunikują się wyłącznie z `core-spring` (`:8080`). `media-ai-fastapi` działa wyłącznie w wewnętrznej sieci Dockera (`sonus-internal`, bez publikowania portów na hosta).
- **Baza danych:** Schemat zarządzany przez Flyway w `backend/core-spring/src/main/resources/db/migration/`. Kolumny `pgvector` (`vector(512)`) istnieją w SQL od początku i są zarządzane wyłącznie przez FastAPI.
- **Zdarzenia:** Spring Boot publikuje zdarzenia `TRACK_PLAYED` na Redis Streams (`sonus:events`).
- **Storage:** Cloudflare R2 (produkcja) lub lokalny MinIO w trybie deweloperskim (`--profile dev-storage`).

## Szybki start (infrastruktura bazowa)

```bash
cp .env.example .env
# Uruchomienie PostgreSQL (pgvector) + Redis:
docker compose up -d postgres redis
# Lub z lokalnym MinIO (emulacja Cloudflare R2):
docker compose --profile dev-storage up -d postgres redis minio minio-init
```
