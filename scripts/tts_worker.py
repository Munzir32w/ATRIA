"""Worker pocket-tts: model dimuat sekali, lalu satu baris JSON masuk = satu file WAV."""
import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True)
    parser.add_argument('--voice', required=True)
    parser.add_argument('--eos', type=float, default=-6.0)
    parser.add_argument('--test', metavar='WAV', help='buat satu contoh suara lalu keluar')
    args = parser.parse_args()

    # stdout dipakai untuk protokol; log pustaka dialihkan ke stderr.
    reply, sys.stdout = sys.stdout, sys.stderr

    import scipy.io.wavfile
    from pocket_tts import TTSModel

    model = TTSModel.load_model(config=args.config, eos_threshold=args.eos)
    voice = model.get_state_for_audio_prompt(args.voice, truncate=True)

    def speak(text, out):
        scipy.io.wavfile.write(out, model.sample_rate, model.generate_audio(voice, text).numpy())

    if args.test:
        speak('Halo, aku Atria. Senang sekali bisa ngobrol sama kamu.', args.test)
        print(f'Berhasil: {args.test}', file=reply)
        return

    for line in sys.stdin:
        try:
            job = json.loads(line)
            speak(job['text'], job['out'])
            result = {'ok': True}
        except Exception as error:  # satu kalimat gagal tidak boleh mematikan worker
            result = {'ok': False, 'error': str(error)}
        print(json.dumps(result), file=reply, flush=True)


if __name__ == '__main__':
    main()
