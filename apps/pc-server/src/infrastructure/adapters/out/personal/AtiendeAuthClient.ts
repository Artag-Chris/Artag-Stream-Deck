import type { LocalPersonalConfigStore } from './LocalPersonalConfigStore.js';

export class AtiendeAuthClient {
  private refreshInFlight: Promise<boolean> | null = null;

  constructor(private readonly store: LocalPersonalConfigStore) {}

  async login(
    email: string,
    password: string
  ): Promise<{ ok: boolean; email?: string; error?: string }> {
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      return { ok: false, error: 'Correo y contraseña requeridos' };
    }
    const { atiendeUrl } = this.store.getData();
    try {
      const res = await fetch(`${atiendeUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        const msg = await safeErrorMessage(res, `Error de login (${res.status})`);
        return { ok: false, error: msg };
      }
      const data = (await res.json()) as {
        accessToken?: string;
        refreshToken?: string;
        user?: { email?: string };
      };
      if (!data.accessToken) {
        return { ok: false, error: 'Respuesta de login sin accessToken' };
      }
      const savedEmail = data.user?.email || cleanEmail;
      this.store.setTokens(savedEmail, data.accessToken, data.refreshToken || '');
      return { ok: true, email: savedEmail };
    } catch (err) {
      return { ok: false, error: (err as Error).message || 'No se pudo conectar a atiende' };
    }
  }

  logout(): void {
    this.store.clearTokens();
  }

  async tryRefresh(): Promise<boolean> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      const { atiendeUrl, refreshToken, email } = this.store.getData();
      if (!refreshToken) return false;
      try {
        const res = await fetch(`${atiendeUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            this.store.clearTokens();
          }
          return false;
        }
        const data = (await res.json()) as {
          accessToken?: string;
          refreshToken?: string;
        };
        if (!data.accessToken) return false;
        this.store.setTokens(email, data.accessToken, data.refreshToken || refreshToken);
        return true;
      } catch {
        return false;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async authorizedFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const buildHeaders = (token: string): Headers => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return headers;
    };

    let token = this.store.getData().accessToken;
    if (!token && this.store.getData().refreshToken) {
      const refreshed = await this.tryRefresh();
      if (refreshed) token = this.store.getData().accessToken;
    }

    let res = await fetch(url, {
      ...init,
      headers: buildHeaders(token),
      signal: init.signal ?? AbortSignal.timeout(15000),
    });

    if (res.status === 401 && this.store.getData().refreshToken) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        res = await fetch(url, {
          ...init,
          headers: buildHeaders(this.store.getData().accessToken),
          signal: init.signal ?? AbortSignal.timeout(15000),
        });
      }
    }

    return res;
  }
}

export async function safeErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const parsed = JSON.parse(text) as { message?: string | string[]; error?: string };
      if (Array.isArray(parsed.message)) return parsed.message.join(', ');
      if (typeof parsed.message === 'string' && parsed.message.trim()) return parsed.message;
      if (typeof parsed.error === 'string' && parsed.error.trim()) return parsed.error;
    } catch {
      return text.slice(0, 180);
    }
    return fallback;
  } catch {
    return fallback;
  }
}
