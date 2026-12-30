import {
  type AgentEvent,
  type AgentToolInfo,
  type AgentToolSideEffect,
  streamAgentChat,
} from '@/api/agent';
import {
  FAB_MARGIN,
  FAB_SIZE,
  type FabPosition,
  type Viewport,
  clampDragPosition,
  loadStoredFabPosition,
  panelAnchor,
  positionFromStored,
  resolveFabPosition,
  saveStoredFabPosition,
  toStoredFabPosition,
} from '@/lib/agent-fab-position';
import {
  agentConversationsKey,
  loadAgentConversations,
  saveAgentConversations,
} from '@/lib/agent-storage';
import { useSession } from '@/lib/auth-client';
import { track } from '@/lib/telemetry';
import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, Tag, Tooltip, message } from 'antd';
/**
 * 管理员专属 Agent 浮窗：全站任意页面可见，仅 isAdmin 为真时挂载。
 *
 * 仿 DeepSeek 对话模式：左侧会话列表（分组/搜索/折叠）+ 多轮上下文 + token 级流式输出；
 * 会话保存在 localStorage，每次请求携带历史摘要，后端重启后也能续聊。
 * 写工具执行前展示确认卡片，用户点「确认执行」后才发出 confirm 请求。
 */
import {
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AgentCoreIcon } from './AgentCoreIcon';
import { AgentFab } from './agent-chat/AgentFab';
import { AgentMessage } from './agent-chat/AgentMessage';
import { AgentSessionSidebar } from './agent-chat/AgentSessionSidebar';
import {
  CONFIRM_TTL_MS,
  type ChatMessage,
  type Conversation,
  DAY_MS,
  MAX_BACKEND_HISTORY,
  MAX_STORED_CONVERSATIONS,
  MAX_STORED_MESSAGE_CHARS,
  type PendingConfirm,
  QUICK_PROMPTS,
  type ToolStep,
  getViewport,
  groupSessions,
  historyFrom,
  makeConversation,
  normalizeConversations,
  uid,
} from './agent-chat/model';
import '@/styles/agent-chat.css';

