import { useSessions, type Audience, type TokenPair } from "./session-store";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:21101";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

const refreshing = new Map<Audience, Promise<boolean>>();

async function refresh(aud: Audience): Promise<boolean> {
  const current = useSessions.getState().sessions[aud];
  if (!current) return false;
  // De-duplicate concurrent refreshes: rotated refresh tokens are single-use.
  let p = refreshing.get(aud);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(`${API_URL}/api/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: current.refresh_token }),
        });
        if (!res.ok) {
          useSessions.getState().clear(aud);
          return false;
        }
        useSessions.getState().setSession(aud, (await res.json()) as TokenPair);
        return true;
      } catch {
        return false;
      } finally {
        refreshing.delete(aud);
      }
    })();
    refreshing.set(aud, p);
  }
  return p;
}

export async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as ErrorBody;
    return new ApiError(res.status, body.error.code, body.error.message, body.error.details);
  } catch {
    return new ApiError(res.status, "http_error", res.statusText || "Request failed");
  }
}

export async function rawFetch(path: string, init: RequestInit = {}, aud?: Audience, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = aud ? useSessions.getState().sessions[aud]?.access_token : undefined;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  if (res.status === 401 && aud && retry && (await refresh(aud))) {
    return rawFetch(path, init, aud, false);
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function request<T>(aud: Audience | undefined, path: string, init: RequestInit = {}): Promise<T> {
  const res = await rawFetch(path, init, aud);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** JSON body helper: `post(body)` -> RequestInit. */
export const post = (body?: unknown, headers?: Record<string, string>): RequestInit => ({
  method: "POST",
  body: body === undefined ? undefined : JSON.stringify(body),
  headers,
});
export const patch = (body: unknown): RequestInit => ({ method: "PATCH", body: JSON.stringify(body) });
export const del: RequestInit = { method: "DELETE" };

export const psp = <T>(path: string, init?: RequestInit) => request<T>("psp", `/api/psp${path}`, init);
export const staffApi = <T>(path: string, init?: RequestInit) => request<T>("staff", path, init);
export const bankApi = <T>(code: string, path: string, init?: RequestInit) =>
  request<T>(`bank:${code}`, `/api/bank/${code}${path}`, init);
export const publicApi = <T>(path: string, init?: RequestInit) => request<T>(undefined, path, init);

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

export async function logout(aud: Audience): Promise<void> {
  const s = useSessions.getState().sessions[aud];
  useSessions.getState().clear(aud);
  if (s) {
    try {
      await fetch(`${API_URL}/api/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: s.refresh_token }),
      });
    } catch {
      /* best effort */
    }
  }
}
