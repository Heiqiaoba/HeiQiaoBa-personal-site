/**
 * 图片路由（挂在 /api/v1 下）：
 * - POST /upload    上传图片（admin）
 * - GET  /images    列出已上传图片（admin）
 * - DELETE /images/:name  删除图片（admin）
 *
 * 底层存储由 lib/storage 抽象（local / s3），路由层不关心具体实现。
 * 仅管理员可用，文件类型与大小有限制，文件名用 UUID 防止覆盖与路径穿越。
 */
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { z } from 'zod';
import { agentViaDetail } from '../agent/internal-request.js';
import { requirePermission } from '../lib/context.js';
import { Errors } from '../lib/errors.js';
import { storage } from '../lib/storage.js';
import { audit } from '../services/audit.service.js';

const MAX_SIZE = 5 * 1024 * 1024; // 5MB
// 允许常见位图；不允许 SVG（可作为脚本载体导致存储型 XSS）
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
/** 超过该宽度的图会等比缩到该宽度（原图更小则不动） */
const MAX_WIDTH = 1920;
/** WebP 质量（兼顾体积与观感） */
const WEBP_QUALITY = 82;

function extOf(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext) ? ext : '.png';
}
import path from 'node:path';

const nameParam = z.object({ name: z.string().regex(/^[a-zA-Z0-9._-]+$/) });

export async function uploadRoutes(app: FastifyInstance) {
  app.post('/upload', { onRequest: [requirePermission('image:upload')] }, async (req) => {
    const data = await req.file();
    if (!data) throw Errors.badRequest('No file uploaded');
    if (!ALLOWED.has(data.mimetype)) throw Errors.badRequest('Unsupported image type');
    const buffer = await data.toBuffer();
    if (buffer.byteLength > MAX_SIZE) throw Errors.badRequest('File too large (max 5MB)');
    const filename = `${crypto.randomUUID()}${extOf(data.filename)}`;

    // GIF 不做转码（会丢动画）；其余统一转 WebP + 限宽，通常能省 50%+ 体积
    if (data.mimetype === 'image/gif') {
      const url = await storage.put(filename, buffer, data.mimetype);
      return { url };
    }
    try {
      const webp = await sharp(buffer)
        .resize({ width: MAX_WIDTH, withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer();
      const webpName = `${crypto.randomUUID()}.webp`;
      const url = await storage.put(webpName, webp, 'image/webp');
      return { url };
    } catch {
      // sharp 解码失败（如特殊编码）时退回原图原格式，保证上传不中断
      const url = await storage.put(filename, buffer, data.mimetype);
      return { url };
    }
  });

  app.get('/images', { onRequest: [requirePermission('image:read')] }, async () => storage.list());

  app.delete('/images/:name', { onRequest: [requirePermission('image:delete')] }, async (req) => {
    const { name } = nameParam.parse(req.params);
    await storage.remove(name);
    void audit(req.auth?.userId, `DELETE /api/v1/images/${name}`, `/api/v1/images/${name}`, {
      statusCode: 200,
      ...agentViaDetail(req),
    });
    return { ok: true };
  });
}
