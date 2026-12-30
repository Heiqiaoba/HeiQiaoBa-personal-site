import { WarningOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { type PendingConfirm, formatArgs, formatCountdown } from './model';

type Props = {
  pending: PendingConfirm;
  busy: boolean;
  now: number;
  onConfirm: (pending: PendingConfirm, approved: boolean) => void;
};

/** 写操作二次确认卡片：展示参数摘要、剩余有效期与允许/取消按钮 */
export function AgentConfirmCard({ pending, busy, now, onConfirm }: Props) {
  const danger = pending.name.includes('delete');
  const expired = pending.expiresAt <= now;
  return (
    <div className={`agent-chat-confirm${danger ? ' danger' : ''}`}>
      <div className="agent-chat-confirm-title">
        <WarningOutlined /> 需要确认后执行
        <span className="agent-chat-confirm-expiry">
          {!expired
            ? `剩余 ${formatCountdown(pending.expiresAt - now)}`
            : '确认已过期，请重新发起请求'}
        </span>
      </div>
      <div className="agent-chat-confirm-name">{pending.displayName}</div>
      {pending.reason && <div className="agent-chat-confirm-reason">{pending.reason}</div>}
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
          danger={danger}
          disabled={busy || expired}
          onClick={() => onConfirm(pending, true)}
        >
          确认执行
        </Button>
        <Button size="small" disabled={busy} onClick={() => onConfirm(pending, false)}>
          取消
        </Button>
      </div>
    </div>
  );
}