export function AgentChatWidget() {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  const storageKey = userId ? agentConversationsKey(userId) : undefined;
  const [open, setOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    storageKey ? normalizeConversations(loadAgentConversations<Conversation>(storageKey)) : [],
  );
  // 与 conversations 同批次更新，确保持久化 effect 不会把旧用户的会话写进新键
  const [loadedKey, setLoadedKey] = useState<string | undefined>(storageKey);
  const [activeId, setActiveId] = useState<string | undefined>(() => conversations[0]?.id);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [tools, setTools] = useState<AgentToolInfo[]>([]);
  const [isMock, setIsMock] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [sessionSearch, setSessionSearch] = useState('');
  const [toolExpanded, setToolExpanded] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());
  const [fab, setFab] = useState<FabPosition>(() =>
    positionFromStored(loadStoredFabPosition(), getViewport()),
  );
  const [dragging, setDragging] = useState(false);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);
  const toolSideEffectsRef = useRef<Map<string, AgentToolSideEffect>>(new Map());
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressFabClickRef = useRef(false);
  const fabRef = useRef(fab);
  fabRef.current = fab;
  const viewportRef = useRef<Viewport>(getViewport());

  const active = conversations.find((c) => c.id === activeId);
  const messages = active?.messages ?? [];
  const hasPendingConfirm = messages.some((m) => m.pendingConfirm);
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const lastStreamedTextLen = messages.at(-1)?.text.length ?? 0;
  const lastToolCount = messages.at(-1)?.toolSteps.length ?? 0;
  const scrollSignal = messages.length + lastStreamedTextLen + lastToolCount;
  const groupedSessions = useMemo(
    () =>
      groupSessions(
        conversations.filter((c) =>
          c.title.toLowerCase().includes(sessionSearch.trim().toLowerCase()),
        ),
      ),
    [conversations, sessionSearch],
  );

  useEffect(() => {
    if (open && scrollSignal > 0 && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, scrollSignal]);

  useEffect(() => {
    if (loadedKey === storageKey) return;
    setLoadedKey(storageKey);
    const next = storageKey ? loadAgentConversations<Conversation>(storageKey) : [];
    setConversations(normalizeConversations(next));
    setActiveId(next[0]?.id);
  }, [storageKey, loadedKey]);

  useEffect(() => {
    if (!storageKey || loadedKey !== storageKey) return;
    // 设计规格：最多 20 条会话、每条仅存 role/content，不持久化工具原始结果
    const trimmed = [...conversations]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STORED_CONVERSATIONS)
      .map((c) => ({
        ...c,
        messages: c.messages
          .filter((m) => !m.streaming && m.text.trim())
          .slice(-MAX_BACKEND_HISTORY)
          .map((m) => ({
            id: m.id,
            role: m.role,
            text: m.text.slice(0, MAX_STORED_MESSAGE_CHARS),
            createdAt: m.createdAt,
          })),
      }));
    saveAgentConversations(storageKey, trimmed);
  }, [conversations, storageKey, loadedKey]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    if (!hasPendingConfirm) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasPendingConfirm]);

  // 悬浮球全局拖拽：指针离开按钮后仍跟随，松手按最近一侧吸附并持久化
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (
        !drag ||
        !Number.isFinite(e.clientX) ||
        !Number.isFinite(e.clientY) ||
        !Number.isFinite(drag.startX) ||
        !Number.isFinite(drag.startY)
      ) {
        return;
      }
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      setDragging(true);
      const viewport = getViewport();
      viewportRef.current = viewport;
      setFab((prev) => ({
        ...prev,
        ...clampDragPosition(drag.originX + dx, drag.originY + dy, viewport),
      }));
    };
    const onUp = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (!drag.moved) return;
      suppressFabClickRef.current = true;
      setDragging(false);
      const viewport = getViewport();
      setFab((prev) => {
        const snapped = resolveFabPosition(prev.x, prev.y, viewport);
        saveStoredFabPosition(toStoredFabPosition(snapped, viewport));
        return snapped;
      });
    };
    const onResize = () => {
      const viewport = getViewport();
      const next = positionFromStored(
        toStoredFabPosition(fabRef.current, viewportRef.current),
        viewport,
      );
      viewportRef.current = viewport;
      setFab(next);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const onFabPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: fab.x,
      originY: fab.y,
      moved: false,
    };
    suppressFabClickRef.current = false;
  };

  const onFabClick = () => {
    if (suppressFabClickRef.current) {
      suppressFabClickRef.current = false;
      return;
    }
    setOpen((v) => !v);
  };

  const panelPlacement = useMemo(() => {
    const viewport = getViewport();
    const width = Math.min(880, viewport.width - 32);
    const height = Math.min(660, viewport.height - 120);
    return panelAnchor(fab, viewport, width, height, FAB_SIZE, 12, FAB_MARGIN);
  }, [fab]);

  const rootStyle = {
    '--fab-x': `${fab.x}px`,
    '--fab-y': `${fab.y}px`,
    '--panel-x': `${panelPlacement.x}px`,
    '--panel-y': `${panelPlacement.y}px`,
  } as CSSProperties;

  const patchConversation = (convId: string, updater: (c: Conversation) => Conversation) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...updater(c), updatedAt: Date.now() } : c)),
    );
  };

  const patchMessage = (
    convId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage,
  ) => {
    patchConversation(convId, (c) => ({
      ...c,
      messages: c.messages.map((m) => (m.id === messageId ? updater(m) : m)),
    }));
  };

  const applyEvent = (event: AgentEvent, convId: string, messageId: string) => {
    switch (event.event) {
      case 'meta':
        setIsMock(event.data.mock);
        setTools(event.data.tools);
        toolSideEffectsRef.current = new Map(event.data.tools.map((t) => [t.name, t.sideEffect]));
        break;
      case 'text':
        patchMessage(convId, messageId, (m) => ({
          ...m,
          text: m.text + event.data.delta,
        }));
        break;
      case 'tool_start':
        toolSideEffectsRef.current.set(event.data.name, event.data.sideEffect);
        patchMessage(convId, messageId, (m) => ({
          ...m,
          toolSteps: [
            ...m.toolSteps,
            {
              toolCallId: event.data.toolCallId,
              name: event.data.name,
              displayName: event.data.displayName,
              args: event.data.args,
              status: 'running',
              sideEffect: event.data.sideEffect,
              startedAt: event.data.startedAt,
            },
          ],
        }));
        break;
      case 'tool_result':
        // 写/破坏性工具成功后失效 React Query 缓存，避免页面停留在写前旧数据
        if (event.data.ok) {
          const sideEffect = toolSideEffectsRef.current.get(event.data.name);
          if (sideEffect === 'write' || sideEffect === 'destructive') {
            queryClient.invalidateQueries();
          }
        }
        patchMessage(convId, messageId, (m) => ({
          ...m,
          toolSteps: m.toolSteps.map((s) =>
            s.toolCallId === event.data.toolCallId
              ? {
                  ...s,
                  status: event.data.ok ? 'success' : 'error',
                  result: event.data.result,
                  durationMs: event.data.durationMs,
                }
              : s,
          ),
        }));
        break;
      case 'confirm_required':
        patchMessage(convId, messageId, (m) => ({
          ...m,
          pendingConfirm: {
            token: event.data.confirmToken,
            toolCallId: event.data.toolCallId,
            name: event.data.name,
            displayName: event.data.displayName,
            reason: event.data.reason,
            args: event.data.args,
            clientMessageId: event.data.clientMessageId,
            expiresAt: Date.now() + (event.data.expiresInMs ?? CONFIRM_TTL_MS),
          },
        }));
        break;
      case 'done':
        patchMessage(convId, messageId, (m) => ({
          ...m,
          streaming: false,
          toolSteps: m.toolSteps.map((s) =>
            s.status === 'running' ? { ...s, status: 'cancelled' } : s,
          ),
        }));
        setBusy(false);
        break;
      case 'error':
        patchMessage(convId, messageId, (m) => ({
          ...m,
          error: event.data.message,
          streaming: false,
        }));
        setBusy(false);
        break;
    }
  };

  const runTurn = async (
    body: Parameters<typeof streamAgentChat>[0],
    convId: string,
    messageId: string,
  ) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    let currentConvId = convId;
    try {
      await streamAgentChat(
        body,
        (event) => {
          // 首次对话不传 sessionId，服务端生成后用 meta 下发；同步本地会话 ID 供后续确认与追问
          if (
            event.event === 'meta' &&
            event.data.sessionId &&
            event.data.sessionId !== currentConvId
          ) {
            const oldId = currentConvId;
            const newId = String(event.data.sessionId);
            currentConvId = newId;
            setConversations((prev) => prev.map((c) => (c.id === oldId ? { ...c, id: newId } : c)));
            setActiveId((cur) => (cur === oldId ? newId : cur));
          }
          applyEvent(event, currentConvId, messageId);
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) {
        patchMessage(currentConvId, messageId, (m) => ({ ...m, streaming: false }));
        setBusy(false);
        return;
      }
      patchMessage(currentConvId, messageId, (m) => ({
        ...m,
        error: err instanceof Error ? err.message : '请求失败',
        streaming: false,
      }));
      setBusy(false);
    } finally {
      if (abortRef.current === controller) abortRef.current = undefined;
    }
  };

  const startNewChat = () => {
    if (busy) abortRef.current?.abort();
    setBusy(false);
    const created = makeConversation();
    setConversations((prev) => [created, ...prev].slice(0, MAX_STORED_CONVERSATIONS));
    setActiveId(created.id);
    setInput('');
    setSidebarOpen(false);
    track('agent_action', { action: 'new_chat' });
  };

  const deleteConversation = (convId: string) => {
    if (busy && convId === activeId) {
      abortRef.current?.abort();
      setBusy(false);
    }
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== convId);
      if (convId === activeId) setActiveId(next[0]?.id);
      return next;
    });
  };

  const sendMessage = (text: string) => {
    const content = text.trim();
    if (!content || busy) return;

    const existing = conversations.find((c) => c.id === activeId);
    const convId = existing?.id ?? uid();
    const priorHistory = historyFrom(existing?.messages ?? []);
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: uid(),
      role: 'user',
      text: content,
      createdAt: now,
      toolSteps: [],
    };
    const assistantMsg: ChatMessage = {
      id: uid(),
      role: 'assistant',
      text: '',
      createdAt: now,
      toolSteps: [],
      streaming: true,
    };

    setConversations((prev) => {
      const found = prev.find((c) => c.id === convId);
      if (found) {
        return prev.map((c) =>
          c.id === convId
            ? {
                ...c,
                title: c.messages.length === 0 ? content.slice(0, 20) : c.title,
                updatedAt: now,
                messages: [...c.messages, userMsg, assistantMsg],
              }
            : c,
        );
      }
      const created = makeConversation(content.slice(0, 20));
      created.id = convId;
      created.messages = [userMsg, assistantMsg];
      return [created, ...prev].slice(0, MAX_STORED_CONVERSATIONS);
    });
    setActiveId(convId);
    setInput('');
    track('agent_action', { action: 'send', mock: isMock ? 'true' : 'false' });
    void runTurn(
      {
        kind: 'message',
        message: content,
        // 新会话不传 sessionId：服务端生成后经 meta 事件下发并同步本地 ID
        sessionId: existing?.messages.length ? convId : undefined,
        clientMessageId: userMsg.id,
        history: priorHistory,
      },
      convId,
      assistantMsg.id,
    );
  };

  const regenerate = (messageId: string) => {
    if (busy || !activeId) return;
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    const userIdx = messages
      .slice(0, idx)
      .map((m) => m.role)
      .lastIndexOf('user');
    if (userIdx < 0) return;

    const priorHistory = historyFrom(messages.slice(0, userIdx + 1));
    const placeholder: ChatMessage = {
      id: uid(),
      role: 'assistant',
      text: '',
      createdAt: Date.now(),
      toolSteps: [],
      streaming: true,
    };
    patchConversation(activeId, (c) => ({
      ...c,
      messages: [...messages.slice(0, userIdx + 1), placeholder],
    }));
    track('agent_action', { action: 'regenerate' });
    void runTurn(
      { kind: 'regenerate', sessionId: activeId, history: priorHistory },
      activeId,
      placeholder.id,
    );
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success('已复制');
      track('agent_action', { action: 'copy' });
    } catch {
      message.error('复制失败，请手动选择文本');
    }
  };

  const setFeedback = (messageId: string, value: 'up' | 'down') => {
    if (!activeId) return;
    const current = messages.find((m) => m.id === messageId)?.feedback;
    const next = current === value ? undefined : value;
    patchMessage(activeId, messageId, (m) => ({ ...m, feedback: next }));
    if (next) {
      track('agent_feedback', {
        action: next,
        mock: isMock ? 'true' : 'false',
      });
    }
  };

  const handleConfirm = (messageId: string, pending: PendingConfirm, approved: boolean) => {
    const convId = activeId;
    if (busy || !convId) return;
    if (pending.expiresAt <= Date.now()) {
      patchMessage(convId, messageId, (m) => ({
        ...m,
        pendingConfirm: undefined,
      }));
      if (approved) message.warning('确认已过期，请重新发起请求');
      return;
    }
    patchMessage(convId, messageId, (m) => ({
      ...m,
      pendingConfirm: undefined,
    }));
    track('agent_action', {
      action: approved ? 'confirm' : 'cancel',
      tool: pending.name,
    });
    void runTurn(
      {
        kind: 'confirm',
        sessionId: convId,
        confirmToken: pending.token,
        approved,
        clientMessageId: pending.clientMessageId,
        // 服务端重启或多实例时凭客户端历史恢复会话，避免确认按钮失效
        history: historyFrom(messages),
      },
      convId,
      messageId,
    );
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  const toggleSidebar = () => {
    if (window.matchMedia('(max-width: 720px)').matches) {
      setSidebarOpen((v) => !v);
    } else {
      setSidebarCollapsed((v) => !v);
    }
  };

  return (
    <div className={`agent-chat-root${dragging ? ' dragging' : ''}`} style={rootStyle}>
      {open && (
        <section
          className={`agent-chat-panel${sidebarCollapsed ? ' sidebar-collapsed' : ''}${expanded ? ' expanded' : ''}${sidebarOpen ? ' drawer-open' : ''}`}
          aria-label="管理员助手"
        >
          <AgentSessionSidebar
            groupedSessions={groupedSessions}
            activeId={activeId}
            busy={busy}
            sessionSearch={sessionSearch}
            onSearchChange={setSessionSearch}
            onNewChat={startNewChat}
            onSelect={(id) => {
              setActiveId(id);
              setSidebarOpen(false);
            }}
            onDelete={deleteConversation}
          />

          <div className="agent-chat-main">
            <header className="agent-chat-header">
              <div className="agent-chat-title">
                <span className="agent-chat-header-logo">
                  <AgentCoreIcon compact />
                </span>
                <span>管理员助手</span>
                <Tag color={isMock ? 'orange' : 'blue'} className="agent-chat-model-tag">
                  {isMock ? 'Mock 模型' : '真实模型'}
                </Tag>
              </div>
              <div className="agent-chat-actions">
                <Tooltip title={sidebarCollapsed ? '展开会话列表' : '收起会话列表'}>
                  <Button
                    size="small"
                    type="text"
                    icon={sidebarCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                    onClick={toggleSidebar}
                  />
                </Tooltip>
                <Tooltip title={expanded ? '退出全屏' : '全屏对话'}>
                  <Button
                    size="small"
                    type="text"
                    icon={expanded ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                    onClick={() => setExpanded((v) => !v)}
                  />
                </Tooltip>
                <Tooltip title="收起">
                  <Button
                    size="small"
                    type="text"
                    icon={<CloseOutlined />}
                    onClick={() => setOpen(false)}
                  />
                </Tooltip>
              </div>
            </header>

            <div className="agent-chat-body" ref={listRef}>
              {messages.length === 0 ? (
                <div className="agent-chat-empty">
                  <div className="agent-chat-welcome-icon">
                    <AgentCoreIcon compact />
                  </div>
                  <p>你好，我是博客管理员助手</p>
                  <p className="agent-chat-hint">
                    支持多轮上下文与会话历史；当前可用 {tools.length || '若干'}{' '}
                    个工具，写入类操作需你手动确认
                  </p>
                  <div className="agent-chat-quick">
                    {QUICK_PROMPTS.map((prompt) => (
                      <button key={prompt} type="button" onClick={() => sendMessage(prompt)}>
                        <SearchOutlined />
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <AgentMessage
                    key={msg.id}
                    msg={msg}
                    activeUpdatedAt={active?.updatedAt ?? Date.now()}
                    toolExpanded={toolExpanded}
                    onToggleTool={(toolCallId, open) =>
                      setToolExpanded((prev) => ({ ...prev, [toolCallId]: open }))
                    }
                    busy={busy}
                    now={now}
                    isLastAssistant={msg.id === lastAssistantId}
                    onConfirm={(pending, approved) => handleConfirm(msg.id, pending, approved)}
                    onCopy={(text) => void copyText(text)}
                    onRegenerate={regenerate}
                    onFeedback={setFeedback}
                  />
                ))
              )}
            </div>

            <form className="agent-chat-input" onSubmit={onSubmit}>
              {showTools && (
                <div className="agent-chat-tools-pop">
                  <div className="agent-chat-tools-pop-title">
                    <ToolOutlined /> 可用工具（{tools.length}）
                  </div>
                  <div className="agent-chat-tools-pop-list">
                    {tools.map((t) => (
                      <div key={t.name} className="agent-chat-tool-item">
                        <span className="agent-chat-tool-item-name">{t.displayName}</span>
                        <span className="agent-chat-tool-item-meta">
                          {t.sideEffect === 'destructive' ? (
                            <Tag color="red">危险</Tag>
                          ) : t.sideEffect === 'write' ? (
                            <Tag color="orange">写入</Tag>
                          ) : (
                            <Tag color="green">只读</Tag>
                          )}
                          {t.requireConfirm && <Tag color="warning">需确认</Tag>}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="agent-chat-input-bar">
                <button
                  type="button"
                  className={`agent-chat-tool-toggle${showTools ? ' active' : ''}`}
                  onClick={() => setShowTools((v) => !v)}
                >
                  <ToolOutlined /> 工具 {tools.length > 0 ? `(${tools.length})` : ''}
                </button>
                <span className="agent-chat-input-hint">
                  Enter 发送 · Shift+Enter 换行 · 写操作需确认
                </span>
              </div>
              <div className="agent-chat-input-row">
                <Input.TextArea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage(input);
                    }
                  }}
                  placeholder="试试「查询标签」或「删除文章 <ID>」…"
                  autoSize={{ minRows: 1, maxRows: 3 }}
                  disabled={busy}
                />
                {busy ? (
                  <Button
                    type="text"
                    icon={<StopOutlined />}
                    title="停止"
                    onClick={() => abortRef.current?.abort()}
                  />
                ) : (
                  <Button
                    type="primary"
                    shape="circle"
                    icon={<SendOutlined />}
                    htmlType="submit"
                    disabled={!input.trim()}
                    className="agent-chat-send"
                  />
                )}
              </div>
            </form>
          </div>
        </section>
      )}

      {!expanded && (
        <AgentFab
          fab={fab}
          dragging={dragging}
          open={open}
          onPointerDown={onFabPointerDown}
          onClick={onFabClick}
        />
      )}
    </div>
  );
}
