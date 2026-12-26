"""Worker pocket-tts: model dimuat sekali, lalu satu baris JSON masuk = satu file WAV."""
import argparse
import json
import re
import sys

# Ambang cadangan kalau model berhenti terlalu cepat. Makin tinggi, makin sulit ia berhenti.
FALLBACK_EOS = (-2.0, 0.0)


def sentences(text):
    """Per kalimat supaya kalimat yang terpotong ketahuan; yang pendek digabung."""
    parts = []
    for part in re.split(r'(?<=[.?])\s+', text.strip()):
        if parts and len(parts[-1]) < 30:
            parts[-1] += ' ' + part
        else:
            parts.append(part)
    return parts


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--voice', required=True)
    parser.add_argument('--eos', type=float, default=-4.0)
    parser.add_argument('--temp', type=float, default=0.3)
    parser.add_argument('--test', metavar='WAV', help='buat satu contoh suara lalu keluar')
    args = parser.parse_args()

    # stdout dipakai untuk protokol; log pustaka dialihkan ke stderr.
    reply, sys.stdout = sys.stdout, sys.stderr

    import numpy
    import scipy.io.wavfile
    from pocket_tts import TTSModel

    model = TTSModel.load_model(config=args.config, temp=args.temp, eos_threshold=args.eos)
    states = {}

    def state_of(source):
        if source not in states:
            path = source
            if source == 'contoh-model':  # rekaman CC0 Indonesia bawaan model, sebagai pembanding
                from huggingface_hub import hf_hub_download, list_repo_files

                repo = re.match(r'hf://([^/]+/[^/]+)/', args.config).group(1)
                name = sorted(f for f in list_repo_files(repo) if f.startswith('voices/') and f.endswith('.wav'))[0]
                path = hf_hub_download(repo, name)
            states[source] = model.get_state_for_audio_prompt(path, truncate=True)
        return states[source]

    state_of(args.voice)

    def say(sentence, voice):
        # Bicara wajar sekitar 15 huruf per detik; di bawah batas ini kalimatnya pasti terpotong.
        minimum = max(0.5, len(sentence) / 25)
        tried = []
        for eos in [args.eos] + [e for e in FALLBACK_EOS if e > args.eos]:
            model.eos_threshold = eos
            audio = model.generate_audio(voice, sentence).numpy()
            seconds = len(audio) / model.sample_rate
            silent = not len(audio) or abs(audio).max() < 0.02
            tried.append(f'{seconds:.2f} dtk{" (sunyi)" if silent else ""} di eos {eos:g}')
            if seconds >= minimum and not silent:
                return audio, tried
        raise ValueError(f'audio terlalu pendek untuk {len(sentence)} huruf: ' + ', '.join(tried))

    def speak(text, out, source=None):
        voice = state_of(source or args.voice)
        results = [say(sentence, voice) for sentence in sentences(text)]
        audio = numpy.concatenate([a for a, _ in results])
        scipy.io.wavfile.write(out, model.sample_rate, audio)
        retries = sum(len(tried) - 1 for _, tried in results)
        return f'{len(audio) / model.sample_rate:.1f} dtk dari {len(text)} huruf, {retries} kali diulang'

    if args.test:
        info = speak('Halo, aku Atria. Senang sekali bisa ngobrol sama kamu.', args.test)
        print(f'Berhasil: {args.test} ({info})', file=reply)
        return

    for line in sys.stdin:
        try:
            job = json.loads(line)
            result = {'ok': True, 'info': speak(job['text'], job['out'], job.get('voice'))}
        except Exception as error:  # satu kalimat gagal tidak boleh mematikan worker
            result = {'ok': False, 'error': str(error)}
        print(json.dumps(result), file=reply, flush=True)


if __name__ == '__main__':
    main()
