import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { SimProvider } from './context/SimContext';
import { ThemeProvider } from './context/ThemeContext';
import { Layout } from './layout/Layout';
import DevicesPage from './pages/DevicesPage';
import SourcesPage from './pages/SourcesPage';
import './index.css';

const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/devices" replace /> },
      { path: 'devices', element: <DevicesPage /> },
      { path: 'sources', element: <SourcesPage /> },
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
