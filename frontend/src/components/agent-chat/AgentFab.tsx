import type { FabPosition } from '@/lib/agent-fab-position';
import { Tooltip } from 'antd';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { AgentCoreIcon } from '../AgentCoreIcon';

type Props = {
  fab: FabPosition;
  dragging: boolean;
  open: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onClick: () => void;
};

/** 可全局拖拽贴边的霓虹悬浮球 */
export function AgentFab({ fab, dragging, open, onPointerDown, onClick }: Props) {
  return (
    <Tooltip
      title={dragging ? undefined : open ? '收起管理员助手（可拖拽）' : '打开管理员助手（可拖拽）'}
      placement={fab.side === 'left' ? 'right' : 'left'}
      open={dragging ? false : undefined}
    >
      <button
        type="button"
        className={`agent-chat-fab${dragging ? ' dragging' : ''}${open ? ' open' : ''}`}
        aria-label="管理员助手"
        title="拖拽可贴边，点击打开助手"
        onPointerDown={onPointerDown}
        onClick={onClick}
      >
        <AgentCoreIcon />
        <span className="agent-chat-fab-glow" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
