import { describe, expect, it } from 'vitest';
import {
  addAssetCommand,
  addTrackCommand,
  removeAssetCommand,
  removeTrackCommand,
  relocateAssetCommand,
  renameProjectCommand,
  setTrackStateCommand,
} from './commands.js';
import {
  activeSequence,
  createClip,
  createMediaAsset,
  createProject,
  findClip,
  projectDurationUs,
  SCHEMA_VERSION,
  sourceSpanUs,
} from './project.js';
import { parseProject, serializeProject } from './serialize.js';
import { validateProject } from './validate.js';

describe('工程模型', () => {
  it('新建工程通过校验并包含默认序列、轨道与导出预设', () => {
    const doc = createProject({ name: '测试项目' });
    expect(validateProject(doc)).toEqual([]);
    expect(doc.schemaVersion).toBe(SCHEMA_VERSION);
    const sequence = activeSequence(doc);
    expect(sequence.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(sequence.frameRate).toEqual({ num: 30000, den: 1001 });
    expect(doc.exportPresets).toHaveLength(1);
    expect(doc.exportPresets[0]!.encoderPreference).toBe('auto');
    expect(doc.settings.previewQuality).toBe('full');
    expect(doc.aiJobs).toEqual([]);
  });

  it('总时长取所有片段结束时刻的最大值', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 1_000_000, durationUs: 2_000_000 }),
    );
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 3_000_000, durationUs: 500_000 }),
    );
    expect(projectDurationUs(doc)).toBe(3_500_000);
  });

  it('倍速片段的源占用时长按有理数换算', () => {
    const clip = createClip({
      timelineStartUs: 0,
      durationUs: 1_000_000,
      speed: { num: 2, den: 1 },
    });
    expect(sourceSpanUs(clip)).toBe(2_000_000);
  });
});

describe('校验规则', () => {
  it('检测片段重叠并给出字段路径', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(createClip({ timelineStartUs: 0, durationUs: 1_000_000 }));
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 900_000, durationUs: 500_000 }),
    );
    const issues = validateProject(doc);
    expect(
      issues.some((issue) => issue.path === 'sequences[0].tracks[0].clips[1].timelineStartUs'),
    ).toBe(true);
  });

  it('检测悬空的素材引用', () => {
    const doc = createProject();
    activeSequence(doc).tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: 1_000_000, assetId: 'ast_missing' }),
    );
    const issues = validateProject(doc);
    expect(issues.some((issue) => issue.path.endsWith('.assetId'))).toBe(true);
  });

  it('检测非法帧率与越界透明度', () => {
    const doc = createProject();
    const sequence = activeSequence(doc);
    (sequence as { frameRate: { num: number; den: number } }).frameRate = { num: 0, den: 1 };
    const clip = createClip({ timelineStartUs: 0, durationUs: 1_000_000 });
    clip.transform.opacity = 1.5;
    sequence.tracks[0]!.clips.push(clip);
    const issues = validateProject(doc);
    expect(issues.map((issue) => issue.path)).toContain('sequences[0].frameRate');
    expect(issues.map((issue) => issue.path)).toContain(
      'sequences[0].tracks[0].clips[0].transform.opacity',
    );
  });

  it('拒绝非法蒙版类型与非法效果类型', () => {
    const doc = createProject();
    const clip = createClip({ timelineStartUs: 0, durationUs: 1_000_000 });
    clip.masks.push({
      id: 'msk_x',
      type: 'magic' as never,
      points: [],
      position: { x: 0, y: 0 },
      size: { width: 1, height: 1 },
      rotationDeg: 0,
      feather: 0,
      expansion: 0,
      opacity: 1,
      inverted: false,
      keyframes: [],
      aiMaskRef: null,
    });
    clip.effects.push({ id: 'eff_x', effectType: 'unknown', enabled: true, params: {} });
    activeSequence(doc).tracks[0]!.clips.push(clip);
    const paths = validateProject(doc).map((issue) => issue.path);
    expect(paths).toContain('sequences[0].tracks[0].clips[0].masks[0].type');
    expect(paths).toContain('sequences[0].tracks[0].clips[0].effects[0].effectType');
  });

  it('拒绝裁切比例之和大于等于 1', () => {
    const doc = createProject();
    const clip = createClip({
      timelineStartUs: 0,
      durationUs: 1_000_000,
      crop: { left: 0.5, right: 0.5, top: 0, bottom: 0 },
    });
    activeSequence(doc).tracks[0]!.clips.push(clip);
    const paths = validateProject(doc).map((issue) => issue.path);
    expect(paths).toContain('sequences[0].tracks[0].clips[0].crop');
  });
});

