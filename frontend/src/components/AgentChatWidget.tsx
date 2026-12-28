import { type AgentEvent, type AgentToolInfo, streamAgentChat } from '@/api/agent';
import {
  CloseOutlined,
  DeleteOutlined,
  MessageOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Button, Input, Tag, Tooltip } from 'antd';
/**
 * 管理员专属 Agent 浮窗：全站任意页面可见，仅 isAdmin 为真时挂载。
 *
 * 仿 DeepSeek 对话模式：左侧会话列表 + 多轮上下文 + 流式输出；
 * 会话保存在 localStorage，每次请求携带历史摘要，后端重启后也能续聊。
 * 写工具执行前展示确认卡片，用户点「确认执行」后才发出 confirm 请求。
 */
import { type FormEvent, useEffect, useRef, useState } from 'react';
import '@/styles/agent-chat.css';

type ToolStep = {
  toolCallId: string;
  name: string;
  displayName: string;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error' | 'cancelled';
  result?: string;
};

type PendingConfirm = {
  token: string;
  toolCallId: string;
  name: string;
  displayName: string;
  reason?: string;
  args: Record<string, unknown>;
};

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  toolSteps: ToolStep[];
  pendingConfirm?: PendingConfirm;
  error?: string;
  streaming?: boolean;
};

type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
};

const STORAGE_KEY = 'heiqiaoba-agent-conversations';
const MAX_STORED_CONVERSATIONS = 30;
const MAX_BACKEND_HISTORY = 30;
const QUICK_PROMPTS = ['查询已发布文章', '查询草稿', '查询标签', '查询站点配置'];

const uid = () => crypto.randomUUID();

function formatArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return '无参数';
  return entries
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('，');
}

function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is Conversation =>
        Boolean(c) &&
        typeof c === 'object' &&
        typeof (c as Conversation).id === 'string' &&
        Array.isArray((c as Conversation).messages),
    );
  } catch {
    return [];
  }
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
  const [open, setOpen] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>(loadConversations);
  const [activeId, setActiveId] = useState<string | undefined>(() => conversations[0]?.id);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [tools, setTools] = useState<AgentToolInfo[]>([]);
  const [isMock, setIsMock] = useState(true);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);

  const active = conversations.find((c) => c.id === activeId);
  const messages = active?.messages ?? [];

  useEffect(() => {
    if (open && messages.length > 0 && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, messages.length]);

  useEffect(() => {
    try {
      // 截断工具结果，避免 localStorage 配额溢出
      const trimmed = conversations.slice(0, MAX_STORED_CONVERSATIONS).map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          text: m.text.slice(0, 8000),
          toolSteps: m.toolSteps.map((s) => ({
            ...s,
            result: s.result?.slice(0, 1500),
          })),
        })),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // 存储不可用时退化为仅内存会话
    }
  }, [conversations]);

  useEffect(() => () => abortRef.current?.abort(), []);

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
        break;
      case 'text':
        patchMessage(convId, messageId, (m) => ({ ...m, text: m.text + event.data.delta }));
        break;
      case 'tool_start':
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
            },
          ],
        }));
        break;
      case 'tool_result':
        patchMessage(convId, messageId, (m) => ({
          ...m,
          toolSteps: m.toolSteps.map((s) =>
            s.toolCallId === event.data.toolCallId
              ? { ...s, status: event.data.ok ? 'success' : 'error', result: event.data.result }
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
    try {
      await streamAgentChat(
        body,
        (event) => applyEvent(event, convId, messageId),
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) {
        patchMessage(convId, messageId, (m) => ({ ...m, streaming: false }));
        setBusy(false);
        return;
      }
      patchMessage(convId, messageId, (m) => ({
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
    const userMsg: ChatMessage = { id: uid(), role: 'user', text: content, toolSteps: [] };
    const assistantMsg: ChatMessage = {
      id: uid(),
      role: 'assistant',
      text: '',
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
                updatedAt: Date.now(),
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
    void runTurn(
      { kind: 'message', message: content, sessionId: convId, history: priorHistory },
      convId,
      assistantMsg.id,
    );
  };

  const handleConfirm = (messageId: string, pending: PendingConfirm, approved: boolean) => {
    const convId = activeId;
    if (busy || !convId) return;
    patchMessage(convId, messageId, (m) => ({ ...m, pendingConfirm: undefined }));
    void runTurn(
      {
        kind: 'confirm',
        sessionId: convId,
        confirmToken: pending.token,
        approved,
      },
      convId,
      messageId,
    );
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  return (
    <div className="agent-chat-root">
      {open && (
        <section className="agent-chat-panel" aria-label="管理员助手">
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
            <div className="agent-chat-session-list">
              {conversations.map((c) => (
                <div
                  key={c.id}
                  className={`agent-chat-session ${c.id === activeId ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    className="agent-chat-session-title"
                    disabled={busy}
                    title={c.title}
                    onClick={() => setActiveId(c.id)}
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
          </aside>

          <div className="agent-chat-main">
            <header className="agent-chat-header">
              <div className="agent-chat-title">
                <RobotOutlined />
                <span>管理员助手</span>
                <Tag color={isMock ? 'orange' : 'blue'} className="agent-chat-model-tag">
                  {isMock ? 'Mock 模型' : '真实模型'}
                </Tag>
              </div>
              <div className="agent-chat-actions">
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
                  <p>你好，我是博客管理员助手</p>
                  <p className="agent-chat-hint">
                    支持多轮上下文与会话历史；当前可用 {tools.length || '若干'}{' '}
                    个工具，写入类操作需你手动确认
                  </p>
                  <div className="agent-chat-quick">
                    {QUICK_PROMPTS.map((prompt) => (
                      <button key={prompt} type="button" onClick={() => sendMessage(prompt)}>
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const pending = msg.pendingConfirm;
                  return (
                    <div key={msg.id} className={`agent-chat-msg agent-chat-msg-${msg.role}`}>
                      {msg.toolSteps.map((step) => (
                        <details key={step.toolCallId} className="agent-chat-tool">
                          <summary>
                            <span className={`agent-chat-dot agent-chat-dot-${step.status}`} />
                            {step.displayName}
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
                      {msg.text && <div className="agent-chat-text">{msg.text}</div>}
                      {pending && (
                        <div className="agent-chat-confirm">
                          <div className="agent-chat-confirm-title">需要确认后执行</div>
                          <div className="agent-chat-confirm-name">{pending.displayName}</div>
                          {pending.reason && (
                            <div className="agent-chat-confirm-reason">{pending.reason}</div>
                          )}
                          <div className="agent-chat-confirm-args">{formatArgs(pending.args)}</div>
                          <div className="agent-chat-confirm-buttons">
                            <Button
                              size="small"
                              type="primary"
                              danger={pending.name.includes('delete')}
                              disabled={busy}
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
                        <div className="agent-chat-thinking">思考中…</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <form className="agent-chat-input" onSubmit={onSubmit}>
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
                  icon={<SendOutlined />}
                  htmlType="submit"
                  disabled={!input.trim()}
                />
              )}
            </form>
          </div>
        </section>
      )}

      <Tooltip title={open ? '收起管理员助手' : '打开管理员助手'} placement="left">
        <button
          type="button"
          className="agent-chat-fab"
          aria-label="管理员助手"
          onClick={() => setOpen((v) => !v)}
        >
          <RobotOutlined />
        </button>
      </Tooltip>
    </div>
  );
}
