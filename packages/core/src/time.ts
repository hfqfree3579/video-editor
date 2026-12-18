/**
 * 时间体系：整数微秒 + 有理数帧率。
 *
 * 设计约束（见 docs/architecture.md ADR-003）：
 * - 所有时间值为整数微秒（Us），不使用浮点秒作为真值。
 * - 帧率使用 { num, den } 有理数，覆盖 23.976 / 29.97 / 59.94。
 * - 帧号语义：frameAt(t) 返回“包含时刻 t 的帧序号”（0 基）；
 *   timeAtFrame(f) 返回帧 f 的起始时刻，且保证 frameAt(timeAtFrame(f)) === f。
 */

export type Us = number;

export interface Rational {
  readonly num: number;
  readonly den: number;
}

export const US_PER_SECOND = 1_000_000;

export const FPS = {
  FILM_23_976: { num: 24000, den: 1001 },
  NTSC_29_97: { num: 30000, den: 1001 },
  NTSC_59_94: { num: 60000, den: 1001 },
  PAL_25: { num: 25, den: 1 },
  FPS_30: { num: 30, den: 1 },
  FPS_60: { num: 60, den: 1 },
} as const satisfies Record<string, Rational>;

export function isValidRational(fps: Rational): boolean {
  return (
    Number.isFinite(fps.num) &&
    Number.isFinite(fps.den) &&
    fps.num > 0 &&
    fps.den > 0
  );
}

/** 单帧时长（微秒，浮点中间值，仅用于换算与进度估算）。 */
export function frameDurationUs(fps: Rational): number {
  assertRational(fps);
  return (US_PER_SECOND * fps.den) / fps.num;
}

/** 帧率近似值（如 29.97），仅用于展示，不参与计算。 */
export function fpsAsNumber(fps: Rational): number {
  assertRational(fps);
  return fps.num / fps.den;
}

/** 包含时刻 timeUs 的帧序号（0 基，向下取整）。 */
export function frameAt(timeUs: Us, fps: Rational): number {
  assertRational(fps);
  if (!Number.isFinite(timeUs) || timeUs <= 0) return 0;
  return Math.floor((timeUs * fps.num) / (US_PER_SECOND * fps.den));
}

/**
 * 帧 f 的起始时刻。
 * 使用向上取整：当 f * 帧长不是整数微秒时，取不早于真实边界的整型微秒，
 * 保证 frameAt(timeAtFrame(f)) === f 恒成立。
 */
export function timeAtFrame(frame: number, fps: Rational): Us {
  assertRational(fps);
  if (!Number.isFinite(frame) || frame <= 0) return 0;
  return Math.ceil((frame * US_PER_SECOND * fps.den) / fps.num);
}

/** 把任意时刻吸附到所在帧的起始时刻。 */
export function snapToFrame(timeUs: Us, fps: Rational): Us {
  return timeAtFrame(frameAt(timeUs, fps), fps);
}

/** 以帧数计算时长（导出总帧数）。 */
export function frameCountForDuration(durationUs: Us, fps: Rational): number {
  if (durationUs <= 0) return 0;
  return Math.max(1, Math.ceil((durationUs * fps.num) / (US_PER_SECOND * fps.den)));
}

/** 非丢帧时间码 HH:MM:SS:FF（FF 为帧序号，29.97 按 30 帧计数）。 */
export function formatTimecode(timeUs: Us, fps: Rational): string {
  const fpsInt = Math.max(1, Math.round(fps.num / fps.den));
  const totalFrames = frameAt(Math.max(0, timeUs), fps);
  const frames = totalFrames % fpsInt;
  const totalSeconds = Math.floor(totalFrames / fpsInt);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  return [hours, minutes, seconds, frames]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

/** 秒（UI 输入用）→ 微秒，四舍五入到整型。 */
export function secondsToUs(seconds: number): Us {
  return Math.round(seconds * US_PER_SECOND);
}

/** 微秒 → 秒（仅用于展示/输入回填）。 */
export function usToSeconds(timeUs: Us): number {
  return timeUs / US_PER_SECOND;
}

export function clampUs(timeUs: Us, minUs: Us, maxUs: Us): Us {
  return Math.min(Math.max(timeUs, minUs), maxUs);
}

function assertRational(fps: Rational): void {
  if (!isValidRational(fps)) {
    throw new RangeError(`非法帧率：${JSON.stringify(fps)}（num/den 必须为正数）`);
  }
}