describe('命令系统', () => {
  it('添加轨道后可完整回滚', () => {
    const doc = createProject();
    const command = addTrackCommand('video', '画中画');
    const applied = command.apply(doc);
    const tracks = activeSequence(applied).tracks;
    expect(tracks).toHaveLength(3);
    expect(tracks[2]!.index).toBe(2);
    expect(command.revert(applied)).toEqual(doc);
  });

  it('删除轨道后可完整回滚（含片段）', () => {
    const doc = createProject();
    const target = activeSequence(doc).tracks[0]!;
    target.clips.push(createClip({ timelineStartUs: 0, durationUs: 1_000_000 }));
    const command = removeTrackCommand(doc, target.id);
    const applied = command.apply(doc);
    expect(activeSequence(applied).tracks.find((track) => track.id === target.id)).toBeUndefined();
    const reverted = command.revert(applied);
    expect(activeSequence(reverted).tracks.find((track) => track.id === target.id)?.clips).toHaveLength(
      1,
    );
  });

  it('轨道状态命令可逆，且拒绝越界增益', () => {
    const doc = createProject();
    const track = activeSequence(doc).tracks[0]!;
    const command = setTrackStateCommand(doc, track.id, { hidden: true, gain: 0.5 });
    const applied = command.apply(doc);
    const updated = activeSequence(applied).tracks[0]!;
    expect(updated.hidden).toBe(true);
    expect(updated.gain).toBe(0.5);
    expect(command.revert(applied)).toEqual(doc);
    expect(() => setTrackStateCommand(doc, track.id, { gain: 9 })).toThrow(/增益/);
  });

  it('重命名项目可逆，且拒绝空名称', () => {
    const doc = createProject({ name: '旧名' });
    const command = renameProjectCommand('旧名', '新名');
    const applied = command.apply(doc);
    expect(applied.name).toBe('新名');
    expect(command.revert(applied).name).toBe('旧名');
    expect(() => renameProjectCommand('旧名', '   ')).toThrow();
  });

  it('命令不修改 updatedAt（由保存环节负责）', () => {
    const doc = createProject();
    const applied = addTrackCommand('audio').apply(doc);
    expect(applied.updatedAt).toBe(doc.updatedAt);
  });

  it('findClip 能定位跨轨片段', () => {
    const doc = createProject();
    const clip = createClip({ timelineStartUs: 0, durationUs: 1_000 });
    activeSequence(doc).tracks[1]!.clips.push(clip);
    expect(findClip(doc, clip.id)?.track.id).toBe(activeSequence(doc).tracks[1]!.id);
  });

  it('导入素材可撤销，移除素材同时移除引用片段并可完整还原', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'video',
      name: 'a.mp4',
      path: 'a.mp4',
      durationUs: 2_000_000,
      probe: null,
    });
    const imported = addAssetCommand(asset).apply(doc);
    expect(imported.assets).toHaveLength(1);

    const track = activeSequence(imported).tracks[0]!;
    track.clips.push(createClip({ timelineStartUs: 0, durationUs: 1_000_000, assetId: asset.id }));
    track.clips.push(createClip({ timelineStartUs: 1_000_000, durationUs: 500_000 }));

    const command = removeAssetCommand(imported, asset.id);
    const removed = command.apply(imported);
    expect(removed.assets).toHaveLength(0);
    expect(activeSequence(removed).tracks[0]!.clips).toHaveLength(1);
    expect(command.revert(removed)).toEqual(imported);
  });

  it('重新定位素材保留 ID 与片段引用，可撤销', () => {
    const doc = createProject();
    const asset = createMediaAsset({
      kind: 'video',
      name: 'a.mp4',
      path: 'a.mp4',
      durationUs: 2_000_000,
      probe: null,
    });
    const imported = addAssetCommand(asset).apply(doc);
    const command = relocateAssetCommand(imported, asset.id, {
      name: 'a.mp4',
      source: { type: 'file', pathKind: 'absolute', path: 'D:/media/a.mp4' },
      durationUs: 3_000_000,
      probe: null,
    });
    const relocated = command.apply(imported);
    const next = relocated.assets[0]!;
    expect(next.id).toBe(asset.id);
    expect(next.source.path).toBe('D:/media/a.mp4');
    expect(next.durationUs).toBe(3_000_000);
    expect(next.missing).toBe(false);
    expect(command.revert(relocated).assets[0]).toEqual(imported.assets[0]);
  });
});

