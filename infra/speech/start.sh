#!/bin/sh
# Downloads the speech model once (checked against its published checksum), then serves it.
# Without internet access, put ggml-<model>.bin into the "models" volume by hand; it is checked the same way.
set -eu
model=${SPEECH_MODEL:-small}
case "$model" in
  tiny) sum=bd577a113a864445d4c299885e0cb97d4ba92b5f ;;
  base) sum=465707469ff3a37a2b9b8d8f89f2f99de7299dac ;;
  small) sum=55356645c2b361a969dfd0ef2c5a50d530afd8d5 ;;
  medium) sum=fd9727b6e1217c2f614f9b698455c4ffd82463b4 ;;
  large-v3-turbo-q5_0) sum=e050f7970618a659205450ad97eb95a18d69c9ee ;;
  *) echo "SPEECH_MODEL must be tiny, base, small, medium or large-v3-turbo-q5_0, not \"$model\"." >&2; exit 1 ;;
esac
file="/models/ggml-$model.bin"
ok() { echo "$sum  $1" | sha1sum -c - >/dev/null 2>&1; }
if ! ok "$file"; then
  echo "Downloading the $model speech model..."
  curl -fL --retry 5 --no-progress-meter -o "$file.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$model.bin"
  ok "$file.part" || { rm -f "$file.part"; echo "The downloaded model does not match its checksum." >&2; exit 1; }
  mv "$file.part" "$file"
fi
# The language is detected per recording, so Arabic and English lectures both work.
exec whisper-server --host 0.0.0.0 --port 8080 --model "$file" --language auto --threads "${SPEECH_THREADS:-$(nproc)}" \
  --inference-path /v1/audio/transcriptions --convert --tmp-dir /work
