import {
  activeSequence,
  animatedMask,
  animatedTransform,
  clampMaskKeyframeValue,
  DEFAULT_TEXT_ANIMATION,
  findAsset,
  findClip,
  formatTimecode,
  hasKeyframeTrack,
  keyframeParamLabel,
  MASK_KEYFRAME_PARAMS,
  maskKeyframeParamLabel,
  maskParamValue,
  newId,
  normalizeTextAnimation,
  projectDurationUs,
  removeKeyframe,
  sortedPoints,
  TEXT_ANIMATION_IN_LABELS,
  TEXT_ANIMATION_KINDS,
  TEXT_ANIMATION_OUT_LABELS,
  TRANSFORM_KEYFRAME_PARAMS,
  upsertKeyframe,
  upsertKeyframeAt,
  usToSeconds,
  type EffectInstance,
  type FitMode,
  type MaskInstance,
  type MaskKeyframeParam,
  type MaskKind,
  type TextAnimationKind,
  type TextStyle,
  type Transform,
  type TransformKeyframeParam,
} from '@videostudio/core';
import { defaultSubtitleStyle } from '@videostudio/renderer';
import { setTrackMutedCommand, updateClipCommand, type ClipPatch } from '@videostudio/timeline';
import { Button, KeyValue } from '@videostudio/ui';
import { useEffect, useState, type ReactElement } from 'react';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

export interface InspectorPanelProps {
  session: EditorSession;
  /** 专业模式展示更完整的工程信息。 */
  detailed?: boolean;
}

interface EffectParamMeta {
  key: string;
  label: string;
  /** 参数控件类型；默认数值滑块。 */
  kind?: 'number' | 'color';
  min?: number;
  max?: number;
  step?: number;
  defaultValue: number | string;
}

interface EffectMeta {
  label: string;
  params: EffectParamMeta[];
}

/** 首版效果目录：与 Canvas 预览、FFmpeg 导出保持同名同参。 */
const EFFECT_CATALOG: Record<string, EffectMeta> = {
  brightness: {
    label: '亮度',
    params: [{ key: 'value', label: '亮度', min: 0, max: 2, step: 0.01, defaultValue: 1 }],
  },
  contrast: {
    label: '对比度',
    params: [{ key: 'value', label: '对比度', min: 0, max: 2, step: 0.01, defaultValue: 1 }],
  },
  saturation: {
    label: '饱和度',
    params: [{ key: 'value', label: '饱和度', min: 0, max: 2, step: 0.01, defaultValue: 1 }],
  },
  temperature: {
    label: '色温',
    params: [{ key: 'value', label: '色温 (K)', min: 2000, max: 12000, step: 100, defaultValue: 6500 }],
  },
  blur: {
    label: '模糊',
    params: [{ key: 'value', label: '模糊半径', min: 0, max: 20, step: 0.5, defaultValue: 0 }],
  },
  'chroma-key': {
    label: '抠像（绿幕/蓝幕）',
    params: [
      { key: 'color', label: '键控颜色', kind: 'color', defaultValue: '#00ff00' },
      { key: 'similarity', label: '相似度', min: 0.01, max: 0.6, step: 0.01, defaultValue: 0.2 },
      { key: 'blend', label: '边缘融合', min: 0, max: 0.4, step: 0.01, defaultValue: 0.08 },
    ],
  },
};

/** 画中画预设：四角小窗的归一化中心位置。 */
const PIP_SCALE = 0.34;
const PIP_PRESETS = [
  { label: '左上小窗', x: 0.22, y: 0.24 },
  { label: '右上小窗', x: 0.78, y: 0.24 },
  { label: '左下小窗', x: 0.22, y: 0.76 },
  { label: '右下小窗', x: 0.78, y: 0.76 },
];

/** 首版蒙版类型；多边形/贝塞尔/AI 蒙版尚未接入。 */
const MASK_LABELS: Record<string, string> = {
  rectangle: '矩形蒙版',
  ellipse: '椭圆蒙版',
  'linear-gradient': '线性渐变蒙版',
};

const FONT_FAMILIES = ['Microsoft YaHei', 'SimHei', 'Arial', 'Times New Roman'];

function textStyleOf(
  clip: { kind: string; text: TextStyle | null; subtitle: { text: string } | null } | null,
): TextStyle | null {
  if (!clip) return null;
  if (clip.kind === 'text') return clip.text;
  if (clip.kind === 'subtitle') {
    return clip.text ?? (clip.subtitle ? defaultSubtitleStyle(clip.subtitle.text) : null);
  }
  return null;
}

