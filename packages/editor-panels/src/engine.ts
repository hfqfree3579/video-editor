/**
 * 媒体播放引擎：把播放头同步到 video/audio 元素，并为预览与导出提供帧来源与音频流。
 * 不依赖 store：文档与素材 URL 均由调用方通过回调提供（见 docs/architecture.md ADR-002/009）。
 */

import { clampUs, projectDurationUs, type AssetKind, type ProjectDoc } from '@videostudio/core';
import { evaluateFrame, type FrameSource } from '@videostudio/renderer';

type AssetElement = HTMLVideoElement | HTMLAudioElement | HTMLImageElement;

export interface MediaEngineOptions {
  getDoc(): ProjectDoc;
  getUrl(assetId: string): string | null;
}

function isMediaElement(element: AssetElement): element is HTMLVideoElement | HTMLAudioElement {
  return element instanceof HTMLMediaElement;
}

export class MediaEngine {
  private readonly getDoc: () => ProjectDoc;
  private readonly getUrl: (assetId: string) => string | null;

  private readonly elements = new Map<string, AssetElement>();
  private readonly sourceNodes = new Map<string, MediaElementAudioSourceNode>();
  private readonly gainNodes = new Map<string, GainNode>();
  private masterVolume = 1;

  private audioContext: AudioContext | null = null;
  private exportDestination: MediaStreamAudioDestinationNode | null = null;

  private frameListener: ((timeUs: number) => void) | null = null;
  private endedListener: (() => void) | null = null;

  private rafId = 0;
  private playing = false;
  private startUs = 0;
  private startedAtMs = 0;
  private timeUs = 0;

