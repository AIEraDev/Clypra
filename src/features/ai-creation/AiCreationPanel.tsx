/**
 * AiCreationPanel.tsx
 *
 * Release 6: AI creation with Claude.
 * - Clearly discloses cloud processing and user-billed API key usage.
 * - Stores the user's Anthropic API key locally in the OS keychain (never synced).
 * - Shows a live preview of validated data and requires explicit approval before saving.
 */

import React, { useState, useEffect, useCallback } from "react";
import {
  ANTHROPIC_KEY_HELP,
  ANTHROPIC_PRIVACY_NOTICE,
  clearAnthropicApiKey,
  getAnthropicApiKey,
  saveAnthropicApiKey,
} from "./anthropicKeychain";
import {
  AI_GENERATOR_KINDS,
  approveAndSaveAiCreation,
  generateAiCreation,
  type AiGeneratorKind,
  type ValidatedAiCreation,
} from "./generatorRouter";

export const AiCreationPanel: React.FC = () => {
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);

  const [kind, setKind] = useState<AiGeneratorKind>("caption-style");
  const [prompt, setPrompt] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<ValidatedAiCreation | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    getAnthropicApiKey().then((k) => setHasKey(Boolean(k)));
  }, []);

  const handleSaveKey = useCallback(async () => {
    setKeyError(null);
    try {
      await saveAnthropicApiKey(keyDraft);
      setHasKey(true);
      setKeyDraft("");
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Invalid API key");
    }
  }, [keyDraft]);

  const handleRemoveKey = useCallback(async () => {
    await clearAnthropicApiKey();
    setHasKey(false);
  }, []);

  const handleGenerate = useCallback(async () => {
    if (!prompt.trim()) return;
    setError(null);
    setSavedMessage(null);
    setIsGenerating(true);
    try {
      const creation = await generateAiCreation({ prompt: prompt.trim(), kind });
      setPending(creation);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setIsGenerating(false);
    }
  }, [prompt, kind]);

  const handleApprove = useCallback(() => {
    if (!pending) return;
    const res = approveAndSaveAiCreation(pending, {
      approved: true,
      syncMode: "device-only",
    });
    if (res.saved) {
      setSavedMessage(`Saved "${pending.name}" to your private library.`);
      setPending(null);
    } else {
      setError(res.error || "Could not save creation");
    }
  }, [pending]);

  const handleDiscard = useCallback(() => {
    setPending(null);
  }, []);

  return (
    <div className="p-3 space-y-3 text-text-primary select-none">
      <div>
        <h3 className="text-xs font-semibold text-white">AI Creation with Claude</h3>
        <p className="text-[10px] text-text-muted mt-1 leading-snug">
          {ANTHROPIC_PRIVACY_NOTICE}
        </p>
      </div>

      {/* API Key Setup */}
      <div className="p-2 rounded-md bg-surface-elevated border border-border-default space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium">Anthropic API Key (Keychain)</span>
          {hasKey && (
            <button
              type="button"
              onClick={handleRemoveKey}
              className="text-[10px] text-red-400 hover:text-red-300 cursor-pointer"
            >
              Remove
            </button>
          )}
        </div>
        {hasKey ? (
          <p className="text-[10px] text-emerald-400">
            Key saved in your OS keychain (never synced).
          </p>
        ) : (
          <>
            <p className="text-[10px] text-text-muted leading-snug">
              {ANTHROPIC_KEY_HELP}
            </p>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="sk-ant-..."
                className="flex-1 px-2 py-1 text-[11px] rounded bg-surface-panel border border-border-default text-white"
              />
              <button
                type="button"
                onClick={handleSaveKey}
                className="px-2.5 py-1 text-[11px] font-semibold rounded bg-cyan-500/20 border border-cyan-400 text-cyan-200 cursor-pointer"
              >
                Save
              </button>
            </div>
            {keyError && <p className="text-[10px] text-red-400">{keyError}</p>}
          </>
        )}
      </div>

      {/* Generator Type */}
      <div className="space-y-1">
        <span className="text-[11px] text-text-secondary block">Type</span>
        <div className="grid grid-cols-2 gap-1">
          {AI_GENERATOR_KINDS.map((item) => (
            <button
              key={item.kind}
              type="button"
              onClick={() => setKind(item.kind)}
              className={`px-2 py-1 text-[11px] rounded border text-left transition-colors cursor-pointer ${
                kind === item.kind
                  ? "bg-cyan-500/20 border-cyan-400 text-white font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Prompt */}
      <div className="space-y-1.5">
        <textarea
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the look (e.g. 'Editorial serif italic caption with soft blur-in and gold key word')"
          className="w-full px-2 py-1.5 text-[11px] rounded bg-surface-elevated border border-border-default text-white resize-none"
        />
        <button
          type="button"
          disabled={isGenerating || !prompt.trim()}
          onClick={handleGenerate}
          className="w-full py-1.5 text-xs font-semibold rounded bg-accent-primary text-white disabled:opacity-40 cursor-pointer"
        >
          {isGenerating ? "Generating Preview..." : "Generate Live Preview"}
        </button>
      </div>

      {error && (
        <div className="p-2 rounded bg-red-500/10 border border-red-500/30 text-[11px] text-red-300">
          {error}
        </div>
      )}

      {savedMessage && (
        <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300">
          {savedMessage}
        </div>
      )}

      {/* Live Preview & Mandatory Approval Gate */}
      {pending && (
        <div className="p-2.5 rounded-md bg-surface-elevated border border-cyan-400/50 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">{pending.name}</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200">
              {pending.kind}
            </span>
          </div>
          <pre className="text-[10px] text-text-secondary bg-surface-panel p-2 rounded max-h-32 overflow-auto">
            {JSON.stringify(pending.payload, null, 2)}
          </pre>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleApprove}
              className="flex-1 py-1 text-[11px] font-semibold rounded bg-emerald-500/20 border border-emerald-400 text-emerald-200 cursor-pointer"
            >
              Approve &amp; Save
            </button>
            <button
              type="button"
              onClick={handleDiscard}
              className="px-3 py-1 text-[11px] rounded bg-surface-panel border border-border-default text-text-secondary hover:text-white cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
