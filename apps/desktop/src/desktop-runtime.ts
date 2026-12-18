import { detectCapabilities, type RuntimeAdapter } from '@videostudio/runtime';

/**
 * 桌面端运行时（阶段 1 版本）。
 * 阶段 1 只打通 Tauri 外壳启动与能力探测；文件对话框、媒体探测与导出将在
 * 阶段 2/3 通过 Tauri 命令实现。未实现的能力返回明确错误，不做静默降级或假成功。
 */
export function createDesktopRuntime(): RuntimeAdapter {
  return {
    kind: 'desktop',
    capabilities: detectCapabilities(),

    async pickProjectFile() {
      throw new Error('桌面端打开工程将在阶段 2 接入（Tauri 命令尚未实现）');
    },

    async saveProjectText() {
      throw new Error('桌面端保存工程将在阶段 2 接入（Tauri 命令尚未实现）');
    },

    log(entry) {
      const line = `[${entry.scope}] ${entry.message}`;
      if (entry.level === 'error') console.error(line, entry.detail ?? {});
      else if (entry.level === 'warn') console.warn(line, entry.detail ?? {});
      else console.log(line, entry.detail ?? {});
    },
  };
}
