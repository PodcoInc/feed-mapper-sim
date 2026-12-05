import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { ConfirmProvider } from './components/ui/Confirm';
import { SimProvider } from './context/SimContext';
import { ThemeProvider } from './context/ThemeContext';
import { AppLayout } from './layout/AppLayout';
import { Layout } from './layout/Layout';
import DevicesPage from './pages/DevicesPage';
import SitesPage from './pages/SitesPage';
import InstallPage from './pages/app/InstallPage';
import RunPage from './pages/app/RunPage';
import RunsPage from './pages/app/RunsPage';
import RunProgress from './pages/app/RunProgress';
import RunResultsPage from './pages/app/RunResultsPage';
import SettleList from './pages/app/SettleList';
import StartSheet from './pages/app/StartSheet';
import TailPage from './pages/app/TailPage';
import { SiteLayout } from './app/SiteLayout';
import SitePage from './pages/app/SitePage';
import SignInPage from './pages/app/SignInPage';
import SitesListPage from './pages/app/SitesListPage';
import SourcesPage from './pages/SourcesPage';
import UsersPage from './pages/UsersPage';
import './index.css';

const router = createBrowserRouter([
  // The simulator: sidebar and top bar, like the portal's Feed Mapping.
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/sites" replace /> },
      { path: 'sites', element: <SitesPage /> },
      { path: 'sites/:site', element: <SitesPage /> },
      { path: 'sources', element: <SourcesPage /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'users', element: <UsersPage /> },
      { path: 'users/:user', element: <UsersPage /> },
    ],
  },
  // The app, as a field user sees it, like the portal's Feed Operation.
  {
    path: '/app',
    element: <AppLayout />,
    children: [
      { index: true, element: <SignInPage /> },
      { path: 'u/:user/sites', element: <SitesListPage /> },
      {
        // One WebSocket for the whole site, however its pages are changed.
        path: 'u/:user/sites/:site',
        element: <SiteLayout />,
        children: [
          { index: true, element: <SitePage /> },
          // Install (F, the list; with ?end= or ?mac= its steps), Measure (B) and its progress (C).
          { path: 'install', element: <InstallPage /> },
          { path: 'measure', element: <StartSheet /> },
          { path: 'measure/:runId', element: <RunProgress /> },
          { path: 'settle', element: <SettleList /> },
          { path: 'runs', element: <RunsPage /> },
          { path: 'runs/:runId', element: <RunPage /> },
          { path: 'runs/:runId/results', element: <RunResultsPage /> },
          // The old Results page: what is left to settle.
          { path: 'results', element: <Navigate to="../settle" replace /> },
          { path: 'tails/:tailId', element: <TailPage /> },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/sites" replace /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <SimProvider>
        <ConfirmProvider>
          <RouterProvider router={router} />
        </ConfirmProvider>
      </SimProvider>
    </ThemeProvider>
  </StrictMode>,
);
