import { spawn } from 'node:child_process';
import { UserError } from '../../utils/errors.js';
import type { Demuxer } from './sniff.js';

const MAX_PIXELS = 40_000_000;

/** spawn dengan array argumen: tidak pernah lewat shell. Mengembalikan stdout. */
function run(command: 'ffmpeg' | 'ffprobe', args: string[], signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (signal.aborted) reject(new UserError('Prosesnya kelamaan jadi aku hentikan dulu. Coba file yang lebih kecil yaa~'));
      else if (error.code === 'ENOENT') reject(new UserError('Yahh, FFmpeg belum terpasang di server aku~'));
      else reject(error);
    });
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${command} gagal (kode ${code}): ${errors}`));
    });
  });
}

const input = (demuxer: Demuxer, path: string) => ['-protocol_whitelist', 'file,pipe', '-f', demuxer, '-i', path];

/** `before` = opsi input (misalnya -t), `after` = filter, codec, dan file tujuan. */
export function ffmpeg(
  demuxer: Demuxer,
  path: string,
  after: string[],
  signal: AbortSignal,
  before: string[] = [],
): Promise<Buffer> {
  const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...before, ...input(demuxer, path), ...after];
  return run('ffmpeg', args, signal);
}

export interface Probe {
  /** Ada gambar bergerak/diam (sampul lagu tidak dihitung). */
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  duration: number;
  width?: number;
  height?: number;
}

export async function probe(demuxer: Demuxer, path: string, signal: AbortSignal): Promise<Probe> {
  let json: string;
  try {
    const args = ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:stream_disposition=attached_pic:format=duration', '-of', 'json'];
    json = (await run('ffprobe', [...args, ...input(demuxer, path)], signal)).toString();
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Filenya rusak atau tidak bisa aku baca nih~');
  }
  const data = JSON.parse(json) as {
    streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; disposition?: { attached_pic?: number } }[];
    format?: { duration?: string };
  };
  const streams = data.streams ?? [];
  const videos = streams.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (videos.some((s) => (s.width ?? 0) * (s.height ?? 0) > MAX_PIXELS)) {
    throw new UserError('Resolusinya kebesaran buat aku~');
  }
  return {
    hasVideo: videos.length > 0,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    videoCodec: videos[0]?.codec_name,
    width: videos[0]?.width,
    height: videos[0]?.height,
    audioCodec: streams.find((s) => s.codec_type === 'audio')?.codec_name,
    duration: Number(data.format?.duration) || 0,
  };
}
