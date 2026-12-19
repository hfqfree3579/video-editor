import {
  activeSequence,
  addTrackCommand,
  findAsset,
  findClip,
  formatTimecode,
  projectDurationUs,
  removeTrackCommand,
  setTrackStateCommand,
  snapToFrame,
  type Clip,
  type ProjectDoc,
  type Rational,
  type Track,
  type Us,
} from '@videostudio/core';
import {
  availableTimelineDurationUs,
  canPlaceClip,
  MIN_CLIP_DURATION_US,
  moveClipCommand,
  setTrackMutedCommand,
  snapUs,
  trimClipCommand,
  trimEnd,
  trimStart,
} from '@videostudio/timeline';
import { Button, Toolbar } from '@videostudio/ui';
import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useDroppable } from '@dnd-kit/core';
import { useStore } from 'zustand';
import type { EditorSession } from './session.js';

const HEAD_WIDTH = 112;
const RULER_STEPS_SEC = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
const MIN_TIMELINE_SECONDS = 10;

function pickRulerStepSec(zoom: number): number {
  return RULER_STEPS_SEC.find((step) => step * zoom >= 70) ?? 600;
}

function frameDurationUs(frameRate: Rational): Us {
  return Math.ceil((1_000_000 * frameRate.den) / frameRate.num);
}

function previousClipEnd(track: Track, clip: Clip): Us {
  let end = 0;
  for (const item of track.clips) {
    const itemEnd = item.timelineStartUs + item.durationUs;
    if (item.id !== clip.id && itemEnd <= clip.timelineStartUs && itemEnd > end) end = itemEnd;
  }
  return end;
}

function maxTrimDurationUs(doc: ProjectDoc, track: Track, clip: Clip): Us | null {
  const asset = clip.assetId ? findAsset(doc, clip.assetId) : null;
  const bySource = availableTimelineDurationUs(asset?.durationUs ?? null, clip.sourceInUs, clip.speed);
  const next = track.clips
    .filter((item) => item.id !== clip.id && item.timelineStartUs > clip.timelineStartUs)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs)[0];
  const byNext = next ? next.timelineStartUs - clip.timelineStartUs : null;
  if (byNext === null) return bySource;
  if (bySource === null) return byNext;
  return Math.min(bySource, byNext);
}

function snapCandidates(doc: ProjectDoc, track: Track, playheadUs: Us, excludeId: string): Us[] {
  const candidates: Us[] = [0, playheadUs];
  for (const clip of track.clips) {
    if (clip.id === excludeId) continue;
    candidates.push(clip.timelineStartUs, clip.timelineStartUs + clip.durationUs);
  }
  return candidates;
}

export interface TimelinePanelProps {
  session: EditorSession;
}

/** 可放置轨道：dnd-kit 拖拽素材时高亮并接收落点。 */
/** 将 FFmpeg 峰值降采样为对称波形路径，避免长片段渲染过多节点。 */
function waveformPath(peaks: number[]): string {
  const count = Math.min(160, peaks.length);
  if (count === 0) return '';
  const top: string[] = [];
  const bottom: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = Math.floor((index / count) * peaks.length);
    const end = Math.max(start + 1, Math.floor(((index + 1) / count) * peaks.length));
    let peak = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      peak = Math.max(peak, Math.min(1, Math.max(0, peaks[cursor] ?? 0)));
    }
    const x = count === 1 ? 0 : (index / (count - 1)) * 100;
    top.push(`${x.toFixed(2)},${(10 - peak * 9).toFixed(2)}`);
    bottom.unshift(`${x.toFixed(2)},${(10 + peak * 9).toFixed(2)}`);
  }
  return `M0,10 L${top.join(' L')} L100,10 L${bottom.join(' L')} Z`;
}

