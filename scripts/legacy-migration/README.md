# Sonus Legacy Migration (`scripts/legacy-migration`)

Jednorazowy, **idempotentny** skrypt Python (`mutagen`, `psycopg`, `boto3`) migrujący dane ze starej bazy PostgreSQL oraz lokalnych plików audio do **Sonus MVP 1.0** (PostgreSQL + Cloudflare R2 / MinIO).

## Co robi skrypt
1. **Użytkownicy (`public.users` → `users`):**
   - Zachowuje oryginalne hashe haseł BCrypt (`$2a$10$...`) — dotychczasowi użytkownicy logują się starym loginem i hasłem bez resetu.
   - Rozwiązuje kolizje wielkości liter w `username` (np. `szymon` + `Szymon` → `Szymon_13`) i generuje unikalne adresy e-mail w domenie `--legacy-email-domain` (domyślnie `legacy.sonus.local`).
2. **Utwory i pliki audio (`public.songs` + `public.albums` → `tracks` + R2/MinIO):**
   - Mapuje `/app/uploads/audio/...` na lokalny katalog `--audio-dir` (z obsługą normalizacji Unicode NFC/NFD).
   - Wylicza **SHA-256** każdego pliku (`source_provider = 'LOCAL'`, `external_id = <sha256>`) oraz czyta czas trwania i tagi przez **`mutagen`**.
   - Automatycznie **deduplikuje** zdublowane rekordy wskazujące na te same bajty audio (zachowując najlepszy `album` i `cover_url` i mapując wszystkie stare `song_id` na jedno `UUID`).
   - Uploaduje pliki do R2/MinIO pod kluczem `local/<sha256><ext>` (pomija już istniejące obiekty przy ponownym uruchomieniu) i zapisuje `is_cached = TRUE`.
3. **Polubienia (`public.favorite_songs` → `liked_tracks`):**
   - Zachowuje mapowanie użytkowników oraz oryginalne znaczniki `added_at` (UTC).
4. **Playlisty (`public.user_playlists` + `public.playlists` + `public.playlist_songs` → `playlists` + `playlist_tracks`):**
   - Deduplikuje powtórzone wiersze w starej tabeli `user_playlists`, zachowuje właścicieli playlist i kolejność utworów (`position = 0, 1, 2...`).

## Instalacja

```bash
cd scripts/legacy-migration
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## Uruchomienie (przykład z dumpem `.sql`)

### 1. Załaduj stary dump SQL do tymczasowej bazy w kontenerze Postgres
```bash
docker compose exec postgres psql -U sonus -d postgres -c "CREATE DATABASE sonus_legacy;"
docker compose exec -T postgres psql -U sonus -d sonus_legacy < /sciezka/do/legacy_dump.sql
```

### 2. Najpierw uruchom `--dry-run` (bez zapisu do nowej bazy ani uploadu do R2/MinIO)
```bash
python3 migrate.py \
  --legacy-db-url "postgresql://sonus:sonus_dev_password@localhost:5432/sonus_legacy" \
  --audio-dir "/sciezka/do/uploads/audio" \
  --dry-run
```

### 3. Właściwa migracja (automatycznie ładuje `.env` z głównego katalogu repo)
```bash
python3 migrate.py \
  --legacy-db-url "postgresql://sonus:sonus_dev_password@localhost:5432/sonus_legacy" \
  --audio-dir "/sciezka/do/uploads/audio" \
  --workers 6
```

### 4. (Opcjonalnie) Posprzątaj tymczasową bazę `sonus_legacy` po weryfikacji
```bash
docker compose exec postgres psql -U sonus -d postgres -c "DROP DATABASE sonus_legacy;"
```
