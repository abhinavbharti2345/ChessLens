import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';

const DashboardPage = lazy(() =>
  import('@/pages/Dashboard').then((m) => ({ default: m.DashboardPage }))
);
const GameReviewPage = lazy(() =>
  import('@/pages/GameReview').then((m) => ({ default: m.GameReviewPage }))
);
const AnalysisBoardPage = lazy(() =>
  import('@/pages/AnalysisBoard').then((m) => ({ default: m.AnalysisBoardPage }))
);
const PlayPage = lazy(() =>
  import('@/pages/Play').then((m) => ({ default: m.PlayPage }))
);
const ImportGamePage = lazy(() =>
  import('@/pages/ImportGame').then((m) => ({ default: m.ImportGamePage }))
);
const GameLibraryPage = lazy(() =>
  import('@/pages/GameLibrary').then((m) => ({ default: m.GameLibraryPage }))
);
const PracticePage = lazy(() =>
  import('@/pages/Practice').then((m) => ({ default: m.PracticePage }))
);
const OpeningExplorerPage = lazy(() =>
  import('@/pages/OpeningExplorer').then((m) => ({ default: m.OpeningExplorerPage }))
);
const GuidePage = lazy(() =>
  import('@/pages/Guide').then((m) => ({ default: m.GuidePage }))
);
const SettingsPage = lazy(() =>
  import('@/pages/Settings').then((m) => ({ default: m.SettingsPage }))
);

function RouteFallback() {
  return <p className="text-sm text-textSecondary">Loading...</p>;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <AppShell>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/review" element={<Navigate to="/" replace />} />
            <Route path="/review/:gameId" element={<GameReviewPage />} />
            <Route path="/play" element={<PlayPage />} />
            <Route path="/analysis" element={<AnalysisBoardPage />} />
            <Route path="/import" element={<ImportGamePage />} />
            <Route path="/library" element={<GameLibraryPage />} />
            <Route path="/coach" element={<Navigate to="/analysis" replace />} />
            <Route path="/trainer" element={<PracticePage />} />
            <Route path="/openings" element={<OpeningExplorerPage />} />
            <Route path="/guide" element={<GuidePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
    </BrowserRouter>
  );
}
