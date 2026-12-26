import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../../utils/errors.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { tooBig } from '../media/files.js';
import { sniffFile } from '../media/sniff.js';

const FAILED =
  'Yahh, ATRIA belum berhasil mengambil videonya. Mungkin link-nya tidak tersedia atau platform sedang membatasi akses. Coba lagi nanti yaa~';

function explain(stderr: string): UserError {
  if (/log ?in|private|cookies|registered users|rate.?limit|empty media response/i.test(stderr)) {
    return new UserError('Kontennya privat, atau platformnya minta login / membatasi akses, jadi tidak bisa aku ambil~');
  }
  if (/no video|no suitable extractor|unsupported url/i.test(stderr)) {
    return new UserError('Di link itu tidak ada video yang bisa aku ambil (slideshow foto belum didukung)~');
  }
  return new UserError(FAILED, { cause: stderr });
}

export function ytdlpArgs(url: string, extractors: string, dir: string, maxBytes: number): string[] {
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
    // H.264 lebih dulu: WhatsApp tidak memutar HEVC, dan transcode berat di HP.
    '-S', `vcodec:h264,size:${Math.floor(maxBytes / 1024 / 1024)}M,res:720,acodec:aac`,
    '--merge-output-format', 'mp4',
    '-o', join(dir, 'media.%(ext)s'),
    '--', url,
  ];
}

/** Grup proses sendiri, supaya timeout ikut mematikan anak yt-dlp (FFmpeg, bootloader). */
function runYtdlp(args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = spawn('yt-dlp', args, { detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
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
      else if (code === 0) resolve();
      else reject(explain(errors));
    });
  });
}

/** Mengunduh lalu memastikan hasilnya MP4 H.264/AAC yang bisa diputar WhatsApp. */
export async function downloadVideo(
  url: string,
  extractors: string,
  dir: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  await runYtdlp(ytdlpArgs(url, extractors, dir, maxBytes), signal);
  const name = (await readdir(dir)).find((n) => n.startsWith('media.') && !n.endsWith('.part'));
  // yt-dlp keluar normal tanpa file kalau melewati --max-filesize.
  if (!name) throw tooBig(maxBytes);
  const path = join(dir, name);
  if ((await stat(path)).size > maxBytes) throw tooBig(maxBytes);

  const demuxer = await sniffFile(path);
  if (!demuxer) throw new UserError(FAILED);
  const info = await probe(demuxer, path, signal);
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
