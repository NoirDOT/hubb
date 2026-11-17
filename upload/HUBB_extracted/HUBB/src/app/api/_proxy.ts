/** Proxy to Python engine with error fallback for all new features. */
const PYTHON = process.env.PYTHON_ENGINE_URL || 'http://localhost:8001';

function proxy(path: string) {
  return async (req: Request) => {
    try {
      const body = await req.json();
      const res = await fetch(`${PYTHON}/api/python${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('pdf')) {
          return new Response(await res.blob(), { headers: { 'content-type': 'application/pdf', 'content-disposition': res.headers.get('content-disposition') || '' } });
        }
        return Response.json(await res.json());
      }
      return Response.json({ detail: 'Python engine unavailable' }, { status: 503 });
    } catch {
      return Response.json({ detail: 'Python engine not running. Start FastAPI on port 8001.' }, { status: 503 });
    }
  };
}

export { proxy };
