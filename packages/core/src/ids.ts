/**
 * ID 规则：前缀 + 26 字符 Crockford Base32 负载。
 * 不使用自增序号，避免多端合并时冲突；负载随机且不可预测。
 * 只依赖 Web Crypto（浏览器 / Node 18+ / Tauri WebView 均提供），不引入 node:crypto。
 */

export type IdPrefix =
  'prj' | 'seq' | 'ast' | 'trk' | 'clp' | 'eff' | 'pre' | 'job' | 'msk' | 'trs' | 'mrk';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const PAYLOAD_LENGTH = 26;

interface CryptoLike {
  getRandomValues<T extends Uint8Array>(array: T): T;
}

function getCrypto(): CryptoLike {
  const api = (globalThis as { crypto?: CryptoLike }).crypto;
  if (!api || typeof api.getRandomValues !== 'function') {
    throw new Error('当前运行环境缺少 Web Crypto（crypto.getRandomValues），无法生成 ID');
  }
  return api;
}

export function randomPayload(length = PAYLOAD_LENGTH): string {
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[(bytes[i] ?? 0) % ALPHABET.length];
  }
  return out;
}

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomPayload()}`;
}

export function hasPrefix(id: string, prefix: IdPrefix): boolean {
  return id.startsWith(`${prefix}_`);
}
