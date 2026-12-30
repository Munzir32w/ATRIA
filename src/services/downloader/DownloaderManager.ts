import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { tooBig } from '../media/files.js';
import { sniffFile } from '../media/sniff.js';

const FAILED =
  'Yahh, ATRIA belum berhasil mengambil videonya. Mungkin link-nya tidak tersedia atau platform sedang membatasi akses. Coba lagi nanti yaa~';

function explain(stderr: string): UserError {
  const cause = { cause: stderr };
  if (/no such option/i.test(stderr)) return new UserError('yt-dlp di server aku sudah terlalu lama, minta pemilik memperbaruinya yaa~', cause);
  if (/not a bot|confirm your age/i.test(stderr)) {
    return new UserError('YouTube minta verifikasi untuk server aku, jadi video ini belum bisa diambil~', cause);
  }
  if (/\[youtube\]/i.test(stderr) && /signature solving failed|n challenge|javascript runtime|requested format is not available/i.test(stderr)) {
    return new UserError('yt-dlp di server aku perlu diperbarui supaya bisa membuka YouTube~', cause);
  }
  if (/log ?in|private|cookies|registered users|rate.?limit|empty media response/i.test(stderr)) {
    return new UserError('Kontennya privat, atau platformnya minta login / membatasi akses, jadi tidak bisa aku ambil~', cause);
  }
  if (/no video|no suitable extractor|unsupported url/i.test(stderr)) {
    return new UserError('Di link itu tidak ada video yang bisa aku ambil (slideshow foto belum didukung)~');
  }
  return new UserError(FAILED, cause);
}

export function ytdlpArgs(
  url: string,
  extractors: string,
  dir: string,
  maxBytes: number,
  extra: readonly string[] = [],
  audioOnly = false,
): string[] {
  const format = audioOnly
    ? ['-f', 'bestaudio[ext=m4a]/bestaudio/best'] // tanpa format audio terpisah: ambil utuh, lalu dipisah
    : [
        // H.264 lebih dulu: WhatsApp tidak memutar HEVC, dan transcode berat di HP.
        '-S', `vcodec:h264,size:${Math.floor(maxBytes / 1024 / 1024)}M,res:720,acodec:aac`,
        '--merge-output-format', 'mp4',
      ];
  return [
    '--ignore-config',
    '--no-playlist',
    '--playlist-items', '1',
    '--no-progress',
    '--no-cache-dir',
    '--no-mtime',
    '--socket-timeout', '20',
    '--retries', '2',
    '--max-filesize', String(maxBytes),
    '--use-extractors', extractors,
    ...format,
    ...extra,
    '-o', join(dir, 'media.%(ext)s'),
    '--', url,
  ];
}

/** Grup proses sendiri, supaya timeout ikut mematikan anak yt-dlp (FFmpeg, bootloader). */
function runYtdlp(args: string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn('yt-dlp', args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output = (output + chunk.toString()).slice(-2000)));
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Grup prosesnya sudah selesai tepat saat batas waktu jatuh.
      }
    };
    signal.addEventListener('abort', kill, { once: true });
    child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
    child.on('error', (error: NodeJS.ErrnoException) => {
      signal.removeEventListener('abort', kill);
      reject(error.code === 'ENOENT' ? new UserError('Yahh, yt-dlp belum terpasang di server aku~') : error);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', kill);
      if (signal.aborted) reject(new UserError('Unduhannya kelamaan jadi aku hentikan dulu~'));
      else if (code === 0) resolve(output);
      else reject(explain(errors));
    });
  });
}

/** Jalankan yt-dlp dan kembalikan file hasilnya beserta jenisnya. */
async function fetchFile(args: string[], dir: string, maxBytes: number, signal: AbortSignal) {
  const output = await runYtdlp(args, signal);
  const name = (await readdir(dir)).find((n) => n.startsWith('media.') && !n.endsWith('.part'));
  if (!name) {
    // yt-dlp keluar normal tanpa file kalau ditolak filter atau melewati --max-filesize.
    if (/does not pass filter/.test(output)) throw new UserError('Siaran langsung atau video lebih dari 1 jam tidak aku ambil yaa~');
    throw tooBig(maxBytes);
  }
  const path = join(dir, name);
  if ((await stat(path)).size > maxBytes) throw tooBig(maxBytes);
  const demuxer = await sniffFile(path);
  if (!demuxer) throw new UserError(FAILED);
  return { path, demuxer, info: await probe(demuxer, path, signal) };
}

/** Mengunduh lalu memastikan hasilnya MP4 H.264/AAC yang bisa diputar WhatsApp. */
export async function downloadVideo(
  url: string,
  extractors: string,
  dir: string,
  maxBytes: number,
  signal: AbortSignal,
  extra: readonly string[] = [],
): Promise<string> {
  const { path, demuxer, info } = await fetchFile(ytdlpArgs(url, extractors, dir, maxBytes, extra), dir, maxBytes, signal);
  if (!info.hasVideo) throw explain('no video');
  const compatible = demuxer === 'mov' && info.videoCodec === 'h264' && (!info.hasAudio || info.audioCodec === 'aac');
  if (compatible) return path;

  const output = join(dir, 'whatsapp.mp4');
  await ffmpeg(
    demuxer,
    path,
    [
      '-vf', "scale='min(720,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output,
    ],
    signal,
  );
  if ((await stat(output)).size > maxBytes) throw tooBig(maxBytes);
  return output;
}

/** Mengunduh audio saja sebagai MP3 128 kbps, beserta judulnya. */
export async function downloadAudio(
  url: string,
  extractors: string,
  dir: string,
  maxBytes: number,
  signal: AbortSignal,
  extra: readonly string[] = [],
): Promise<{ path: string; title: string }> {
  const titleFile = join(dir, 'title.txt');
  const args = [...extra, '--print-to-file', '%(title)s', titleFile, '--no-simulate'];
  const { path, demuxer, info } = await fetchFile(ytdlpArgs(url, extractors, dir, maxBytes, args, true), dir, maxBytes, signal);
  if (!info.hasAudio) throw new UserError('Di link itu tidak ada suara yang bisa aku ambil~');
  const output = join(dir, 'audio.mp3');
  await ffmpeg(demuxer, path, ['-vn', '-c:a', 'libmp3lame', '-b:a', '128k', output], signal);
  if ((await stat(output)).size > maxBytes) throw tooBig(maxBytes);
  // Judul berasal dari pengunggah: satu baris, dibatasi.
  const raw = await readFile(titleFile, 'utf8').catch(() => '');
  const title = [...(raw.split('\n')[0] ?? '').replace(/[\p{Cc}\p{Cf}/\\]+/gu, ' ').trim()].slice(0, 100).join('');
  return { path: output, title: title || 'audio' };
}
