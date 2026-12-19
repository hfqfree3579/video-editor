import { Button, Dialog, DialogContent, Input, Label } from '@videostudio/ui';
import type { AppSettings, LogLevel } from '@videostudio/runtime';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { useStore } from 'zustand';
import type { EditorSession, SettingsDirectoryField } from './session.js';

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-white/10 bg-zinc-950/60 px-2 text-sm text-zinc-100 focus-visible:border-blue-500 focus-visible:outline-none';

const DIRECTORY_FIELDS: Array<{ field: SettingsDirectoryField; label: string; hint: string }> = [
  { field: 'cacheDir', label: '缓存目录', hint: '缩略图、波形、代理等可清理文件' },
  { field: 'modelDir', label: '模型目录', hint: '本地 AI 模型安装位置（阶段 3 使用）' },
  { field: 'recoveryDir', label: '恢复目录', hint: '自动保存的崩溃恢复文件' },
  { field: 'backupDir', label: '备份目录', hint: '保存覆盖前的工程备份' },
];

const LOG_OPTIONS: Array<{ value: LogLevel; label: string }> = [
  { value: 'debug', label: 'Debug' },
  { value: 'info', label: 'Info' },
  { value: 'warn', label: 'Warn' },
  { value: 'error', label: 'Error' },
];

function numberPatch(raw: string, min: number, max: number): { value: number } | { error: string } {
  const value = Number(raw);
  if (!Number.isFinite(value)) return { error: '请输入数字' };
  const rounded = Math.round(value);
  if (rounded < min || rounded > max) return { error: `必须在 ${min}~${max} 之间` };
  return { value: rounded };
}

export interface SettingsDialogProps {
  session: EditorSession;
}

/** 本地设置：目录、自动保存、备份份数、预览质量、日志级别、模型与缓存。 */
export function SettingsDialog({ session }: SettingsDialogProps): ReactElement {
  const state = useStore(session.state);
  const settings = state.settings;
  const [error, setError] = useState<string | null>(null);
  const [autosaveText, setAutosaveText] = useState<string | null>(null);
  const [backupText, setBackupText] = useState<string | null>(null);

  const apply = (patch: Partial<AppSettings>): void => {
    setError(null);
    void session.updateSettings(patch);
  };

  const commitAutosave = (): void => {
    if (autosaveText === null) return;
    const parsed = numberPatch(autosaveText, 1_000, 120_000);
    if ('error' in parsed) {
      setError(`自动保存间隔${parsed.error}`);
      return;
    }
    setAutosaveText(null);
    apply({ autosaveIntervalMs: parsed.value });
  };

  const commitBackup = (): void => {
    if (backupText === null) return;
    const parsed = numberPatch(backupText, 1, 20);
    if ('error' in parsed) {
      setError(`备份份数${parsed.error}`);
      return;
    }
    setBackupText(null);
    apply({ backupCount: parsed.value });
  };

  const isWeb = session.runtime.kind === 'web';

  return (
    <Dialog
      open={state.settingsOpen}
      onOpenChange={(open) => (open ? session.openSettings() : session.closeSettings())}
    >
      <DialogContent
        title="设置"
        description="设置保存在本机；桌面端写入配置文件，Web 端写入浏览器存储。"
        footer={
          <Button variant="ghost" onClick={() => session.closeSettings()}>
            关闭
          </Button>
        }
      >
        {!settings ? (
          <p className="vs-empty">正在读取本地设置…</p>
        ) : (
          <>
            <section className="flex flex-col gap-2">
              <div className="text-xs font-medium text-zinc-400">目录</div>
              {DIRECTORY_FIELDS.map((item) => {
                const value = settings[item.field] || state.defaultDirs?.[item.field] || '（默认目录）';
                return (
                  <div key={item.field} className="flex flex-col gap-1">
                    <Label>{item.label}</Label>
                    <div className="flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate rounded border border-white/10 bg-zinc-950/60 px-2 py-1.5 text-xs text-zinc-300">
                        {value}
                      </code>
                      <Button
                        size="sm"
                        disabled={isWeb}
                        title={isWeb ? '浏览器运行时不支持选择本地目录' : undefined}
                        onClick={() => void session.pickSettingsDirectory(item.field)}
                      >
                        选择
                      </Button>
                    </div>
                    <span className="text-[11px] text-zinc-500">{item.hint}</span>
                  </div>
                );
              })}
            </section>

            <section className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="settings-autosave">自动保存间隔（毫秒）</Label>
                <Input
                  id="settings-autosave"
                  type="number"
                  min={1_000}
                  max={120_000}
                  step={500}
                  value={autosaveText ?? String(settings.autosaveIntervalMs)}
                  onChange={(event) => setAutosaveText(event.target.value)}
                  onBlur={commitAutosave}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitAutosave();
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="settings-backup">工程备份份数</Label>
                <Input
                  id="settings-backup"
                  type="number"
                  min={1}
                  max={20}
                  value={backupText ?? String(settings.backupCount)}
                  onChange={(event) => setBackupText(event.target.value)}
                  onBlur={commitBackup}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitBackup();
                  }}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="settings-log">日志级别</Label>
                <select
                  id="settings-log"
                  className={SELECT_CLASS}
                  value={settings.logLevel}
                  onChange={(event) => apply({ logLevel: event.target.value as LogLevel })}
                >
                  {LOG_OPTIONS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-400">模型目录</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-zinc-500">已发现 {state.modelEntries.length} 个</span>
                  <Button size="sm" onClick={() => void session.refreshModels()}>
                    刷新
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-zinc-500">
                阶段 1 仅扫描目录与元数据文件；模型下载、校验与安装将在阶段 3 接入。
              </p>
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-400">缓存</span>
                <Button
                  size="sm"
                  disabled={isWeb}
                  title={isWeb ? '浏览器缓存由浏览器管理' : undefined}
                  onClick={() => void session.clearCache()}
                >
                  清理缓存
                </Button>
              </div>
              {state.cacheMessage ? <p className="text-xs text-zinc-400">{state.cacheMessage}</p> : null}
              {isWeb ? (
                <p className="text-[11px] text-amber-400">
                  Web 端：目录选择、备份与缓存清理不可用，请使用桌面端。
                </p>
              ) : null}
            </section>

            {error ? <p className="vs-error">{error}</p> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
