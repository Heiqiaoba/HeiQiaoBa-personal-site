/**
 * 业务数据模型定义（Drizzle + PostgreSQL）。
 *
 * 包含笔记相关的三张表（notes / tags / note_tags）与 Better Auth 认证表。
 * 新增表后执行 pnpm db:generate 生成迁移。
 */
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import * as auth from './auth-schema.js';

/** 笔记正文表 */
export const notes = pgTable(
  'notes',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    /** 封面图 URL（可选）：来自图片上传，空字符串表示未设置 */
    coverImage: text('cover_image').notNull().default(''),
    /** 系列名（可选）：同一系列的文章在详情页显示系列导航 */
    series: text('series').notNull().default(''),
    /** 是否置顶：置顶文章在列表/首页优先展示 */
    isPinned: integer('is_pinned').notNull().default(0),
    content: text('content').notNull(),
    status: text('status').notNull().default('draft'),
    viewCount: integer('view_count').notNull().default(0),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('notes_status_idx').on(table.status)],
);

/** 标签表：name 唯一 */
export const tags = pgTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
});

/** 笔记-标签关联（多对多） */
export const noteTags = pgTable(
  'note_tags',
  {
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('note_tags_unique').on(table.noteId, table.tagId)],
);

/**
 * 点赞表：一个用户对一篇笔记只能赞一次（uniqueIndex 保证）。
 * userId/userId 为匿名访客生成的稳定标识（存 localStorage），无需登录即可点赞。
 */
export const likes = pgTable(
  'likes',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('likes_note_user_unique').on(table.noteId, table.userId),
    index('likes_note_idx').on(table.noteId),
  ],
);

/**
 * 笔记版本历史：每次保存笔记时快照正文与元数据，误改/误删可恢复到历史版本。
 * 只保留最近 N 版（由服务层清理），避免无限增长。
 */
export const noteVersions = pgTable(
  'note_versions',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    coverImage: text('cover_image').notNull().default(''),
    content: text('content').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('note_versions_note_idx').on(table.noteId)],
);

/**
 * 操作审计日志：记录敏感管理操作（角色/权限/用户变更）。
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id'),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    target: text('target').notNull().default(''),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_created_idx').on(table.createdAt)],
);

/**
 * 阅读量去重：同一访客（visitorId）24 小时内对同一笔记只计一次阅读。
 */
export const noteViews = pgTable(
  'note_views',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    visitorId: text('visitor_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('note_views_note_visitor_unique').on(table.noteId, table.visitorId),
    index('note_views_created_idx').on(table.createdAt),
  ],
);

/**
 * RBAC：权限（按钮级）。code 形如 `note:create`、`user:read`。
 */
export const permissions = pgTable('permissions', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  group: text('group').notNull().default('general'),
  /** 1=内置权限（不可删除/改 code），由 ALL_PERMISSIONS 定义 */
  system: integer('system').notNull().default(0),
});

/** RBAC：角色。system=true 的内置角色不可删除。 */
export const roles = pgTable('roles', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  system: integer('system').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** RBAC：角色-权限关联（多对多） */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: text('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('role_permissions_unique').on(table.roleId, table.permissionId)],
);

/**
 * 埋点事件表：看板的数据源。
 * 只存脱敏后的字段（路径不含 query、标量 props），登录用户的 userId 由后端补全。
 */
export const telemetryEvents = pgTable(
  'telemetry_events',
  {
    id: text('id').primaryKey(),
    type: text('type').notNull(),
    path: text('path').notNull(),
    sessionId: text('session_id').notNull(),
    userId: text('user_id'),
    props: jsonb('props').$type<Record<string, string | number | boolean | null>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('telemetry_type_idx').on(table.type),
    index('telemetry_created_idx').on(table.createdAt),
  ],
);

export type NoteRow = typeof notes.$inferSelect;
export type NewNoteRow = typeof notes.$inferInsert;

// 认证相关表从 auth-schema 统一导出
export const users = auth.user;
export const sessions = auth.session;
export const accounts = auth.account;
export const verifications = auth.verification;

export type UserRow = typeof auth.user.$inferSelect;
export type NewUserRow = typeof auth.user.$inferInsert;
