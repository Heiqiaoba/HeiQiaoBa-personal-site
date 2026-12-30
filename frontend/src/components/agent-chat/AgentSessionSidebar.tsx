import { DeleteOutlined, MessageOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import type { Conversation, groupSessions } from './model';

type GroupedSessions = ReturnType<typeof groupSessions>;

type Props = {
  groupedSessions: GroupedSessions;
  activeId?: string;
  busy: boolean;
  sessionSearch: string;
  onSearchChange: (value: string) => void;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
};

/** 左侧会话列表：新建 / 搜索 / 按日期分组 / 删除 */
export function AgentSessionSidebar({
  groupedSessions,
  activeId,
  busy,
  sessionSearch,
  onSearchChange,
  onNewChat,
  onSelect,
  onDelete,
}: Props) {
  return (
    <aside className="agent-chat-sidebar">
      <Button
        type="primary"
        icon={<PlusOutlined />}
        className="agent-chat-new"
        disabled={busy}
        onClick={onNewChat}
      >
        新对话
      </Button>
      <Input
        size="small"
        prefix={<SearchOutlined />}
        placeholder="搜索会话…"
        value={sessionSearch}
        onChange={(e) => onSearchChange(e.target.value)}
        className="agent-chat-search"
        allowClear
      />
      <div className="agent-chat-session-list">
        {groupedSessions.map(({ label, items }) => (
          <div key={label} className="agent-chat-session-group">
            <div className="agent-chat-session-group-label">{label}</div>
            {items.map((c: Conversation) => (
              <div key={c.id} className={`agent-chat-session ${c.id === activeId ? 'active' : ''}`}>
                <button
                  type="button"
                  className="agent-chat-session-title"
                  disabled={busy}
                  title={c.title}
                  onClick={() => onSelect(c.id)}
                >
                  <MessageOutlined />
                  <span>{c.title}</span>
                </button>
                <button
                  type="button"
                  className="agent-chat-session-del"
                  title="删除对话"
                  disabled={busy}
                  onClick={() => onDelete(c.id)}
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
  );
}
