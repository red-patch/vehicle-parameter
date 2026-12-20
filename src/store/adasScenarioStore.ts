import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { isTauriRuntime } from '../utils/adasScenario/storage';

export interface OpenAiModelConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AdasScenarioStoreState {
  textModel: OpenAiModelConfig;
  imageModel: OpenAiModelConfig;
  setTextModel: (patch: Partial<OpenAiModelConfig>) => void;
  setImageModel: (patch: Partial<OpenAiModelConfig>) => void;
  resetModelConfigs: () => void;
}

const DEFAULT_TEXT_MODEL: OpenAiModelConfig = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  apiKey: '',
};

const DEFAULT_IMAGE_MODEL: OpenAiModelConfig = {
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-image-1',
  apiKey: '',
};

/**
 * Isolated store for ADAS Scenario AI model configuration.
 * Per spec §6:
 * - `partialize` ONLY persists lightweight model config (never scene documents, Base64 assets, or playback state).
 * - In Web `dev:mock` mode (`!isTauriRuntime()`), `apiKey` is NEVER persisted to localStorage (memory-only session).
 */
export const useAdasScenarioStore = create<AdasScenarioStoreState>()(
  persist(
    (set) => ({
      textModel: { ...DEFAULT_TEXT_MODEL },
      imageModel: { ...DEFAULT_IMAGE_MODEL },
      setTextModel: (patch) =>
        set((s) => ({
          textModel: { ...s.textModel, ...patch },
        })),
      setImageModel: (patch) =>
        set((s) => ({
          imageModel: { ...s.imageModel, ...patch },
        })),
      resetModelConfigs: () =>
        set({
          textModel: { ...DEFAULT_TEXT_MODEL },
          imageModel: { ...DEFAULT_IMAGE_MODEL },
        }),
    }),
    {
      name: 'adas-scenario-model-config',
      partialize: (s) => {
        const allowPersistKey = isTauriRuntime();
        return {
          textModel: {
            baseUrl: s.textModel.baseUrl,
            model: s.textModel.model,
            apiKey: allowPersistKey ? s.textModel.apiKey : '',
          },
          imageModel: {
            baseUrl: s.imageModel.baseUrl,
            model: s.imageModel.model,
            apiKey: allowPersistKey ? s.imageModel.apiKey : '',
          },
        };
      },
    },
  ),
);
