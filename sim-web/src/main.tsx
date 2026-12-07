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
import RunScreen from './pages/app/RunScreen';
import RunsPage from './pages/app/RunsPage';
import SettleList from './pages/app/SettleList';
import AppDevicesPage from './pages/app/DevicesPage';
import { SiteLayout, ToSite } from './app/SiteLayout';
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
          // The map; Measure (B) and a cable end's install steps open over it (?measure=1, ?end=, ?mac=).
          { index: true, element: <SitePage /> },
          // Install (F): the site's cable ends; the steps open over it (?end=, ?mac=).
          { path: 'install', element: <InstallPage /> },
          { path: 'measure', element: <ToSite search="?measure=1" /> },
          // One run, start to results, at one address (progress, then its results in place).
          { path: 'runs/:runId', element: <RunScreen /> },
          { path: 'measure/:runId', element: <ToSite run /> },
          { path: 'runs/:runId/results', element: <ToSite run /> },
          { path: 'settle', element: <SettleList /> },
          { path: 'runs', element: <RunsPage /> },
          // The site's devices: search, filters, a device's sheet (watch over the site's WebSocket).
          { path: 'devices', element: <AppDevicesPage /> },
          // The old Results page: what is left to settle.
          { path: 'results', element: <Navigate to="../settle" replace /> },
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
