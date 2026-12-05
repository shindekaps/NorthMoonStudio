import {
  Database,
  Layers,
  Layout,
  Menu,
  Moon,
  BookOpen,
  Settings as SettingsIcon,
  Sun,
  ThumbsUp,
} from "lucide-react";
import { Button } from "../button/Button";
import { ModelSelector, type ModelOption } from "../ModelSelector/ModelSelector";
import type { OllamaModel } from "../../services/ollama";
import type { AppTab, ThemeMode } from "../../types";

/**
 * Props for the global application top navigation bar.
 */
export interface TopbarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenMobileMenu: () => void;
  documentsCount: number;
  activeMemoryCount: number;
  feedbackCount: number;
  ragEnabled: boolean;
  onToggleRag: () => void;
  models: OllamaModel[];
  selectedModelId: string;
  onSelectModel: (model: ModelOption) => void;
  isSourcesOpen: boolean;
  sourcesCount: number;
  onToggleSources: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

/**
 * Universal control topbar with workspace navigation tabs, RAG grounding pill,
 * model selector, sources drawer toggle, settings shortcut, and theme switcher.
 */
export function Topbar({
  activeTab,
  onSelectTab,
  onOpenMobileMenu,
  documentsCount,
  activeMemoryCount,
  feedbackCount,
  ragEnabled,
  onToggleRag,
  models,
  selectedModelId,
  onSelectModel,
  isSourcesOpen,
  sourcesCount,
  onToggleSources,
  theme,
  onToggleTheme,
}: TopbarProps) {
  return (
    <header className="global-topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="mobile-nav-toggle"
          onClick={onOpenMobileMenu}
          aria-label="Open sidebar"
        >
          <Menu size={18} />
        </button>

        <div className="brand-logo" onClick={() => onSelectTab("chat")} role="button">
          <img
            src="/northmoon-logo.jpeg"
            alt="NorthMoon Studio logo"
            width={28}
            height={28}
            className="brand-logo-icon"
          />
          <span>NorthMoon Studio</span>
        </div>

        <nav className="topbar-nav">
          <button
            type="button"
            className={`topbar-nav-btn ${activeTab === "chat" ? "active" : ""}`}
            onClick={() => onSelectTab("chat")}
          >
            <Layout size={14} />
            <span>Chat</span>
          </button>
          <button
            type="button"
            className={`topbar-nav-btn ${activeTab === "documents" ? "active" : ""}`}
            onClick={() => onSelectTab("documents")}
          >
            <Database size={14} />
            <span>RAG Admin ({documentsCount})</span>
          </button>
          <button
            type="button"
            className={`topbar-nav-btn ${activeTab === "memory" ? "active" : ""}`}
            onClick={() => onSelectTab("memory")}
          >
            <Database size={14} />
            <span>Memory ({activeMemoryCount})</span>
          </button>
          <button
            type="button"
            className={`topbar-nav-btn ${activeTab === "feedback" ? "active" : ""}`}
            onClick={() => onSelectTab("feedback")}
          >
            <ThumbsUp size={14} />
            <span>Feedback ({feedbackCount})</span>
          </button>
          <button
            type="button"
            className={`topbar-nav-btn ${activeTab === "design" ? "active" : ""}`}
            onClick={() => onSelectTab("design")}
          >
            <Layers size={14} />
            <span>Design System</span>
          </button>
        </nav>
      </div>

      <div className="topbar-right">
        {activeTab === "chat" && (
          <>
            <button
              type="button"
              className={`topbar-rag-pill ${ragEnabled ? "active" : "off"}`}
              onClick={onToggleRag}
              aria-pressed={ragEnabled}
              title={
                ragEnabled
                  ? `RAG Grounding is ON (${documentsCount} docs). Click to pause vector search.`
                  : "RAG Grounding is OFF (pure model mode). Click to enable vector search."
              }
              aria-label="Toggle RAG Grounding"
            >
              <span className="rag-pill-dot" />
              <Database size={13} />
              <span>{ragEnabled ? `RAG: ON (${documentsCount})` : "RAG: OFF"}</span>
            </button>

            <ModelSelector
              models={models}
              selectedModelId={selectedModelId}
              onSelectModel={onSelectModel}
            />

            {sourcesCount > 0 && (
              <button
                type="button"
                className={`topbar-sources-btn ${isSourcesOpen ? "active" : ""}`}
                onClick={onToggleSources}
                title="Toggle sources panel"
                aria-label="Toggle sources panel"
              >
                <BookOpen size={16} />
                <span>Sources ({sourcesCount})</span>
              </button>
            )}
          </>
        )}

        <Button
          variant="quiet"
          onClick={() => onSelectTab("settings")}
          aria-label="Settings"
          title="Settings"
        >
          <SettingsIcon size={16} />
        </Button>

        <Button
          variant="quiet"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
        >
          {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
        </Button>
      </div>
    </header>
  );
}