function TrackLane({
  track,
  width,
  onSeek,
  children,
}: {
  track: Track;
  width: number;
  onSeek: (event: ReactPointerEvent<HTMLElement>) => void;
  children: ReactNode;
}): ReactElement {
  const { setNodeRef, isOver } = useDroppable({
    id: `track:${track.id}`,
    data: { trackId: track.id },
  });
  return (
    <div
      ref={setNodeRef}
      className={`vs-track__lane${isOver ? ' is-drop-target' : ''}${track.locked ? ' is-locked' : ''}`}
      style={{ width }}
      onPointerDown={onSeek}
      data-track-lane={track.id}
    >
      {children}
    </div>
  );
}

/** 时间轴：轨道头 + 片段拖拽/裁剪 + 播放头 + 缩放与吸附。 */
export function TimelinePanel({ session }: TimelinePanelProps): ReactElement {
  const store = session.store;
  const waveforms = useStore(session.state, (state) => state.waveforms);
  const doc = useStore(store, (state) => state.doc);
  const sequence = activeSequence(doc);
  const zoom = useStore(store, (state) => state.zoom);
  const playheadUs = useStore(store, (state) => state.playheadUs);
  const selection = useStore(store, (state) => state.selection);
  const [snappingEnabled, setSnappingEnabled] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);

  const pxPerUs = zoom / 1_000_000;
  const durationUs = projectDurationUs(doc);
  const contentDurationUs = Math.max(durationUs, MIN_TIMELINE_SECONDS * 1_000_000);
  const contentWidth = Math.max(360, contentDurationUs * pxPerUs + 160);
  const minDurationUs = Math.max(MIN_CLIP_DURATION_US, frameDurationUs(sequence.frameRate));
  const rulerStepSec = pickRulerStepSec(zoom);

  const rulerTicks: number[] = [];
  for (let sec = 0; sec * 1_000_000 <= contentDurationUs; sec += rulerStepSec) {
    rulerTicks.push(sec);
  }

  const seekFromPointer = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const timeUs = Math.max(0, (event.clientX - rect.left) / pxPerUs);
    session.seekTo(snapToFrame(timeUs, sequence.frameRate));
  };

  const beginClipPointer = (
    event: ReactPointerEvent<HTMLElement>,
    trackId: string,
    clip: Clip,
    mode: 'move' | 'start' | 'end',
  ): void => {
    event.preventDefault();
    event.stopPropagation();
    const track = activeSequence(store.getState().doc).tracks.find((item) => item.id === trackId);
    if (track?.locked) {
      session.state.setState({ message: `轨道「${track.name}」已锁定，请先解锁` });
      return;
    }
    store.getState().select({ trackId, clipId: clip.id });

    const original = clip;
    const startX = event.clientX;
    const groupId = `drag-${clip.id}-${Date.now()}`;
    const snapThresholdUs = Math.max(1, Math.round(8 / pxPerUs));
    let lastApplied = mode === 'move' ? original.timelineStartUs : -1;

    const onMove = (moveEvent: PointerEvent): void => {
      const state = store.getState();
      const found = findClip(state.doc, clip.id);
      if (!found) return;
      const totalDelta = Math.round((moveEvent.clientX - startX) / pxPerUs);

      if (mode === 'move') {
        let target = Math.max(0, original.timelineStartUs + totalDelta);
        if (snappingEnabled) {
          target = snapUs(
            target,
            snapCandidates(state.doc, found.track, state.playheadUs, clip.id),
            snapThresholdUs,
          );
        }
        target = Math.max(0, target);
        if (target === lastApplied) return;
        if (!canPlaceClip(found.track, clip.id, target, original.durationUs).ok) return;
        lastApplied = target;
        state.dispatch(moveClipCommand(state.doc, clip.id, target), { groupId });
        return;
      }

      if (mode === 'start') {
        const values = trimStart(original, totalDelta, {
          minDurationUs,
          minStartUs: previousClipEnd(found.track, original),
        });
        if (!values) return;
        state.dispatch(trimClipCommand(state.doc, clip.id, values), { groupId });
        return;
      }

      const values = trimEnd(original, totalDelta, {
        minDurationUs,
        maxDurationUs: maxTrimDurationUs(state.doc, found.track, original),
      });
      if (!values) return;
      state.dispatch(trimClipCommand(state.doc, clip.id, values), { groupId });
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="vs-timeline" data-testid="timeline-panel">
      <Toolbar className="vs-timeline__toolbar">
        <Button aria-label="缩小时间轴" onClick={() => store.getState().setZoom(zoom / 1.5)}>
          −
        </Button>
        <span className="vs-mono">{Math.round(zoom)} px/s</span>
        <Button aria-label="放大时间轴" onClick={() => store.getState().setZoom(zoom * 1.5)}>
          +
        </Button>
        <label className="vs-checkbox">
          <input
            type="checkbox"
            checked={snappingEnabled}
            onChange={(event) => setSnappingEnabled(event.target.checked)}
          />
          吸附
        </label>
        <span className="vs-mono">{formatTimecode(playheadUs, sequence.frameRate)}</span>
        <Button onClick={() => session.splitSelectedClip()}>在播放头分割</Button>
        <Button onClick={() => session.deleteSelectedClip()}>删除片段</Button>
        <Button variant="ghost" onClick={() => session.copySelectedClip()}>
          复制片段
        </Button>
        <Button variant="ghost" onClick={() => session.pasteClip()}>
          粘贴片段
        </Button>
        <Button variant="ghost" onClick={() => store.getState().dispatch(addTrackCommand('video'))}>
          添加视频轨
        </Button>
        <Button variant="ghost" onClick={() => store.getState().dispatch(addTrackCommand('audio'))}>
          添加音频轨
        </Button>
        <Button onClick={() => session.addTextClip()}>添加文字</Button>
        <Button onClick={() => session.addSubtitleClip()}>添加字幕</Button>
        <Button variant="ghost" onClick={() => srtInputRef.current?.click()}>
          导入 SRT
        </Button>
        <Button variant="ghost" onClick={() => void session.exportSubtitles()}>
          导出 SRT
        </Button>
        <input
          ref={srtInputRef}
          type="file"
          accept=".srt,text/plain"
          aria-label="选择 SRT 字幕文件"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void session.importSrtFile(file);
          }}
        />
      </Toolbar>

      <div className="vs-timeline__scroll" ref={scrollRef}>
        <div className="vs-timeline__content" style={{ width: HEAD_WIDTH + contentWidth }}>
          <div className="vs-timeline__ruler-row">
            <div className="vs-timeline__head vs-timeline__head--ruler" style={{ width: HEAD_WIDTH }}>
              时间轴
            </div>
            <div
              className="vs-timeline__ruler"
              style={{ width: contentWidth }}
              onPointerDown={seekFromPointer}
            >
              {rulerTicks.map((sec) => (
                <span
                  key={sec}
                  className="vs-timeline__tick"
                  style={{ left: sec * 1_000_000 * pxPerUs }}
                >
                  {sec}s
                </span>
              ))}
            </div>
          </div>

          {sequence.tracks.map((track) => (
            <div className="vs-track" key={track.id} data-track-id={track.id}>
              <div className="vs-track__head" style={{ width: HEAD_WIDTH }}>
                <span className="vs-track__name" title={track.name}>
                  {track.name}
                </span>
                <span className="vs-track__actions">
                  <button
                    type="button"
                    className="vs-mini-btn"
                    aria-label={`切换静音 ${track.name}`}
                    onClick={() =>
                      store.getState().dispatch(setTrackMutedCommand(doc, track.id, !track.muted))
                    }
                  >
                    {track.muted ? '取消静音' : '静音'}
                  </button>
                  <button
                    type="button"
                    className="vs-mini-btn"
                    aria-label={`切换独奏 ${track.name}`}
                    onClick={() =>
                      store
                        .getState()
                        .dispatch(setTrackStateCommand(doc, track.id, { solo: !track.solo }))
                    }
                  >
                    {track.solo ? '取消独奏' : '独奏'}
                  </button>
                  <button
                    type="button"
                    className="vs-mini-btn"
                    aria-label={`切换隐藏 ${track.name}`}
                    onClick={() =>
                      store
                        .getState()
                        .dispatch(setTrackStateCommand(doc, track.id, { hidden: !track.hidden }))
                    }
                  >
                    {track.hidden ? '显示' : '隐藏'}
                  </button>
                  <button
                    type="button"
                    className="vs-mini-btn"
                    aria-label={`切换锁定 ${track.name}`}
                    onClick={() =>
                      store
                        .getState()
                        .dispatch(setTrackStateCommand(doc, track.id, { locked: !track.locked }))
                    }
                  >
                    {track.locked ? '解锁' : '锁定'}
                  </button>
                  <button
                    type="button"
                    className="vs-mini-btn"
                    aria-label={`删除轨道 ${track.name}`}
                    onClick={() => store.getState().dispatch(removeTrackCommand(doc, track.id))}
                  >
                    删除
                  </button>
                </span>
              </div>
              <TrackLane track={track} width={contentWidth} onSeek={seekFromPointer}>
                {track.clips.map((clip) => {
                  const asset = clip.assetId ? findAsset(doc, clip.assetId) : null;
                  const tone =
                    clip.kind === 'solid'
                      ? 'solid'
                      : clip.kind === 'subtitle'
                        ? 'subtitle'
                        : clip.kind === 'text'
                          ? 'text'
                          : asset?.kind === 'audio'
                            ? 'audio'
                            : asset?.kind === 'image'
                              ? 'image'
                              : 'video';
                  const selected = selection.clipId === clip.id;
                  return (
                    <div
                      key={clip.id}
                      className={`vs-clip vs-clip--${tone}${selected ? ' is-selected' : ''}`}
                      data-clip-id={clip.id}
                      style={{
                        left: clip.timelineStartUs * pxPerUs,
                        width: Math.max(2, clip.durationUs * pxPerUs),
                      }}
                      onPointerDown={(event) => beginClipPointer(event, track.id, clip, 'move')}
                    >
                      <span
                        className="vs-clip__handle vs-clip__handle--start"
                        onPointerDown={(event) => beginClipPointer(event, track.id, clip, 'start')}
                      />
                      <span className="vs-clip__label">
                        {clip.kind === 'subtitle'
                          ? (clip.subtitle?.text.split('\n')[0] ?? clip.label)
                          : clip.label}
                      </span>
                      {clip.assetId && waveforms[clip.assetId] ? (
                        <svg
                          className="vs-clip__wave"
                          viewBox="0 0 100 20"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <path d={waveformPath(waveforms[clip.assetId]!)} />
                        </svg>
                      ) : null}
                      {sequence.transitions
                        .filter((transition) => transition.fromClipId === clip.id)
                        .map((transition) => (
                          <span
                            key={transition.id}
                            className="vs-clip__transition"
                            title={`${
                              transition.type === 'wipe'
                                ? '擦除'
                                : transition.type === 'dissolve'
                                  ? '溶解'
                                  : '淡入淡出'
                            } ${(transition.durationUs / 1_000_000).toFixed(2)} 秒`}
                          >
                            ⇄
                          </span>
                        ))}
                      <span
                        className="vs-clip__handle vs-clip__handle--end"
                        onPointerDown={(event) => beginClipPointer(event, track.id, clip, 'end')}
                      />
                    </div>
                  );
                })}
              </TrackLane>
            </div>
          ))}

          {sequence.tracks.length === 0 ? (
            <p className="vs-empty">暂无轨道，请先添加视频/音频轨</p>
          ) : null}

          <div className="vs-timeline__playhead" style={{ left: HEAD_WIDTH + playheadUs * pxPerUs }} />
        </div>
      </div>
    </div>
  );
}