/** 属性检查器：选中片段时编辑真实参数，未选中时展示工程信息。 */
export function InspectorPanel({ session, detailed = false }: InspectorPanelProps): ReactElement {
  const store = session.store;
  const doc = useStore(store, (state) => state.doc);
  const sequence = activeSequence(doc);
  const selection = useStore(store, (state) => state.selection);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const found = selection.clipId ? findClip(doc, selection.clipId) : null;
  const clip = found?.clip ?? null;
  const asset = clip?.assetId ? findAsset(doc, clip.assetId) : null;
  const textStyle = textStyleOf(clip);
  const textAnimation = normalizeTextAnimation(textStyle?.animation ?? null) ?? DEFAULT_TEXT_ANIMATION;
  const [startText, setStartText] = useState('');
  const [durationText, setDurationText] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const [effectType, setEffectType] = useState('brightness');
  const [transitionSeconds, setTransitionSeconds] = useState('0.5');
  const [transitionType, setTransitionType] = useState<'fade' | 'wipe' | 'dissolve'>('fade');
  const [maskType, setMaskType] = useState<MaskKind>('rectangle');
  const [maskKeyframeParam, setMaskKeyframeParam] = useState<MaskKeyframeParam>('positionX');
  const [error, setError] = useState<string | null>(null);

  const clipId = clip?.id ?? null;
  const clipStartUs = clip?.timelineStartUs ?? 0;
  const clipDurationUs = clip?.durationUs ?? 0;
  const textContent = textStyle?.content ?? '';

  useEffect(() => {
    if (!clipId) {
      setStartText('');
      setDurationText('');
      setTextDraft('');
      return;
    }
    setStartText(usToSeconds(clipStartUs).toFixed(3));
    setDurationText(usToSeconds(clipDurationUs).toFixed(3));
    setTextDraft(textContent);
  }, [clipId, clipStartUs, clipDurationUs, textContent]);

  const commitSeconds = (field: 'timelineStartUs' | 'durationUs', raw: string): void => {
    setError(null);
    if (!clip) return;
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds < 0) {
      setError('请输入非负数字（单位：秒）');
      return;
    }
    const value = Math.round(seconds * 1_000_000);
    const patch = field === 'timelineStartUs' ? { timelineStartUs: value } : { durationUs: value };
    try {
      store.getState().dispatch(updateClipCommand(store.getState().doc, clip.id, patch, '调整片段属性'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const patchClip = (patch: ClipPatch, label: string, groupId?: string): void => {
    if (!clip) return;
    setError(null);
    try {
      store
        .getState()
        .dispatch(
          updateClipCommand(store.getState().doc, clip.id, patch, label),
          groupId ? { groupId } : undefined,
        );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const patchText = (patch: Partial<TextStyle>, label: string, groupId?: string): void => {
    if (!clip || !textStyle) return;
    patchClip({ text: { ...textStyle, ...patch } }, label, groupId);
  };

  const commitTextDraft = (): void => {
    if (!clip || !textStyle) return;
    const next = { ...textStyle, content: textDraft };
    const patch: ClipPatch = { text: next };
    if (clip.kind === 'subtitle') {
      patch.subtitle = {
        text: textDraft,
        language: clip.subtitle?.language ?? 'zh-CN',
        source: clip.subtitle?.source ?? 'manual',
        confidence: clip.subtitle?.confidence ?? null,
      };
    }
    patchClip(patch, '修改文字内容');
  };

  const TRANSFORM_PARAM_OF: Record<keyof Transform, TransformKeyframeParam> = {
    x: 'positionX',
    y: 'positionY',
    scale: 'scale',
    rotationDeg: 'rotation',
    opacity: 'opacity',
  };

  /**
   * 写画面变换：已有该参数关键帧时写入播放头关键帧，否则改静态值。
   * 滑块、预设与重置共用这条规则，避免动画把静态值覆盖成“看起来没反应”。
   */
  const patchTransform = (patch: Partial<Transform>, label: string, groupId?: string): void => {
    if (!clip) return;
    const timeUs = Math.max(0, Math.min(clip.durationUs, playheadUs - clip.timelineStartUs));
    let keyframes = clip.keyframes;
    const nextTransform: Transform = { ...clip.transform };
    let touchedKeyframe = false;
    for (const [field, value] of Object.entries(patch) as [keyof Transform, number][]) {
      const param = clip.kind === 'media' ? TRANSFORM_PARAM_OF[field] : null;
      if (param && hasKeyframeTrack(clip, param)) {
        keyframes = upsertKeyframe(keyframes, param, timeUs, value);
        touchedKeyframe = true;
      } else {
        nextTransform[field] = value;
      }
    }
    patchClip(
      touchedKeyframe ? { transform: nextTransform, keyframes } : { transform: nextTransform },
      label,
      groupId,
    );
  };

  const keyframeTimeUs = clip
    ? Math.max(0, Math.min(clip.durationUs, playheadUs - clip.timelineStartUs))
    : 0;
  const keyframeInsideClip = Boolean(
    clip && playheadUs >= clip.timelineStartUs && playheadUs <= clip.timelineStartUs + clip.durationUs,
  );

  const transformValue = (param: TransformKeyframeParam, transform: Transform): number => {
    switch (param) {
      case 'positionX':
        return transform.x;
      case 'positionY':
        return transform.y;
      case 'scale':
        return transform.scale;
      case 'rotation':
        return transform.rotationDeg;
      default:
        return transform.opacity;
    }
  };

  const addTransformKeyframe = (param: TransformKeyframeParam): void => {
    if (!clip) return;
    const effective = animatedTransform(clip, keyframeTimeUs);
    patchClip(
      {
        keyframes: upsertKeyframe(
          clip.keyframes,
          param,
          keyframeTimeUs,
          transformValue(param, effective),
        ),
      },
      `添加关键帧：${keyframeParamLabel(param)}`,
    );
  };

  const addMask = (): void => {
    if (!clip) return;
    const mask: MaskInstance = {
      id: newId('msk'),
      type: maskType,
      points: [],
      position: { x: 0.5, y: 0.5 },
      size: { width: 0.6, height: 0.6 },
      rotationDeg: 0,
      feather: 0.05,
      expansion: 0,
      opacity: 1,
      inverted: false,
      keyframes: [],
      aiMaskRef: null,
    };
    patchClip({ masks: [...clip.masks, mask] }, `添加${MASK_LABELS[maskType] ?? '蒙版'}`);
  };

  const patchMask = (
    maskId: string,
    patch: Partial<MaskInstance>,
    label: string,
    groupId?: string,
  ): void => {
    if (!clip) return;
    patchClip(
      {
        masks: clip.masks.map((mask) => (mask.id === maskId ? { ...mask, ...patch } : mask)),
      },
      label,
      groupId,
    );
  };

  const removeMask = (maskId: string): void => {
    if (!clip) return;
    patchClip({ masks: clip.masks.filter((mask) => mask.id !== maskId) }, '删除蒙版');
  };

  const maskHasKeyframe = (mask: MaskInstance, param: string): boolean =>
    mask.keyframes.some((track) => track.param === param && track.points.length > 0);

  /**
   * 写蒙版参数：该参数已有关键帧时写入播放头关键帧，否则改静态值。
   * 滑块与关键帧列表共用这条规则。
   */
  const setMaskParam = (
    mask: MaskInstance,
    param: MaskKeyframeParam,
    value: number,
    label: string,
    groupId?: string,
  ): void => {
    if (!clip) return;
    if (maskHasKeyframe(mask, param)) {
      patchMask(
        mask.id,
        {
          keyframes: upsertKeyframeAt(
            mask.keyframes,
            param,
            keyframeTimeUs,
            clampMaskKeyframeValue(param, value),
          ),
        },
        label,
        groupId,
      );
      return;
    }
    switch (param) {
      case 'positionX':
        patchMask(mask.id, { position: { ...mask.position, x: value } }, label, groupId);
        break;
      case 'positionY':
        patchMask(mask.id, { position: { ...mask.position, y: value } }, label, groupId);
        break;
      case 'sizeWidth':
        patchMask(mask.id, { size: { ...mask.size, width: value } }, label, groupId);
        break;
      case 'sizeHeight':
        patchMask(mask.id, { size: { ...mask.size, height: value } }, label, groupId);
        break;
      case 'rotation':
        patchMask(mask.id, { rotationDeg: value }, label, groupId);
        break;
      case 'feather':
        patchMask(mask.id, { feather: value }, label, groupId);
        break;
      case 'expansion':
        patchMask(mask.id, { expansion: value }, label, groupId);
        break;
      default:
        patchMask(mask.id, { opacity: value }, label, groupId);
    }
  };

  const addMaskKeyframe = (mask: MaskInstance): void => {
    if (!clip) return;
    const effective = animatedMask(mask, keyframeTimeUs);
    setMaskParam(
      mask,
      maskKeyframeParam,
      maskParamValue(effective, maskKeyframeParam),
      `添加蒙版关键帧：${maskKeyframeParamLabel(maskKeyframeParam)}`,
    );
  };

  const addEffect = (): void => {
    if (!clip) return;
    const meta = EFFECT_CATALOG[effectType];
    if (!meta) return;
    const params: Record<string, number | string> = {};
    for (const param of meta.params) params[param.key] = param.defaultValue;
    const effect: EffectInstance = {
      id: newId('eff'),
      effectType,
      enabled: true,
      params,
    };
    patchClip({ effects: [...clip.effects, effect] }, `添加${meta.label}效果`);
  };

  const replaceEffect = (effectId: string, patch: Partial<EffectInstance>, groupId?: string): void => {
    if (!clip) return;
    const effects = clip.effects.map((effect) =>
      effect.id === effectId ? { ...effect, ...patch } : effect,
    );
    patchClip({ effects }, '调整效果', groupId);
  };

  const nextClip = (() => {
    if (!clip || !found) return null;
    const endUs = clip.timelineStartUs + clip.durationUs;
    return (
      found.track.clips
        .filter((entry) => entry.id !== clip.id && entry.timelineStartUs >= endUs)
        .sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0] ?? null
    );
  })();
  const adjacent = Boolean(
    clip && nextClip && nextClip.timelineStartUs === clip.timelineStartUs + clip.durationUs,
  );
  const clipTransitions = clip
    ? sequence.transitions.filter(
        (transition) => transition.fromClipId === clip.id || transition.toClipId === clip.id,
      )
    : [];

  return (
    <div className="vs-inspector">
      <KeyValue
        items={[
          { label: '工程', value: doc.name },
          {
            label: '时长',
            value: formatTimecode(projectDurationUs(doc), sequence.frameRate),
            mono: true,
          },
          { label: '帧率', value: `${sequence.frameRate.num}/${sequence.frameRate.den}`, mono: true },
          { label: '画布', value: `${sequence.width} × ${sequence.height}` },
        ]}
      />

      {detailed ? (
        <KeyValue
          items={[
            { label: '工程版本', value: doc.schemaVersion, mono: true },
            { label: '程序版本', value: doc.appVersion, mono: true },
            { label: '素材数', value: doc.assets.length, mono: true },
            { label: '轨道数', value: sequence.tracks.length, mono: true },
          ]}
        />
      ) : null}

      {!clip ? (
        <p className="vs-empty">选中时间轴上的片段后可调整位置、时长与音量。</p>
      ) : (
        <div className="vs-inspector__clip">
          <div className="vs-panel__title">片段属性</div>
          <p className="vs-media__name" title={clip.label}>
            {clip.label}
          </p>
          <p className="vs-empty">
            素材：{asset ? `${asset.name}（${asset.kind}）` : '无（文字/字幕/纯色片段）'}
          </p>

          <label className="vs-field">
            起点（秒）
            <input
              className="vs-input"
              value={startText}
              aria-label="片段起点"
              onChange={(event) => setStartText(event.target.value)}
              onBlur={() => commitSeconds('timelineStartUs', startText)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitSeconds('timelineStartUs', startText);
              }}
            />
          </label>

          <label className="vs-field">
            时长（秒）
            <input
              className="vs-input"
              value={durationText}
              aria-label="片段时长"
              onChange={(event) => setDurationText(event.target.value)}
              onBlur={() => commitSeconds('durationUs', durationText)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitSeconds('durationUs', durationText);
              }}
            />
          </label>

          {textStyle ? (
            <div className="vs-inspector__section" aria-label="文字样式">
              <div className="vs-panel__title">{clip.kind === 'subtitle' ? '字幕样式' : '文字样式'}</div>
              <label className="vs-field">
                内容
                <textarea
                  className="vs-input"
                  rows={3}
                  value={textDraft}
                  aria-label="文字内容"
                  onChange={(event) => setTextDraft(event.target.value)}
                  onBlur={commitTextDraft}
                />
              </label>
              <label className="vs-field">
                字体
                <select
                  className="vs-input"
                  value={textStyle.fontFamily}
                  aria-label="字体"
                  onChange={(event) => patchText({ fontFamily: event.target.value }, '调整字体')}
                >
                  {FONT_FAMILIES.map((family) => (
                    <option key={family} value={family}>
                      {family}
                    </option>
                  ))}
                </select>
              </label>
              <label className="vs-field">
                字号 {Math.round(textStyle.fontSizePx)} px
                <input
                  type="range"
                  min={12}
                  max={160}
                  step={1}
                  value={textStyle.fontSizePx}
                  aria-label="字号"
                  onChange={(event) =>
                    patchText(
                      { fontSizePx: Number(event.target.value) },
                      '调整字号',
                      `font-size-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                颜色
                <input
                  type="color"
                  value={textStyle.color}
                  aria-label="文字颜色"
                  onChange={(event) =>
                    patchText({ color: event.target.value }, '调整文字颜色', `font-color-${clip.id}`)
                  }
                />
              </label>
              <label className="vs-field">
                对齐
                <select
                  className="vs-input"
                  value={textStyle.align}
                  aria-label="文字对齐"
                  onChange={(event) =>
                    patchText({ align: event.target.value as TextStyle['align'] }, '调整文字对齐')
                  }
                >
                  <option value="left">左对齐</option>
                  <option value="center">居中</option>
                  <option value="right">右对齐</option>
                </select>
              </label>
              <label className="vs-field">
                入场动画
                <select
                  className="vs-input"
                  aria-label="文字入场动画"
                  value={textAnimation.in}
                  onChange={(event) =>
                    patchText(
                      {
                        animation: {
                          ...textAnimation,
                          in: event.target.value as TextAnimationKind,
                        },
                      },
                      '调整文字入场动画',
                    )
                  }
                >
                  {TEXT_ANIMATION_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {TEXT_ANIMATION_IN_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="vs-field">
                出场动画
                <select
                  className="vs-input"
                  aria-label="文字出场动画"
                  value={textAnimation.out}
                  onChange={(event) =>
                    patchText(
                      {
                        animation: {
                          ...textAnimation,
                          out: event.target.value as TextAnimationKind,
                        },
                      },
                      '调整文字出场动画',
                    )
                  }
                >
                  {TEXT_ANIMATION_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {TEXT_ANIMATION_OUT_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="vs-field">
                动画时长 {(textAnimation.durationUs / 1_000_000).toFixed(1)} s
                <input
                  type="range"
                  min={100}
                  max={2000}
                  step={100}
                  value={Math.max(100, Math.round(textAnimation.durationUs / 1000))}
                  aria-label="文字动画时长"
                  onChange={(event) =>
                    patchText(
                      { animation: { ...textAnimation, durationUs: Number(event.target.value) * 1000 } },
                      '调整文字动画时长',
                      `text-animation-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                描边颜色
                <input
                  type="color"
                  value={textStyle.strokeColor ?? '#000000'}
                  aria-label="描边颜色"
                  onChange={(event) =>
                    patchText(
                      { strokeColor: event.target.value },
                      '调整描边颜色',
                      `stroke-color-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                描边宽度 {textStyle.strokeWidthPx.toFixed(1)} px
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={0.5}
                  value={textStyle.strokeWidthPx}
                  aria-label="描边宽度"
                  onChange={(event) =>
                    patchText(
                      { strokeWidthPx: Number(event.target.value) },
                      '调整描边宽度',
                      `stroke-width-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                背景色
                <span className="vs-toolbar">
                  <input
                    type="color"
                    value={textStyle.backgroundColor ?? '#000000'}
                    aria-label="文字背景色"
                    onChange={(event) =>
                      patchText(
                        { backgroundColor: event.target.value },
                        '调整文字背景',
                        `text-bg-${clip.id}`,
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    onClick={() => patchText({ backgroundColor: null }, '清除文字背景')}
                  >
                    无背景
                  </Button>
                </span>
              </label>
              <label className="vs-field">
                阴影
                <span className="vs-toolbar">
                  <input
                    type="color"
                    value={textStyle.shadowColor ?? '#000000'}
                    aria-label="阴影颜色"
                    onChange={(event) =>
                      patchText(
                        { shadowColor: event.target.value },
                        '调整阴影颜色',
                        `shadow-color-${clip.id}`,
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    onClick={() => patchText({ shadowColor: null }, '关闭文字阴影')}
                  >
                    无阴影
                  </Button>
                </span>
              </label>
              <label className="vs-field">
                水平位置 {textStyle ? `${Math.round(clip.transform.x * 100)}%` : ''}
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clip.transform.x}
                  aria-label="文字水平位置"
                  onChange={(event) =>
                    patchTransform(
                      { x: Number(event.target.value) },
                      '调整文字位置',
                      `text-x-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                垂直位置 {`${Math.round(clip.transform.y * 100)}%`}
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clip.transform.y}
                  aria-label="文字垂直位置"
                  onChange={(event) =>
                    patchTransform(
                      { y: Number(event.target.value) },
                      '调整文字位置',
                      `text-y-${clip.id}`,
                    )
                  }
                />
              </label>
            </div>
          ) : null}

          {clip.kind === 'media' && asset?.kind !== 'audio' ? (
            <div className="vs-inspector__section" aria-label="画中画">
              <div className="vs-panel__title">画中画 / 画面变换</div>
              <p className="vs-empty">在预览画面上拖动可移动；拖四角缩放，拖顶部圆点旋转。</p>
              <div className="vs-toolbar">
                {PIP_PRESETS.map((preset) => (
                  <Button
                    key={preset.label}
                    variant="ghost"
                    onClick={() =>
                      patchTransform(
                        { x: preset.x, y: preset.y, scale: PIP_SCALE, rotationDeg: 0 },
                        `画中画：${preset.label}`,
                      )
                    }
                  >
                    {preset.label}
                  </Button>
                ))}
                <Button
                  variant="ghost"
                  onClick={() =>
                    patchTransform(
                      { x: 0.5, y: 0.5, scale: 1, rotationDeg: 0, opacity: 1 },
                      '重置画面变换',
                    )
                  }
                >
                  重置
                </Button>
              </div>
              <label className="vs-field">
                水平位置 {Math.round(clip.transform.x * 100)}%
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clip.transform.x}
                  aria-label="画面水平位置"
                  onChange={(event) =>
                    patchTransform({ x: Number(event.target.value) }, '调整画面位置', `pip-x-${clip.id}`)
                  }
                />
              </label>
              <label className="vs-field">
                垂直位置 {Math.round(clip.transform.y * 100)}%
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clip.transform.y}
                  aria-label="画面垂直位置"
                  onChange={(event) =>
                    patchTransform({ y: Number(event.target.value) }, '调整画面位置', `pip-y-${clip.id}`)
                  }
                />
              </label>
              <label className="vs-field">
                缩放 {clip.transform.scale.toFixed(2)}×
                <input
                  type="range"
                  min={0.05}
                  max={3}
                  step={0.01}
                  value={clip.transform.scale}
                  aria-label="画面缩放"
                  onChange={(event) =>
                    patchTransform(
                      { scale: Number(event.target.value) },
                      '调整画面缩放',
                      `pip-scale-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                旋转 {clip.transform.rotationDeg.toFixed(1)}°
                <input
                  type="range"
                  min={-180}
                  max={180}
                  step={0.5}
                  value={clip.transform.rotationDeg}
                  aria-label="画面旋转"
                  onChange={(event) =>
                    patchTransform(
                      { rotationDeg: Number(event.target.value) },
                      '调整画面旋转',
                      `pip-rotate-${clip.id}`,
                    )
                  }
                />
              </label>
              <label className="vs-field">
                不透明度 {Math.round(clip.transform.opacity * 100)}%
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={clip.transform.opacity}
                  aria-label="画面不透明度"
                  onChange={(event) =>
                    patchTransform(
                      { opacity: Number(event.target.value) },
                      '调整画面不透明度',
                      `pip-opacity-${clip.id}`,
                    )
                  }
                />
              </label>

              <div className="vs-panel__title">关键帧动画</div>
              <p className="vs-empty">
                {keyframeInsideClip
                  ? `播放头在片段内 ${(keyframeTimeUs / 1_000_000).toFixed(2)} 秒处；参数之间按插值动画，首尾点外保持首末值。`
                  : '播放头不在片段内，添加关键帧会夹到片段首/尾。'}
              </p>
              <div className="vs-toolbar">
                {TRANSFORM_KEYFRAME_PARAMS.map((param) => (
                  <Button
                    key={param}
                    variant="ghost"
                    aria-label={`在播放头添加${keyframeParamLabel(param)}关键帧`}
                    onClick={() => addTransformKeyframe(param)}
                  >
                    {keyframeParamLabel(param)}＋
                  </Button>
                ))}
              </div>
              {clip.keyframes.length === 0 ? (
                <p className="vs-empty">
                  尚无关键帧；添加后可在预览画布拖动，拖动会写入当前播放头的关键帧。
                </p>
              ) : (
                <div aria-label="关键帧列表">
                  {clip.keyframes.map((track) => (
                    <div key={track.param} className="vs-field">
                      <span>{keyframeParamLabel(track.param)}</span>
                      <div className="vs-toolbar">
                        {sortedPoints(track).map((point) => (
                          <Button
                            key={point.tUs}
                            variant="ghost"
                            aria-label={`删除${keyframeParamLabel(track.param)}在${(
                              point.tUs / 1_000_000
                            ).toFixed(2)}秒的关键帧`}
                            onClick={() =>
                              patchClip(
                                {
                                  keyframes: removeKeyframe(clip.keyframes, track.param, point.tUs),
                                },
                                '删除关键帧',
                              )
                            }
                          >
                            {(point.tUs / 1_000_000).toFixed(2)}s · {point.value.toFixed(2)} ×
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="vs-toolbar">
                    <Button
                      variant="ghost"
                      onClick={() => patchClip({ keyframes: [] }, '清除全部关键帧')}
                    >
                      清除全部关键帧
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {clip.kind === 'media' && asset?.kind !== 'audio' ? (
            <div className="vs-inspector__section" aria-label="蒙版">
              <div className="vs-panel__title">蒙版</div>
              <p className="vs-empty">
                矩形/椭圆/线性渐变按交集生效；多边形、贝塞尔与 AI 蒙版尚未接入。
              </p>
              <div className="vs-toolbar">
                <select
                  className="vs-input"
                  aria-label="蒙版类型"
                  value={maskType}
                  onChange={(event) => setMaskType(event.target.value as MaskKind)}
                >
                  <option value="rectangle">矩形</option>
                  <option value="ellipse">椭圆</option>
                  <option value="linear-gradient">线性渐变</option>
                </select>
                <Button variant="ghost" onClick={addMask}>
                  添加蒙版
                </Button>
              </div>
              {clip.masks.length === 0 ? (
                <p className="vs-empty">尚无蒙版。</p>
              ) : (
                clip.masks.map((mask) => (
                  <div
                    key={mask.id}
                    className="vs-inspector__section"
                    aria-label={MASK_LABELS[mask.type] ?? mask.type}
                  >
                    <div className="vs-toolbar">
                      <span>{MASK_LABELS[mask.type] ?? mask.type}</span>
                      <Button variant="ghost" onClick={() => removeMask(mask.id)}>
                        删除
                      </Button>
                    </div>
                    {mask.type === 'linear-gradient' ? (
                      <p className="vs-empty">方向由上到下，羽化控制过渡宽度。</p>
                    ) : (
                      <>
                        <label className="vs-field">
                          中心 X {Math.round(mask.position.x * 100)}%
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={mask.position.x}
                            aria-label="蒙版中心水平位置"
                            onChange={(event) =>
                              setMaskParam(
                                mask,
                                'positionX',
                                Number(event.target.value),
                                '调整蒙版',
                                `mask-x-${mask.id}`,
                              )
                            }
                          />
                        </label>
                        <label className="vs-field">
                          中心 Y {Math.round(mask.position.y * 100)}%
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={mask.position.y}
                            aria-label="蒙版中心垂直位置"
                            onChange={(event) =>
                              setMaskParam(
                                mask,
                                'positionY',
                                Number(event.target.value),
                                '调整蒙版',
                                `mask-y-${mask.id}`,
                              )
                            }
                          />
                        </label>
                        <label className="vs-field">
                          宽度 {Math.round(mask.size.width * 100)}%
                          <input
                            type="range"
                            min={0.01}
                            max={1}
                            step={0.01}
                            value={mask.size.width}
                            aria-label="蒙版宽度"
                            onChange={(event) =>
                              setMaskParam(
                                mask,
                                'sizeWidth',
                                Number(event.target.value),
                                '调整蒙版',
                                `mask-w-${mask.id}`,
                              )
                            }
                          />
                        </label>
                        <label className="vs-field">
                          高度 {Math.round(mask.size.height * 100)}%
                          <input
                            type="range"
                            min={0.01}
                            max={1}
                            step={0.01}
                            value={mask.size.height}
                            aria-label="蒙版高度"
                            onChange={(event) =>
                              setMaskParam(
                                mask,
                                'sizeHeight',
                                Number(event.target.value),
                                '调整蒙版',
                                `mask-h-${mask.id}`,
                              )
                            }
                          />
                        </label>
                        <label className="vs-field">
                          旋转 {mask.rotationDeg.toFixed(1)}°
                          <input
                            type="range"
                            min={-180}
                            max={180}
                            step={0.5}
                            value={mask.rotationDeg}
                            aria-label="蒙版旋转"
                            onChange={(event) =>
                              setMaskParam(
                                mask,
                                'rotation',
                                Number(event.target.value),
                                '调整蒙版',
                                `mask-r-${mask.id}`,
                              )
                            }
                          />
                        </label>
                      </>
                    )}
                    <label className="vs-field">
                      羽化 {Math.round(mask.feather * 100)}%
                      <input
                        type="range"
                        min={0}
                        max={0.5}
                        step={0.01}
                        value={mask.feather}
                        aria-label="蒙版羽化"
                        onChange={(event) =>
                          setMaskParam(
                            mask,
                            'feather',
                            Number(event.target.value),
                            '调整蒙版',
                            `mask-f-${mask.id}`,
                          )
                        }
                      />
                    </label>
                    <label className="vs-field">
                      扩展 {Math.round(mask.expansion * 100)}%
                      <input
                        type="range"
                        min={-0.5}
                        max={0.5}
                        step={0.01}
                        value={mask.expansion}
                        aria-label="蒙版扩展"
                        onChange={(event) =>
                          setMaskParam(
                            mask,
                            'expansion',
                            Number(event.target.value),
                            '调整蒙版',
                            `mask-e-${mask.id}`,
                          )
                        }
                      />
                    </label>
                    <label className="vs-field">
                      不透明度 {Math.round(mask.opacity * 100)}%
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={mask.opacity}
                        aria-label="蒙版不透明度"
                        onChange={(event) =>
                          setMaskParam(
                            mask,
                            'opacity',
                            Number(event.target.value),
                            '调整蒙版',
                            `mask-o-${mask.id}`,
                          )
                        }
                      />
                    </label>
                    <label className="vs-field">
                      <input
                        type="checkbox"
                        checked={mask.inverted}
                        onChange={(event) =>
                          patchMask(mask.id, { inverted: event.target.checked }, '反转蒙版')
                        }
                      />
                      反转蒙版
                    </label>

                    <div className="vs-toolbar">
                      <select
                        className="vs-input"
                        aria-label="蒙版关键帧参数"
                        value={maskKeyframeParam}
                        onChange={(event) =>
                          setMaskKeyframeParam(event.target.value as MaskKeyframeParam)
                        }
                      >
                        {MASK_KEYFRAME_PARAMS.map((param) => (
                          <option key={param} value={param}>
                            {maskKeyframeParamLabel(param)}
                          </option>
                        ))}
                      </select>
                      <Button
                        variant="ghost"
                        aria-label="在播放头添加蒙版关键帧"
                        onClick={() => addMaskKeyframe(mask)}
                      >
                        加关键帧
                      </Button>
                      {mask.keyframes.length > 0 ? (
                        <Button
                          variant="ghost"
                          onClick={() => patchMask(mask.id, { keyframes: [] }, '清除蒙版关键帧')}
                        >
                          清除
                        </Button>
                      ) : null}
                    </div>
                    {mask.keyframes.map((track) => (
                      <div key={track.param} className="vs-field">
                        <span>{maskKeyframeParamLabel(track.param)}</span>
                        <div className="vs-toolbar">
                          {sortedPoints(track).map((point) => (
                            <Button
                              key={point.tUs}
                              variant="ghost"
                              aria-label={`删除蒙版${maskKeyframeParamLabel(
                                track.param,
                              )}在${(point.tUs / 1_000_000).toFixed(2)}秒的关键帧`}
                              onClick={() =>
                                patchMask(
                                  mask.id,
                                  {
                                    keyframes: removeKeyframe(mask.keyframes, track.param, point.tUs),
                                  },
                                  '删除蒙版关键帧',
                                )
                              }
                            >
                              {(point.tUs / 1_000_000).toFixed(2)}s · {point.value.toFixed(2)} ×
                            </Button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>
          ) : null}

          {clip.kind === 'media' ? (
            <div className="vs-inspector__section" aria-label="画面效果">
              <div className="vs-panel__title">画面效果</div>
              <div className="vs-toolbar">
                <select
                  className="vs-input"
                  value={effectType}
                  aria-label="效果类型"
                  onChange={(event) => setEffectType(event.target.value)}
                >
                  {Object.entries(EFFECT_CATALOG).map(([value, meta]) => (
                    <option key={value} value={value}>
                      {meta.label}
                    </option>
                  ))}
                </select>
                <Button onClick={addEffect}>添加效果</Button>
              </div>
              {clip.effects.length === 0 ? (
                <p className="vs-empty">尚未添加效果；效果会同时进入预览与导出。</p>
              ) : (
                <div className="vs-effect-list">
                  {clip.effects.map((effect, index) => {
                    const meta = EFFECT_CATALOG[effect.effectType];
                    if (!meta) return null;
                    return (
                      <div key={effect.id} className="vs-effect">
                        <label className="vs-field">
                          <input
                            type="checkbox"
                            checked={effect.enabled}
                            aria-label={`启用${meta.label}`}
                            onChange={(event) =>
                              replaceEffect(effect.id, { enabled: event.target.checked })
                            }
                          />
                          {meta.label}
                        </label>
                        {meta.params.map((param) => {
                          const raw = effect.params[param.key];
                          if (param.kind === 'color') {
                            const color = typeof raw === 'string' ? raw : String(param.defaultValue);
                            return (
                              <label key={param.key} className="vs-field">
                                {param.label} {color}
                                <input
                                  type="color"
                                  value={color}
                                  aria-label={`${meta.label}${param.label}`}
                                  onChange={(event) =>
                                    replaceEffect(
                                      effect.id,
                                      {
                                        params: {
                                          ...effect.params,
                                          [param.key]: event.target.value,
                                        },
                                      },
                                      `effect-${effect.id}-${param.key}`,
                                    )
                                  }
                                />
                              </label>
                            );
                          }
                          const value = typeof raw === 'number' ? raw : Number(param.defaultValue);
                          return (
                            <label key={param.key} className="vs-field">
                              {param.label} {value}
                              <input
                                type="range"
                                min={param.min ?? 0}
                                max={param.max ?? 1}
                                step={param.step ?? 0.01}
                                value={value}
                                aria-label={`${meta.label}${param.label}`}
                                onChange={(event) =>
                                  replaceEffect(
                                    effect.id,
                                    {
                                      params: {
                                        ...effect.params,
                                        [param.key]: Number(event.target.value),
                                      },
                                    },
                                    `effect-${effect.id}-${param.key}`,
                                  )
                                }
                              />
                            </label>
                          );
                        })}
                        {effect.effectType === 'chroma-key' ? (
                          <div className="vs-toolbar">
                            <Button
                              variant="ghost"
                              aria-label="使用绿幕颜色"
                              onClick={() =>
                                replaceEffect(
                                  effect.id,
                                  { params: { ...effect.params, color: '#00ff00' } },
                                  `chroma-green-${effect.id}`,
                                )
                              }
                            >
                              绿幕
                            </Button>
                            <Button
                              variant="ghost"
                              aria-label="使用蓝幕颜色"
                              onClick={() =>
                                replaceEffect(
                                  effect.id,
                                  { params: { ...effect.params, color: '#0000ff' } },
                                  `chroma-blue-${effect.id}`,
                                )
                              }
                            >
                              蓝幕
                            </Button>
                          </div>
                        ) : null}
                        <div className="vs-toolbar">
                          <Button
                            variant="ghost"
                            disabled={index === 0}
                            aria-label={`上移${meta.label}效果`}
                            onClick={() => {
                              if (index === 0) return;
                              const effects = [...clip.effects];
                              [effects[index - 1], effects[index]] = [
                                effects[index]!,
                                effects[index - 1]!,
                              ];
                              patchClip({ effects }, '调整效果顺序');
                            }}
                          >
                            上移
                          </Button>
                          <Button
                            variant="ghost"
                            disabled={index === clip.effects.length - 1}
                            aria-label={`下移${meta.label}效果`}
                            onClick={() => {
                              if (index === clip.effects.length - 1) return;
                              const effects = [...clip.effects];
                              [effects[index], effects[index + 1]] = [
                                effects[index + 1]!,
                                effects[index]!,
                              ];
                              patchClip({ effects }, '调整效果顺序');
                            }}
                          >
                            下移
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() =>
                              patchClip(
                                {
                                  effects: clip.effects.filter((entry) => entry.id !== effect.id),
                                },
                                `删除${meta.label}效果`,
                              )
                            }
                          >
                            删除
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          <div className="vs-inspector__section" aria-label="转场">
            <div className="vs-panel__title">转场</div>
            {clipTransitions.length > 0 ? (
              clipTransitions.map((transition) => (
                <div key={transition.id} className="vs-toolbar">
                  <span className="vs-empty">
                    {transition.type === 'wipe'
                      ? '擦除'
                      : transition.type === 'dissolve'
                        ? '溶解'
                        : transition.type === 'fade'
                          ? '淡入淡出'
                          : transition.type}{' '}
                    {(transition.durationUs / 1_000_000).toFixed(2)} 秒
                  </span>
                  <Button variant="ghost" onClick={() => session.removeTransition(transition.id)}>
                    删除转场
                  </Button>
                </div>
              ))
            ) : (
              <p className="vs-empty">
                {adjacent ? '与右侧片段首尾相接，可添加转场。' : '右侧没有紧贴的片段，无法添加转场。'}
              </p>
            )}
            <label className="vs-field">
              转场类型
              <select
                className="vs-input"
                aria-label="转场类型"
                value={transitionType}
                onChange={(event) =>
                  setTransitionType(event.target.value as 'fade' | 'wipe' | 'dissolve')
                }
              >
                <option value="fade">淡入淡出</option>
                <option value="dissolve">溶解（前后画面交叉）</option>
                <option value="wipe">擦除（从左到右露出后段）</option>
              </select>
            </label>
            <label className="vs-field">
              转场时长（秒）
              <input
                className="vs-input"
                value={transitionSeconds}
                aria-label="转场时长"
                onChange={(event) => setTransitionSeconds(event.target.value)}
              />
            </label>
            <Button
              disabled={!adjacent || clipTransitions.length > 0}
              onClick={() => {
                const seconds = Number(transitionSeconds);
                if (!Number.isFinite(seconds) || seconds <= 0) {
                  setError('转场时长必须是大于 0 的数字');
                  return;
                }
                setError(null);
                const durationUs = Math.round(seconds * 1_000_000);
                if (transitionType === 'wipe') session.addWipeTransition(clip.id, durationUs);
                else if (transitionType === 'dissolve')
                  session.addDissolveTransition(clip.id, durationUs);
                else session.addFadeTransition(clip.id, durationUs);
              }}
            >
              添加
              {transitionType === 'wipe' ? '擦除' : transitionType === 'dissolve' ? '溶解' : '淡入淡出'}
              转场
            </Button>
          </div>

          <label className="vs-field">
            音量 {clip.volume.toFixed(2)}
            <input
              type="range"
              min={0}
              max={2}
              step={0.01}
              value={clip.volume}
              aria-label="片段音量"
              onChange={(event) =>
                store
                  .getState()
                  .dispatch(
                    updateClipCommand(
                      store.getState().doc,
                      clip.id,
                      { volume: Number(event.target.value) },
                      '调整音量',
                    ),
                    { groupId: `volume-${clip.id}` },
                  )
              }
            />
          </label>

          <label className="vs-field">
            画面适配
            <select
              className="vs-input"
              value={clip.fit}
              aria-label="画面适配"
              onChange={(event) =>
                store
                  .getState()
                  .dispatch(
                    updateClipCommand(
                      store.getState().doc,
                      clip.id,
                      { fit: event.target.value as FitMode },
                      '调整画面适配',
                    ),
                  )
              }
            >
              <option value="contain">完整显示</option>
              <option value="cover">铺满裁切</option>
              <option value="fill">拉伸填充</option>
            </select>
          </label>

          <div className="vs-toolbar">
            <Button onClick={() => session.splitSelectedClip()}>在播放头分割</Button>
            <Button variant="ghost" onClick={() => session.deleteSelectedClip()}>
              删除片段
            </Button>
            {found ? (
              <Button
                variant="ghost"
                onClick={() =>
                  store
                    .getState()
                    .dispatch(
                      setTrackMutedCommand(store.getState().doc, found.track.id, !found.track.muted),
                    )
                }
              >
                {found.track.muted ? '取消轨道静音' : '静音所在轨道'}
              </Button>
            ) : null}
          </div>

          {error ? <p className="vs-error">{error}</p> : null}
        </div>
      )}
    </div>
  );
}