  constructor(options: MediaEngineOptions) {
    this.getDoc = options.getDoc;
    this.getUrl = options.getUrl;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get currentTimeUs(): number {
    return this.timeUs;
  }

  setFrameListener(listener: ((timeUs: number) => void) | null): void {
    this.frameListener = listener;
  }

  setEndedListener(listener: (() => void) | null): void {
    this.endedListener = listener;
  }

  start(fromUs: number): void {
    const duration = projectDurationUs(this.getDoc());
    if (duration <= 0) return;
    this.playing = true;
    this.startUs = clampUs(fromUs, 0, duration);
    this.timeUs = this.startUs;
    this.startedAtMs = performance.now();
    this.tick(this.startedAtMs);
    if (this.playing) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    for (const element of this.elements.values()) {
      if (isMediaElement(element) && !element.paused) element.pause();
    }
  }

  seek(timeUs: number): void {
    const duration = projectDurationUs(this.getDoc());
    const target = clampUs(Math.round(timeUs), 0, duration);
    this.timeUs = target;
    if (this.playing) {
      this.startUs = target;
      this.startedAtMs = performance.now();
    }
    this.sync(target, this.playing);
    this.emit(target);
  }

  /** 停止播放并释放所有元素与音频节点（组件卸载时调用）。 */
  dispose(): void {
    this.pause();
    for (const element of this.elements.values()) {
      if (isMediaElement(element)) {
        element.pause();
        element.removeAttribute('src');
        element.load();
      } else {
        element.removeAttribute('src');
      }
    }
    this.elements.clear();
    this.sourceNodes.clear();
    this.gainNodes.clear();
    if (this.audioContext) {
      void this.audioContext.close().catch(() => undefined);
      this.audioContext = null;
    }
    this.exportDestination = null;
    this.frameListener = null;
    this.endedListener = null;
  }

  /** 素材帧来源：播放器元素就绪时才返回，避免用空白帧冒充真实画面。 */
  resolveSource(assetId: string, clipId = assetId): FrameSource | null {
    const element = this.elements.get(clipId);
    if (!element) return null;
    if (element instanceof HTMLImageElement) {
      if (!element.complete || element.naturalWidth === 0) return null;
      return { source: element, width: element.naturalWidth, height: element.naturalHeight };
    }
    if (element instanceof HTMLVideoElement) {
      if (element.videoWidth === 0) return null;
      return { source: element, width: element.videoWidth, height: element.videoHeight };
    }
    return null;
  }

  /** 建立 WebAudio 图：元素音频经增益节点送到扬声器与导出目标。 */
  ensureAudioGraph(): AudioContext | null {
    if (this.audioContext) {
      void this.audioContext.resume().catch(() => undefined);
      return this.audioContext;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.audioContext = new Ctor();
      this.exportDestination = this.audioContext.createMediaStreamDestination();
    } catch {
      this.audioContext = null;
      this.exportDestination = null;
      return null;
    }
    for (const [elementKey, element] of this.elements) {
      if (isMediaElement(element)) this.attachAudioNode(elementKey, element);
    }
    return this.audioContext;
  }

  createExportAudioStream(): MediaStream | null {
    return this.exportDestination?.stream ?? null;
  }

  /** 导出前准备：确保音频图存在、回到 0 并等待当前活跃元素至少可出帧。 */
  async prepareForExport(): Promise<void> {
    this.ensureAudioGraph();
    this.seek(0);
    const waits: Promise<void>[] = [];
    for (const element of this.elements.values()) {
      if (isMediaElement(element)) waits.push(waitForReady(element));
    }
    await Promise.race([Promise.all(waits), delay(3_000)]);
    if (this.audioContext) {
      await this.audioContext.resume().catch(() => undefined);
    }
    this.sync(0, false);
  }

  private tick = (now: number): void => {
    if (!this.playing) return;
    const duration = projectDurationUs(this.getDoc());
    const elapsedUs = (now - this.startedAtMs) * 1_000;
    let time = this.startUs + elapsedUs;

    if (duration <= 0 || time >= duration) {
      time = Math.max(0, duration);
      this.pause();
      this.sync(time, false);
      this.emit(time);
      this.endedListener?.();
      return;
    }

    this.timeUs = time;
    this.sync(time, true);
    this.emit(time);
    this.rafId = requestAnimationFrame(this.tick);
  };

  private emit(timeUs: number): void {
    this.frameListener?.(timeUs);
  }

  private ensureElement(assetId: string, elementKey: string): AssetElement | null {
    const existing = this.elements.get(elementKey);
    if (existing) return existing;

    const asset = this.getDoc().assets.find((item) => item.id === assetId);
    if (!asset) return null;
    const url = this.getUrl(assetId);
    if (!url) return null;

    const element = createElementForKind(asset.kind, url);
    this.elements.set(elementKey, element);
    if (isMediaElement(element)) this.attachAudioNode(elementKey, element);
    return element;
  }

  private attachAudioNode(elementKey: string, element: HTMLMediaElement): void {
    if (!this.audioContext || this.sourceNodes.has(elementKey)) return;
    try {
      const node = this.audioContext.createMediaElementSource(element);
      const gain = this.audioContext.createGain();
      gain.gain.value = this.masterVolume;
      node.connect(gain);
      gain.connect(this.audioContext.destination);
      if (this.exportDestination) gain.connect(this.exportDestination);
      this.sourceNodes.set(elementKey, node);
      this.gainNodes.set(elementKey, gain);
    } catch {
      // 同一元素不能重复创建 source；失败时保留元素自身输出，不影响预览。
    }
  }

  /** 预览主音量（0~1），不影响导出音量。 */
  setMasterVolume(volume: number): void {
    this.masterVolume = Math.min(1, Math.max(0, volume));
    for (const gain of this.gainNodes.values()) {
      gain.gain.value = this.masterVolume;
    }
  }

  private sync(timeUs: number, playing: boolean): void {
    const frame = evaluateFrame(this.getDoc(), timeUs);
    const activeKeys = new Set<string>();
    const audioByClip = new Map(frame.audio.map((layer) => [layer.clipId, layer]));

    for (const layer of frame.layers) {
      if (!layer.assetId || layer.kind === 'text' || layer.kind === 'solid') continue;
      const element = this.ensureElement(layer.assetId, layer.clipId);
      if (!element || !isMediaElement(element)) continue;
      activeKeys.add(layer.clipId);
      this.syncElement(element, layer.sourceTimeUs / 1_000_000, playing);
      const audio = audioByClip.get(layer.clipId);
      applyAudio(element, audio?.volume ?? 0, audio?.muted ?? true);
    }

    for (const layer of frame.audio) {
      if (activeKeys.has(layer.clipId)) continue;
      const element = this.ensureElement(layer.assetId, layer.clipId);
      if (!element || !isMediaElement(element)) continue;
      activeKeys.add(layer.clipId);
      this.syncElement(element, layer.sourceTimeUs / 1_000_000, playing);
      applyAudio(element, layer.volume, layer.muted);
    }

    for (const [elementKey, element] of this.elements) {
      if (activeKeys.has(elementKey) || !isMediaElement(element)) continue;
      if (!element.paused) element.pause();
    }
  }

  private syncElement(element: HTMLMediaElement, sourceTimeSec: number, playing: boolean): void {
    const drift = Math.abs(element.currentTime - sourceTimeSec);

    if (!playing) {
      if (!element.paused) element.pause();
      if (drift > 0.02) element.currentTime = sourceTimeSec;
      return;
    }

    if (element.paused) {
      if (drift > 0.15) element.currentTime = sourceTimeSec;
      void element.play().catch(() => undefined);
      return;
    }

    // 播放中只做硬校正，避免每帧 seek 导致解码抖动。
    if (drift > 0.3) element.currentTime = sourceTimeSec;
  }
}

function createElementForKind(kind: AssetKind, url: string): AssetElement {
  if (kind === 'image') {
    const image = new Image();
    image.src = url;
    return image;
  }
  if (kind === 'audio') {
    const audio = document.createElement('audio');
    audio.src = url;
    audio.preload = 'auto';
    return audio;
  }
  const video = document.createElement('video');
  video.src = url;
  video.preload = 'auto';
  video.playsInline = true;
  return video;
}

function applyAudio(element: HTMLMediaElement, volume: number, muted: boolean): void {
  // HTMLMediaElement.volume 仅支持 0~1，超过 1 的增益由后续导出链处理。
  element.volume = Math.min(1, Math.max(0, volume));
  element.muted = muted || volume <= 0;
}

function waitForReady(element: HTMLMediaElement): Promise<void> {
  if (element.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      element.removeEventListener('loadeddata', finish);
      element.removeEventListener('canplay', finish);
      element.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, 3_000);
    element.addEventListener('loadeddata', finish);
    element.addEventListener('canplay', finish);
    element.addEventListener('error', finish);
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
