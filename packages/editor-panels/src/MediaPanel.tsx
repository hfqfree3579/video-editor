import { useDraggable } from '@dnd-kit/core';
import type { AssetKind, MediaAsset } from '@videostudio/core';
import { useState, type DragEvent, type ReactElement } from 'react';
import { useStore } from 'zustand';
import { Button } from '@videostudio/ui';
import { formatDuration, KIND_LABELS } from './format.js';
import type { EditorSession } from './session.js';

export interface MediaPanelProps {
  session: EditorSession;
}

/** 单个素材条目：可拖拽到时间轴（dnd-kit），也可通过按钮加入。 */
function MediaItem({
  session,
  asset,
  missing,
  thumbnail,
}: {
  session: EditorSession;
  asset: MediaAsset;
  missing: boolean;
  thumbnail?: string;
}): ReactElement {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `asset:${asset.id}`,
    data: { assetId: asset.id },
  });
  const resolution = asset.probe?.video
    ? `${asset.probe.video.width ?? '?'}×${asset.probe.video.height ?? '?'}`
    : null;

  return (
    <li
      ref={setNodeRef}
      className={`vs-media__item${missing ? ' vs-media__item--missing' : ''}${isDragging ? ' is-dragging' : ''}`}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      data-asset-id={asset.id}
      {...attributes}
      {...listeners}
    >
      {thumbnail ? (
        <img className="vs-media__thumb" src={thumbnail} alt={`${asset.name} 缩略图`} />
      ) : null}
      <div className="vs-media__meta">
        <span className="vs-media__name" title={asset.name}>
          {asset.name}
        </span>
        <span className="vs-empty">
          {KIND_LABELS[asset.kind] ?? asset.kind}
          {' · '}
          {asset.durationUs === null ? '静态素材' : formatDuration(asset.durationUs)}
          {resolution ? ` · ${resolution}` : ''}
        </span>
        {missing ? <span className="vs-status vs-status--warn">素材文件缺失：请重新定位</span> : null}
      </div>
      <div className="vs-media__actions">
        <Button size="sm" onClick={() => session.addAssetToTimeline(asset.id)}>
          加到时间轴
        </Button>
        {asset.kind === 'image' ? (
          <Button size="sm" variant="ghost" onClick={() => session.addSticker(asset.id)}>
            作为贴纸
          </Button>
        ) : null}
        {missing ? (
          <Button size="sm" onClick={() => void session.relocateAsset(asset.id)}>
            重新定位
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => session.removeAsset(asset.id)}>
          移除
        </Button>
      </div>
    </li>
  );
}

/** 素材库：导入、拖放、加入时间轴与移除。 */
export function MediaPanel({ session }: MediaPanelProps): ReactElement {
  const doc = useStore(session.store, (state) => state.doc);
  const sessionState = useStore(session.state);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | AssetKind>('all');
  const missing = new Set(sessionState.missingAssetIds);
  const normalizedQuery = query.trim().toLowerCase();
  const assets = doc.assets.filter((asset) => {
    if (kindFilter !== 'all' && asset.kind !== kindFilter) return false;
    if (normalizedQuery === '') return true;
    return asset.name.toLowerCase().includes(normalizedQuery);
  });

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (files.length > 0) void session.importDroppedFiles(files);
  };

  return (
    <div
      className="vs-media"
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
      data-testid="media-panel"
    >
      <div className="vs-toolbar">
        <Button
          variant="primary"
          onClick={() => void session.importMediaFromPicker()}
          disabled={sessionState.importing}
        >
          {sessionState.importing ? '导入中…' : '导入媒体'}
        </Button>
      </div>
      <p className="vs-empty">支持视频 / 音频 / 图片，也可把文件拖到此处。</p>

      {doc.assets.length > 0 ? (
        <div className="vs-toolbar">
          <input
            className="vs-input"
            placeholder="搜索素材名称"
            aria-label="搜索素材"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            className="vs-input"
            aria-label="素材类型筛选"
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as 'all' | AssetKind)}
          >
            <option value="all">全部类型</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
            <option value="image">图片</option>
          </select>
        </div>
      ) : null}

      {sessionState.importError ? <pre className="vs-error">{sessionState.importError}</pre> : null}

      {doc.assets.length === 0 ? (
        <p className="vs-empty">素材库为空</p>
      ) : assets.length === 0 ? (
        <p className="vs-empty">没有匹配的素材</p>
      ) : (
        <ul className="vs-media__list">
          {assets.map((asset) => (
            <MediaItem
              key={asset.id}
              session={session}
              asset={asset}
              missing={missing.has(asset.id)}
              thumbnail={sessionState.thumbnails[asset.id]}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
