import { z } from 'zod';
/**
 * Agent 工具注册表：把现有 REST API 声明为可供 LLM 选择的受限工具清单。
 *
 * 每条工具同时携带两层约束：
 * - 给模型的 JSON Schema（由 args 的 Zod schema 生成），限定参数形状；
 * - 执行期的权限码、路径参数白名单、结果截断上限与确认要求。
 *
 * 覆盖范围：管理员专属演示版，只读辅助 + 全部管理端 API；访客点赞/认证/上传/文件下载
 * 不纳入工具清单（理由见 docs/agent-chat-design.md §2.1）。
 */
import { createNoteSchema, noteListQuerySchema, updateNoteSchema } from '../contract.js';

export type ToolSideEffect = 'read' | 'write' | 'destructive';

export type ToolSpec = {
  /** 模型看到的工具名（蛇形） */
  name: string;
  /** 前端工具芯片显示名 */
  displayName: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** 完整内部路由（含 /api/v1 前缀），由 executor 通过 app.inject 调用 */
  path: string;
  /** RBAC 权限码；undefined 表示无需额外权限的只读辅助工具 */
  permission?: string;
  description: string;
  /** 参数契约：既用于校验模型输出，也用于生成 JSON Schema */
  args: z.ZodObject<z.ZodRawShape>;
  sideEffect: ToolSideEffect;
  /** 写操作/危险操作是否必须先经用户确认 */
  requireConfirm: boolean;
  /** 确认弹窗的额外风险提示 */
  confirmReason?: string;
  maxResponseChars: number;
  timeoutMs: number;
};

const emptyArgs = z.object({});
const idArgs = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/, '非法 ID') });
const slugArgs = z.object({ slug: z.string().regex(/^[a-z0-9-]{1,100}$/, '非法 slug') });
/** 路径段与文件名白名单：字母数字开头，仅允许字母数字 . _ -，长度 1..200 */
export const SAFE_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/;
const imageNameArgs = z.object({ name: z.string().regex(SAFE_SEGMENT, '非法文件名') });
const versionArgs = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  versionId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
});

const tool = (spec: ToolSpec): ToolSpec => spec;

