#!/usr/bin/env bash
set -u

if [ "${1:-}" = "--version" ]; then
  echo "fake-1.0"
  exit 0
fi

template=""
ext="mp3"
query=""
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  case "${args[$i]}" in
    -o) template="${args[$((i + 1))]}"; ((i++)) ;;
    --audio-format) ext="${args[$((i + 1))]}"; ((i++)) ;;
    ytsearch1:*) query="${args[$i]#ytsearch1:}" ;;
  esac
done

out="${template//%(ext)s/$ext}"
cp "$FAKE_FIXTURE" "$out"
echo "$out"
printf '%s\n' "$query" >> "$FAKE_QUERY_LOG"
