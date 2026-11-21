import { defineAgent, defineDynamic } from "eve";
import {
  primaryModelFor,
  fallbackModelsFor,
  contextWindowFor,
  modeFromMessages,
} from "./model-config";

export default defineAgent({
  model: defineDynamic(async (ctx) => {
    const messages = await ctx.messages();
    const mode = modeFromMessages(messages);
    const fallbackModels = fallbackModelsFor(mode);
    // A dynamic selection never inherits the compiled fallback's context
    // window, so compaction runs on a flat 100k trigger unless this mode's
    // window is passed explicitly. See contextWindowFor in model-config.ts.
    const contextWindowTokens = contextWindowFor(mode);
    if (fallbackModels.length === 0 && contextWindowTokens === undefined) {
      return primaryModelFor(mode);
    }
    return {
      model: primaryModelFor(mode),
      ...(contextWindowTokens === undefined
        ? {}
        : { modelContextWindowTokens: contextWindowTokens }),
      // Extra LITE_MODEL/PRO_MODEL/EXPERT_MODEL entries beyond the first
      // become fallback models the AI Gateway retries in order if the
      // primary model call fails. Omitting modelOptions entirely reuses the
      // agent-level value, which is what we want when there are none.
      ...(fallbackModels.length === 0
        ? {}
        : { modelOptions: { providerOptions: { gateway: { models: fallbackModels } } } }),
    };
  }),
});
