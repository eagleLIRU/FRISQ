import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { ConfigProvider } from './lib/config';
import { PrefsProvider } from './lib/prefs';
import { ToastProvider } from './lib/toast';
import { DashboardPage } from './routes/Dashboard';
import { NotFoundPage } from './routes/NotFound';

const LocalWorkspace = lazy(() => import('./routes/LocalWorkspace'));
const LocalRun = lazy(() => import('./routes/LocalRun'));
const ScanPage = lazy(() => import('./routes/ScanPage'));
const FixStudioPage = lazy(() => import('./routes/FixStudio'));
const HistoryPage = lazy(() => import('./routes/History'));
const ComparePage = lazy(() => import('./routes/Compare'));
const SettingsPage = lazy(() => import('./routes/Settings'));
const BlogPage = lazy(() => import('./routes/Blog'));

export default function App() {
  return (
    <PrefsProvider>
      <ToastProvider>
        <ConfigProvider>
          <BrowserRouter>
            <Routes>
              <Route path="blog" element={<Suspense fallback={null}><BlogPage /></Suspense>} />
              <Route path="blog/:slug" element={<Suspense fallback={null}><BlogPage /></Suspense>} />
              <Route element={<AppShell />}>
                <Route index element={<DashboardPage />} />
                <Route path="local" element={<LocalWorkspace />} />
                <Route path="local/:id" element={<LocalRun />} />
                <Route path="scan/:id" element={<ScanPage />} />
                <Route path="scan/:id/fix" element={<FixStudioPage />} />
                <Route path="history" element={<HistoryPage />} />
                <Route path="compare/:a/:b" element={<ComparePage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </ConfigProvider>
      </ToastProvider>
    </PrefsProvider>
  );
}
