import React, { useState } from "react";
import type { AppSettings } from "../types";
import { storageService } from "../services/storage";
import { Button } from "../components/button/Button";
import { TextInput } from "../components/TextInput/TextInput";
import { Settings as SettingsIcon, Save, RefreshCw } from "lucide-react";
import "./SettingsPage.css";

export interface SettingsPageProps {
  settings: AppSettings;
  onSettingsChange: (s: AppSettings) => void;
  onRefreshModels: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onSettingsChange,
  onRefreshModels,
}) => {
  const [formState, setFormState] = useState<AppSettings>(settings);
  const [saveToast, setSaveToast] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSettingsChange(formState);
    storageService.saveSettings(formState);
    setSaveToast(true);
    setTimeout(() => setSaveToast(false), 2000);
  };

  return (
    <div className="settings-page">
      <div className="settings-header">
        <div className="settings-title-row">
          <SettingsIcon size={24} className="icon-tide" />
          <h1>Settings & Ollama Configuration</h1>
        </div>
        <p className="settings-subtitle">
          Manage local model runtime endpoints, inference parameters, and workbench settings.
        </p>
      </div>

      <form className="settings-form" onSubmit={handleSave}>
        <div className="settings-card">
          <h2>Local AI Runtime (Ollama)</h2>

          <TextInput
            label="Ollama Server URL"
            value={formState.ollamaUrl}
            onChange={(e) => setFormState({ ...formState, ollamaUrl: e.target.value })}
            helperText="Default: http://127.0.0.1:11434 (Proxied via /ollama)"
          />

          <TextInput
            label="Default Model"
            value={formState.defaultModel}
            onChange={(e) => setFormState({ ...formState, defaultModel: e.target.value })}
            helperText="Model tag (e.g. qwen2.5-coder:7b, gemma4:e4b)"
          />

          <div style={{ marginTop: "8px" }}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} />}
              onClick={onRefreshModels}
            >
              Test Connection & Reload Ollama Tags
            </Button>
          </div>
        </div>

        <div className="settings-card">
          <h2>Inference Controls</h2>

          <div className="setting-slider-group">
            <div className="slider-label-row">
              <label>Temperature: {formState.temperature}</label>
              <span className="slider-hint">
                {formState.temperature < 0.4 ? "Precise & Deterministic" : "Creative & Exploratory"}
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={formState.temperature}
              onChange={(e) =>
                setFormState({ ...formState, temperature: parseFloat(e.target.value) })
              }
              className="settings-slider"
            />
          </div>

          <div className="setting-slider-group">
            <div className="slider-label-row">
              <label>Context Length: {formState.contextLength} tokens</label>
            </div>
            <select
              value={formState.contextLength}
              onChange={(e) =>
                setFormState({ ...formState, contextLength: parseInt(e.target.value, 10) })
              }
              className="settings-select"
            >
              <option value={2048}>2048 tokens (Minimal VRAM)</option>
              <option value={4096}>4096 tokens (Balanced)</option>
              <option value={8192}>8192 tokens (Large context)</option>
            </select>
          </div>
        </div>

        <div className="settings-card">
          <h2>Default System Prompt</h2>
          <textarea
            className="system-prompt-textarea"
            rows={4}
            value={formState.systemPrompt}
            onChange={(e) => setFormState({ ...formState, systemPrompt: e.target.value })}
          />
          <span className="prompt-hint">
            Active memory rules from the Memory tab will be automatically appended to this prompt.
          </span>
        </div>

        <div className="settings-card">
          <h2>Image Generation (Python Diffusers Server)</h2>

          <TextInput
            label="Python Image Server URL (Optional)"
            value={formState.imageGeneration?.endpointUrl || ""}
            onChange={(e) =>
              setFormState({
                ...formState,
                imageGeneration: {
                  ...formState.imageGeneration,
                  provider: "python",
                  endpointUrl: e.target.value,
                },
              })
            }
            placeholder="http://127.0.0.1:7860"
            helperText="Leave blank to use the backend's default PYTHON_AI_URL (http://127.0.0.1:7860)."
          />

          <div className="setting-slider-group">
            <div className="slider-label-row">
              <label>Output Resolution</label>
            </div>
            <select
              value={`${formState.imageGeneration?.width || 1024}x${formState.imageGeneration?.height || 1024}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split("x").map((n) => parseInt(n, 10));
                setFormState({
                  ...formState,
                  imageGeneration: {
                    ...formState.imageGeneration,
                    provider: "python",
                    width: w,
                    height: h,
                  },
                });
              }}
              className="settings-select"
            >
              <option value="512x512">512 × 512 (Fast)</option>
              <option value="768x768">768 × 768 (Balanced)</option>
              <option value="1024x1024">1024 × 1024 (High Quality)</option>
            </select>
          </div>
        </div>

        <div className="settings-actions">
          <Button variant="primary" type="submit" icon={<Save size={16} />}>
            {saveToast ? "Saved Settings!" : "Save Settings"}
          </Button>
        </div>
      </form>
    </div>
  );
};
