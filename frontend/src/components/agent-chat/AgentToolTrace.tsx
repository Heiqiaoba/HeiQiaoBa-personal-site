import { ClockCircleOutlined } from '@ant-design/icons';
import { type ToolStep, formatDuration } from './model';

type Props = {
  step: ToolStep;
  expanded?: boolean;
  onToggle: (open: boolean) => void;
};

/** 工具调用折叠卡片：状态、耗时与结果预览 */
export function AgentToolTrace({ step, expanded, onToggle }: Props) {
  return (
    <details
      className="agent-chat-tool"
      open={expanded ?? step.status === 'running'}
      onToggle={(e) => {
        // React 会在事件派发后把合成事件的 currentTarget 置空，
        // 批量更新时延后执行的 updater 读到的是 null，必须先取值
        onToggle(e.currentTarget.open);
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
  );
}
