import { beforeEach, describe, expect, it } from 'vitest';
import {
  FAB_MARGIN,
  FAB_POSITION_KEY,
  FAB_SIZE,
  clampDragPosition,
  loadStoredFabPosition,
  panelAnchor,
  positionFromStored,
  resolveFabPosition,
  saveStoredFabPosition,
  toStoredFabPosition,
} from './agent-fab-position';

const VIEWPORT = { width: 1000, height: 800 };

describe('agent-fab-position', () => {
  beforeEach(() => localStorage.clear());

  it('拖拽时夹在视口内但不吸附', () => {
    expect(clampDragPosition(480, 300, VIEWPORT)).toEqual({ x: 480, y: 300 });
    expect(clampDragPosition(-100, -50, VIEWPORT)).toEqual({ x: FAB_MARGIN, y: FAB_MARGIN });
    expect(clampDragPosition(2000, 2000, VIEWPORT)).toEqual({
      x: VIEWPORT.width - FAB_SIZE - FAB_MARGIN,
      y: VIEWPORT.height - FAB_SIZE - FAB_MARGIN,
    });
  });

  it('松手后按球心滑向最近一侧', () => {
    expect(resolveFabPosition(200, 300, VIEWPORT)).toEqual({
      side: 'left',
      x: FAB_MARGIN,
      y: 300,
    });
    expect(resolveFabPosition(800, 300, VIEWPORT)).toEqual({
      side: 'right',
      x: VIEWPORT.width - FAB_SIZE - FAB_MARGIN,
      y: 300,
    });
    // 球心恰好过中线时归右侧
    expect(resolveFabPosition(500 - FAB_SIZE / 2, 100, VIEWPORT).side).toBe('right');
  });

  it('持久化的 side + yRatio 在视口变化后仍保持相对高度', () => {
    const stored = toStoredFabPosition({ side: 'left', x: FAB_MARGIN, y: 200 }, VIEWPORT);
    expect(stored.side).toBe('left');
    expect(stored.yRatio).toBeGreaterThan(0);
    expect(stored.yRatio).toBeLessThan(1);
    const restored = positionFromStored(stored, { width: 500, height: 600 });
    expect(restored.side).toBe('left');
    expect(restored.x).toBe(FAB_MARGIN);
    expect(restored.y).toBeGreaterThan(FAB_MARGIN);
    expect(restored.y).toBeLessThan(600 - FAB_SIZE - FAB_MARGIN);
  });

  it('面板锚定在同侧，上方放不下时移到下方', () => {
    const right = resolveFabPosition(900, 700, VIEWPORT);
    expect(panelAnchor(right, VIEWPORT, 880, 660)).toMatchObject({ x: 100 });
    const high = resolveFabPosition(900, 40, VIEWPORT);
    const anchor = panelAnchor(high, VIEWPORT, 400, 300);
    expect(anchor.y).toBeGreaterThan(high.y);
    const left = resolveFabPosition(100, 700, VIEWPORT);
    expect(panelAnchor(left, VIEWPORT, 400, 300).x).toBe(FAB_MARGIN);
  });

  it('读写 localStorage 时忽略损坏数据', () => {
    expect(loadStoredFabPosition()).toBeNull();
    localStorage.setItem(FAB_POSITION_KEY, '{bad json');
    expect(loadStoredFabPosition()).toBeNull();
    localStorage.setItem(FAB_POSITION_KEY, JSON.stringify({ side: 'top', yRatio: 0.5 }));
    expect(loadStoredFabPosition()).toBeNull();
    saveStoredFabPosition({ side: 'right', yRatio: 0.4 });
    expect(loadStoredFabPosition()).toEqual({ side: 'right', yRatio: 0.4 });
  });
});
