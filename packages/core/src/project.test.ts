import { describe, expect, it } from 'vitest';
import {
  addTrackCommand,
  removeTrackCommand,
  renameProjectCommand,
} from './commands.js';
import {
  createClip,
  createProject,
  findClip,
  projectDurationUs,
  sourceSpanUs,
} from './project.js';
import { parseProject, serializeProject } from './serialize.js';
import { validateProject } from './validate.js';

describe('工程模型', () => {
  it('新建工程通过校验并包含默认轨道与导出预设', () => {
    const doc = createProject({ name: '测试项目' });
    expect(validateProject(doc)).toEqual([]);
    expect(doc.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(doc.exportPresets).toHaveLength(1);
    expect(doc.frameRate).toEqual({ num: 30000, den: 1001 });
  });

  it('总时长取所有片段结束时刻的最大值', () => {
    const doc = createProject();
    doc.tracks[0]!.clips.push(createClip({ timelineStartUs: 1_000_000, durationUs: 2_000_000 }));
    doc.tracks[0]!.clips.push(createClip({ timelineStartUs: 3_000_000, durationUs: 500_000 }));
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
    doc.tracks[0]!.clips.push(createClip({ timelineStartUs: 0, durationUs: 1_000_000 }));
    doc.tracks[0]!.clips.push(createClip({ timelineStartUs: 900_000, durationUs: 500_000 }));
    const issues = validateProject(doc);
    expect(issues.some((issue) => issue.path === 'tracks[0].clips[1].timelineStartUs')).toBe(true);
  });

  it('检测悬空的素材引用', () => {
    const doc = createProject();
    doc.tracks[0]!.clips.push(
      createClip({ timelineStartUs: 0, durationUs: 1_000_000, assetId: 'ast_missing' }),
    );
    const issues = validateProject(doc);
    expect(issues.some((issue) => issue.path.endsWith('.assetId'))).toBe(true);
  });

  it('检测非法帧率与越界透明度', () => {
    const doc = createProject();
    (doc as { frameRate: { num: number; den: number } }).frameRate = { num: 0, den: 1 };
    const clip = createClip({ timelineStartUs: 0, durationUs: 1_000_000 });
    clip.transform.opacity = 1.5;
    doc.tracks[0]!.clips.push(clip);
    const issues = validateProject(doc);
    expect(issues.map((issue) => issue.path)).toContain('frameRate');
    expect(issues.map((issue) => issue.path)).toContain('tracks[0].clips[0].transform.opacity');
  });
});

describe('命令系统', () => {
  it('添加轨道后可完整回滚', () => {
    const doc = createProject();
    const command = addTrackCommand('video', '画中画');
    const applied = command.apply(doc);
    expect(applied.tracks).toHaveLength(3);
    expect(applied.tracks[2]!.index).toBe(2);
    expect(command.revert(applied)).toEqual(doc);
  });

  it('删除轨道后可完整回滚（含片段）', () => {
    const doc = createProject();
    const target = doc.tracks[0]!;
    target.clips.push(createClip({ timelineStartUs: 0, durationUs: 1_000_000 }));
    const command = removeTrackCommand(doc, target.id);
    const applied = command.apply(doc);
    expect(applied.tracks.find((track) => track.id === target.id)).toBeUndefined();
    const reverted = command.revert(applied);
    expect(reverted.tracks.find((track) => track.id === target.id)?.clips).toHaveLength(1);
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
    doc.tracks[1]!.clips.push(clip);
    expect(findClip(doc, clip.id)?.track.id).toBe(doc.tracks[1]!.id);
  });
});

describe('工程文件读写', () => {
  it('序列化后可原样解析回来', () => {
    const doc = createProject({ name: '往返测试' });
    const parsed = parseProject(serializeProject(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.id).toBe(doc.id);
    expect(parsed.doc.tracks).toHaveLength(doc.tracks.length);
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
