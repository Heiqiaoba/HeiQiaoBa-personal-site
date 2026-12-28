/**
 * 收藏（稍后读）增强版：浏览器本地存储，无需登录。
 * 数据结构：{ groups: { name: string; slugs: string[] }[] }，默认分组「未分组」。
 * 兼容旧格式（纯 slug 数组）：读取时自动迁移为单默认分组。
 * 用 useSyncExternalStore 让所有组件同步；另提供导出 JSON 功能。
 */
const KEY = 'favorite_notes_v2';
const LEGACY_KEY = 'favorite_notes';
const DEFAULT_GROUP = '默认';

export type FavGroup = { name: string; slugs: string[] };
export type FavData = { groups: FavGroup[] };

function migrateLegacy(): FavData {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    const slugs: string[] = raw ? JSON.parse(raw) : [];
    return slugs.length
      ? { groups: [{ name: DEFAULT_GROUP, slugs }] }
      : { groups: [{ name: DEFAULT_GROUP, slugs: [] }] };
  } catch {
    return { groups: [{ name: DEFAULT_GROUP, slugs: [] }] };
  }
}

function read(): FavData {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as FavData;
      if (Array.isArray(parsed.groups) && parsed.groups.length) return parsed;
    }
  } catch {
    /* 忽略损坏数据 */
  }
  const migrated = migrateLegacy();
  write(migrated);
  return migrated;
}

function write(data: FavData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* 隐私模式忽略 */
  }
}

const listeners = new Set<() => void>();
let snapshot: FavData | null = null;

function emit() {
  snapshot = null;
  for (const fn of listeners) fn();
}

/** 不可变更新：替换分组数据后广播 */
function update(fn: (data: FavData) => FavData) {
  const next = fn(read());
  write(next);
  emit();
}

function ensureGroup(data: FavData, group: string): FavGroup {
  return data.groups.find((g) => g.name === group) ?? { name: group, slugs: [] };
}

export const favorites = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  getSnapshot(): FavData {
    if (snapshot === null) snapshot = read();
    return snapshot;
  },
  /** 全部分组里的 slug 总集（用于详情页按钮状态） */
  allSlugs(data: FavData): string[] {
    return Array.from(new Set(data.groups.flatMap((g) => g.slugs)));
  },
  /** 添加到指定分组（默认「默认」）；已在任意分组则不重复添加 */
  add(slug: string, group: string = DEFAULT_GROUP) {
    update((data) => {
      if (favorites.allSlugs(data).includes(slug)) return data;
      const groups = data.groups.map((g) =>
        g.name === group ? { ...g, slugs: [...g.slugs, slug] } : g,
      );
      // 分组不存在则追加
      return groups.some((g) => g.name === group)
        ? { groups }
        : { groups: [...groups, { name: group, slugs: [slug] }] };
    });
  },
  /** 从所有分组移除某 slug */
  remove(slug: string) {
    update((data) => ({
      groups: data.groups.map((g) => ({ ...g, slugs: g.slugs.filter((s) => s !== slug) })),
    }));
  },
  /** 兼容旧调用：toggle（详情页按钮）。有则移除，无则加入默认分组 */
  toggle(slug: string) {
    if (favorites.has(slug)) favorites.remove(slug);
    else favorites.add(slug);
  },
  has(slug: string) {
    return favorites.allSlugs(read()).includes(slug);
  },
  /** 新建分组（重名静默忽略） */
  createGroup(name: string) {
    update((data) =>
      data.groups.some((g) => g.name === name)
        ? data
        : { groups: [...data.groups, { name, slugs: [] }] },
    );
  },
  /** 删除分组（组内收藏回到默认分组，不丢数据） */
  deleteGroup(name: string) {
    if (name === DEFAULT_GROUP) return;
    update((data) => {
      const group = data.groups.find((g) => g.name === name);
      const others = data.groups.filter((g) => g.name !== name && g.name !== DEFAULT_GROUP);
      const defaultGroup = ensureGroup(
        { groups: data.groups.filter((g) => g.name !== name) },
        DEFAULT_GROUP,
      );
      const merged = {
        name: DEFAULT_GROUP,
        slugs: Array.from(new Set([...defaultGroup.slugs, ...(group?.slugs ?? [])])),
      };
      return { groups: [merged, ...others] };
    });
  },
  /** 把 slug 移动到另一分组 */
  moveTo(slug: string, from: string, to: string) {
    if (from === to) return;
    update((data) => {
      const groups = data.groups.map((g) =>
        g.name === from ? { ...g, slugs: g.slugs.filter((s) => s !== slug) } : g,
      );
      const moved = groups.map((g) => (g.name === to ? { ...g, slugs: [...g.slugs, slug] } : g));
      return {
        groups: moved.some((g) => g.name === to) ? moved : [...moved, { name: to, slugs: [slug] }],
      };
    });
  },
  /** 导出收藏为 JSON 字符串（备份/迁移用） */
  exportJson(): string {
    return JSON.stringify(read(), null, 2);
  },
  /** 从导入的 JSON 恢复（合并去重） */
  importJson(json: string): boolean {
    try {
      const parsed = JSON.parse(json) as FavData;
      if (!Array.isArray(parsed.groups)) return false;
      update((data) => {
        const merged = new Map(data.groups.map((g) => [g.name, new Set(g.slugs)]));
        for (const g of parsed.groups) {
          if (!g.name || !Array.isArray(g.slugs)) continue;
          const set = merged.get(g.name) ?? new Set<string>();
          for (const s of g.slugs) set.add(s);
          merged.set(g.name, set);
        }
        return {
          groups: Array.from(merged.entries()).map(([name, slugs]) => ({
            name,
            slugs: Array.from(slugs),
          })),
        };
      });
      return true;
    } catch {
      return false;
    }
  },
};

export const FAVORITES_DEFAULT_GROUP = DEFAULT_GROUP;
