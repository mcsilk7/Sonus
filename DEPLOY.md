# Sonus — Przewodnik Wdrożenia (Stary Laptop w Domu lub VPS)

Kompletny przewodnik uruchomienia produkcyjnej instancji **Sonus** z **Docker Compose**, **Cloudflare R2**, automatycznym **HTTPS** (Cloudflare Tunnel lub Caddy Let's Encrypt), ochroną **`yt-dlp`** oraz codziennymi **backupami PostgreSQL**.

---

## 1. Wymagania sprzętowe (Stary Laptop vs VPS)

| Zasób | Minimum (Stary Laptop 4 GB RAM) | Zalecane (Laptop 8 GB / VPS) | Uwagi |
|---|---|---|---|
| **CPU** | 2 rdzenie x86_64 | 4 rdzenie x86_64 | LAION-CLAP działa na CPU w tle, nie blokuje streamingu |
| **RAM** | 4 GB + **4 GB swap** | 8 GB RAM | `media-ai-worker` ładuje model CLAP leniwie (~1.5–2 GB RAM) |
| **Dysk** | 20 GB SSD | 30+ GB SSD | Obrazy Dockera (~4 GB) + cache wag CLAP (~1 GB) + lokalne backupy |
| **System** | Ubuntu Server / Debian / Arch Linux | Ubuntu 24.04 LTS / Debian 12 | Docker Engine + Docker Compose v2 (`docker compose`) |

### Dodatkowe 2 kroki na starym laptopie (Linux)

1. **Wyłącz usypianie po zamknięciu pokrywy**, żeby laptop pracował cicho 24/7 z zamkniętą klapą:
   ```bash
   sudo sed -i 's/^#*HandleLidSwitch=.*/HandleLidSwitch=ignore/' /etc/systemd/logind.conf
   sudo sed -i 's/^#*HandleLidSwitchExternalPower=.*/HandleLidSwitchExternalPower=ignore/' /etc/systemd/logind.conf
   sudo systemctl restart systemd-logind
   ```
2. **Dodaj 4 GB swapu** (chroni laptop z 4–6 GB RAM przed OOM podczas analizy audio w LAION-CLAP):
   ```bash
   sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
3. **Podłącz laptop kablem Ethernet (LAN)** i ustaw na routerze rezerwację stałego lokalnego IP (DHCP reservation), np. `192.168.1.50`.

---

## 1B. Najszybszy Wariant na Stary Laptop (0 zł, BEZ karty, BEZ Cloudflare): Lokalny MinIO + Tailscale Funnel

Jeśli stawiasz Sonusa na domowym laptopie i **nie chcesz nigdzie podawać karty płatniczej**, kupować domeny ani instalować VPN-a na telefonie — użyj gotowego pliku `docker-compose.homelab.yml`:
- **Audio i cache** trzyma lokalny **MinIO** na dysku laptopa (zbindowany wyłącznie do `127.0.0.1:9000`, bez limitu 10 GB).
- **Publiczny HTTPS** wystawia **Tailscale Funnel** (darmowy plan Personal, logowanie Google/GitHub, bez karty i bez aplikacji VPN na telefonie).

### Krok 1 — Zainstaluj Tailscale na starym laptopie (przez SSH)
```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```
Otwórz wyświetlony link w przeglądarce i zaloguj się. Następnie w panelu [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) włącz **MagicDNS** oraz **HTTPS Certificates**.

Sprawdź swoją domenę Tailscale (bez końcowej kropki):
```bash
TS_DOMAIN=$(tailscale status --json | python3 -c "import sys,json; print(json.load(sys.stdin)['Self']['DNSName'].rstrip('.'))")
echo "Twoja domena: $TS_DOMAIN"
```

### Krok 2 — Wygeneruj `.env.homelab` jednym poleceniem
W katalogu z repozytorium Sonusa na serwerze:
```bash
cat > .env.homelab <<EOF
TAILSCALE_DOMAIN=${TS_DOMAIN}
POSTGRES_DB=sonus
POSTGRES_USER=sonus
POSTGRES_PASSWORD=$(openssl rand -hex 24)
REDIS_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
INTERNAL_API_KEY=$(openssl rand -hex 32)
S3_BUCKET_NAME=sonus-audio
S3_ACCESS_KEY_ID=sonusminio
S3_SECRET_ACCESS_KEY=$(openssl rand -hex 20)
S3_PRESIGNED_URL_TTL_SECONDS=3600
POSTGRES_MEM_LIMIT=512m
MINIO_MEM_LIMIT=384m
SPRING_MEM_LIMIT=640m
FASTAPI_MEM_LIMIT=512m
WORKER_MEM_LIMIT=2048m
CACHE_MAX_SIZE_BYTES=21474836480
LRU_CLEANER_INTERVAL_SECONDS=300
EOF
chmod 600 .env.homelab
```

### Krok 3 — Odpal Sonusa w Dockerze (`127.0.0.1:8080` i `127.0.0.1:9000`)
```bash
docker compose -f docker-compose.homelab.yml --env-file .env.homelab up -d --build
docker compose -f docker-compose.homelab.yml ps
```

### Krok 4 — Wystaw API i MinIO przez Tailscale Funnel
```bash
sudo tailscale funnel --bg --https=443 http://127.0.0.1:8080
sudo tailscale funnel --bg --https=8443 http://127.0.0.1:9000
tailscale funnel status
```
*(Przy pierwszym uruchomieniu Tailscale wypisze jednorazowy link do włączenia Funnel na koncie — kliknij go raz i powtórz komendy.)*

### Krok 5 — Weryfikacja i adres w aplikacjach
```bash
curl -fsS "https://${TS_DOMAIN}/actuator/health"
# Oczekiwane: {"status":"UP"}
```
- **Telefon (Android)** i **Desktop (Electron):** jako adres serwera wpisz:
  `https://<TWOJA_DOMENA_TS_NET>/api/v1` (np. `https://laptop.tail1a2b3.ts.net/api/v1`) — działa z LTE/5G i z każdego Wi-Fi bez VPN-a na telefonie!

---

## 2. Konfiguracja Cloudflare R2 (Storage Audio — wariant chmurowy / VPS)

1. W panelu **Cloudflare → R2 Object Storage** utwórz bucket: `sonus-audio` (oraz opcjonalnie drugi bucket `sonus-backups` na backupy bazy danych).
2. W **R2 → Manage R2 API Tokens** utwórz token z uprawnieniami **Object Read & Write** dla powyższych bucketów i zapisz:
   - `S3_ENDPOINT_URL`: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
   - `S3_ACCESS_KEY_ID` oraz `S3_SECRET_ACCESS_KEY`
3. W ustawieniach bucketu `sonus-audio` → **Settings → CORS Policy** wklej poniższą regułę (wymagana, aby Electron i odtwarzacz mogły przewijać audio z nagłówkiem `Range`):
   ```json
   [
     {
       "AllowedOrigins": [
         "https://sonus.twojadomena.pl",
         "app://*",
         "http://localhost:5173"
       ],
       "AllowedMethods": ["GET", "HEAD"],
       "AllowedHeaders": ["Range", "Origin", "Accept", "Content-Type"],
       "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
       "MaxAgeSeconds": 86400
     }
   ]
   ```
4. *(Opcjonalnie)* Możesz podpiąć własną subdomenę w R2 (np. `https://media.sonus.twojadomena.pl`) i wpisać ją w `S3_PUBLIC_CUSTOM_DOMAIN`, albo zostawić to pole puste — wtedy backend automatycznie generuje prywatne, czasowe Presigned URLs.

---

## 3. Dostęp z Internetu i HTTPS (wybierz Opcję A lub B)

### Opcja A — Polecana na Stary Laptop w domu: **Cloudflare Tunnel** (zero otwierania portów!)
Działa nawet przy zmiennym IP i za CGNAT operatora:
1. W **Cloudflare Zero Trust → Networks → Tunnels** kliknij **Create a tunnel** (`Cloudflared`), nazwij go np. `sonus-home` i skopiuj `CLOUDFLARE_TUNNEL_TOKEN`.
2. W zakładce **Public Hostname** dodaj wpis:
   - Subdomain / Domain: `api.sonus.twojadomena.pl`
   - Service: `HTTP` → `core-spring:8080`
3. Wklej token do `.env.prod` (`CLOUDFLARE_TUNNEL_TOKEN=...`) i uruchamiaj stack z `--profile tunnel`.

### Opcja B — VPS lub dom ze stałym IP i przekierowaniem portów 80/443: **Caddy Auto-HTTPS**
1. W panelu DNS swojej domeny dodaj rekord `A`:
   - `api.sonus.twojadomena.pl` → `<PUBLICZNE_IP_SERWERA>` (bez proxowania Cloudflare, jeśli Caddy ma sam wystawiać certyfikat Let's Encrypt).
2. Na firewallu/routerze otwórz wyłącznie porty **80/TCP**, **443/TCP** i **443/UDP** (żadne porty Postgresa, Redisa ani FastAPI nie są wystawiane!).
3. W `.env.prod` ustaw `SONUS_DOMAIN=api.sonus.twojadomena.pl` oraz `CADDY_EMAIL=twoj@email.pl`.

---

## 4. Przygotowanie `.env.prod`

```bash
cd /opt/sonus
cp .env.prod.example .env.prod
chmod 600 .env.prod
```

Wygeneruj silne sekrety i wklej je do `.env.prod`:
```bash
echo "POSTGRES_PASSWORD=$(openssl rand -base64 24)"
echo "REDIS_PASSWORD=$(openssl rand -base64 24)"
echo "JWT_SECRET=$(openssl rand -base64 48)"
echo "INTERNAL_API_KEY=$(openssl rand -hex 32)"
```

Na starym laptopie z 4 GB RAM ustaw w `.env.prod` dodatkowo:
```dotenv
POSTGRES_MEM_LIMIT=512m
SPRING_MEM_LIMIT=640m
FASTAPI_MEM_LIMIT=512m
WORKER_MEM_LIMIT=2048m
```

---

## 5. Zabezpieczenie `yt-dlp` (PO Token Provider + opcjonalne `cookies.txt`)

> **Zaleta starego laptopa w domu:** Twój domowy internet ma rezydencjalny adres IP, więc YouTube niezwykle rzadko wyświetla blokadę „Sign in to confirm you're not a bot”. Poniższe kroki włącz tylko wtedy, gdy pojawią się błędy ekstrakcji na VPS lub po intensywnym słuchaniu.

### A. Sidecar PO Token Provider (`bgutil-ytdlp-pot-provider`)
1. W `.env.prod` ustaw:
   ```dotenv
   YTDLP_POT_PROVIDER_URL=http://bgutil-pot-provider:4416
   ```
2. Uruchom stack z profilem `--profile pot-provider`.

### B. Eksport `cookies.txt` (opcjonalny, najlepiej z oddzielnego konta)
1. Otwórz **nowe okno prywatne / Incognito** w przeglądarce, zaloguj się na dedykowane (nie główne) konto YouTube i wejdź na `https://music.youtube.com`.
2. Użyj rozszerzenia typu *Get cookies.txt LOCALLY*, wyeksportuj cookies w formacie Netscape i **natychmiast zamknij okno prywatne** (żeby przeglądarka nie rotowała sesji).
3. Zapisz plik na serwerze w `./secrets/cookies.txt` z uprawnieniami tylko dla właściciela:
   ```bash
   chmod 600 /opt/sonus/secrets/cookies.txt
   ```
4. W `.env.prod` ustaw:
   ```dotenv
   YTDLP_COOKIES_FILE=/secrets/cookies.txt
   ```
   *(Kontener montuje `./secrets` w trybie read-only `:ro` i automatycznie kopiuje cookies do katalogu roboczego przed wywołaniem `yt-dlp`.)*

---

## 6. Uruchomienie i weryfikacja

```bash
cd /opt/sonus

# 1. Walidacja pliku compose
docker compose -f docker-compose.prod.yml --env-file .env.prod config --quiet

# 2. Start — wybierz odpowiedni wariant:
#    Wariant 1 (Stary laptop z Cloudflare Tunnel):
docker compose -f docker-compose.prod.yml --env-file .env.prod --profile tunnel up -d --build

#    Wariant 2 (VPS / Caddy Auto-HTTPS + PO Token Provider):
docker compose -f docker-compose.prod.yml --env-file .env.prod --profile pot-provider up -d --build

#    Wariant 3 (Standardowy Caddy Auto-HTTPS):
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

### Weryfikacja działania
```bash
# Status kontenerów i healthchecki (wszystkie powinny być "healthy")
docker compose -f docker-compose.prod.yml ps

# Sprawdzenie publicznego HTTPS i odpowiedzi backendu
curl -fsS https://api.sonus.twojadomena.pl/actuator/health
# Oczekiwane: {"status":"UP"}

# Sprawdzenie, że zablokowane endpointy /actuator/info zwracają 404 (przez Caddy)
curl -i https://api.sonus.twojadomena.pl/actuator/info

# Sprawdzenie, że ŻADEN wewnętrzny port (5432, 6379, 8000) nie nasłuchuje na interfejsach publicznych
ss -tulnp | grep -E '5432|6379|8000' || echo "OK — brak wystawionych portów wewnętrznych"
```

### Podpięcie aplikacji klienckich
- **Desktop (Electron):** uruchom z `VITE_API_BASE_URL=https://api.sonus.twojadomena.pl/api/v1`.
- **Mobile (Android):** wpisz `https://api.sonus.twojadomena.pl/api/v1` w ustawieniu adresu serwera na ekranie logowania (lub zbuduj APK z `EXPO_PUBLIC_API_BASE_URL=https://api.sonus.twojadomena.pl/api/v1`).

---

## 7. Codzienne backupy PostgreSQL i odtwarzanie

Skrypt `scripts/ops/backup-db.sh` tworzy skompresowany dump (`pg_dump | gzip -9`), weryfikuje go (`gzip -t`), usuwa lokalne kopie starsze niż **14 dni**, a przy `BACKUP_UPLOAD_TO_R2=true` wysyła kopię do Cloudflare R2 i automatycznie czyści stare backupy w R2 po 14 dniach.

```bash
# Jednorazowy test backupu
cd /opt/sonus
./scripts/ops/backup-db.sh

# Dodanie codziennego crona o 03:30
(crontab -l 2>/dev/null; echo "30 3 * * * cd /opt/sonus && ./scripts/ops/backup-db.sh >> /var/log/sonus-backup.log 2>&1") | crontab -
```

### Przywracanie bazy z backupu
```bash
gunzip -c /var/backups/sonus/sonus-sonus-YYYYMMDDTHHMMSSZ.sql.gz | \
  docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres \
    psql -U sonus -d sonus
```
