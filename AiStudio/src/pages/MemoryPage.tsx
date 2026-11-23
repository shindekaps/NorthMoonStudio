import React, { useState } from "react";
import type { MemoryRule } from "../types";
import { storageService } from "../services/storage";
import { apiService } from "../services/api";
import { Button } from "../components/button/Button";
import { TextInput } from "../components/TextInput/TextInput";
import { Plus, Trash2, CheckCircle2 } from "lucide-react";
import "./MemoryPage.css";

export interface MemoryPageProps {
  memoryRules: MemoryRule[];
  onRulesChange: (rules: MemoryRule[]) => void;
  memoryEnabled: boolean;
  onToggleMemoryEnabled: (enabled: boolean) => void;
}

export const MemoryPage: React.FC<MemoryPageProps> = ({
  memoryRules,
  onRulesChange,
  memoryEnabled,
  onToggleMemoryEnabled,
}) => {
  const [newRule, setNewRule] = useState("");

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRule.trim()) return;

    const ruleText = newRule.trim();
    const tempId = `mem-${Date.now()}`;
    const ruleItem: MemoryRule = {
      id: tempId,
      rule: ruleText,
      createdAt: new Date().toISOString(),
      enabled: true,
    };

    const next = [...memoryRules, ruleItem];
    onRulesChange(next);
    storageService.saveMemoryRules(next);
    setNewRule("");

    try {
      const saved = await apiService.createMemoryRule(ruleText);
      if (saved?.id) {
        const synced = next.map((r) => (r.id === tempId ? saved : r));
        onRulesChange(synced);
        storageService.saveMemoryRules(synced);
      }
    } catch {
      // Offline fallback
    }
  };

  const handleDeleteRule = async (id: string) => {
    const next = memoryRules.filter((r) => r.id !== id);
    onRulesChange(next);
    storageService.saveMemoryRules(next);
    try {
      await apiService.deleteMemoryRule(id);
    } catch {
      // Offline fallback
    }
  };

  const handleToggleRule = async (id: string) => {
    const next = memoryRules.map((r) =>
      r.id === id ? { ...r, enabled: !r.enabled } : r,
    );
    onRulesChange(next);
    storageService.saveMemoryRules(next);
    try {
      await apiService.toggleMemoryRule(id);
    } catch {
      // Offline fallback
    }
  };

  return (
    <div className="memory-page">
      <div className="memory-header">
        <div className="memory-header-title">
          <h1>Assistant Memory & Preferences</h1>
          <p className="memory-subtitle">
            Preferences injected into the system prompt across conversations (Roadmap Week 9, Route A). You are always in control of what the model remembers.
          </p>
        </div>

        <div className="memory-toggle-wrap">
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={memoryEnabled}
              onChange={(e) => onToggleMemoryEnabled(e.target.checked)}
            />
            <span className="slider" />
          </label>
          <span className="toggle-label">
            {memoryEnabled ? "Memory active" : "Memory paused"}
          </span>
        </div>
      </div>

      <form className="memory-add-form" onSubmit={handleAddRule}>
        <TextInput
          placeholder="e.g. Always use Python type hints, prefer pytest over unittest"
          value={newRule}
          onChange={(e) => setNewRule(e.target.value)}
        />
        <Button variant="primary" type="submit" icon={<Plus size={16} />}>
          Add Preference
        </Button>
      </form>

      <div className="memory-list-section">
        <h2>Saved Rules ({memoryRules.length})</h2>

        {memoryRules.length === 0 ? (
          <div className="memory-empty">
            <p>No saved preferences yet. Add one, like &ldquo;Use type hints in Python&rdquo;.</p>
          </div>
        ) : (
          <div className="memory-list">
            {memoryRules.map((rule) => (
              <div key={rule.id} className={`memory-item ${rule.enabled ? "active" : "disabled"}`}>
                <button
                  type="button"
                  className="memory-item-check"
                  onClick={() => handleToggleRule(rule.id)}
                  title={rule.enabled ? "Disable this rule" : "Enable this rule"}
                >
                  <CheckCircle2
                    size={18}
                    className={rule.enabled ? "icon-checked" : "icon-unchecked"}
                  />
                </button>

                <div className="memory-item-content">
                  <span className="memory-item-text">{rule.rule}</span>
                  <span className="memory-item-date">
                    Added {new Date(rule.createdAt).toLocaleDateString()}
                  </span>
                </div>

                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() => handleDeleteRule(rule.id)}
                  aria-label="Delete rule"
                  title="Delete rule"
                >
                  <Trash2 size={14} />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
