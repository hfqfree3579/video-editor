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

  it('擦除转场让后段提前铺底，前段尾段收缩并露出后段', () => {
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

    const before = evaluateFrame(doc, 799_999).layers;
    expect(before.map((layer) => layer.clipId)).toEqual([first.id]);

    const middle = evaluateFrame(doc, 900_000).layers;
    expect(middle.map((layer) => layer.clipId)).toEqual([second.id, first.id]);
    expect(middle[0]).toMatchObject({ wipeIn: 1, wipeOut: 1, sourceTimeUs: 100_000 });
    expect(middle[1]).toMatchObject({ wipeOut: 0.5, opacity: 1, sourceTimeUs: 900_000 });

    const after = evaluateFrame(doc, SEC).layers;
    expect(after.map((layer) => layer.clipId)).toEqual([second.id]);
    expect(after[0]).toMatchObject({ wipeIn: 1, sourceTimeUs: 200_000 });
  });

  it('溶解转场在重叠区交叉改变前段透明度，后段提前且始终铺底', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    const first = createClip({ timelineStartUs: 0, durationUs: 2 * SEC, kind: 'solid' });
    const second = createClip({ timelineStartUs: 2 * SEC, durationUs: 2 * SEC, kind: 'solid' });
    sequence.tracks[0]!.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_dissolve',
      type: 'dissolve',
      durationUs: 400_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    expect(evaluateFrame(doc, 1_599_999).layers.map((layer) => layer.clipId)).toEqual([first.id]);
    const middle = evaluateFrame(doc, 1_800_000).layers;
    expect(middle.map((layer) => layer.clipId)).toEqual([second.id, first.id]);
    expect(middle[0]).toMatchObject({ opacity: 1, sourceTimeUs: 200_000 });
    expect(middle[1]).toMatchObject({ opacity: 0.5, sourceTimeUs: 1_800_000 });

    const after = evaluateFrame(doc, 2 * SEC).layers;
    expect(after.map((layer) => layer.clipId)).toEqual([second.id]);
    expect(after[0]).toMatchObject({ opacity: 1, sourceTimeUs: 400_000 });
  });

  it('连续交叉转场按后段到前段排列，避免中间片段被下一段盖住', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    const first = createClip({ timelineStartUs: 0, durationUs: SEC, kind: 'solid' });
    const second = createClip({ timelineStartUs: SEC, durationUs: SEC, kind: 'solid' });
    const third = createClip({ timelineStartUs: 2 * SEC, durationUs: SEC, kind: 'solid' });
    sequence.tracks[0]!.clips.push(first, second, third);
    sequence.transitions.push(
      {
        id: 'trs_chain_dissolve',
        type: 'dissolve',
        durationUs: 200_000,
        params: {},
        fromClipId: first.id,
        toClipId: second.id,
        alignment: 'center',
      },
      {
        id: 'trs_chain_wipe',
        type: 'wipe',
        durationUs: 200_000,
        params: {},
        fromClipId: second.id,
        toClipId: third.id,
        alignment: 'center',
      },
    );

    expect(evaluateFrame(doc, 900_000).layers.map((layer) => layer.clipId)).toEqual([
      second.id,
      first.id,
    ]);
    expect(evaluateFrame(doc, 1_900_000).layers.map((layer) => layer.clipId)).toEqual([
      third.id,
      second.id,
    ]);
  });

  it('溶解转场预览音频在提前段交叉淡变', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'audio',
      name: 'bgm.mp3',
      path: 'bgm.mp3',
      durationUs: 10 * SEC,
      probe: null,
    });
    doc.assets.push(asset);
    const sequence = activeSequence(doc);
    const track = sequence.tracks[1]!;
    const first = createClip({ timelineStartUs: 0, durationUs: SEC, assetId: asset.id });
    const second = createClip({ timelineStartUs: SEC, durationUs: SEC, assetId: asset.id });
    track.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_dissolve_audio',
      type: 'dissolve',
      durationUs: 200_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    const middle = evaluateFrame(doc, 900_000).audio;
    expect(middle.map((layer) => layer.clipId)).toEqual([first.id, second.id]);
    expect(middle[0]).toMatchObject({ volume: 0.5, sourceTimeUs: 900_000 });
    expect(middle[1]).toMatchObject({ volume: 0.5, sourceTimeUs: 100_000 });
  });

  it('画中画关键帧在预览中逐帧求值，未打关键帧的参数保持静态', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'video',
      name: 'pip.mp4',
      path: 'pip.mp4',
      durationUs: 5 * SEC,
      probe: null,
    });
    doc.assets.push(asset);
    const clip = createClip({ timelineStartUs: 0, durationUs: 2 * SEC, assetId: asset.id });
    clip.transform = { x: 0.5, y: 0.5, scale: 0.5, rotationDeg: 0, opacity: 1 };
    clip.keyframes = [
      {
        param: 'positionX',
        points: [
          { tUs: 0, value: 0.2, interp: 'linear' },
          { tUs: 2 * SEC, value: 0.8, interp: 'linear' },
        ],
      },
      {
        param: 'opacity',
        points: [
          { tUs: 0, value: 0.4, interp: 'linear' },
          { tUs: 2 * SEC, value: 1, interp: 'linear' },
        ],
      },
    ];
    activeSequence(doc).tracks[0]!.clips.push(clip);

    const start = evaluateFrame(doc, 0).layers[0]!;
    expect(start.transform.x).toBeCloseTo(0.2);
    expect(start.transform.scale).toBe(0.5);
    expect(start.opacity).toBeCloseTo(0.4);

    const middle = evaluateFrame(doc, SEC).layers[0]!;
    expect(middle.transform.x).toBeCloseTo(0.5);
    expect(middle.opacity).toBeCloseTo(0.7);

    const end = evaluateFrame(doc, 2 * SEC - 1).layers[0]!;
    expect(end.transform.x).toBeCloseTo(0.8);
    expect(end.opacity).toBeCloseTo(1);
  });

  it('片段的蒙版原样进入图层，供预览裁切', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'video',
      name: 'mask.mp4',
      path: 'mask.mp4',
      durationUs: 5 * SEC,
      probe: null,
    });
    doc.assets.push(asset);
    const clip = createClip({ timelineStartUs: 0, durationUs: 2 * SEC, assetId: asset.id });
    clip.masks = [
      {
        id: 'msk_1',
        type: 'ellipse',
        points: [],
        position: { x: 0.5, y: 0.5 },
        size: { width: 0.4, height: 0.4 },
        rotationDeg: 0,
        feather: 0.1,
        expansion: 0,
        opacity: 1,
        inverted: false,
        keyframes: [
          {
            param: 'positionX',
            points: [
              { tUs: 0, value: 0.2, interp: 'linear' },
              { tUs: 2 * SEC, value: 0.8, interp: 'linear' },
            ],
          },
        ],
        aiMaskRef: null,
      },
    ];
    activeSequence(doc).tracks[0]!.clips.push(clip);

    const start = evaluateFrame(doc, 0).layers[0]!;
    expect(start.masks).toHaveLength(1);
    expect(start.masks[0]!.type).toBe('ellipse');
    expect(start.masks[0]!.position.x).toBeCloseTo(0.2);

    const middle = evaluateFrame(doc, SEC / 2).layers[0]!;
    // 0.5s / 2s 处线性插值到 0.35。
    expect(middle.masks[0]!.position.x).toBeCloseTo(0.35);
    expect(middle.masks[0]!.size).toEqual({ width: 0.4, height: 0.4 });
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

  it('文字动画按片段本地时间求值', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'text',
        timelineStartUs: SEC,
        durationUs: 2 * SEC,
        text: {
          content: '标题',
          fontFamily: 'Microsoft YaHei',
          fontSizePx: 48,
          fontWeight: 600,
          color: '#ffffff',
          backgroundColor: null,
          align: 'center',
          lineHeight: 1.3,
          strokeColor: null,
          strokeWidthPx: 0,
          animation: { in: 'fade', out: 'none', durationUs: SEC },
        },
      }),
    );
    expect(evaluateFrame(doc, SEC).layers[0]!.textAnimation?.alpha).toBe(0);
    expect(evaluateFrame(doc, SEC + SEC / 2).layers[0]!.textAnimation?.alpha).toBeCloseTo(0.5, 3);
    expect(evaluateFrame(doc, SEC + SEC).layers[0]!.textAnimation?.alpha).toBe(1);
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
