import { useState, useCallback, useEffect, useRef } from "react";
import { apiService } from "../services/api";
import { ollamaService, type OllamaModel } from "../services/ollama";
import type { ToastNotification } from "../types";

export interface UseModelsOptions {
  activeModel?: string;
  onEnsureValidModel: (fallbackModelId: string) => void;
  showToast: (
    status: ToastNotification["status"],
    message: string,
    actionLabel?: string,
    onAction?: () => void,
  ) => void;
}

/**
 * Discovers available Ollama chat models via the NestJS backend with a
 * direct `/ollama` proxy fallback when the backend is unavailable.
 */
export function useModels({
  activeModel,
  onEnsureValidModel,
  showToast,
}: UseModelsOptions) {
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [isOllamaConnected, setIsOllamaConnected] = useState(false);
  const retryRef = useRef<() => void>(() => {});

  const loadModels = useCallback(async () => {
    try {
      const backendRes = await apiService.getModels();
      let rawModels: OllamaModel[] = [];
      let isConnected = false;

      if (backendRes.isConnected && backendRes.models.length > 0) {
        rawModels = backendRes.models;
        isConnected = true;
      } else {
        const directRes = await ollamaService.fetchModels();
        rawModels = directRes.models;
        isConnected = directRes.isConnected;
      }

      setIsOllamaConnected(isConnected);

      // Exclude pure embedding models (e.g. nomic-embed-text) from the chat selector
      const chatModels = rawModels.filter(
        (m) => m.isChatModel !== false && !m.name.includes("embed"),
      );

      setModels(chatModels);

      if (chatModels.length > 0 && activeModel) {
        if (!chatModels.some((m) => m.id === activeModel)) {
          onEnsureValidModel(chatModels[0].id);
        }
      }

      if (!isConnected) {
        showToast(
          "warning",
          "Can't reach Ollama on :11434. Make sure 'ollama serve' is running.",
          "Retry",
          () => {
            retryRef.current();
          },
        );
      }
    } catch (err) {
      console.error("Failed to load models:", err);
    }
  }, [activeModel, onEnsureValidModel, showToast]);

  useEffect(() => {
    retryRef.current = () => {
      void loadModels();
    };
  }, [loadModels]);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      if (!cancelled) {
        await loadModels();
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
    // Run once on mount; manual refreshes call loadModels directly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { models, isOllamaConnected, loadModels };
}
