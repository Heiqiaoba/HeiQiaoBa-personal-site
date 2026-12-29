/**
 * Agent 悬浮球的几何与吸附规则（纯函数，便于测试）。
 *
 * 拖拽时只把坐标夹在视口内；松手后按球心所在半屏吸附到左/右边缘，
 * 并做平滑滑行动画。位置以 side + 纵向比例持久化，视口变化后仍保持相对高度。
 */
export type FabSide = 'left' | 'right';

export type FabPosition = {
  side: FabSide;
  x: number;
  y: number;
};

export type StoredFabPosition = {
  side: FabSide;
  yRatio: number;
};

export type Viewport = { width: number; height: number };

export const FAB_SIZE = 56;
export const FAB_MARGIN = 20;
export const FAB_POSITION_KEY = 'agent-fab-position:v1';

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function edgeX(side: FabSide, viewport: Viewport, size: number, margin: number): number {
  return side === 'left' ? margin : Math.max(margin, viewport.width - size - margin);
}

function maxY(viewport: Viewport, size: number, margin: number): number {
  return Math.max(margin, viewport.height - size - margin);
}

/** 拖拽过程中：不吸附，只保证悬浮球完整留在视口内 */
export function clampDragPosition(
  x: number,
  y: number,
  viewport: Viewport,
  size = FAB_SIZE,
  margin = FAB_MARGIN,
): { x: number; y: number } {
  return {
    x: clamp(x, margin, Math.max(margin, viewport.width - size - margin)),
    y: clamp(y, margin, maxY(viewport, size, margin)),
  };
}

/** 松手或窗口缩放时：按球心所在半屏吸附到最近一侧，纵向夹在视口内 */
export function resolveFabPosition(
  x: number,
  y: number,
  viewport: Viewport,
  size = FAB_SIZE,
  margin = FAB_MARGIN,
): FabPosition {
  const side: FabSide = x + size / 2 < viewport.width / 2 ? 'left' : 'right';
  const clamped = clampDragPosition(x, y, viewport, size, margin);
  return {
    side,
    x: edgeX(side, viewport, size, margin),
    y: clamped.y,
  };
}

/** 从持久化的 side + yRatio 还原当前视口下的坐标 */
export function positionFromStored(
  stored: StoredFabPosition | null,
  viewport: Viewport,
  size = FAB_SIZE,
  margin = FAB_MARGIN,
): FabPosition {
  const side: FabSide = stored?.side === 'left' ? 'left' : 'right';
  const ratio = clamp(
    typeof stored?.yRatio === 'number' && Number.isFinite(stored.yRatio) ? stored.yRatio : 1,
    0,
    1,
  );
  const bottom = maxY(viewport, size, margin);
  return {
    side,
    x: edgeX(side, viewport, size, margin),
    y: margin + ratio * (bottom - margin),
  };
}

export function toStoredFabPosition(
  position: FabPosition,
  viewport: Viewport,
  size = FAB_SIZE,
  margin = FAB_MARGIN,
): StoredFabPosition {
  const bottom = maxY(viewport, size, margin);
  const yRatio = bottom > margin ? clamp((position.y - margin) / (bottom - margin), 0, 1) : 0;
  return { side: position.side, yRatio };
}

/** 面板锚定在悬浮球同侧，优先位于球上方；上方放不下时改到下方 */
export function panelAnchor(
  position: FabPosition,
  viewport: Viewport,
  panelWidth: number,
  panelHeight: number,
  size = FAB_SIZE,
  gap = 12,
  edge = 16,
): { x: number; y: number } {
  const x = clamp(
    position.side === 'left' ? position.x : position.x + size - panelWidth,
    edge,
    Math.max(edge, viewport.width - panelWidth - edge),
  );
  const maxPanelY = Math.max(edge, viewport.height - panelHeight - edge);
  const above = position.y - gap - panelHeight;
  const below = position.y + size + gap;
  const y =
    above >= edge
      ? above
      : below + panelHeight <= viewport.height - edge
        ? below
        : clamp(above, edge, maxPanelY);
  return { x, y: clamp(y, edge, maxPanelY) };
}

export function loadStoredFabPosition(): StoredFabPosition | null {
  try {
    const raw = localStorage.getItem(FAB_POSITION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { side, yRatio } = parsed as Partial<StoredFabPosition>;
    if (
      (side !== 'left' && side !== 'right') ||
      typeof yRatio !== 'number' ||
      !Number.isFinite(yRatio)
    ) {
      return null;
    }
    return { side, yRatio: clamp(yRatio, 0, 1) };
  } catch {
    return null;
  }
}

export function saveStoredFabPosition(position: StoredFabPosition): void {
  try {
    localStorage.setItem(FAB_POSITION_KEY, JSON.stringify(position));
  } catch {
    // 隐私模式或存储配额不足时忽略，不影响拖拽
  }
}
