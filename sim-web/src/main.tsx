import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { SimProvider } from './context/SimContext';
import { ThemeProvider } from './context/ThemeContext';
import { Layout } from './layout/Layout';
import DevicesPage from './pages/DevicesPage';
import HomePage from './pages/HomePage';
import SiteDetailPage from './pages/SiteDetailPage';
import SitesPage from './pages/SitesPage';
import InstallPage from './pages/app/InstallPage';
import RunPage from './pages/app/RunPage';
import RunsPage from './pages/app/RunsPage';
import ResultsPage from './pages/app/ResultsPage';
import SitePage from './pages/app/SitePage';
import SourcesPage from './pages/SourcesPage';
import './index.css';

const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'sites', element: <SitesPage /> },
      { path: 'sites/:site', element: <SiteDetailPage /> },
      { path: 'u/:user/sites/:site', element: <SitePage /> },
      { path: 'u/:user/sites/:site/install', element: <InstallPage /> },
      { path: 'u/:user/sites/:site/runs', element: <RunsPage /> },
      { path: 'u/:user/sites/:site/runs/:runId', element: <RunPage /> },
      { path: 'u/:user/sites/:site/results', element: <ResultsPage /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'sources', element: <SourcesPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <SimProvider>
        <RouterProvider router={router} />
      </SimProvider>
    </ThemeProvider>
  </StrictMode>,
);