describe('工程文件读写', () => {
  it('序列化后可原样解析回来', () => {
    const doc = createProject({ name: '往返测试' });
    const parsed = parseProject(serializeProject(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.id).toBe(doc.id);
    expect(activeSequence(parsed.doc).tracks).toHaveLength(activeSequence(doc).tracks.length);
    expect(parsed.appliedMigrations).toEqual([]);
  });

  it('拒绝非工程文件与损坏 JSON', () => {
    const wrongKind = parseProject(JSON.stringify({ kind: 'other', schemaVersion: 1 }));
    expect(wrongKind.ok).toBe(false);
    const broken = parseProject('{ not json');
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.issues[0]?.path).toBe('$');
    }
  });

  it('拒绝高于当前支持的版本', () => {
    const doc = createProject();
    const future = JSON.stringify({ ...doc, schemaVersion: 99 });
    const parsed = parseProject(future);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues[0]?.path).toBe('schemaVersion');
    }
  });
});

describe('v1 → v2 迁移', () => {
  function createV1Doc(): Record<string, unknown> {
    return {
      schemaVersion: 1,
      kind: 'videostudio-project',
      id: 'prj_v1',
      name: '旧工程',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      appVersion: '0.1.0',
      canvas: { width: 1280, height: 720, backgroundColor: '#123456' },
      frameRate: { num: 25, den: 1 },
      audio: { sampleRate: 44_100, channels: 1 },
      assets: [
        {
          id: 'ast_old',
          kind: 'video',
          name: 'old.mp4',
          source: { type: 'file', pathKind: 'absolute', path: 'old.mp4' },
          durationUs: 5_000_000,
          probe: null,
          thumbnail: null,
          proxy: null,
          hash: null,
          importedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      tracks: [
        {
          id: 'trk_old',
          kind: 'video',
          name: '视频 1',
          index: 0,
          muted: false,
          locked: false,
          hidden: false,
          height: 64,
          gain: 1,
          clips: [
            {
              id: 'clp_old',
              kind: 'media',
              assetId: 'ast_old',
              timelineStartUs: 0,
              durationUs: 2_000_000,
              sourceInUs: 500_000,
              speed: { num: 1, den: 1 },
              volume: 1,
              fit: 'contain',
              transform: { x: 0.5, y: 0.5, scale: 1, rotationDeg: 0, opacity: 1 },
              text: null,
              color: null,
              effects: [],
              keyframes: [],
              label: '旧片段',
            },
          ],
        },
      ],
      exportPresets: [
        {
          id: 'pre_old',
          name: 'MP4 · 1080p',
          container: 'mp4',
          videoCodec: 'h264',
          width: 1920,
          height: 1080,
          frameRate: { num: 25, den: 1 },
          bitRate: { mode: 'vbr', target: 1, max: 2 },
          audioCodec: 'aac',
          audioBitRate: 128_000,
          audioSampleRate: 48_000,
          pixelFormat: 'yuv420p',
        },
      ],
      extra: { legacyNote: '保留我' },
      unknownTopLevel: 42,
    };
  }

  it('打开 v1 工程：结构升级、时间值与未知字段保留', () => {
    const parsed = parseProject(JSON.stringify(createV1Doc()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.appliedMigrations).toEqual([1]);
    expect(parsed.doc.schemaVersion).toBe(2);
    expect(parsed.doc.name).toBe('旧工程');
    expect(activeSequence(parsed.doc).width).toBe(1280);
    expect(activeSequence(parsed.doc).height).toBe(720);
    expect(activeSequence(parsed.doc).backgroundColor).toBe('#123456');
    expect(activeSequence(parsed.doc).frameRate).toEqual({ num: 25, den: 1 });
    expect(activeSequence(parsed.doc).audio).toEqual({ sampleRate: 44_100, channels: 1 });

    const clip = findClip(parsed.doc, 'clp_old')?.clip;
    expect(clip).toMatchObject({
      timelineStartUs: 0,
      durationUs: 2_000_000,
      sourceInUs: 500_000,
      volume: 1,
    });
    expect(clip?.masks).toEqual([]);
    expect(clip?.speedCurve).toEqual([]);
    expect(clip?.audioAutomation).toEqual([]);
    expect(clip?.crop).toBeNull();
    expect(clip?.aiMask).toBeNull();

    expect(parsed.doc.assets[0]).toMatchObject({ waveform: null, missing: false, colorSpace: null });
    expect(parsed.doc.exportPresets[0]).toMatchObject({
      encoderPreference: 'auto',
      subtitlesBurned: false,
    });
    expect((parsed.doc as unknown as { unknownTopLevel: number }).unknownTopLevel).toBe(42);
    expect(parsed.doc.extra).toEqual({ legacyNote: '保留我' });
  });

  it('迁移不修改原始输入对象', () => {
    const raw = createV1Doc();
    const snapshot = JSON.stringify(raw);
    const parsed = parseProject(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    expect(JSON.stringify(raw)).toBe(snapshot);
  });
});
