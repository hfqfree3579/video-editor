import { activeSequence, createClip, createMediaAsset, createProject } from '@videostudio/core';
import { describe, expect, it } from 'vitest';
import { evaluateFrame } from './frame.js';

const SEC = 1_000_000;

describe('CompositionFrame 求值', () => {
  it('只包含当前时刻活跃的片段，片段结束时刻不再命中', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#111111' }),
    );
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: SEC, durationUs: SEC, kind: 'solid', color: '#222222' }),
    );

    expect(evaluateFrame(doc, 0).layers.map((layer) => layer.color)).toEqual(['#111111']);
    expect(evaluateFrame(doc, SEC - 1).layers.map((layer) => layer.color)).toEqual(['#111111']);
    expect(evaluateFrame(doc, SEC).layers.map((layer) => layer.color)).toEqual(['#222222']);
    expect(evaluateFrame(doc, 5 * SEC).layers).toHaveLength(0);
  });

  it('按轨道 index 升序输出图层（index 小的先绘制）', () => {
    const doc = createProject();
    const overlay = {
      ...activeSequence(doc).tracks[0]!,
      id: 'trk_overlay',
      index: 2,
      clips: [createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#333333' })],
    };
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#111111' }),
    );
    activeSequence(doc).tracks.push(overlay);

    const frame = evaluateFrame(doc, SEC / 2);
    expect(frame.layers.map((layer) => layer.color)).toEqual(['#111111', '#333333']);
  });

  it('隐藏轨道不参与预览', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.hidden = true;
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#111111' }),
    );
    expect(evaluateFrame(doc, SEC / 2).layers).toHaveLength(0);
  });

  it('独奏轨存在时预览只保留独奏轨，与导出计划口径一致', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    sequence.tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#111111' }),
    );
    sequence.tracks.push({
      ...sequence.tracks[0]!,
      id: 'trk_solo',
      index: 2,
      solo: true,
      clips: [createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid', color: '#222222' })],
    });
    const frame = evaluateFrame(doc, SEC / 2);
    expect(frame.layers.map((layer) => layer.color)).toEqual(['#222222']);
  });

  it('擦除转场在入点展开、出点收缩，并保持不透明度不变', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    const first = createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid' });
    const second = createClip({ timelineStartUs: SEC, durationUs: SEC, kind: 'solid' });
    sequence.tracks[0]!.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_wipe',
      type: 'wipe',
      durationUs: 200_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    const before = evaluateFrame(doc, 950_000).layers[0]!;
    expect(before.wipeOut).toBeCloseTo(0.25);
    expect(before.opacity).toBe(1);
    const after = evaluateFrame(doc, 1_100_000).layers[0]!;
    expect(after.wipeIn).toBeCloseTo(0.5);
    expect(after.opacity).toBe(1);
  });

  it('音频层音量 = 片段音量 × 轨道增益，并传递静音状态', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'audio',
      name: 'bgm.mp3',
      path: 'bgm.mp3',
      durationUs: 10 * SEC,
      probe: null,
    });
    doc.assets.push(asset);
    const audioTrack = activeSequence(doc).tracks[1]!;
    audioTrack.gain = 0.5;
    audioTrack.muted = true;
    audioTrack.clips.push(
      createClip({ timelineStartUs: 0, durationUs: 2 * SEC, assetId: asset.id, volume: 0.8 }),
    );

    const frame = evaluateFrame(doc, SEC);
    expect(frame.audio).toHaveLength(1);
    expect(frame.audio[0]).toMatchObject({ assetId: asset.id, volume: 0.4, muted: true });
  });

  it('图片素材不会产生音频层', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'image',
      name: 'cover.png',
      path: 'cover.png',
      durationUs: null,
      probe: null,
    });
    doc.assets.push(asset);
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: SEC, assetId: asset.id }),
    );
    const frame = evaluateFrame(doc, SEC / 2);
    expect(frame.layers).toHaveLength(1);
    expect(frame.layers[0]!.kind).toBe('image');
    expect(frame.audio).toHaveLength(0);
  });

  it('字幕片段使用 text 图层与默认字幕样式', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'subtitle',
        timelineStartUs: 0,
        durationUs: SEC,
        subtitle: { text: '第一行\n第二行', language: 'zh-CN', source: 'manual', confidence: null },
      }),
    );
    const frame = evaluateFrame(doc, SEC / 2);
    expect(frame.layers[0]!.kind).toBe('text');
    expect(frame.layers[0]!.text).toMatchObject({ content: '第一行\n第二行', fontSizePx: 44 });
  });

  it('转场在边界生成淡入淡出透明度', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    const first = createClip({ timelineStartUs: 0, durationUs: 2 * SEC, kind: 'solid' });
    const second = createClip({ timelineStartUs: 2 * SEC, durationUs: 2 * SEC, kind: 'solid' });
    track.clips.push(first, second);
    activeSequence(doc).transitions.push({
      id: 'trs_fade',
      type: 'fade',
      durationUs: 400_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    expect(evaluateFrame(doc, 2 * SEC).layers[0]!.opacity).toBe(0);
    expect(evaluateFrame(doc, 2 * SEC + 200_000).layers[0]!.opacity).toBeCloseTo(0.5, 3);
    expect(evaluateFrame(doc, 2 * SEC - 200_000).layers[0]!.opacity).toBeCloseTo(0.5, 3);
    expect(evaluateFrame(doc, 2 * SEC - 1).layers[0]!.opacity).toBeCloseTo(0, 3);
  });

  it('效果实例传递到图层且保留启用状态', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        timelineStartUs: 0,
        durationUs: SEC,
        kind: 'solid',
        effects: [
          { id: 'eff_1', effectType: 'brightness', enabled: true, params: { value: 1.2 } },
          { id: 'eff_2', effectType: 'blur', enabled: false, params: { value: 4 } },
        ],
      }),
    );
    const layer = evaluateFrame(doc, SEC / 2).layers[0]!;
    expect(layer.effects).toHaveLength(2);
    expect(layer.effects[0]).toMatchObject({ effectType: 'brightness', enabled: true });
    expect(layer.effects[1]!.enabled).toBe(false);
  });
});
