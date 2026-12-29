/**
 * 401 会话失效时，除 Query 缓存外还必须清理 Agent 本地对话，避免换账号串会话。
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiAuthSync } from './ApiAuthSync';

const mocks = vi.hoisted(() => ({
  handlers: [] as Array<() => void>,
  navigate: vi.fn(),
  clearAgentConversations: vi.fn(),
  cancelQueries: vi.fn(async () => {}),
  clear: vi.fn(),
}));

vi.mock('@/api/client', () => ({
  setUnauthorizedHandler: (handler?: () => void) => {
    if (handler) mocks.handlers.push(handler);
  },
}));
vi.mock('@/lib/auth-client', () => ({ getSession: vi.fn(async () => null) }));
vi.mock('@/lib/queryClient', () => ({
  queryClient: { cancelQueries: mocks.cancelQueries, clear: mocks.clear },
}));
vi.mock('@/lib/agent-storage', () => ({
  clearAgentConversations: mocks.clearAgentConversations,
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));

describe('ApiAuthSync 401 清理', () => {
  beforeEach(() => {
    mocks.handlers.length = 0;
    vi.clearAllMocks();
  });

  it('401 触发时清理 Agent 对话缓存并跳转登录页', () => {
    render(<ApiAuthSync />);
    expect(screen.queryByText('x')).toBeNull();
    expect(mocks.handlers).toHaveLength(1);
    mocks.handlers[0]?.();
    expect(mocks.clearAgentConversations).toHaveBeenCalledOnce();
    expect(mocks.clear).toHaveBeenCalledOnce();
    expect(mocks.navigate).toHaveBeenCalledWith('/login', { replace: true });
  });
});
