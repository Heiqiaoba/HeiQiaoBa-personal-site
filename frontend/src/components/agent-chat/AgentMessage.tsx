import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DislikeOutlined,
  LikeOutlined,
  ReloadOutlined,
  RobotOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Tooltip } from 'antd';
import { MarkdownView } from '../MarkdownView';
import { AgentConfirmCard } from './AgentConfirmCard';
import { AgentToolTrace } from './AgentToolTrace';
import { type ChatMessage, type PendingConfirm, formatTime } from './model';

type Props = {
  msg: ChatMessage;
  activeUpdatedAt: number;
  toolExpanded: Record<string, boolean>;
  onToggleTool: (toolCallId: string, open: boolean) => void;
  busy: boolean;
  now: number;
  isLastAssistant: boolean;
  onConfirm: (pending: PendingConfirm, approved: boolean) => void;
  onCopy: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onFeedback: (messageId: string, value: 'up' | 'down') => void;
};

/** 单条对话消息：工具轨迹、Markdown 正文、确认卡片与消息操作栏 */
export function AgentMessage({
  msg,
  activeUpdatedAt,
  toolExpanded,
  onToggleTool,
  busy,
  now,
  isLastAssistant,
  onConfirm,
  onCopy,
  onRegenerate,
  onFeedback,
}: Props) {
  const pending = msg.pendingConfirm;
  return (
    <div className={`agent-chat-msg-row agent-chat-msg-row-${msg.role}`}>
      <div className={`agent-chat-avatar agent-chat-avatar-${msg.role}`} aria-hidden="true">
        {msg.role === 'user' ? <UserOutlined /> : <RobotOutlined />}
      </div>
      <div className={`agent-chat-msg agent-chat-msg-${msg.role}`}>
        <div className="agent-chat-msg-meta">
          <span>{msg.role === 'user' ? '我' : '管理员助手'}</span>
          <span className="agent-chat-msg-time">
            {formatTime(msg.createdAt ?? activeUpdatedAt ?? Date.now())}
          </span>
        </div>

        {msg.toolSteps.map((step) => (
          <AgentToolTrace
            key={step.toolCallId}
            step={step}
            expanded={toolExpanded[step.toolCallId] ?? step.status === 'running'}
            onToggle={(open) => onToggleTool(step.toolCallId, open)}
          />
        ))}

        {msg.text && (
          <div className="agent-chat-text">
            <MarkdownView content={msg.text} compact />
            {msg.streaming && <span className="agent-chat-cursor" aria-hidden="true" />}
          </div>
        )}
        {pending && (
          <AgentConfirmCard pending={pending} busy={busy} now={now} onConfirm={onConfirm} />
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
                  onClick={() => onCopy(msg.text)}
                >
                  <CopyOutlined />
                </button>
              </Tooltip>
            )}
            {isLastAssistant && (
              <Tooltip title="重新生成">
                <button
                  type="button"
                  className="agent-chat-msg-tool"
                  aria-label="重新生成"
                  disabled={busy}
                  onClick={() => onRegenerate(msg.id)}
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
                onClick={() => onFeedback(msg.id, 'up')}
              >
                {msg.feedback === 'up' ? <CheckCircleOutlined /> : <LikeOutlined />}
              </button>
            </Tooltip>
            <Tooltip title="没帮助">
              <button
                type="button"
                className={`agent-chat-msg-tool${msg.feedback === 'down' ? ' active' : ''}`}
                aria-label="没帮助"
                onClick={() => onFeedback(msg.id, 'down')}
              >
                {msg.feedback === 'down' ? <CloseCircleOutlined /> : <DislikeOutlined />}
              </button>
            </Tooltip>
          </div>
        )}
      </div>
    </div>
  );
}
