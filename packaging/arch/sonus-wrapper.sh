#!/usr/bin/env bash
set -euo pipefail

# Sonus launcher wrapper for Arch Linux (/usr/bin/sonus)
# - Reads optional user flags from ${XDG_CONFIG_HOME:-$HOME/.config}/sonus-flags.conf
# - Applies Wayland / Ozone defaults with safe X11 fallback
# - Forwards CLI arguments (e.g. --toggle, --play, --pause, --next, --prev, --show, sonus://...)

XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-${HOME}/.config}"
FLAGS_FILE="${XDG_CONFIG_HOME}/sonus-flags.conf"

USER_FLAGS=()
if [[ -f "${FLAGS_FILE}" ]]; then
  while IFS= read -r line || [[ -n "${line}" ]]; do
    # Strip leading/trailing whitespace
    trimmed="${line#"${line%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"
    # Skip empty lines and comments
    if [[ -z "${trimmed}" || "${trimmed}" == \#* ]]; then
      continue
    fi
    # Split line into shell-safe tokens (ignoring inline comments isn't needed for flag lines)
    read -r -a line_tokens <<< "${trimmed}"
    USER_FLAGS+=("${line_tokens[@]}")
  done < "${FLAGS_FILE}"
fi

# Check whether user explicitly passed an --ozone-platform flag
HAS_OZONE_FLAG=0
for flag in "${USER_FLAGS[@]}" "$@"; do
  case "${flag}" in
    --ozone-platform*|--ozone-platform-hint*)
      HAS_OZONE_FLAG=1
      break
      ;;
  esac
done

DEFAULT_FLAGS=()
if [[ "${HAS_OZONE_FLAG}" -eq 0 ]]; then
  export ELECTRON_OZONE_PLATFORM_HINT="${ELECTRON_OZONE_PLATFORM_HINT:-auto}"
  DEFAULT_FLAGS+=(--ozone-platform-hint=auto)
  if [[ "${XDG_SESSION_TYPE:-}" == "wayland" || -n "${WAYLAND_DISPLAY:-}" ]]; then
    DEFAULT_FLAGS+=(--enable-features=WaylandWindowDecorations)
  fi
fi

# PipeWire / PulseAudio mixer identification
export PULSE_PROP_application_name="${PULSE_PROP_application_name:-Sonus}"
export PULSE_PROP_application_icon_name="${PULSE_PROP_application_icon_name:-sonus}"
export PULSE_PROP_media_role="${PULSE_PROP_media_role:-music}"

SONUS_BIN=""
for candidate in \
  "/opt/sonus/sonus" \
  "/opt/Sonus/sonus" \
  "/usr/lib/sonus/sonus"
do
  if [[ -x "${candidate}" ]]; then
    SONUS_BIN="${candidate}"
    break
  fi
done

if [[ -z "${SONUS_BIN}" ]]; then
  echo "sonus: nie znaleziono pliku wykonywalnego w /opt/sonus/sonus ani /opt/Sonus/sonus" >&2
  exit 1
fi

exec "${SONUS_BIN}" "${DEFAULT_FLAGS[@]}" "${USER_FLAGS[@]}" "$@"
