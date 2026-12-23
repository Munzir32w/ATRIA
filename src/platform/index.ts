import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export function isTermux(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): boolean {
  return platform === 'android' || !!env.TERMUX_VERSION || !!env.PREFIX?.includes('com.termux');
}

export function platformLabel(): string {
  return isTermux() ? 'Termux (Android)' : `${process.platform} ${process.arch}`;
}

async function hasBinary(command: string, versionArg: string): Promise<boolean> {
  try {
    await exec(command, [versionArg], { timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

export interface Dependencies {
  ffmpeg: boolean;
  ytdlp: boolean;
}

export async function checkDependencies(): Promise<Dependencies> {
  const [ffmpeg, ffprobe, ytdlp] = await Promise.all([
    hasBinary('ffmpeg', '-version'),
    hasBinary('ffprobe', '-version'),
    hasBinary('yt-dlp', '--version'),
  ]);
  return { ffmpeg: ffmpeg && ffprobe, ytdlp };
}
