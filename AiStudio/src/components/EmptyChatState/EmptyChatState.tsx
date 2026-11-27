import { Sparkles } from "lucide-react";

/**
 * Starter prompt suggestion item shown on an empty conversation screen.
 */
interface StarterPrompt {
  label: string;
  subtitle: string;
  prompt: string;
}

const STARTER_PROMPTS: StarterPrompt[] = [
  {
    label: "Explain this error",
    subtitle: "Debug Python type errors",
    prompt: "Explain this error: TypeError: unsupported operand type(s) for +: 'int' and 'str'",
  },
  {
    label: "Ask about a PDF",
    subtitle: "Retrieve passages with page citations",
    prompt: "What are the key merge validation rules described in Report.pdf?",
  },
  {
    label: "Review my code",
    subtitle: "Check edge cases and best practices",
    prompt: "Review my code: def merge(a, b): return a + b",
  },
];

/**
 * Props for the empty conversation welcome view.
 */
export interface EmptyChatStateProps {
  onSelectPrompt: (prompt: string) => void;
}

/**
 * Displays the initial empty-chat welcome screen with quick starter prompt cards.
 */
export function EmptyChatState({ onSelectPrompt }: EmptyChatStateProps) {
  return (
    <div className="empty-chat-state">
      <div className="empty-chat-icon">
        <Sparkles size={32} />
      </div>
      <h1 className="empty-chat-title">What are you working on?</h1>
      <p className="empty-chat-hint">Everything stays on this computer.</p>

      <div className="starter-prompts-grid">
        {STARTER_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            className="starter-prompt-card"
            onClick={() => onSelectPrompt(item.prompt)}
          >
            <span className="starter-prompt-label">{item.label}</span>
            <span className="starter-prompt-sub">{item.subtitle}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
