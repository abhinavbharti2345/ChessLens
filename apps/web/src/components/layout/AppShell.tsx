import { useState, type ReactNode } from 'react';
import { Power, X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { APP_ENV } from '@/config/env';
import { useEngineStore } from '@/features/evaluation';
import { useGameReviewStore } from '@/features/game-review';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/utils/cn';
import { SidebarIcon, type SidebarIconKind } from './SidebarIcons';

const NAV_ITEMS: Array<{ to: string; label: string; kind: SidebarIconKind }> = [
  { to: '/', label: 'Dashboard', kind: 'dashboard' },
  { to: '/play', label: 'Play Bot', kind: 'play' },
  { to: '/analysis', label: 'Analysis', kind: 'analysis' },
  { to: '/import', label: 'Import', kind: 'import' },
  { to: '/library', label: 'Games', kind: 'games' },
  { to: '/trainer', label: 'Puzzles', kind: 'puzzles' },
  { to: '/openings', label: 'Explore', kind: 'explore' },
  { to: '/guide', label: 'Guide', kind: 'guide' },
  { to: '/settings', label: 'Settings', kind: 'settings' },
];

type OllamaShutdownAction = 'unload' | 'stop';

export function AppShell({ children }: { children: ReactNode }) {
  const [quitDialogOpen, setQuitDialogOpen] = useState(false);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [stopped, setStopped] = useState(false);

  const handleShutdown = async (ollamaAction: OllamaShutdownAction) => {
    setIsShuttingDown(true);
    useEngineStore.getState().stopAnalysis();
    useGameReviewStore.getState().stopFullAnalysis();

    const aiModel = useSettingsStore.getState().aiModel;
    try {
      await fetch(`${APP_ENV.apiBaseUrl}/system/shutdown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ollama_action: ollamaAction,
          model: aiModel,
        }),
      });
    } catch {
      // Backend may already be offline or closing immediately
    }

    setIsShuttingDown(false);
    setQuitDialogOpen(false);
    setStopped(true);
    window.close();
  };

  if (stopped) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-textPrimary">
        <div className="max-w-md space-y-3 rounded-card border border-borderSubtle bg-surface p-6 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-elevated text-accentPrimary">
            <Power className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-bold text-white">ChessLens Stopped</h1>
          <p className="text-xs text-textSecondary">
            Backend, frontend, and selected AI processes have been closed. You can safely close
            this browser tab.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-textPrimary flex flex-col md:flex-row">
      {/* Larger Persistent Left Sidebar (#111111) */}
      <aside className="border-b border-borderSubtle bg-[#111111] md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:justify-between md:border-b-0 md:border-r">
        <div>
          <div className="flex items-center gap-3 px-4 py-4">
            <SidebarIcon kind="logo" />
            <span
              className="font-bold tracking-tight text-xl text-white"
              style={{ fontFamily: 'Montserrat, Inter, sans-serif' }}
            >
              ChessLens
            </span>
          </div>

          <nav
            aria-label="Primary Navigation"
            className="flex items-center gap-1.5 overflow-x-auto px-3 py-2 md:flex-col md:items-stretch md:gap-1.5 md:overflow-visible"
          >
            {NAV_ITEMS.map(({ to, label, kind }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3.5 whitespace-nowrap rounded-lg px-3.5 py-3 text-[15px] font-semibold transition-colors',
                    isActive
                      ? 'bg-[#222222] text-white'
                      : 'text-[#cccccc] hover:bg-[#1a1a1a] hover:text-white'
                  )
                }
              >
                <SidebarIcon kind={kind} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="hidden md:block border-t border-borderSubtle px-4 py-3.5 text-xs text-textSecondary">
          <button
            type="button"
            onClick={() => setQuitDialogOpen(true)}
            className="flex w-full items-center justify-center gap-2 rounded-control border border-borderSubtle bg-[#1a1a1a] px-3 py-2 text-xs font-semibold text-[#e04f4c] transition-colors hover:border-[#e04f4c]/50 hover:bg-[#e04f4c]/10"
          >
            <Power className="h-3.5 w-3.5" />
            <span>Quit App</span>
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1 p-2">{children}</main>

      {quitDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quit-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-card border border-borderSubtle bg-surface p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Power className="h-4 w-4 text-[#e04f4c]" />
                <h2 id="quit-dialog-title" className="text-sm font-bold text-white">
                  Quit ChessLens
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close quit dialog"
                onClick={() => setQuitDialogOpen(false)}
                className="rounded-control p-1 text-textSecondary hover:bg-elevated hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-textSecondary">
              Choose how you want to handle Ollama and the local Qwen3 8B model while stopping
              ChessLens:
            </p>

            <div className="space-y-2">
              <button
                type="button"
                disabled={isShuttingDown}
                onClick={() => void handleShutdown('unload')}
                className="w-full rounded-control border border-borderSubtle bg-[#21201d] p-3 text-left transition-colors hover:border-accentPrimary hover:bg-elevated disabled:opacity-50"
              >
                <div className="text-xs font-bold text-white">
                  Stop ChessLens &amp; Unload Qwen3 8B
                </div>
                <div className="mt-0.5 text-[11px] text-textSecondary">
                  Closes backend &amp; frontend and frees RAM/VRAM, while keeping Ollama available
                  for other apps.
                </div>
              </button>

              <button
                type="button"
                disabled={isShuttingDown}
                onClick={() => void handleShutdown('stop')}
                className="w-full rounded-control border border-borderSubtle bg-[#21201d] p-3 text-left transition-colors hover:border-[#e04f4c] hover:bg-[#e04f4c]/10 disabled:opacity-50"
              >
                <div className="text-xs font-bold text-[#e04f4c]">
                  Stop ChessLens &amp; Force-Stop Ollama
                </div>
                <div className="mt-0.5 text-[11px] text-textSecondary">
                  Closes backend, frontend, and terminates all running Ollama background processes.
                </div>
              </button>
            </div>

            <div className="flex justify-end">
              <Button
                variant="ghost"
                size="sm"
                disabled={isShuttingDown}
                onClick={() => setQuitDialogOpen(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
