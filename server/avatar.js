/**
 * 头像上传接口（预留统一的玩家头像字段）
 * - POST /api/avatars        接收 JSON { dataUrl, fileName? }，校验并落盘 512×512 以内的 PNG/JPG/WebP
 * - GET  /api/avatars/:file  读取已上传头像（带 immutable 缓存头）
 *
 * 文件落在 data/uploads/avatars/（运行时生成，已被 .gitignore 忽略，不进入代码仓库）。
 * 客户端会在上传前把图片方形裁切为 512×512 WebP，服务端仍按真实内容识别图片类型并限制原始大小。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const UPLOAD_ROOT = path.join(ROOT, 'data', 'uploads');
export const AVATAR_DIR = path.join(UPLOAD_ROOT, 'avatars');
export const AVATAR_URL_PREFIX = '/api/avatars/';

export const AVATAR_LIMITS = {
  maxFileBytes: 8 * 1024 * 1024, // 客户端选择的原始文件上限
  maxRawBytes: 2 * 1024 * 1024, // 上传到服务端的图片字节上限
  maxDataUrlChars: 3_600_000,
  outputSize: 512,
  nameMaxLength: 12,
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
};

const AVATAR_URL_RE = /^\/api\/avatars\/([a-f0-9]{24,64})\.(png|jpg|webp)$/;
const AVATAR_FILE_RE = /^([a-f0-9]{24,64})\.(png|jpg|webp)$/;
const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i;
const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export function ensureAvatarDir() {
  fs.mkdirSync(AVATAR_DIR, { recursive: true });
}

/** 按真实字节识别图片格式，不信任扩展名/声明类型 */
export function detectImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

/** 校验并保存头像 Data URL，返回可写入房间/玩家视图的 avatarUrl */
export function saveAvatarDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.trim()) throw new Error('缺少头像数据，请先选择图片');
  const raw = dataUrl.trim();
  if (raw.length > AVATAR_LIMITS.maxDataUrlChars) throw new Error('头像文件过大，请选择 2MB 以内的图片');
  const m = DATA_URL_RE.exec(raw);
  if (!m) throw new Error('头像仅支持 PNG / JPG / WebP（base64 Data URL）');
  let buf;
  try {
    buf = Buffer.from(m[2], 'base64');
  } catch {
    throw new Error('头像数据无法解析，请重新选择图片');
  }
  if (buf.length < 64) throw new Error('头像图片内容为空或过小');
  if (buf.length > AVATAR_LIMITS.maxRawBytes) throw new Error('头像文件过大，请选择 2MB 以内的图片');
  const info = detectImage(buf);
  if (!info) throw new Error('图片内容不是有效的 PNG / JPG / WebP');
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 32);
  const fileName = `${hash}.${info.ext}`;
  ensureAvatarDir();
  const filePath = path.join(AVATAR_DIR, fileName);
  try {
    if (!fs.existsSync(filePath)) fs.writeFileSync(filePath, buf);
  } catch (err) {
    throw new Error('头像保存失败，请稍后重试');
  }
  return {
    id: hash,
    file: fileName,
    url: `${AVATAR_URL_PREFIX}${fileName}`,
    mime: info.mime,
    ext: info.ext,
    bytes: buf.length,
    sha256: hash,
  };
}

/** 房间/玩家资料只接受本站上传接口返回的头像地址（防止外链与脚本注入） */
export function sanitizeAvatarUrl(value) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (s.length > 128 || !AVATAR_URL_RE.test(s)) {
    throw new Error('头像地址无效，请先通过 /api/avatars 上传头像');
  }
  return s;
}

/** 将 /api/avatars/:file 映射为安全的磁盘路径；不合法或不存在返回 null */
export function resolveAvatarFile(fileName) {
  if (typeof fileName !== 'string') return null;
  const m = AVATAR_FILE_RE.exec(fileName);
  if (!m) return null;
  const base = path.basename(fileName);
  const filePath = path.join(AVATAR_DIR, base);
  // 防御性校验：解析后的路径必须位于头像目录内
  if (!path.resolve(filePath).startsWith(path.resolve(AVATAR_DIR) + path.sep)) return null;
  try {
    if (!fs.statSync(filePath).isFile()) return null;
  } catch {
    return null;
  }
  return { path: filePath, mime: MIME_BY_EXT[m[2]], ext: m[2] };
}

export { MIME_BY_EXT };