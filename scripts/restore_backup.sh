#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUPS_DIR="$ROOT_DIR/backups"

usage() {
  cat <<'EOF'
Skrip Restore Backup Kode LiteRT Studio

Pemakaian:
  ./scripts/restore_backup.sh [opsi] [path_arsip.tar.gz]

Opsi:
  --list              Tampilkan daftar file backup di folder backups/
  --latest            Langsung pilih backup terbaru
  --target <folder>   Ekstrak ke folder tujuan tertentu (default: workspace ini)
  --skip-snapshot     Jangan buat snapshot pengaman sebelum restore ke workspace ini
  --no-install        Jangan jalankan 'npm install' setelah ekstrak
  -y, --yes           Lewati konfirmasi interaktif
  -h, --help          Tampilkan bantuan ini

Contoh:
  ./scripts/restore_backup.sh
  ./scripts/restore_backup.sh --latest -y
  ./scripts/restore_backup.sh backups/litert-openui-src-20261209-122750.tar.gz
  ./scripts/restore_backup.sh --latest --target /tmp/litert-test --no-install -y
EOF
}

list_backups() {
  shopt -s nullglob
  local files=("$BACKUPS_DIR"/*.tar.gz)
  shopt -u nullglob
  if [ "${#files[@]}" -eq 0 ]; then
    echo "Belum ada file backup (.tar.gz) di: $BACKUPS_DIR" >&2
    return 1
  fi
  ls -1t "${files[@]}"
}

ARCHIVE=""
TARGET_DIR="$ROOT_DIR"
USE_LATEST=0
LIST_ONLY=0
SKIP_SNAPSHOT=0
NO_INSTALL=0
AUTO_YES=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --list)
      LIST_ONLY=1
      shift
      ;;
    --latest)
      USE_LATEST=1
      shift
      ;;
    --target)
      if [ "${2:-}" = "" ]; then
        echo "Error: --target membutuhkan path folder." >&2
        exit 1
      fi
      TARGET_DIR="$2"
      shift 2
      ;;
    --skip-snapshot)
      SKIP_SNAPSHOT=1
      shift
      ;;
    --no-install)
      NO_INSTALL=1
      shift
      ;;
    -y|--yes)
      AUTO_YES=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Opsi tidak dikenal: $1" >&2
      usage
      exit 1
      ;;
    *)
      ARCHIVE="$1"
      shift
      ;;
  esac
done

if [ "$LIST_ONLY" -eq 1 ]; then
  echo "Daftar backup tersedia di $BACKUPS_DIR:"
  idx=1
  while IFS= read -r f; do
    size="$(du -h "$f" | awk '{print $1}')"
    printf "  [%d] %s (%s)\n" "$idx" "$(basename "$f")" "$size"
    idx=$((idx + 1))
  done < <(list_backups)
  if [ "$idx" -eq 1 ]; then
    exit 1
  fi
  exit 0
fi

if [ -z "$ARCHIVE" ]; then
  backups=()
  while IFS= read -r f; do
    backups+=("$f")
  done < <(list_backups)

  if [ "${#backups[@]}" -eq 0 ]; then
    exit 1
  fi

  if [ "$USE_LATEST" -eq 1 ]; then
    ARCHIVE="${backups[0]}"
  else
    echo "Pilih file backup yang ingin di-restore:"
    for i in "${!backups[@]}"; do
      num=$((i + 1))
      size="$(du -h "${backups[$i]}" | awk '{print $1}')"
      printf "  [%d] %s (%s)\n" "$num" "$(basename "${backups[$i]}")" "$size"
    done
    printf "Masukkan nomor [1-%d] (default 1): " "${#backups[@]}"
    read -r choice
    choice="${choice:-1}"
    if ! [[ "$choice" =~ ^[0-9]+$ ]] || [ "$choice" -lt 1 ] || [ "$choice" -gt "${#backups[@]}" ]; then
      echo "Pilihan tidak valid: $choice" >&2
      exit 1
    fi
    ARCHIVE="${backups[$((choice - 1))]}"
  fi
elif [ ! -f "$ARCHIVE" ] && [ -f "$ROOT_DIR/$ARCHIVE" ]; then
  ARCHIVE="$ROOT_DIR/$ARCHIVE"
fi

if [ ! -f "$ARCHIVE" ]; then
  echo "Error: File arsip tidak ditemukan: $ARCHIVE" >&2
  exit 1
fi

ARCHIVE="$(cd "$(dirname "$ARCHIVE")" && pwd)/$(basename "$ARCHIVE")"

echo "Memverifikasi arsip: $(basename "$ARCHIVE")..."
if ! tar -tzf "$ARCHIVE" >/dev/null; then
  echo "Error: Arsip korup atau tidak valid." >&2
  exit 1
fi

mkdir -p "$TARGET_DIR"
TARGET_DIR="$(cd "$TARGET_DIR" && pwd)"

echo "Sumber arsip : $ARCHIVE"
echo "Folder tujuan: $TARGET_DIR"

if [ "$AUTO_YES" -ne 1 ]; then
  printf "Lanjutkan proses restore? [y/N]: "
  read -r confirm
  if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
    echo "Restore dibatalkan."
    exit 0
  fi
fi

# Buat snapshot pengaman otomatis jika restore menimpa workspace aktif
if [ "$TARGET_DIR" = "$ROOT_DIR" ] && [ "$SKIP_SNAPSHOT" -ne 1 ]; then
  mkdir -p "$BACKUPS_DIR"
  PRE_SNAP="$BACKUPS_DIR/pre-restore-$(date +%Y%m%d-%H%M%S).tar.gz"
  echo "Membuat snapshot pengaman sebelum restore: $(basename "$PRE_SNAP")..."
  COPYFILE_DISABLE=1 tar -czf "$PRE_SNAP" \
    --exclude='./backups' \
    --exclude='./node_modules' \
    --exclude='./.next' \
    --exclude='./.data' \
    --exclude='./.env.local' \
    --exclude='./LiteRT Studio.app' \
    --exclude='./EduVis Chrome On-Device AI Studio.app' \
    --exclude='./dist' \
    --exclude='./tts_engine/.venv_tts' \
    --exclude='./tts_engine/models' \
    --exclude='*/__pycache__' \
    --exclude='*.pyc' \
    --exclude='*.tsbuildinfo' \
    --exclude='.DS_Store' \
    -C "$ROOT_DIR" .
fi

echo "Mengekstrak file backup ke $TARGET_DIR..."
tar -xzf "$ARCHIVE" -C "$TARGET_DIR"

if [ -f "$TARGET_DIR/Start LiteRT OpenUI.command" ]; then
  chmod +x "$TARGET_DIR/Start LiteRT OpenUI.command"
fi
if [ -f "$TARGET_DIR/scripts/restore_backup.sh" ]; then
  chmod +x "$TARGET_DIR/scripts/restore_backup.sh"
fi

if [ "$NO_INSTALL" -ne 1 ] && [ -f "$TARGET_DIR/package.json" ]; then
  if [ ! -d "$TARGET_DIR/node_modules" ]; then
    echo "Folder node_modules belum ada, menjalankan npm install..."
    (cd "$TARGET_DIR" && npm install)
  else
    echo "Folder node_modules sudah tersedia (lewati npm install; jalankan manual bila package.json berubah)."
  fi
fi

echo "Restore selesai dengan sukses!"
