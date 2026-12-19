import {
  activeSequence,
  createClip,
  createMediaAsset,
  createProject,
  type MediaAsset,
  type ProjectDoc,
} from '@videostudio/core';
import { describe, expect, it } from 'vitest';
import { buildRenderPlan } from './plan.js';

function withVideoAsset(doc: ProjectDoc): MediaAsset {
  const asset = createMediaAsset({
    kind: 'video',
    name: 'clip.mp4',
    path: 'E:\\media\\clip.mp4',
    durationUs: 10_000_000,
    probe: {
      container: 'mov,mp4',
      video: {
        codec: 'h264',
        width: 1920,
        height: 1080,
        frameRate: { num: 25, den: 1 },
        rotation: 0,
        pixelFormat: 'yuv420p',
      },
      audio: { codec: 'aac', sampleRate: 48_000, channels: 2, bitRate: 128_000 },
    },
  });
  doc.assets.push(asset);
  return asset;
}

function presetOf(doc: ProjectDoc) {
  return doc.exportPresets[0]!;
}

describe('渲染计划', () => {
  it('把视频片段映射为图层与音频，并保留入点/时长/变换', () => {
    const doc = createProject({ name: '计划测试' });
    const asset = withVideoAsset(doc);
    const clip = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 500_000,
      durationUs: 2_000_000,
      sourceInUs: 1_000_000,
      transform: { x: 0.3, y: 0.7, scale: 0.5, rotationDeg: 15, opacity: 0.8 },
      label: '主镜头',
    });
    activeSequence(doc).tracks[0]!.clips.push(clip);

    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'E:\\out\\a.mp4');
    expect(warnings).toEqual([]);
    expect(plan.durationUs).toBe(2_500_000);
    expect(plan.layers).toHaveLength(1);
    expect(plan.layers[0]).toMatchObject({
      kind: 'video',
      path: 'E:\\media\\clip.mp4',
      startUs: 500_000,
      durationUs: 2_000_000,
      sourceInUs: 1_000_000,
      speedNum: 1,
      speedDen: 1,
      label: '主镜头',
    });
    expect(plan.layers[0]!.transform).toEqual({
      x: 0.3,
      y: 0.7,
      scale: 0.5,
      rotationDeg: 15,
      opacity: 0.8,
    });
    expect(plan.audio).toHaveLength(1);
    expect(plan.audio[0]).toMatchObject({ volume: 1, durationUs: 2_000_000 });
    expect(plan.outputPath).toBe('E:\\out\\a.mp4');
    expect(plan.fpsNum).toBe(30_000);
    expect(plan.fpsDen).toBe(1001);
  });

  it('隐藏视频轨与静音音频轨不进入导出', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const sequence = activeSequence(doc);
    sequence.tracks[0]!.hidden = true;
    sequence.tracks[0]!.clips.push(
      createClip({ kind: 'media', assetId: asset.id, timelineStartUs: 0, durationUs: 1_000_000 }),
    );
    sequence.tracks[1]!.muted = true;
    sequence.tracks[1]!.clips.push(
      createClip({ kind: 'media', assetId: asset.id, timelineStartUs: 0, durationUs: 1_000_000 }),
    );

    const { plan } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers).toEqual([]);
    expect(plan.audio).toEqual([]);
  });

  it('文字片段映射为 text 图层，内容进入导出', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'text',
        timelineStartUs: 0,
        durationUs: 1_000_000,
        text: {
          content: '你好',
          fontFamily: 'Arial',
          fontSizePx: 48,
          fontWeight: 400,
          color: '#ffffff',
          backgroundColor: null,
          align: 'center',
          lineHeight: 1.2,
          strokeColor: null,
          strokeWidthPx: 0,
        },
        label: '标题',
      }),
    );
    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers).toHaveLength(1);
    expect(plan.layers[0]).toMatchObject({ kind: 'text', label: '标题' });
    expect(plan.layers[0]!.text?.content).toBe('你好');
  });

  it('字幕片段在无样式时使用默认字幕样式', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'subtitle',
        timelineStartUs: 0,
        durationUs: 2_000_000,
        subtitle: { text: '字幕内容', language: 'zh-CN', source: 'manual', confidence: null },
        label: '字幕',
      }),
    );
    const { plan } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers[0]).toMatchObject({ kind: 'text' });
    expect(plan.layers[0]!.text).toMatchObject({
      content: '字幕内容',
      color: '#ffffff',
      align: 'center',
    });
  });

  it('效果按用户排序进入渲染计划', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const clip = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 0,
      durationUs: 2_000_000,
      effects: [
        { id: 'eff_blur', effectType: 'blur', enabled: true, params: { value: 2 } },
        { id: 'eff_bright', effectType: 'brightness', enabled: true, params: { value: 1.2 } },
        { id: 'eff_temp', effectType: 'temperature', enabled: true, params: { value: 7000 } },
      ],
    });
    activeSequence(doc).tracks[0]!.clips.push(clip);
    const { plan } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers[0]!.effects.map((effect) => effect.effectType)).toEqual([
      'blur',
      'brightness',
      'temperature',
    ]);
  });

  it('效果只导出启用项，转场生成淡入淡出时长', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const sequence = activeSequence(doc);
    const first = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 0,
      durationUs: 2_000_000,
      effects: [
        { id: 'eff_b', effectType: 'brightness', enabled: true, params: { value: 1.2 } },
        { id: 'eff_c', effectType: 'contrast', enabled: false, params: { value: 1.5 } },
      ],
    });
    const second = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 2_000_000,
      durationUs: 2_000_000,
    });
    sequence.tracks[0]!.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_1',
      type: 'fade',
      durationUs: 400_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers[0]!.effects).toEqual([{ effectType: 'brightness', params: { value: 1.2 } }]);
    expect(plan.layers[0]!.fadeOutUs).toBe(400_000);
    expect(plan.layers[1]!.fadeInUs).toBe(400_000);
    expect(plan.audio[0]!.fadeOutUs).toBe(400_000);
    expect(plan.audio[1]!.fadeInUs).toBe(400_000);
  });

  it('擦除转场生成擦除时长，不再降级为淡入淡出', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const sequence = activeSequence(doc);
    const first = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 0,
      durationUs: 1_000_000,
    });
    const second = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 1_000_000,
      durationUs: 1_000_000,
    });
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
    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers[0]!.wipeOutUs).toBe(200_000);
    expect(plan.layers[0]!.fadeOutUs).toBe(0);
    expect(plan.layers[1]!.wipeInUs).toBe(200_000);
    expect(plan.layers[1]!.fadeInUs).toBe(0);
  });

  it('溶解转场明确告警并跳过', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const sequence = activeSequence(doc);
    const first = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 0,
      durationUs: 1_000_000,
    });
    const second = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 1_000_000,
      durationUs: 1_000_000,
    });
    sequence.tracks[0]!.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_dissolve',
      type: 'dissolve',
      durationUs: 200_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });
    const { warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings.some((item) => item.includes('溶解'))).toBe(true);
  });

  it('素材缺失或引用悬空时跳过并告警', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'media',
        assetId: 'ast_missing',
        timelineStartUs: 0,
        durationUs: 1_000_000,
        label: '悬空片段',
      }),
    );
    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers).toEqual([]);
    expect(warnings.some((item) => item.includes('引用的素材不存在'))).toBe(true);
  });

  it('无音频素材不产生音频轨，纯色片段映射为 solid 图层', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'image',
      name: 'bg.png',
      path: 'E:\\media\\bg.png',
      durationUs: null,
      probe: null,
    });
    doc.assets.push(asset);
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'media',
        assetId: asset.id,
        timelineStartUs: 0,
        durationUs: 1_000_000,
      }),
      createClip({
        kind: 'solid',
        color: '#ff0000',
        timelineStartUs: 1_000_000,
        durationUs: 500_000,
        layerOrder: 1,
      }),
    );
    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers.map((layer) => layer.kind)).toEqual(['image', 'solid']);
    expect(plan.layers[1]!.color).toBe('#ff0000');
    expect(plan.audio).toEqual([]);
  });
});
