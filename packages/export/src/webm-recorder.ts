/**
 * WebM 录制（MediaRecorder 降级导出路径）。
 * 说明（docs/architecture.md ADR-008）：Web 端首选 WebCodecs + MP4；
 * 当前阶段 MP4 封装尚未实现，因此实际产出 WebM，能力边界必须在 UI 明示。
 */

export const WEBM_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
] as const;

function defaultIsTypeSupported(mimeType: string): boolean {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof MediaRecorder.isTypeSupported === 'function' &&
    MediaRecorder.isTypeSupported(mimeType)
  );
}

export function pickWebmMimeType(
  isSupported: (mimeType: string) => boolean = defaultIsTypeSupported,
): string | null {
  for (const candidate of WEBM_MIME_CANDIDATES) {
    if (isSupported(candidate)) return candidate;
  }
  return null;
}

export interface WebmRecorderOptions {
  canvas: HTMLCanvasElement;
  fps: number;
  /** 由播放引擎提供的音频流（可为空，导出纯视频）。 */
  audioStream?: MediaStream | null;
  videoBitsPerSecond?: number;
  /** 覆盖自动选择；仅用于测试或强制编码器。 */
  mimeType?: string;
}

/** 基于 canvas.captureStream + MediaRecorder 的真实录制器。 */
export class WebmRecorder {
  private readonly stream: MediaStream;
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private stopPromise: Promise<Blob> | null = null;
  private canceled = false;
  readonly mimeType: string;

  constructor(options: WebmRecorderOptions) {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('当前运行时缺少 MediaRecorder，无法导出视频');
    }
    const mimeType = options.mimeType ?? pickWebmMimeType();
    if (!mimeType) {
      throw new Error('当前运行时不支持任何 WebM 录制编码，无法导出');
    }
    this.mimeType = mimeType;
    this.stream = options.canvas.captureStream(options.fps);
    if (options.audioStream) {
      for (const track of options.audioStream.getAudioTracks()) {
        this.stream.addTrack(track);
      }
    }
    const recorderOptions: MediaRecorderOptions = { mimeType };
    if (options.videoBitsPerSecond !== undefined) {
      recorderOptions.videoBitsPerSecond = options.videoBitsPerSecond;
    }
    this.recorder = new MediaRecorder(this.stream, recorderOptions);
    this.recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
  }

  get recording(): boolean {
    return this.recorder.state === 'recording';
  }

  start(): void {
    if (this.recorder.state !== 'inactive') throw new Error('录制器已启动');
    this.recorder.start(200);
  }

  stop(): Promise<Blob> {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = new Promise<Blob>((resolve, reject) => {
      this.recorder.onstop = () => {
        this.releaseVideoTracks();
        const type = this.mimeType.split(';')[0] ?? 'video/webm';
        const blob = new Blob(this.chunks, { type });
        if (this.canceled) {
          reject(new Error('导出已取消'));
          return;
        }
        if (blob.size === 0) {
          reject(new Error('录制结果为空：没有可导出的画面'));
          return;
        }
        resolve(blob);
      };
      this.recorder.onerror = () => {
        this.releaseVideoTracks();
        reject(new Error('录制器发生错误，导出中断'));
      };
      if (this.recorder.state === 'inactive') {
        reject(new Error('录制器未启动'));
        return;
      }
      this.recorder.stop();
    });
    return this.stopPromise;
  }

  cancel(): void {
    this.canceled = true;
    if (this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        this.releaseVideoTracks();
      }
    } else {
      this.releaseVideoTracks();
    }
  }

  /** 只停止本录制器创建的画布视频轨；音频轨归属播放引擎，不能在此释放。 */
  private releaseVideoTracks(): void {
    for (const track of this.stream.getVideoTracks()) {
      track.stop();
    }
  }
}
