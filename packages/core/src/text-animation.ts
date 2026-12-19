/**
 * 文字动画求值（纯函数）。
 * 时间约定：相对片段起点；垂直位移以画面高度为归一化比例，正数向下。
 * 预览与导出共用同一套参数：入场/出场类型 + 动画时长。
 */

export type TextAnimationKind = 'none' | 'fade' | 'slide-up' | 'slide-down';

export interface TextAnimation {
  in: TextAnimationKind;
  out: TextAnimationKind;
  /** 单侧动画时长（微秒），夹取到 0~2 秒。 */
  durationUs: number;
}

export interface TextAnimationState {
  /** 动画不透明度（0~1），与图层不透明度相乘。 */
  alpha: number;
  /** 垂直位移（相对画面高度的比例，正数向下）。 */
  offsetY: number;
}

export const TEXT_ANIMATION_KINDS = ['none', 'fade', 'slide-up', 'slide-down'] as const;

export const TEXT_ANIMATION_IN_LABELS: Record<TextAnimationKind, string> = {
  none: '无',
  fade: '淡入',
  'slide-up': '上滑进入',
  'slide-down': '下滑进入',
};

export const TEXT_ANIMATION_OUT_LABELS: Record<TextAnimationKind, string> = {
  none: '无',
  fade: '淡出',
  'slide-up': '上滑退出',
  'slide-down': '下滑退出',
};

export const DEFAULT_TEXT_ANIMATION: TextAnimation = {
  in: 'none',
  out: 'none',
  durationUs: 500_000,
};

export const TEXT_ANIMATION_MAX_US = 2_000_000;

/** 滑动位移幅度（相对画面高度）。 */
export const TEXT_ANIMATION_OFFSET_RATIO = 0.08;

export function isTextAnimationKind(value: string): value is TextAnimationKind {
  return (TEXT_ANIMATION_KINDS as readonly string[]).includes(value);
}

/** 校验并夹取动画参数；两侧都为 none 时返回 null，表示无需动画。 */
export function normalizeTextAnimation(
  animation: TextAnimation | null | undefined,
): TextAnimation | null {
  if (!animation) return null;
  const inKind = isTextAnimationKind(animation.in) ? animation.in : 'none';
  const outKind = isTextAnimationKind(animation.out) ? animation.out : 'none';
  if (inKind === 'none' && outKind === 'none') return null;
  const raw = Number.isFinite(animation.durationUs) ? animation.durationUs : 0;
  const durationUs = Math.round(Math.max(0, Math.min(TEXT_ANIMATION_MAX_US, raw)));
  return { in: inKind, out: outKind, durationUs };
}

export function textAnimationState(
  animation: TextAnimation | null | undefined,
  localTimeUs: number,
  clipDurationUs: number,
): TextAnimationState {
  const normalized = normalizeTextAnimation(animation);
  if (!normalized) return { alpha: 1, offsetY: 0 };
  const durationUs = Math.min(normalized.durationUs, Math.max(0, clipDurationUs));
  if (durationUs <= 0) return { alpha: 1, offsetY: 0 };
  const local = Math.max(0, Math.min(clipDurationUs, localTimeUs));
  const inProgress = Math.min(1, Math.max(0, local / durationUs));
  const outProgress = Math.min(1, Math.max(0, (clipDurationUs - local) / durationUs));

  const inFade = normalized.in === 'fade' ? inProgress : 1;
  const outFade = normalized.out === 'fade' ? outProgress : 1;
  const inOffset =
    normalized.in === 'slide-up'
      ? (1 - inProgress) * TEXT_ANIMATION_OFFSET_RATIO
      : normalized.in === 'slide-down'
        ? -(1 - inProgress) * TEXT_ANIMATION_OFFSET_RATIO
        : 0;
  const outOffset =
    normalized.out === 'slide-up'
      ? -(1 - outProgress) * TEXT_ANIMATION_OFFSET_RATIO
      : normalized.out === 'slide-down'
        ? (1 - outProgress) * TEXT_ANIMATION_OFFSET_RATIO
        : 0;

  return { alpha: Math.min(inFade, outFade), offsetY: inOffset + outOffset };
}
