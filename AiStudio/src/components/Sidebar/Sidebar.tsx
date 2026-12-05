import React, { useState } from "react";
import { Plus, MoreHorizontal, MessageSquare, Settings, Database, Trash2, Edit2 } from "lucide-react";
import "./Sidebar.css";

export interface ChatSession {
  id: string;
  title: string;
  category?: string;
}

export interface SidebarProps {
  sessions?: ChatSession[];
  activeSessionId?: string;
  onSelectSession?: (id: string) => void;
  onNewChat?: () => void;
  onOpenSettings?: () => void;
  onOpenMemory?: () => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

const DEFAULT_SESSIONS: ChatSession[] = [
  { id: "1", title: "Fix pandas merge duplicate rows", category: "Today" },
  { id: "2", title: "Summarise research PDF", category: "Today" },
  { id: "3", title: "Regex helper for log parsing", category: "Yesterday" },
  { id: "4", title: "Docker notes & GPU offload", category: "Yesterday" },
];

export const Sidebar: React.FC<SidebarProps> = ({
  sessions = DEFAULT_SESSIONS,
  activeSessionId = "1",
  onSelectSession,
  onNewChat,
  onOpenSettings,
  onOpenMemory,
  isOpenMobile = false,
  onCloseMobile,
}) => {
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  const categories = Array.from(new Set(sessions.map((s) => s.category || "Recent")));

  return (
    <>
      {isOpenMobile && <div className="sidebar-mobile-backdrop" onClick={onCloseMobile} />}
      <aside className={`sidebar ${isOpenMobile ? "mobile-open" : ""}`}>
        <div className="sidebar-header">
          <button
            type="button"
            onClick={onNewChat}
            className="btn-new-chat-nm"
          >
            <Plus size={16} className="btn-new-chat-icon" />
            <span>New Chat</span>
          </button>
        </div>

        <nav className="sidebar-nav">
          {categories.map((cat) => (
            <div key={cat} className="sidebar-group">
              <div className="sidebar-group-title">{cat}</div>
              <div className="sidebar-items-list">
                {sessions
                  .filter((s) => (s.category || "Recent") === cat)
                  .map((session) => {
                    const isSelected = session.id === activeSessionId;
                    return (
                      <div
                        key={session.id}
                        className="nav-item-wrapper"
                        onMouseLeave={() => activeMenuId === session.id && setActiveMenuId(null)}
                      >
                        <button
                          type="button"
                          className="nav-item"
                          aria-current={isSelected ? "page" : undefined}
                          onClick={() => onSelectSession?.(session.id)}
                        >
                          <MessageSquare size={16} className="nav-item-icon" />
                          <span className="nav-item-text">{session.title}</span>
                        </button>

                        <button
                          type="button"
                          className="nav-item-more-btn"
                          aria-label="More options"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveMenuId(activeMenuId === session.id ? null : session.id);
                          }}
                        >
                          <MoreHorizontal size={14} />
                        </button>

                        {activeMenuId === session.id && (
                          <div className="nav-context-menu">
                            <button
                              type="button"
                              className="context-menu-item"
                              onClick={() => setActiveMenuId(null)}
                            >
                              <Edit2 size={13} />
                              <span>Rename</span>
                            </button>
                            <button
                              type="button"
                              className="context-menu-item danger"
                              onClick={() => setActiveMenuId(null)}
                            >
                              <Trash2 size={13} />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-status-pill">
            <span className="sidebar-status-dot-wrap" aria-hidden="true">
              <span className="sidebar-status-dot-ping" />
              <span className="sidebar-status-dot" />
            </span>
            <span className="sidebar-status-text">Local Studio &bull; Ready</span>
          </div>

          <button
            type="button"
            className="sidebar-footer-link"
            onClick={onOpenMemory}
          >
            <Database size={15} className="sidebar-footer-icon" />
            <span>Memory</span>
          </button>
          <button
            type="button"
            className="sidebar-footer-link"
            onClick={onOpenSettings}
          >
            <Settings size={15} className="sidebar-footer-icon" />
            <span>Settings</span>
          </button>
        </div>
      </aside>
    </>
  );
};
