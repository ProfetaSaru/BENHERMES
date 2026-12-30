import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { AuthUser, ROLE_LABELS } from '../../types/auth';

export const POST_LOGIN_MIN_DURATION_MS = 1200;
export const POST_LOGIN_MAX_DURATION_MS = 4500;
export const POST_LOGIN_EXIT_DURATION_MS = 300;

export interface PostLoginLoadingScreenProps {
  user: AuthUser;
  isDataReady: boolean;
  isExiting: boolean;
}

function getUserFirstName(user: AuthUser): string {
  const raw = (user.displayName || user.username || '').trim();
  if (!raw) return 'Usuário';
  return raw.split(/\s+/)[0];
}

export const PostLoginLoadingScreen: React.FC<PostLoginLoadingScreenProps> = ({
  user,
  isDataReady,
  isExiting,
}) => {
  const [step, setStep] = useState<0 | 1 | 2>(0);

  useEffect(() => {
    const stepOneTimer = window.setTimeout(() => {
      setStep((prev) => (prev < 1 ? 1 : prev));
    }, 350);

    const stepTwoTimer = window.setTimeout(() => {
      setStep(2);
    }, 800);

    return () => {
      window.clearTimeout(stepOneTimer);
      window.clearTimeout(stepTwoTimer);
    };
  }, [user.id]);

  const effectiveStep: 0 | 1 | 2 = isExiting ? 2 : isDataReady && step >= 1 ? 2 : step;

  const progressPercent = effectiveStep === 0 ? 32 : effectiveStep === 1 ? 70 : 100;

  const statusText =
    effectiveStep === 0
      ? 'Autenticação confirmada...'
      : effectiveStep === 1
        ? 'Carregando seus rascunhos e preferências...'
        : 'Preparando seu painel...';

  const firstName = getUserFirstName(user);
  const roleLabel = ROLE_LABELS[user.role] || user.role;

  return (
    <div
      className={`post-login-overlay${isExiting ? ' is-exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Carregando ambiente BENHERMES"
    >
      <div className="post-login-card">
        <div className="post-login-brand-wrap" aria-hidden="true">
          <div className="post-login-spinner-ring" />
          <div className="login-brand-badge post-login-brand-badge">
            <ShieldCheck size={28} />
          </div>
        </div>

        <h1 className="post-login-title">BENHERMES</h1>

        <p className="post-login-greeting">
          Bem-vindo(a), <strong>{firstName}</strong>
        </p>

        <span className="post-login-role">{roleLabel}</span>

        <div
          className="post-login-progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
        >
          <div
            className="post-login-progress-bar"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <p className="post-login-status">{statusText}</p>
      </div>
    </div>
  );
};
