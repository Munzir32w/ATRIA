#!/bin/sh
# Pasang pocket-tts (CPU) di .venv-tts, unduh model, dan buat contoh suara tts-test.wav.
set -eu
cd "$(dirname "$0")/.."
MODEL="${TTS_MODEL:-hf://anak10thn/pocket-tts-indonesian/indonesian_6l.yaml@17257664e384561c957b02ac92edd1a24807f0e5}"

python3 -m venv .venv-tts || { echo 'Pasang dulu: apt install -y python3-venv'; exit 1; }
# torch versi CPU: tanpa paket CUDA yang berukuran beberapa GB.
.venv-tts/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv-tts/bin/pip install pocket-tts==3.1.0
.venv-tts/bin/python scripts/tts_worker.py --config "$MODEL" --voice assets/voice/atria.wav --test tts-test.wav
