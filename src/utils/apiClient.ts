export const AUTH_EXPIRED_EVENT = 'benhermes:auth-expired';

let memoryAuthToken: string | null = null;

export function getStoredAuthToken(): string | null {
  return memoryAuthToken;
}

export function setStoredAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export async function apiRequest<T = any>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    keepalive?: boolean;
  } = {}
): Promise<T> {
  const token = getStoredAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    method: options.method || 'GET',
    headers,
    credentials: 'same-origin',
    keepalive: options.keepalive,
    body:
      options.body !== undefined
        ? typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body)
        : undefined,
  });

  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/me') {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(AUTH_EXPIRED_EVENT, {
          detail: { path, message: data?.erro || 'Sessão expirada.' },
        })
      );
    }
  }
  if (!response.ok) {
    throw new Error(data?.erro || `Erro HTTP ${response.status}`);
  }
  return data as T;
}
