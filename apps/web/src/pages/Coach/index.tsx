import { CoachPanel } from '@/features/ai-coach';

export function CoachPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">AI Chess Coach</h1>
        <p className="text-sm text-textSecondary">
          Ask strategy, endgame, or opening questions powered by local Qwen3 8B via Ollama.
        </p>
      </div>

      <CoachPanel />
    </div>
  );
}
