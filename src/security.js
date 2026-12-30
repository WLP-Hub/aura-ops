import crypto from 'node:crypto';

export const ROLES = Object.freeze(['admin', 'ops', 'editor', 'viewer']);

const PERMISSION_MATRIX = Object.freeze({
  admin: new Set(['read', 'ai:chat', 'ai:prompt', 'ops:dryrun', 'ops:execute', 'settings:read', 'settings:write', 'users:manage', 'audit:read', 'backup:run']),
  ops: new Set(['read', 'ai:chat', 'ai:prompt', 'ops:dryrun', 'ops:execute', 'settings:read', 'audit:read']),
  editor: new Set(['read', 'ai:chat', 'ai:prompt']),
  viewer: new Set(['read']),
});

export function hasPermission(role, permission) {
  const perms = PERMISSION_MATRIX[role];
  return Boolean(perms && perms.has(permission));
}

/**
 * 使用 Node 原生 scrypt 生成加盐密码哈希（格式: scrypt$saltHex$hashHex）
 */
export function hashPassword(plainPassword) {
  if (typeof plainPassword !== 'string' || plainPassword.length < 8) {
    throw new Error('密码长度至少为 8 位');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword, storedHash) {
  if (typeof plainPassword !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const derived = crypto.scryptSync(plainPassword, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * 生成高熵随机 Token / API Key，数据库仅存储 SHA-256 哈希
 */
export function generateOpaqueToken(prefix = 'ao') {
  const raw = `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
  return { raw, hash: hashToken(raw) };
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function maskSecret(value) {
  if (!value) return '';
  if (value.length <= 8) return '****';
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}
