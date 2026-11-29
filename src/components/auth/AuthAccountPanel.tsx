import React, { useState } from 'react';
import { MaterialIcon } from '../common/MaterialIcon';
import { useAuth } from '../../context/AuthContext';

interface AuthAccountPanelProps {
  compact?: boolean;
  onAuthenticated?: () => void;
}

type AuthPanelMode = 'login' | 'register' | 'verify' | 'reset_request' | 'reset_confirm';

export const AuthAccountPanel: React.FC<AuthAccountPanelProps> = ({
  compact = false,
  onAuthenticated,
}) => {
  const {
    user,
    authStatus,
    authError,
    clearAuthError,
    register,
    login,
    logout,
    logoutAll,
    verifyEmail,
    resendVerification,
    requestPasswordReset,
    confirmPasswordReset,
  } = useAuth();

  const [mode, setMode] = useState<AuthPanelMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (next: AuthPanelMode) => {
    clearAuthError();
    setStatusMessage(null);
    setMode(next);
  };

  if (authStatus === 'unavailable') {
    return (
      <div className="rounded-xl bg-surface-container-low p-space-md flex items-start gap-space-sm">
        <MaterialIcon name="lock" className="text-xl text-outline shrink-0 mt-0.5" />
        <div className="flex flex-col gap-1">
          <span className="font-label-md text-label-md font-semibold text-on-surface">
            Authentication Disabled on Server
          </span>
          <span className="font-body-sm text-body-sm text-on-surface-variant">
            Production accounts and persisted household/impact routes require server authentication
            configuration. Environmental snapshots and Demo mode remain available.
          </span>
        </div>
      </div>
    );
  }

  if (authStatus === 'loading') {
    return (
      <div className="rounded-xl bg-surface-container-low p-space-md font-body-sm text-body-sm text-on-surface-variant">
        Checking account session...
      </div>
    );
  }

  if (authStatus === 'authenticated' && user) {
    return (
      <div className="rounded-xl bg-surface-container-lowest p-space-md shadow-sm flex flex-col gap-space-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-sm">
          <div className="flex flex-col gap-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-label-md text-label-md font-semibold text-on-surface truncate">
                {user.display_name}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full font-label-sm text-label-sm ${
                  user.is_verified
                    ? 'bg-secondary-container text-on-secondary-fixed-variant'
                    : 'bg-surface-container text-on-surface-variant'
                }`}
              >
                {user.is_verified ? 'Email Verified' : 'Verification Pending'}
              </span>
            </div>
            <span className="font-body-sm text-body-sm text-on-surface-variant truncate">
              {user.email}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void logout().finally(() => setBusy(false));
              }}
              className="px-space-md py-1.5 rounded-full bg-surface-container text-on-surface font-label-sm text-label-sm hover:bg-surface-container-high transition-colors"
            >
              Sign Out
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void logoutAll().finally(() => setBusy(false));
              }}
              className="px-space-md py-1.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-label-sm hover:bg-surface-container-high transition-colors"
            >
              Revoke All Sessions
            </button>
          </div>
        </div>

        {!user.is_verified && (
          <div className="rounded-lg bg-surface-container-low p-space-sm flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-label-sm text-label-sm text-on-surface-variant">
                Verify your email using a token from your inbox:
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void resendVerification({ email: user.email }).then((msg) => {
                    if (msg) setStatusMessage(msg);
                    setBusy(false);
                  });
                }}
                className="font-label-sm text-label-sm text-primary underline"
              >
                Resend token
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!tokenInput.trim()) return;
                setBusy(true);
                void verifyEmail({ token: tokenInput.trim() }).then((ok) => {
                  if (ok) {
                    setTokenInput('');
                    setStatusMessage('Email verified.');
                  }
                  setBusy(false);
                });
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste verification token"
                className="flex-1 bg-surface-container-lowest rounded-lg px-3 py-1.5 font-body-sm text-body-sm text-on-surface focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 rounded-lg bg-primary-container text-on-primary font-label-sm text-label-sm"
              >
                Verify
              </button>
            </form>
          </div>
        )}

        {authError && (
          <p className="font-body-sm text-body-sm text-error">{authError}</p>
        )}
        {statusMessage && (
          <p className="font-body-sm text-body-sm text-secondary">{statusMessage}</p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl bg-surface-container-lowest ${
        compact ? 'p-space-md' : 'p-space-lg'
      } shadow-sm flex flex-col gap-space-md`}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex flex-col">
          <span className="font-label-sm text-label-sm uppercase tracking-wider text-secondary">
            Account Access
          </span>
          <h3 className="font-headline-sm text-headline-sm text-on-surface">
            {mode === 'login'
              ? 'Sign in to Aira'
              : mode === 'register'
              ? 'Create Aira account'
              : mode === 'verify'
              ? 'Verify email token'
              : mode === 'reset_request'
              ? 'Request password reset'
              : 'Set new password'}
          </h3>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${
              mode === 'login'
                ? 'bg-primary-container text-on-primary'
                : 'bg-surface-container text-on-surface-variant'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('register')}
            className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${
              mode === 'register'
                ? 'bg-primary-container text-on-primary'
                : 'bg-surface-container text-on-surface-variant'
            }`}
          >
            Register
          </button>
          <button
            type="button"
            onClick={() => switchMode('reset_request')}
            className={`px-2.5 py-1 rounded-full font-label-sm text-label-sm ${
              mode === 'reset_request' || mode === 'reset_confirm'
                ? 'bg-primary-container text-on-primary'
                : 'bg-surface-container text-on-surface-variant'
            }`}
          >
            Reset
          </button>
        </div>
      </div>

      {authError && (
        <div className="rounded-lg bg-error-container/70 text-on-error-container px-3 py-2 font-body-sm text-body-sm">
          {authError}
        </div>
      )}
      {statusMessage && (
        <div className="rounded-lg bg-secondary-container/70 text-on-secondary-fixed-variant px-3 py-2 font-body-sm text-body-sm">
          {statusMessage}
        </div>
      )}

      {(mode === 'login' || mode === 'register') && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            setStatusMessage(null);
            if (mode === 'register') {
              void register({
                email: email.trim(),
                password,
                display_name: displayName.trim(),
              }).then((ok) => {
                setBusy(false);
                if (ok) {
                  setPassword('');
                  onAuthenticated?.();
                }
              });
            } else {
              void login({ email: email.trim(), password }).then((ok) => {
                setBusy(false);
                if (ok) {
                  setPassword('');
                  onAuthenticated?.();
                }
              });
            }
          }}
          className="flex flex-col gap-space-sm"
        >
          <div
            className={`grid grid-cols-1 ${
              !compact ? (mode === 'register' ? 'md:grid-cols-3' : 'md:grid-cols-2') : ''
            } gap-space-sm`}
          >
            {mode === 'register' && (
              <input
                type="text"
                required
                minLength={1}
                maxLength={64}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display name"
                className="min-w-0 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
              />
            )}
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              className="min-w-0 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={mode === 'register' ? 12 : 1}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'Password (min 12 characters)' : 'Password'}
              className="min-w-0 bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => switchMode('verify')}
              className="font-label-sm text-label-sm text-on-surface-variant underline"
            >
              Have a verification token?
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-space-lg py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md hover:bg-secondary transition-colors"
            >
              {busy ? 'Please wait...' : mode === 'register' ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </form>
      )}

      {mode === 'verify' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void verifyEmail({ token: tokenInput.trim() }).then((ok) => {
              setBusy(false);
              if (ok) {
                setTokenInput('');
                setStatusMessage('Email verified. You can now sign in.');
                setMode('login');
              }
            });
          }}
          className="flex flex-col gap-space-sm"
        >
          <input
            type="text"
            required
            minLength={16}
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Paste verification token"
            className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className="self-end px-space-lg py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md"
          >
            Verify Email
          </button>
        </form>
      )}

      {mode === 'reset_request' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void requestPasswordReset({ email: email.trim() }).then((msg) => {
              setBusy(false);
              if (msg) {
                setStatusMessage(msg);
                setMode('reset_confirm');
              }
            });
          }}
          className="flex flex-col gap-space-sm"
        >
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Account email"
            className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
          />
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => switchMode('reset_confirm')}
              className="font-label-sm text-label-sm text-on-surface-variant underline"
            >
              Already have reset token?
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-space-lg py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md"
            >
              Send Reset Link
            </button>
          </div>
        </form>
      )}

      {mode === 'reset_confirm' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setBusy(true);
            void confirmPasswordReset({
              token: tokenInput.trim(),
              new_password: password,
            }).then((msg) => {
              setBusy(false);
              if (msg) {
                setTokenInput('');
                setPassword('');
                setStatusMessage(msg);
                setMode('login');
              }
            });
          }}
          className="flex flex-col gap-space-sm"
        >
          <input
            type="text"
            required
            minLength={16}
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="Reset token"
            className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={12}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="New password (min 12 characters)"
            className="bg-surface-container-low rounded-lg px-3 py-2 font-body-sm text-body-sm text-on-surface focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className="self-end px-space-lg py-2 rounded-full bg-primary-container text-on-primary font-label-md text-label-md"
          >
            Update Password
          </button>
        </form>
      )}
    </div>
  );
};
