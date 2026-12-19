import { describe, expect, it } from 'vitest';
import {
  buildMediaProbe,
  durationUsFromSeconds,
  fileExtension,
  inferAssetKind,
  mimeTypeForFile,
} from './probe.js';

describe('媒体类型推断', () => {
  it('按扩展名识别视频/音频/图片，未知返回 null', () => {
    expect(inferAssetKind('clip.MP4')).toBe('video');
    expect(inferAssetKind('bgm.wav')).toBe('audio');
    expect(inferAssetKind('cover.jpeg')).toBe('image');
    expect(inferAssetKind('readme.txt')).toBeNull();
    expect(inferAssetKind('noext')).toBeNull();
    expect(fileExtension('archive.tar.gz')).toBe('gz');
  });

  it('MIME 映射覆盖常见格式，未知退回 octet-stream', () => {
    expect(mimeTypeForFile('a.mp4')).toBe('video/mp4');
    expect(mimeTypeForFile('a.mp3')).toBe('audio/mpeg');
    expect(mimeTypeForFile('a.unknown')).toBe('application/octet-stream');
  });
});

describe('探测结果构造', () => {
  it('图片只有尺寸没有时长与音轨', () => {
    const probe = buildMediaProbe('image', {
      durationSeconds: null,
      width: 1280,
      height: 720,
      hasAudio: false,
      container: 'png',
    });
    expect(probe.video).toMatchObject({ width: 1280, height: 720 });
    expect(probe.audio).toBeNull();
    expect(probe.container).toBe('png');
  });

  it('音频素材没有视频轨，未知字段写 null', () => {
    const probe = buildMediaProbe('audio', {
      durationSeconds: 3,
      width: null,
      height: null,
      hasAudio: true,
    });
    expect(probe.video).toBeNull();
    expect(probe.audio).toEqual({ codec: null, sampleRate: null, channels: null, bitRate: null });
  });

  it('视频素材音轨未知时保留 audio 对象，明确无音轨时写 null', () => {
    const unknown = buildMediaProbe('video', {
      durationSeconds: 3,
      width: 1920,
      height: 1080,
      hasAudio: null,
    });
    expect(unknown.video).toMatchObject({ width: 1920, height: 1080, rotation: 0 });
    expect(unknown.audio).not.toBeNull();

    const noAudio = buildMediaProbe('video', {
      durationSeconds: 3,
      width: 640,
      height: 360,
      hasAudio: false,
    });
    expect(noAudio.audio).toBeNull();
  });

  it('时长换算为整数微秒，非法值返回 null', () => {
    expect(durationUsFromSeconds(1.5)).toBe(1_500_000);
    expect(durationUsFromSeconds(0)).toBeNull();
    expect(durationUsFromSeconds(Number.NaN)).toBeNull();
    expect(durationUsFromSeconds(null)).toBeNull();
  });
});
