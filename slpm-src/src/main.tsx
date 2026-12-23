import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import App from './App';
import { LoginPage } from './pages/LoginPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { CustomerPortalPage } from './pages/CustomerPortalPage';
import { AuthProvider } from './context/AuthContext';
import { QueryProvider } from './context/QueryProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <QueryProvider>
          <AuthProvider>
            <Routes>
              {/* 公开路由 */}
              <Route path="/login" element={<LoginPage />} />
              {/* P4-2：密码重置页（免登录） */}
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              {/* R3.4：客户门户（token 寻址免登录，亮色独立布局，不在 MainLayout 壳内） */}
              <Route path="/p/:token" element={<CustomerPortalPage />} />
              {/* 其余全部走 App（内含 RequireAuth 守卫） */}
              <Route path="/*" element={<App />} />
            </Routes>
          </AuthProvider>
        </QueryProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
