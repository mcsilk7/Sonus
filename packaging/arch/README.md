# Sonus na Arch Linux (pacman / AUR)

Katalog zawiera komplet plików do pakowania desktopowego klienta **Sonus** dla Arch Linuksa (`sonus-bin`) z natywną obsługą **Wayland**, **PipeWire**, **MPRIS2** (`org.mpris.MediaPlayer2.sonus`), **System Tray**, ścieżek **XDG** oraz flag CLI.

---

## 1. Budowanie i instalacja paczki lokalnie

### Wariant A — bezpośrednio przez `electron-builder` (`.pacman` + `.tar.gz` + `.AppImage`)
```bash
cd clients
pnpm --filter @sonus/desktop dist:linux
```
Gotowe artefakty pojawią się w `clients/apps/desktop/release/`:
- `sonus-<wersja>-linux-x64.pacman` (instalacja: `sudo pacman -U release/sonus-*-linux-x64.pacman`)
- `sonus-<wersja>-linux-x64.tar.gz` (używane przez `PKGBUILD`)
- `sonus-<wersja>-linux-x64.AppImage`

### Wariant B — budowa paczki `sonus-bin` z `PKGBUILD` (`makepkg`)
1. Zaktualizuj `pkgver` (oraz w razie potrzeby `_repo_owner` / `_repo_name`) w `packaging/arch/PKGBUILD`.
2. Przelicz sumy kontrolne SHA-256 i zbuduj paczkę:
   ```bash
   cd packaging/arch
   updpkgsums
   makepkg -si
   ```
3. (Opcjonalnie) Jeśli testujesz lokalny tarball zamiast GitHub Releases, skopiuj `clients/apps/desktop/release/sonus-<wersja>-linux-x64.tar.gz` do `packaging/arch/` przed uruchomieniem `makepkg -si`.

---

## 2. Własne flagi Electrona (`~/.config/sonus-flags.conf`)

Wrapper `/usr/bin/sonus` automatycznie wczytuje flagi z pliku `${XDG_CONFIG_HOME:-$HOME/.config}/sonus-flags.conf` (puste linie i komentarze `#` są ignorowane).

Domyślnie Sonus sam wykrywa sesję Wayland i ustawia `--ozone-platform-hint=auto`. Możesz to nadpisać w `~/.config/sonus-flags.conf`, np.:

```conf
# Wymuś natywnego Waylanda
--ozone-platform=wayland
--enable-features=WaylandWindowDecorations

# Albo wymuś X11 / XWayland (jeśli potrzebujesz)
# --ozone-platform=x11

# Opcjonalnie przy problemach ze sterownikiem GPU:
# --disable-gpu-sandbox
```

---

## 3. Ścieżki XDG

- Konfiguracja i sesja: `${XDG_CONFIG_HOME:-~/.config}/sonus`
- Pobrane utwory i okładki offline: `${XDG_DATA_HOME:-~/.local/share}/sonus/offline` (starsze pliki z `~/.config/Sonus/offline` są migrowane automatycznie przy pierwszym starcie).

---

## 4. Skróty klawiszowe — Hyprland i Sway

Sonus wspiera zarówno **MPRIS2** (`playerctl -p sonus`), jak i własne flagi CLI przekazywane do działającej instancji (single-instance lock):
- `sonus --toggle` — odtwarzaj / pauza
- `sonus --play` / `sonus --pause`
- `sonus --next` / `sonus --prev`
- `sonus --show` — pokaż i aktywuj okno

Wszystkie komendy działają zarówno przy odtwarzaniu lokalnym, jak i podczas sterowania innym urządzeniem przez **Sonus Connect 2.0**.

### Hyprland (`~/.config/hypr/hyprland.conf`)
```conf
# Klawisze multimedialne przez MPRIS2 (playerctl)
bindl = , XF86AudioPlay, exec, playerctl -p sonus play-pause
bindl = , XF86AudioNext, exec, playerctl -p sonus next
bindl = , XF86AudioPrev, exec, playerctl -p sonus previous

# Alternatywnie bezpośrednio przez CLI Sonusa
bind = SUPER, P, exec, sonus --toggle
bind = SUPER, BracketRight, exec, sonus --next
bind = SUPER, BracketLeft, exec, sonus --prev
bind = SUPER, M, exec, sonus --show
```

### Sway (`~/.config/sway/config`)
```conf
bindsym XF86AudioPlay exec playerctl -p sonus play-pause
bindsym XF86AudioNext exec playerctl -p sonus next
bindsym XF86AudioPrev exec playerctl -p sonus previous

bindsym $mod+p exec sonus --toggle
bindsym $mod+m exec sonus --show
```

---

## 5. Weryfikacja paczki i integracji

```bash
# 1. Sprawdź, że playerctl widzi dokładnie jedną instancję (sonus, bez duplikatu chromium)
playerctl -l
playerctl -p sonus metadata

# 2. Sprawdź nazwę strumienia w PipeWire / PulseAudio
wpctl status
pactl list sink-inputs | grep -E "application\.name|media\.role"

# 3. Walidacja zbudowanej paczki Arch przez namcap
cd packaging/arch
namcap PKGBUILD
namcap sonus-bin-*.pkg.tar.zst
```
