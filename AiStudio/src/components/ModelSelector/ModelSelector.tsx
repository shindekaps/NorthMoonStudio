import React, { useState, useRef, useEffect } from "react";
import { ChevronDown } from "lucide-react";
import { StatusBadge } from "../StatusBadge/StatusBadge";
import "./ModelSelector.css";

export interface ModelOption {
  id: string;
  name: string;
  purpose: string;
  isLoaded?: boolean;
}

export interface ModelSelectorProps {
  models?: ModelOption[];
  selectedModelId?: string;
  onSelectModel?: (model: ModelOption) => void;
}

const DEFAULT_MODELS: ModelOption[] = [
  { id: "qwen3:8b", name: "qwen3:8b", purpose: "Chat and code", isLoaded: true },
  { id: "gemma4:e4b", name: "gemma4:e4b", purpose: "Understands images", isLoaded: false },
  { id: "my-coder", name: "my-coder", purpose: "Your tuned model", isLoaded: false },
];

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  models = DEFAULT_MODELS,
  selectedModelId = "qwen3:8b",
  onSelectModel,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedModel = models.find((m) => m.id === selectedModelId) || models[0];

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isOpen]);

  const handleSelect = (model: ModelOption) => {
    onSelectModel?.(model);
    setIsOpen(false);
  };

  return (
    <div className="model-selector-container" ref={containerRef}>
      <button
        type="button"
        className="model-selector-btn"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
      >
        <span className="model-btn-name">{selectedModel?.name}</span>
        <ChevronDown size={14} className={`chevron-icon ${isOpen ? "open" : ""}`} />
      </button>

      {isOpen && (
        <div className="model-menu" role="listbox">
          <div className="model-menu-header">Choose a model</div>
          <div className="model-menu-list">
            {models.map((model) => {
              const isSelected = model.id === selectedModel?.id;
              return (
                <button
                  type="button"
                  key={model.id}
                  className="model-menu-item"
                  aria-selected={isSelected}
                  onClick={() => handleSelect(model)}
                  role="option"
                >
                  <div className="model-item-info">
                    <div className="model-item-name-row">
                      <span className="model-item-name">{model.name}</span>
                      {model.isLoaded ? (
                        <StatusBadge status="success" label="Loaded" />
                      ) : (
                        <span className="model-idle-dot" title="Not loaded yet" />
                      )}
                    </div>
                    <span className="model-item-purpose">{model.purpose}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
