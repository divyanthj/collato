import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("model selection is configured in code and environment overrides have no effect", async () => {
  const previous = process.env.OPENAI_TEXT_MODEL;
  process.env.OPENAI_TEXT_MODEL = "an-old-deployment-override";
  try {
    const source = await readFile(new URL("../lib/ai-models.js", import.meta.url), "utf8");
    const models = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
    assert.equal(models.AI_TEXT_MODEL, "gpt-6-luna");
    assert.equal(models.textModelOptions().model, models.AI_CONFIG.text);
    assert.equal(models.textModelOptions().reasoning.effort, models.AI_CONFIG.reasoningEffort);
    assert.equal(Object.isFrozen(models.AI_CONFIG), true);
    assert.ok(models.AI_CONFIG.embedding && models.AI_CONFIG.transcription);
  } finally {
    if (previous === undefined) delete process.env.OPENAI_TEXT_MODEL;
    else process.env.OPENAI_TEXT_MODEL = previous;
  }
});
