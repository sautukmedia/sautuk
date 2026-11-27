// Builds a readable Error from a failed response. API errors are JSON with a
// string (or, for validation failures, string[]) message; proxies and gateways
// can answer with HTML or an empty body, which must not surface as a JSON
// parse error.
export async function responseError(res: Response, fallback: string): Promise<Error> {
  return new Error((await responseMessage(res)) || fallback);
}

export async function responseMessage(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    const message = body && typeof body === 'object' ? (body as { message?: unknown }).message : undefined;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message)) {
      const parts = message.filter((part): part is string => typeof part === 'string' && part.trim() !== '');
      if (parts.length) return parts.join(' ');
    }
  } catch {
    /* Not JSON: fall back to the caller's message. */
  }
  return null;
}
