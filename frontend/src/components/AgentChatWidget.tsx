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
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  DislikeOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  LikeOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MessageOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  SendOutlined,
  StopOutlined,
  ToolOutlined,
  UserOutlined,
  WarningOutlined,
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
import { MarkdownView } from './MarkdownView';
import '@/styles/agent-chat.css';

type ToolStep = {
  toolCallId: string;
  name: string;
  displayName: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error' | 'cancelled';
  result?: string;
  sideEffect?: 'read' | 'write' | 'destructive';
  startedAt?: number;
  durationMs?: number;
};

type PendingConfirm = {
  token: string;
  toolCallId: string;
  name: string;
  displayName: string;
  reason?: string;
  args: Record<string, unknown>;
  /** 触发本次确认的用户消息 ID，与服务端 clientMessageId 绑定 */
  clientMessageId?: string;
  expiresAt: number;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  toolSteps: ToolStep[];
  pendingConfirm?: PendingConfirm;
  feedback?: 'up' | 'down';
  error?: string;
  streaming?: boolean;
};

/**
 * 持久层只存 role/text；恢复时补齐 UI 所需的空 toolSteps 并清除不可复用的待确认令牌。
 * 必须在 useState 初始化阶段就调用：同步拿到登录态时不会出现异步归一化空窗。
 */
function normalizeConversations(raw: Conversation[]): Conversation[] {
  return raw.map((c) => ({
    ...c,
    messages: (Array.isArray(c.messages) ? c.messages : []).map((m) => ({
      ...m,
      toolSteps: Array.isArray(m.toolSteps) ? m.toolSteps : [],
      pendingConfirm: undefined,
    })),
  }));
}

type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
};

const MAX_STORED_CONVERSATIONS = 20;
const MAX_BACKEND_HISTORY = 20;
const MAX_STORED_MESSAGE_CHARS = 8000;
const QUICK_PROMPTS = ['查询已发布文章', '查询草稿', '查询标签', '查询站点配置'];
const DAY_MS = 24 * 60 * 60 * 1000;
const CONFIRM_TTL_MS = 5 * 60 * 1000;

const uid = () => crypto.randomUUID();
const getViewport = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight });

function formatArgs(args: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(args).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]);
}

