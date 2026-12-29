/**
 * 悬浮球拖拽贴边回归测试：全局拖拽松手后滑向最近一侧，拖拽不会误触发打开面板，
 * 且位置写入 localStorage 供下次进入还原。
 */
import { FAB_MARGIN, FAB_POSITION_KEY, FAB_SIZE } from '@/lib/agent-fab-position';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatWidget } from './AgentChatWidget';

vi.mock('@/lib/auth-client', () => ({
  useSession: () => ({ data: { user: { id: 'user-a' } } }),
}));

function renderWidget() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatWidget />
    </QueryClientProvider>,
  );
}

function pointerEvent(type: string, x: number, y: number, extra: MouseEventInit = {}) {
  // jsdom 没有 PointerEvent 构造器，用 MouseEvent 携带真实 clientX/clientY
  return new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...extra });
}

function dragFab(fromX: number, fromY: number, toX: number, toY: number) {
  const fab = screen.getByRole('button', { name: '管理员助手' });
  fireEvent(fab, pointerEvent('pointerdown', fromX, fromY, { button: 0 }));
  fireEvent(window, pointerEvent('pointermove', toX, toY));
  fireEvent(window, pointerEvent('pointerup', toX, toY));
  return fab;
}

describe('AgentChatWidget 悬浮球拖拽贴边', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  });

  it('拖到左侧松手后吸附到左边缘，持久化位置，且不误打开面板', () => {
    const { container } = renderWidget();
    const root = container.querySelector<HTMLElement>('.agent-chat-root');
    expect(root?.style.getPropertyValue('--fab-x')).toBe(`${1024 - FAB_SIZE - FAB_MARGIN}px`);

    dragFab(980, 720, 100, 240);
    expect(root?.style.getPropertyValue('--fab-x')).toBe(`${FAB_MARGIN}px`);
    expect(root?.style.getPropertyValue('--fab-y')).toBe('212px');
    expect(document.querySelector('.agent-chat-panel')).toBeNull();
    expect(JSON.parse(localStorage.getItem(FAB_POSITION_KEY) ?? '{}')).toMatchObject({
      side: 'left',
    });
  });

  it('吸附到左侧后，面板锚定在同侧；再拖回右侧则面板回到右侧', () => {
    const { container } = renderWidget();
    const root = container.querySelector<HTMLElement>('.agent-chat-root');
    dragFab(980, 720, 100, 240);
    fireEvent.click(screen.getByRole('button', { name: '管理员助手' }));
    expect(root?.style.getPropertyValue('--panel-x')).toBe(`${FAB_MARGIN}px`);

    dragFab(40, 240, 900, 240);
    expect(root?.style.getPropertyValue('--fab-x')).toBe(`${1024 - FAB_SIZE - FAB_MARGIN}px`);
    expect(root?.style.getPropertyValue('--panel-x')).toBe(`${1024 - 880 - FAB_MARGIN}px`);
  });

  it('点击（无移动）仍可正常打开与收起面板', () => {
    renderWidget();
    const fab = screen.getByRole('button', { name: '管理员助手' });
    fireEvent(fab, pointerEvent('pointerdown', 980, 720, { button: 0 }));
    fireEvent(window, pointerEvent('pointerup', 980, 720));
    fireEvent.click(fab);
    expect(document.querySelector('.agent-chat-panel')).not.toBeNull();
    fireEvent.click(fab);
    expect(document.querySelector('.agent-chat-panel')).toBeNull();
  });
});
