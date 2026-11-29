import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AiraApiError,
  clearUserScopedBrowserCaches,
  defaultApiClient,
} from '../services/apiClient';
import type {
  BackendAuthSessionResponse,
  BackendEmailAddressRequest,
  BackendLoginRequest,
  BackendPasswordResetConfirmRequest,
  BackendRegisterRequest,
  BackendUserResponse,
  BackendVerifyEmailRequest,
} from '../types/backend';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

interface AuthContextValue {
  user: BackendUserResponse | null;
  authStatus: AuthStatus;
  authError: string | null;
  clearAuthError: () => void;
  restoreSession: () => Promise<void>;
  register: (payload: BackendRegisterRequest) => Promise<boolean>;
  login: (payload: BackendLoginRequest) => Promise<boolean>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  verifyEmail: (payload: BackendVerifyEmailRequest) => Promise<boolean>;
  resendVerification: (payload: BackendEmailAddressRequest) => Promise<string | null>;
  requestPasswordReset: (payload: BackendEmailAddressRequest) => Promise<string | null>;
  confirmPasswordReset: (payload: BackendPasswordResetConfirmRequest) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<BackendUserResponse | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('loading');
  const [authError, setAuthError] = useState<string | null>(null);
  const authOpSeqRef = useRef<number>(0);
  const lastUserIdRef = useRef<string | null>(null);
  const initialRestoreInFlightRef = useRef<boolean>(false);

  const applyAuthenticatedSession = useCallback((session: BackendAuthSessionResponse | null) => {
    if (!session) {
      if (lastUserIdRef.current !== null) {
        clearUserScopedBrowserCaches();
        lastUserIdRef.current = null;
      }
      setUser(null);
      setAuthStatus('unauthenticated');
      return;
    }
    if (lastUserIdRef.current && lastUserIdRef.current !== session.user.id) {
      // Clear cached identifiers from any previous user account immediately.
      clearUserScopedBrowserCaches();
    }
    lastUserIdRef.current = session.user.id;
    setUser(session.user);
    setAuthStatus('authenticated');
    setAuthError(null);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  useEffect(() => {
    return defaultApiClient.onSessionChange((session) => {
      // Let restoreSession handle initial unauthenticated vs 404/503 unavailable status transitions.
      if (!session && initialRestoreInFlightRef.current) {
        return;
      }
      applyAuthenticatedSession(session);
    });
  }, [applyAuthenticatedSession]);

  const restoreSession = useCallback(async () => {
    const reqId = ++authOpSeqRef.current;
    const isInitialBoot = lastUserIdRef.current === null;
    if (isInitialBoot) {
      initialRestoreInFlightRef.current = true;
    }
    setAuthStatus((prev) => (prev === 'authenticated' ? prev : 'loading'));
    try {
      const session = await defaultApiClient.refreshSession();
      if (reqId !== authOpSeqRef.current) return;
      applyAuthenticatedSession(session);
    } catch (err) {
      if (reqId !== authOpSeqRef.current) return;
      defaultApiClient.setAccessToken(null);
      if (err instanceof AiraApiError && (err.isAuthDisabledInProduction || err.isNotFound)) {
        setUser(null);
        setAuthStatus('unavailable');
        return;
      }
      setUser(null);
      setAuthStatus('unauthenticated');
    } finally {
      if (isInitialBoot) {
        initialRestoreInFlightRef.current = false;
      }
    }
  }, [applyAuthenticatedSession]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const register = useCallback(
    async (payload: BackendRegisterRequest): Promise<boolean> => {
      const reqId = ++authOpSeqRef.current;
      setAuthError(null);
      try {
        const session = await defaultApiClient.register(payload);
        if (reqId !== authOpSeqRef.current) return false;
        applyAuthenticatedSession(session);
        return true;
      } catch (err) {
        if (reqId !== authOpSeqRef.current) return false;
        setAuthError(err instanceof Error ? err.message : 'Unable to register account.');
        return false;
      }
    },
    [applyAuthenticatedSession]
  );

  const login = useCallback(
    async (payload: BackendLoginRequest): Promise<boolean> => {
      const reqId = ++authOpSeqRef.current;
      setAuthError(null);
      try {
        const session = await defaultApiClient.login(payload);
        if (reqId !== authOpSeqRef.current) return false;
        applyAuthenticatedSession(session);
        return true;
      } catch (err) {
        if (reqId !== authOpSeqRef.current) return false;
        setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
        return false;
      }
    },
    [applyAuthenticatedSession]
  );

  const logout = useCallback(async () => {
    ++authOpSeqRef.current;
    try {
      await defaultApiClient.logout();
    } finally {
      clearUserScopedBrowserCaches();
      lastUserIdRef.current = null;
      setUser(null);
      setAuthStatus('unauthenticated');
      setAuthError(null);
    }
  }, []);

  const logoutAll = useCallback(async () => {
    ++authOpSeqRef.current;
    try {
      await defaultApiClient.logoutAll();
    } finally {
      clearUserScopedBrowserCaches();
      lastUserIdRef.current = null;
      setUser(null);
      setAuthStatus('unauthenticated');
      setAuthError(null);
    }
  }, []);

  const verifyEmail = useCallback(async (payload: BackendVerifyEmailRequest): Promise<boolean> => {
    setAuthError(null);
    try {
      const updated = await defaultApiClient.verifyEmail(payload);
      setUser((prev) => (prev && prev.id === updated.id ? updated : prev));
      return true;
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to verify email token.');
      return false;
    }
  }, []);

  const resendVerification = useCallback(
    async (payload: BackendEmailAddressRequest): Promise<string | null> => {
      setAuthError(null);
      try {
        const res = await defaultApiClient.resendVerification(payload);
        return res.message;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to resend verification email.');
        return null;
      }
    },
    []
  );

  const requestPasswordReset = useCallback(
    async (payload: BackendEmailAddressRequest): Promise<string | null> => {
      setAuthError(null);
      try {
        const res = await defaultApiClient.requestPasswordReset(payload);
        return res.message;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to request password reset.');
        return null;
      }
    },
    []
  );

  const confirmPasswordReset = useCallback(
    async (payload: BackendPasswordResetConfirmRequest): Promise<string | null> => {
      setAuthError(null);
      try {
        const res = await defaultApiClient.confirmPasswordReset(payload);
        clearUserScopedBrowserCaches();
        lastUserIdRef.current = null;
        defaultApiClient.setAccessToken(null);
        setUser(null);
        setAuthStatus('unauthenticated');
        return res.message;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to confirm password reset.');
        return null;
      }
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authStatus,
        authError,
        clearAuthError,
        restoreSession,
        register,
        login,
        logout,
        logoutAll,
        verifyEmail,
        resendVerification,
        requestPasswordReset,
        confirmPasswordReset,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
