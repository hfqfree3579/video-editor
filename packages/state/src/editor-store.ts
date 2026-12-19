/**
 * 编辑器状态：文档 + UI 状态 + 历史。
 * 关键约束：模式切换只写 ui.mode，不触碰 doc 与其他 UI 状态。
 */

import { clampUs, projectDurationUs, type Command, type ProjectDoc } from '@videostudio/core';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  applyCommand,
  emptyHistory,
  redo as redoHistory,
  undo as undoHistory,
  type ApplyOptions,
  type History,
} from './history.js';

export type EditorMode = 'basic' | 'pro';

export interface Selection {
  trackId: string | null;
  clipId: string | null;
}

export interface EditorState {
  doc: ProjectDoc;
  mode: EditorMode;
  selection: Selection;
  playheadUs: number;
  /** 时间轴缩放：每秒像素数。 */
  zoom: number;
  /** 是否处于播放状态（由播放引擎驱动，不写入文档）。 */
  isPlaying: boolean;
  history: History;
  dispatch(command: Command, options?: ApplyOptions): void;
  undo(): void;
  redo(): void;
  setMode(mode: EditorMode): void;
  setPlayhead(timeUs: number): void;
  setPlaying(playing: boolean): void;
  select(selection: Partial<Selection>): void;
  setZoom(zoom: number): void;
  /** 载入工程文档：清空历史与 UI 关联状态（打开/新建/恢复草稿）。 */
  loadDoc(doc: ProjectDoc): void;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  mode?: EditorMode;
  playheadUs?: number;
  zoom?: number;
}

export function createEditorStore(
  initialDoc: ProjectDoc,
  options: EditorStoreOptions = {},
): EditorStore {
  return createStore<EditorState>()((set, get) => ({
    doc: initialDoc,
    mode: options.mode ?? 'basic',
    selection: { trackId: null, clipId: null },
    playheadUs: options.playheadUs ?? 0,
    zoom: options.zoom ?? 60,
    isPlaying: false,
    history: emptyHistory(),

    dispatch(command, dispatchOptions) {
      const { doc, history } = get();
      const result = applyCommand(doc, history, command, dispatchOptions);
      set({ doc: result.doc, history: result.history });
    },

    undo() {
      const { doc, history } = get();
      const result = undoHistory(history, doc);
      if (!result) return;
      set({ doc: result.doc, history: result.history });
    },

    redo() {
      const { doc, history } = get();
      const result = redoHistory(history, doc);
      if (!result) return;
      set({ doc: result.doc, history: result.history });
    },

    setMode(mode) {
      if (get().mode === mode) return;
      set({ mode });
    },

    setPlayhead(timeUs) {
      const duration = projectDurationUs(get().doc);
      set({ playheadUs: clampUs(Math.round(timeUs), 0, duration) });
    },

    setPlaying(playing) {
      if (get().isPlaying === playing) return;
      set({ isPlaying: playing });
    },

    select(selection) {
      set({ selection: { ...get().selection, ...selection } });
    },

    setZoom(zoom) {
      set({ zoom: Math.min(Math.max(zoom, 5), 600) });
    },

    loadDoc(doc) {
      set({
        doc,
        history: emptyHistory(),
        selection: { trackId: null, clipId: null },
        playheadUs: 0,
        isPlaying: false,
      });
    },
  }));
}

export function selectDurationUs(state: EditorState): number {
  return projectDurationUs(state.doc);
}

export function selectCanUndo(state: EditorState): boolean {
  return state.history.undo.length > 0;
}

export function selectCanRedo(state: EditorState): boolean {
  return state.history.redo.length > 0;
}
