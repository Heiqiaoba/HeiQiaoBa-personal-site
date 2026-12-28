import { type AgentEvent, type AgentToolInfo, streamAgentChat } from '@/api/agent';
import {
  CloseOutlined,
  RobotOutlined,
  SendOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Button, Input, Tag, Tooltip } from 'antd';
/**
 * 管理员专属 Agent 浮窗：仅挂载于 /write/* 管理端且 isAdmin 为真。
 *
 * 与 SSE 后端通过 streamAgentChat 通信；写工具执行前展示确认卡片，
 * 用户点「确认执行」后才发出 confirm 请求，模型无法绕过这一层。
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

const QUICK_PROMPTS = ['查询已发布文章', '查询草稿', '查询标签', '查询站点配置'];

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function formatArgs(args: Record<string, unknown>): string {
  const entries = Object.entries(args);
  if (entries.length === 0) return '无参数';
  return entries
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join('，');
}

export function AgentChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [tools, setTools] = useState<AgentToolInfo[]>([]);
  const [isMock, setIsMock] = useState(true);
  const sessionIdRef = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && messages.length > 0 && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const patchMessage = (id: string, updater: (msg: ChatMessage) => ChatMessage) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? updater(m) : m)));
  };

  const applyEvent = (event: AgentEvent, messageId: string) => {
    switch (event.event) {
      case 'meta':
        sessionIdRef.current = event.data.sessionId;
        setIsMock(event.data.mock);
        setTools(event.data.tools);
        break;
      case 'text':
        patchMessage(messageId, (m) => ({ ...m, text: m.text + event.data.delta }));
        break;
      case 'tool_start':
        patchMessage(messageId, (m) => ({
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
        patchMessage(messageId, (m) => ({
          ...m,
          toolSteps: m.toolSteps.map((s) =>
            s.toolCallId === event.data.toolCallId
              ? { ...s, status: event.data.ok ? 'success' : 'error', result: event.data.result }
              : s,
          ),
        }));
        break;
      case 'confirm_required':
        patchMessage(messageId, (m) => ({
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
        patchMessage(messageId, (m) => ({
          ...m,
          streaming: false,
          toolSteps: m.toolSteps.map((s) =>
            s.status === 'running' ? { ...s, status: 'cancelled' } : s,
          ),
        }));
        setBusy(false);
        break;
      case 'error':
        patchMessage(messageId, (m) => ({ ...m, error: event.data.message, streaming: false }));
        setBusy(false);
        break;
    }
  };

  const runTurn = async (body: Parameters<typeof streamAgentChat>[0], messageId: string) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      await streamAgentChat(body, (event) => applyEvent(event, messageId), controller.signal);
    } catch (err) {
      if (controller.signal.aborted) {
        patchMessage(messageId, (m) => ({ ...m, streaming: false }));
        setBusy(false);
        return;
      }
      patchMessage(messageId, (m) => ({
        ...m,
        error: err instanceof Error ? err.message : '请求失败',
        streaming: false,
      }));
      setBusy(false);
    } finally {
      if (abortRef.current === controller) abortRef.current = undefined;
    }
  };

  const sendMessage = (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    const userMsg: ChatMessage = { id: uid(), role: 'user', text: content, toolSteps: [] };
    const assistantMsg: ChatMessage = {
      id: uid(),
      role: 'assistant',
      text: '',
      toolSteps: [],
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setInput('');
    void runTurn(
      { kind: 'message', message: content, sessionId: sessionIdRef.current },
      assistantMsg.id,
    );
  };

  const handleConfirm = (messageId: string, pending: PendingConfirm, approved: boolean) => {
    if (busy || !sessionIdRef.current) return;
    patchMessage(messageId, (m) => ({ ...m, pendingConfirm: undefined }));
    void runTurn(
      {
        kind: 'confirm',
        sessionId: sessionIdRef.current,
        confirmToken: pending.token,
        approved,
      },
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
          <header className="agent-chat-header">
            <div className="agent-chat-title">
              <RobotOutlined />
              <span>管理员助手</span>
              <Tag color={isMock ? 'orange' : 'blue'} className="agent-chat-model-tag">
                {isMock ? 'Mock 模型' : '真实模型'}
              </Tag>
            </div>
            <div className="agent-chat-actions">
              <Tooltip title="清空对话">
                <Button
                  size="small"
                  type="text"
                  icon={<SyncOutlined />}
                  disabled={busy}
                  onClick={() => {
                    abortRef.current?.abort();
                    sessionIdRef.current = undefined;
                    setTools([]);
                    setMessages([]);
                    setBusy(false);
                  }}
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
                <p>你好，我是博客管理员助手</p>
                <p className="agent-chat-hint">
                  当前可用 {tools.length || '若干'} 个工具；写入类操作需你手动确认后才会执行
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
