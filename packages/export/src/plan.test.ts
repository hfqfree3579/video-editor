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

  it('文字动画写入渲染计划并夹取时长', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'text',
        timelineStartUs: 0,
        durationUs: 1_000_000,
        text: {
          content: '动画标题',
          fontFamily: 'Arial',
          fontSizePx: 48,
          fontWeight: 400,
          color: '#ffffff',
          backgroundColor: null,
          align: 'center',
          lineHeight: 1.2,
          strokeColor: null,
          strokeWidthPx: 0,
          animation: { in: 'fade', out: 'slide-up', durationUs: 5_000_000 },
        },
      }),
    );
    const { plan } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers[0]!.text?.animation).toEqual({
      in: 'fade',
      out: 'slide-up',
      durationUs: 2_000_000,
    });
  });

  it('未配置文字动画时渲染计划为 null', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({
        kind: 'text',
        timelineStartUs: 0,
        durationUs: 1_000_000,
        text: {
          content: '静态标题',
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
      }),
    );
    const { plan } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(plan.layers[0]!.text?.animation).toBeNull();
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

  it('擦除转场让后段提前铺底，前段通过擦除露出后段', () => {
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
    expect(plan.layers.map((layer) => layer.startUs)).toEqual([800_000, 0]);
    expect(plan.layers[0]).toMatchObject({
      startUs: 800_000,
      durationUs: 1_200_000,
      wipeInUs: 0,
      wipeOutUs: 0,
      fadeInUs: 0,
    });
    expect(plan.layers[1]).toMatchObject({
      startUs: 0,
      durationUs: 1_000_000,
      wipeOutUs: 200_000,
      fadeOutUs: 0,
    });
    expect(plan.audio[1]).toMatchObject({
      startUs: 800_000,
      durationUs: 1_200_000,
      fadeInUs: 0,
      fadeOutUs: 0,
    });
  });

  it('溶解转场生成前后重叠、前段淡出与音频交叉淡变', () => {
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
    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers.map((layer) => layer.startUs)).toEqual([800_000, 0]);
    expect(plan.layers[0]).toMatchObject({
      startUs: 800_000,
      durationUs: 1_200_000,
      fadeInUs: 0,
      fadeOutUs: 0,
    });
    expect(plan.layers[1]).toMatchObject({
      startUs: 0,
      durationUs: 1_000_000,
      fadeInUs: 0,
      fadeOutUs: 200_000,
    });
    expect(plan.audio[0]).toMatchObject({
      startUs: 0,
      durationUs: 1_000_000,
      fadeInUs: 0,
      fadeOutUs: 200_000,
    });
    expect(plan.audio[1]).toMatchObject({
      startUs: 800_000,
      durationUs: 1_200_000,
      fadeInUs: 200_000,
      fadeOutUs: 0,
    });
  });

  it('连续交叉转场按后段到前段生成叠加顺序', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    const first = createClip({
      timelineStartUs: 0,
      durationUs: 1_000_000,
      kind: 'solid',
      label: 'A',
    });
    const second = createClip({
      timelineStartUs: 1_000_000,
      durationUs: 1_000_000,
      kind: 'solid',
      label: 'B',
    });
    const third = createClip({
      timelineStartUs: 2_000_000,
      durationUs: 1_000_000,
      kind: 'solid',
      label: 'C',
    });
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

    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'out.mp4');
    expect(warnings).toEqual([]);
    expect(plan.layers.map((layer) => layer.label)).toEqual(['C', 'B', 'A']);
    expect(plan.layers.map((layer) => layer.startUs)).toEqual([1_800_000, 800_000, 0]);
  });

  it('蒙版进入渲染计划，暂不支持的类型明确告警', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
    const clip = createClip({
      kind: 'media',
      assetId: asset.id,
      timelineStartUs: 0,
      durationUs: 2_000_000,
    });
    clip.masks = [
      {
        id: 'msk_1',
        type: 'rectangle',
        points: [],
        position: { x: 0.5, y: 0.5 },
        size: { width: 0.5, height: 0.4 },
        rotationDeg: 15,
        feather: 0.1,
        expansion: 0.02,
        opacity: 0.8,
        inverted: true,
        keyframes: [
          {
            param: 'positionX',
            points: [
              { tUs: 0, value: 0.2, interp: 'linear' },
              { tUs: 1_000_000, value: 0.8, interp: 'linear' },
            ],
          },
        ],
        aiMaskRef: null,
      },
      {
        id: 'msk_2',
        type: 'polygon',
        points: [{ x: 0, y: 0 }],
        position: { x: 0.5, y: 0.5 },
        size: { width: 1, height: 1 },
        rotationDeg: 0,
        feather: 0,
        expansion: 0,
        opacity: 1,
        inverted: false,
        keyframes: [],
        aiMaskRef: null,
      },
    ];
    activeSequence(doc).tracks[0]!.clips.push(clip);

    const { plan, warnings } = buildRenderPlan(doc, presetOf(doc), 'E:\\out\\mask.mp4');
    expect(plan.layers[0]!.masks).toEqual([
      {
        type: 'rectangle',
        points: [],
        position: { x: 0.5, y: 0.5 },
        size: { width: 0.5, height: 0.4 },
        rotationDeg: 15,
        feather: 0.1,
        expansion: 0.02,
        opacity: 0.8,
        inverted: true,
        keyframes: {
          x: [
            { tUs: 0, value: 0.2, interp: 'linear' },
            { tUs: 1_000_000, value: 0.8, interp: 'linear' },
          ],
          y: [],
          width: [],
          height: [],
          rotationDeg: [],
          feather: [],
          expansion: [],
          opacity: [],
        },
      },
    ]);
    expect(warnings.some((item) => item.includes('蒙版类型 polygon'))).toBe(true);
  });

  it('画中画关键帧进入渲染计划，并按图层起点换算时间', () => {
    const doc = createProject();
    const asset = withVideoAsset(doc);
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
      durationUs: 2_000_000,
    });
    second.keyframes = [
      {
        param: 'positionX',
        points: [
          { tUs: 0, value: 0.2, interp: 'easeIn' },
          { tUs: 1_000_000, value: 0.8, interp: 'linear' },
        ],
      },
    ];
    const sequence = activeSequence(doc);
    sequence.tracks[0]!.clips.push(first, second);
    sequence.transitions.push({
      id: 'trs_kf',
      type: 'dissolve',
      durationUs: 200_000,
      params: {},
      fromClipId: first.id,
      toClipId: second.id,
      alignment: 'center',
    });

    const { plan } = buildRenderPlan(doc, presetOf(doc), 'E:\\out\\kf.mp4');
    const layer = plan.layers.find((item) => item.startUs === 800_000)!;
    expect(layer.transformKeyframes).toEqual({
      x: [
        { tUs: 200_000, value: 0.2, interp: 'easeIn' },
        { tUs: 1_200_000, value: 0.8, interp: 'linear' },
      ],
      y: [],
      scale: [],
      rotationDeg: [],
      opacity: [],
    });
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
