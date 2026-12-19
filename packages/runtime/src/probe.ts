/**
 * 媒体探测：只读取真实元数据，拿不到的字段写 null（见 docs/project-format.md §4）。
 * Web 与桌面 WebView 均可使用 HTMLMediaElement / Image；探测失败必须给出可读原因。
 */

import type { AssetKind, MediaProbe, Us } from '@videostudio/core';

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpeg', 'mpg'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

export function mimeTypeForFile(name: string): string {
  return MIME_BY_EXTENSION[fileExtension(name)] ?? 'application/octet-stream';
}

export function inferAssetKind(name: string): AssetKind | null {
  const extension = fileExtension(name);
  if (VIDEO_EXTENSIONS.includes(extension)) return 'video';
  if (AUDIO_EXTENSIONS.includes(extension)) return 'audio';
  if (IMAGE_EXTENSIONS.includes(extension)) return 'image';
  return null;
}

export interface MediaMetadata {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  hasAudio: boolean | null;
  /** 容器类型（如 mp4），未知时为 null。 */
  container?: string | null;
}

function positiveOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function buildMediaProbe(kind: AssetKind, metadata: MediaMetadata): MediaProbe {
  const container = metadata.container ?? null;

  if (kind === 'image') {
    return {
      container,
      video: {
        codec: null,
        width: positiveOrNull(metadata.width),
        height: positiveOrNull(metadata.height),
        frameRate: null,
        rotation: 0,
        pixelFormat: null,
      },
      audio: null,
    };
  }

  if (kind === 'audio') {
    return {
      container,
      video: null,
      audio: { codec: null, sampleRate: null, channels: null, bitRate: null },
    };
  }

  return {
    container,
    video: {
      codec: null,
      width: positiveOrNull(metadata.width),
      height: positiveOrNull(metadata.height),
      frameRate: null,
      rotation: 0,
      pixelFormat: null,
    },
    // 浏览器无法可靠判断视频是否含音轨：字段未知写 null，但保留 audio 对象表示“可能存在”。
    audio:
      metadata.hasAudio === false
        ? null
        : { codec: null, sampleRate: null, channels: null, bitRate: null },
  };
}

export function durationUsFromSeconds(seconds: number | null): Us | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.round(seconds * 1_000_000);
}

function mediaErrorMessage(element: HTMLMediaElement): string {
  const error = element.error;
  if (!error) return '无法加载媒体（未知原因）';
  switch (error.code) {
    case 1:
      return '媒体加载被中止';
    case 2:
      return '媒体读取失败（网络或文件不可访问）';
    case 3:
      return '媒体解码失败（文件可能损坏或编码不受支持）';
    case 4:
      return '当前运行时不支持该媒体格式或编码';
    default:
      return `媒体加载失败（代码 ${error.code}）`;
  }
}

function waitForMetadata(element: HTMLMediaElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('读取媒体元数据超时'));
    }, timeoutMs);
    const cleanup = (): void => {
      clearTimeout(timer);
      element.removeEventListener('loadedmetadata', onLoaded);
      element.removeEventListener('error', onError);
    };
    const onLoaded = (): void => {
      cleanup();
      resolve();
    };
    const onError = (): void => {
      cleanup();
      reject(new Error(mediaErrorMessage(element)));
    };
    element.addEventListener('loadedmetadata', onLoaded);
    element.addEventListener('error', onError);
  });
}

export interface ProbeResult {
  kind: AssetKind;
  durationUs: Us | null;
  probe: MediaProbe;
}

export async function probeMediaUrl(
  url: string,
  kind: AssetKind,
  name: string,
  timeoutMs = 20_000,
): Promise<ProbeResult> {
  const container = fileExtension(name) || null;

  if (kind === 'image') {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('读取图片尺寸超时')), timeoutMs);
      image.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      image.onerror = () => {
        clearTimeout(timer);
        reject(new Error('图片加载失败（格式不受支持或文件损坏）'));
      };
      image.src = url;
    });
    return {
      kind,
      durationUs: null,
      probe: buildMediaProbe('image', {
        durationSeconds: null,
        width: image.naturalWidth,
        height: image.naturalHeight,
        hasAudio: false,
        container,
      }),
    };
  }

  const element = kind === 'audio' ? document.createElement('audio') : document.createElement('video');
  element.preload = 'metadata';
  element.muted = true;
  element.src = url;
  try {
    await waitForMetadata(element, timeoutMs);
    const durationSeconds = Number.isFinite(element.duration) ? element.duration : null;
    const durationUs = durationUsFromSeconds(durationSeconds);
    if (durationUs === null) {
      throw new Error('无法读取媒体时长，已拒绝导入');
    }
    const videoElement = kind === 'video' ? (element as HTMLVideoElement) : null;
    return {
      kind,
      durationUs,
      probe: buildMediaProbe(kind, {
        durationSeconds,
        width: videoElement?.videoWidth ?? null,
        height: videoElement?.videoHeight ?? null,
        hasAudio: null,
        container,
      }),
    };
  } finally {
    element.removeAttribute('src');
    element.load();
  }
}