/** 全部可用工具（顺序即发给模型的顺序） */
export const TOOL_REGISTRY: readonly ToolSpec[] = [
  // ---- A. 只读辅助 ----
  tool({
    name: 'list_notes',
    displayName: '查询已发布文章',
    method: 'GET',
    path: '/api/v1/notes',
    description: '查询博客已发布文章列表，支持页码、每页数量、标签与关键词筛选',
    args: noteListQuerySchema,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'get_note_by_slug',
    displayName: '读取文章内容',
    method: 'GET',
    path: '/api/v1/notes/:slug',
    description: '按 slug 读取一篇已发布文章的完整内容与相关推荐',
    args: slugArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 12000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'list_tags',
    displayName: '查询标签列表',
    method: 'GET',
    path: '/api/v1/tags',
    description: '获取博客全部标签及文章计数',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 4000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'get_public_config',
    displayName: '查询站点配置',
    method: 'GET',
    path: '/api/v1/public-config',
    description: '获取站点公开配置（如评论开关）',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 2000,
    timeoutMs: 8000,
  }),

  // ---- D. 管理员只读 ----
  tool({
    name: 'admin_list_notes',
    displayName: '查询管理端文章',
    method: 'GET',
    path: '/api/v1/admin/notes',
    permission: 'note:read',
    description: '查询管理端文章列表，包含草稿与已发布，支持状态/关键词筛选',
    args: noteListQuerySchema,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_get_note',
    displayName: '读取管理端文章详情',
    method: 'GET',
    path: '/api/v1/admin/notes/:id',
    permission: 'note:read',
    description: '按文章 ID 读取任意状态文章的完整字段',
    args: idArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 12000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_list_versions',
    displayName: '查询文章历史版本',
    method: 'GET',
    path: '/api/v1/admin/notes/:id/versions',
    permission: 'note:read',
    description: '查看指定文章的历史版本列表',
    args: idArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_list_images',
    displayName: '查询图片库',
    method: 'GET',
    path: '/api/v1/images',
    permission: 'image:read',
    description: '列出已上传的图片文件名与大小',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_audit_logs',
    displayName: '查询操作日志',
    method: 'GET',
    path: '/api/v1/admin/audit-logs',
    permission: 'audit:read',
    description: '查询管理员敏感操作审计日志',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 8000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_dashboard',
    displayName: '查询站点统计',
    method: 'GET',
    path: '/api/v1/telemetry/dashboard',
    permission: 'analytics:read',
    description: '获取访问埋点统计看板数据',
    args: z.object({
      days: z.coerce.number().int().min(1).max(90).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 8000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_users',
    displayName: '查询用户列表',
    method: 'GET',
    path: '/api/v1/admin/users',
    permission: 'user:read',
    description: '查看博客注册用户及其角色与封禁状态',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_roles',
    displayName: '查询角色列表',
    method: 'GET',
    path: '/api/v1/admin/roles',
    permission: 'role:read',
    description: '查看角色及每个角色绑定的权限',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),
  tool({
    name: 'admin_permissions',
    displayName: '查询权限列表',
    method: 'GET',
    path: '/api/v1/admin/permissions',
    permission: 'permission:read',
    description: '查看系统中全部权限码',
    args: emptyArgs,
    sideEffect: 'read',
    requireConfirm: false,
    maxResponseChars: 6000,
    timeoutMs: 8000,
  }),

  // ---- E. 管理员写入（全部需确认） ----
  tool({
    name: 'admin_create_note',
    displayName: '新建文章',
    method: 'POST',
    path: '/api/v1/admin/notes',
    permission: 'note:create',
    description: '创建一篇新文章（可指定草稿或发布状态）',
    args: createNoteSchema,
    sideEffect: 'write',
    requireConfirm: true,
    confirmReason: '将新建一篇文章',
    maxResponseChars: 3000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_update_note',
    displayName: '修改文章',
    method: 'PATCH',
    path: '/api/v1/admin/notes/:id',
    permission: 'note:update',
    description: '按文章 ID 修改标题、正文、状态、标签等字段',
    args: idArgs.extend(updateNoteSchema.shape),
    sideEffect: 'write',
    requireConfirm: true,
    confirmReason: '将修改文章内容',
    maxResponseChars: 3000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_delete_note',
    displayName: '删除文章',
    method: 'DELETE',
    path: '/api/v1/admin/notes/:id',
    permission: 'note:delete',
    description: '永久删除指定 ID 的文章',
    args: idArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '此操作会永久删除文章且不可撤销',
    maxResponseChars: 1000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_import_markdown',
    displayName: '导入 Markdown',
    method: 'POST',
    path: '/api/v1/admin/notes/import',
    permission: 'note:create',
    description: '从 Markdown 文本批量导入文章',
    args: z.object({ markdown: z.string().min(1).max(200000) }),
    sideEffect: 'write',
    requireConfirm: true,
    confirmReason: '将批量导入文章',
    maxResponseChars: 3000,
    timeoutMs: 15000,
  }),
  tool({
    name: 'admin_restore_version',
    displayName: '恢复文章版本',
    method: 'POST',
    path: '/api/v1/admin/notes/:id/versions/:versionId/restore',
    permission: 'note:update',
    description: '把文章恢复到某个历史版本',
    args: versionArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将用历史版本覆盖当前文章内容',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_delete_image',
    displayName: '删除图片',
    method: 'DELETE',
    path: '/api/v1/images/:name',
    permission: 'image:delete',
    description: '按文件名删除图片库中的图片',
    args: imageNameArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '此操作会永久删除图片且不可撤销',
    maxResponseChars: 1000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_set_user_role',
    displayName: '修改用户角色',
    method: 'PATCH',
    path: '/api/v1/admin/users/:id/role',
    permission: 'user:role',
    description: '修改指定用户的角色',
    args: idArgs.extend({ role: z.string().min(1).max(50) }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将变更用户角色与权限范围',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_ban_user',
    displayName: '封禁/解封用户',
    method: 'PATCH',
    path: '/api/v1/admin/users/:id/ban',
    permission: 'user:ban',
    description: '封禁或解封指定用户',
    args: idArgs.extend({ banned: z.boolean(), reason: z.string().max(200).optional() }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将变更用户登录状态',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_delete_user',
    displayName: '删除用户',
    method: 'DELETE',
    path: '/api/v1/admin/users/:id',
    permission: 'user:delete',
    description: '永久删除指定用户及其会话数据',
    args: idArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '此操作会永久删除用户且不可撤销',
    maxResponseChars: 1000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_create_role',
    displayName: '新建角色',
    method: 'POST',
    path: '/api/v1/admin/roles',
    permission: 'role:manage',
    description: '新建自定义角色并配置权限',
    args: z.object({
      code: z.string().regex(/^[a-z0-9_-]+$/),
      name: z.string().min(1).max(50),
      description: z.string().max(200).optional(),
      permissionIds: z.array(z.string()).optional(),
    }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将新建权限角色',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_update_role',
    displayName: '修改角色',
    method: 'PATCH',
    path: '/api/v1/admin/roles/:id',
    permission: 'role:manage',
    description: '修改角色名称、描述',
    args: idArgs.extend({
      name: z.string().min(1).max(50).optional(),
      description: z.string().max(200).optional(),
    }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将修改角色定义',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_delete_role',
    displayName: '删除角色',
    method: 'DELETE',
    path: '/api/v1/admin/roles/:id',
    permission: 'role:manage',
    description: '删除自定义角色（内置角色不可删）',
    args: idArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '此操作会删除角色',
    maxResponseChars: 1000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_set_role_permissions',
    displayName: '设置角色权限',
    method: 'PUT',
    path: '/api/v1/admin/roles/:id/permissions',
    permission: 'role:manage',
    description: '设置某个角色绑定的权限 ID 列表',
    args: idArgs.extend({ permissionIds: z.array(z.string()) }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将变更角色的全部权限',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_create_permission',
    displayName: '新建权限点',
    method: 'POST',
    path: '/api/v1/admin/permissions',
    permission: 'permission:manage',
    description: '新建自定义权限点',
    args: z.object({
      code: z.string().min(1).max(50),
      name: z.string().min(1).max(50),
      description: z.string().max(200).optional(),
      group: z.string().max(50).optional(),
    }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将新建权限点',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_update_permission',
    displayName: '修改权限点',
    method: 'PATCH',
    path: '/api/v1/admin/permissions/:id',
    permission: 'permission:manage',
    description: '修改权限点名称与描述',
    args: idArgs.extend({
      name: z.string().min(1).max(50).optional(),
      description: z.string().max(200).optional(),
    }),
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '将修改权限点定义',
    maxResponseChars: 2000,
    timeoutMs: 10000,
  }),
  tool({
    name: 'admin_delete_permission',
    displayName: '删除权限点',
    method: 'DELETE',
    path: '/api/v1/admin/permissions/:id',
    permission: 'permission:manage',
    description: '删除自定义权限点（内置权限不可删）',
    args: idArgs,
    sideEffect: 'destructive',
    requireConfirm: true,
    confirmReason: '此操作会删除权限点',
    maxResponseChars: 1000,
    timeoutMs: 10000,
  }),
];

const byName = new Map(TOOL_REGISTRY.map((spec) => [spec.name, spec]));

export function getTool(name: string): ToolSpec | undefined {
  return byName.get(name);
}

/** 按调用者权限过滤工具清单：管理员恒有全部；其余按 RBAC 动态判定 */
export async function toolsForUser(
  auth: { userId: string; role: 'admin' | 'guest' | 'user' } | undefined,
  hasPermission: (userId: string | undefined, code: string) => Promise<boolean>,
): Promise<ToolSpec[]> {
  if (!auth) return [];
  if (auth.role === 'admin') return [...TOOL_REGISTRY];
  const results = await Promise.all(
    TOOL_REGISTRY.map(async (spec) =>
      !spec.permission || (await hasPermission(auth.userId, spec.permission)) ? spec : null,
    ),
  );
  return results.filter((s): s is ToolSpec => s !== null);
}

/** 生成给模型的简化工具定义（JSON Schema + 权限过滤后的名字） */
export function toModelTools(specs: readonly ToolSpec[]) {
  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: z.toJSONSchema(spec.args),
  }));
}