function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(seconds / 60);
  return `${String(mins).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function groupSessions(list: Conversation[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups = [
    { label: '今天', items: [] as Conversation[] },
    { label: '昨天', items: [] as Conversation[] },
    { label: '近 7 天', items: [] as Conversation[] },
    { label: '更早', items: [] as Conversation[] },
  ];
  for (const c of [...list].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const bucket =
      c.updatedAt >= startOfToday
        ? groups[0]
        : c.updatedAt >= startOfToday - DAY_MS
          ? groups[1]
          : c.updatedAt >= startOfToday - 7 * DAY_MS
            ? groups[2]
            : groups[3];
    if (bucket) bucket.items.push(c);
  }
  return groups.filter((g) => g.items.length > 0);
}

function makeConversation(title = '新对话'): Conversation {
  return { id: uid(), title, updatedAt: Date.now(), messages: [] };
}

function historyFrom(messages: ChatMessage[]) {
  return messages
    .filter((m) => !m.streaming && m.text.trim())
    .slice(-MAX_BACKEND_HISTORY)
    .map((m) => ({ role: m.role, content: m.text.slice(0, 4000) }));
}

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
          <aside className="agent-chat-sidebar">
            <Button
              type="primary"
              icon={<PlusOutlined />}
              className="agent-chat-new"
              disabled={busy}
              onClick={startNewChat}
            >
              新对话
            </Button>
            <Input
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索会话…"
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
              className="agent-chat-search"
              allowClear
            />
            <div className="agent-chat-session-list">
              {groupedSessions.map(({ label, items }) => (
                <div key={label} className="agent-chat-session-group">
                  <div className="agent-chat-session-group-label">{label}</div>
                  {items.map((c) => (
                    <div
                      key={c.id}
                      className={`agent-chat-session ${c.id === activeId ? 'active' : ''}`}
                    >
                      <button
                        type="button"
                        className="agent-chat-session-title"
                        disabled={busy}
                        title={c.title}
                        onClick={() => {
                          setActiveId(c.id);
                          setSidebarOpen(false);
                        }}
                      >
                        <MessageOutlined />
                        <span>{c.title}</span>
                      </button>
                      <button
                        type="button"
                        className="agent-chat-session-del"
                        title="删除对话"
                        disabled={busy}
                        onClick={() => deleteConversation(c.id)}
                      >
                        <DeleteOutlined />
                      </button>
                    </div>
                  ))}
                </div>
              ))}
              {groupedSessions.length === 0 && (
                <div className="agent-chat-session-empty">
                  {sessionSearch ? '没有匹配的会话' : '暂无会话，点「新对话」开始'}
                </div>
              )}
            </div>
            <div className="agent-chat-sidebar-foot">会话保存在本机浏览器</div>
          </aside>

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
                messages.map((msg) => {
                  const pending = msg.pendingConfirm;
                  return (
                    <div
                      key={msg.id}
                      className={`agent-chat-msg-row agent-chat-msg-row-${msg.role}`}
                    >
                      <div
                        className={`agent-chat-avatar agent-chat-avatar-${msg.role}`}
                        aria-hidden="true"
                      >
                        {msg.role === 'user' ? <UserOutlined /> : <RobotOutlined />}
                      </div>
                      <div className={`agent-chat-msg agent-chat-msg-${msg.role}`}>
                        <div className="agent-chat-msg-meta">
                          <span>{msg.role === 'user' ? '我' : '管理员助手'}</span>
                          <span className="agent-chat-msg-time">
                            {formatTime(msg.createdAt ?? active?.updatedAt ?? Date.now())}
                          </span>
                        </div>

                        {msg.toolSteps.map((step) => (
                          <details
                            key={step.toolCallId}
                            className="agent-chat-tool"
                            open={toolExpanded[step.toolCallId] ?? step.status === 'running'}
                            onToggle={(e) => {
                              // React 会在事件派发后把合成事件的 currentTarget 置空，
                              // 批量更新时延后执行的 updater 读到的是 null，必须先取值
                              const isOpen = e.currentTarget.open;
                              setToolExpanded((prev) => ({
                                ...prev,
                                [step.toolCallId]: isOpen,
                              }));
                            }}
                          >
                            <summary>
                              <span className={`agent-chat-dot agent-chat-dot-${step.status}`} />
                              <span className="agent-chat-tool-name">{step.displayName}</span>
                              {formatDuration(step.durationMs) && (
                                <span className="agent-chat-tool-duration">
                                  <ClockCircleOutlined /> {formatDuration(step.durationMs)}
                                </span>
                              )}
                              <span className="agent-chat-tool-status">
                                {step.status === 'running'
                                  ? '执行中'
                                  : step.status === 'success'
                                    ? '成功'
                                    : step.status === 'error'
                                      ? '失败'
                                      : '已跳过'}
                              </span>
                            </summary>
                            {step.result && <pre className="agent-chat-pre">{step.result}</pre>}
                          </details>
                        ))}

                        {msg.text && (
                          <div className="agent-chat-text">
                            <MarkdownView content={msg.text} compact />
                            {msg.streaming && (
                              <span className="agent-chat-cursor" aria-hidden="true" />
                            )}
                          </div>
                        )}
                        {pending && (
                          <div
                            className={`agent-chat-confirm${pending.name.includes('delete') ? ' danger' : ''}`}
                          >
                            <div className="agent-chat-confirm-title">
                              <WarningOutlined /> 需要确认后执行
                              <span className="agent-chat-confirm-expiry">
                                {pending.expiresAt > now
                                  ? `剩余 ${formatCountdown(pending.expiresAt - now)}`
                                  : '确认已过期，请重新发起请求'}
                              </span>
                            </div>
                            <div className="agent-chat-confirm-name">{pending.displayName}</div>
                            {pending.reason && (
                              <div className="agent-chat-confirm-reason">{pending.reason}</div>
                            )}
                            <dl className="agent-chat-confirm-args">
                              {formatArgs(pending.args).map(([k, v]) => (
                                <div key={k}>
                                  <dt>{k}</dt>
                                  <dd>{v}</dd>
                                </div>
                              ))}
                            </dl>
                            <div className="agent-chat-confirm-buttons">
                              <Button
                                size="small"
                                type="primary"
                                danger={pending.name.includes('delete')}
                                disabled={busy || pending.expiresAt <= now}
                                onClick={() => handleConfirm(msg.id, pending, true)}
                              >
                                确认执行
                              </Button>
                              <Button
                                size="small"
                                disabled={busy}
                                onClick={() => handleConfirm(msg.id, pending, false)}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        )}
                        {msg.error && <div className="agent-chat-error">{msg.error}</div>}
                        {msg.streaming && !msg.text && msg.toolSteps.length === 0 && (
                          <div className="agent-chat-thinking">
                            思考中…
                            <span className="agent-chat-cursor" aria-hidden="true" />
                          </div>
                        )}
                        {msg.role === 'assistant' && !msg.streaming && (
                          <div className="agent-chat-msg-tools">
                            {msg.text && (
                              <Tooltip title="复制">
                                <button
                                  type="button"
                                  className="agent-chat-msg-tool"
                                  aria-label="复制回复"
                                  onClick={() => void copyText(msg.text)}
                                >
                                  <CopyOutlined />
                                </button>
                              </Tooltip>
                            )}
                            {msg.id === lastAssistantId && (
                              <Tooltip title="重新生成">
                                <button
                                  type="button"
                                  className="agent-chat-msg-tool"
                                  aria-label="重新生成"
                                  disabled={busy}
                                  onClick={() => regenerate(msg.id)}
                                >
                                  <ReloadOutlined />
                                </button>
                              </Tooltip>
                            )}
                            <Tooltip title="有帮助">
                              <button
                                type="button"
                                className={`agent-chat-msg-tool${msg.feedback === 'up' ? ' active' : ''}`}
                                aria-label="有帮助"
                                onClick={() => setFeedback(msg.id, 'up')}
                              >
                                {msg.feedback === 'up' ? <CheckCircleOutlined /> : <LikeOutlined />}
                              </button>
                            </Tooltip>
                            <Tooltip title="没帮助">
                              <button
                                type="button"
                                className={`agent-chat-msg-tool${msg.feedback === 'down' ? ' active' : ''}`}
                                aria-label="没帮助"
                                onClick={() => setFeedback(msg.id, 'down')}
                              >
                                {msg.feedback === 'down' ? (
                                  <CloseCircleOutlined />
                                ) : (
                                  <DislikeOutlined />
                                )}
                              </button>
                            </Tooltip>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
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
        <Tooltip
          title={
            dragging ? undefined : open ? '收起管理员助手（可拖拽）' : '打开管理员助手（可拖拽）'
          }
          placement={fab.side === 'left' ? 'right' : 'left'}
          open={dragging ? false : undefined}
        >
          <button
            type="button"
            className={`agent-chat-fab${dragging ? ' dragging' : ''}${open ? ' open' : ''}`}
            aria-label="管理员助手"
            title="拖拽可贴边，点击打开助手"
            onPointerDown={onFabPointerDown}
            onClick={onFabClick}
          >
            <AgentCoreIcon />
            <span className="agent-chat-fab-glow" aria-hidden="true" />
          </button>
        </Tooltip>
      )}
    </div>
  );
}
