// Model selection lives in code. Credentials still belong in environment secrets.
// Luna's API identifier is gpt-6-luna (there is no gpt-6.1-luna API model).
export const AI_CONFIG = Object.freeze({
  text: "gpt-6-luna",
  reasoningEffort: "low",
  transcription: "whisper-1",
  embedding: "text-embedding-3-small"
});
export const AI_TEXT_MODEL = AI_CONFIG.text;
export function textModelOptions() {
  return { model: AI_CONFIG.text, reasoning: { effort: AI_CONFIG.reasoningEffort } };
}
