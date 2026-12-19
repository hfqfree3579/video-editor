import {
  activeSequence,
  findAsset,
  findClip,
  formatTimecode,
  newId,
  projectDurationUs,
  usToSeconds,
  type EffectInstance,
  type FitMode,
  type TextStyle,
  type Transform,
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
  min: number;
  max: number;
  step: number;
  defaultValue: number;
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
  const found = selection.clipId ? findClip(doc, selection.clipId) : null;
  const clip = found?.clip ?? null;
  const asset = clip?.assetId ? findAsset(doc, clip.assetId) : null;
  const textStyle = textStyleOf(clip);
  const [startText, setStartText] = useState('');
  const [durationText, setDurationText] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const [effectType, setEffectType] = useState('brightness');
  const [transitionSeconds, setTransitionSeconds] = useState('0.5');
  const [transitionType, setTransitionType] = useState<'fade' | 'wipe'>('fade');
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

  const patchTransform = (patch: Partial<Transform>, label: string, groupId?: string): void => {
    if (!clip) return;
    patchClip({ transform: { ...clip.transform, ...patch } }, label, groupId);
  };

  const addEffect = (): void => {
    if (!clip) return;
    const meta = EFFECT_CATALOG[effectType];
    if (!meta) return;
    const params: Record<string, number> = {};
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
                          const value =
                            typeof effect.params[param.key] === 'number'
                              ? (effect.params[param.key] as number)
                              : param.defaultValue;
                          return (
                            <label key={param.key} className="vs-field">
                              {param.label} {value}
                              <input
                                type="range"
                                min={param.min}
                                max={param.max}
                                step={param.step}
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
                {adjacent
                  ? '与右侧片段首尾相接，可添加淡入淡出。'
                  : '右侧没有紧贴的片段，无法添加转场。'}
              </p>
            )}
            <label className="vs-field">
              转场类型
              <select
                className="vs-input"
                aria-label="转场类型"
                value={transitionType}
                onChange={(event) => setTransitionType(event.target.value as 'fade' | 'wipe')}
              >
                <option value="fade">淡入淡出</option>
                <option value="wipe">擦除（从左到右）</option>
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
                else session.addFadeTransition(clip.id, durationUs);
              }}
            >
              添加{transitionType === 'wipe' ? '擦除' : '淡入淡出'}转场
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
