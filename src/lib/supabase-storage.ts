import "server-only";

/**
 * Supabase Storage (file storage, 1 GB free, separate from the 0.5 GB database) through its REST API.
 * Uses the project URL and secret key that Vercel's Supabase integration sets (SUPA_SUPABASE_URL,
 * SUPA_SUPABASE_SECRET_KEY), or SUPABASE_URL / SUPABASE_SECRET_KEY. Buckets created here are private: only the
 * secret key can read them.
 */
const cfg = () => {
  const env = process.env;
  const url = (env.SUPABASE_URL ?? env.SUPA_SUPABASE_URL)?.replace(/\/+$/, "");
  const key = env.SUPABASE_SECRET_KEY ?? env.SUPA_SUPABASE_SECRET_KEY ?? env.SUPA_SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
};

export const storageConfigured = () => cfg() != null;

async function call(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}) {
  const c = cfg();
  if (!c) throw new Error("Supabase Storage is not configured (SUPA_SUPABASE_URL, SUPA_SUPABASE_SECRET_KEY)");
  return fetch(`${c.url}/storage/v1/${path}`, {
    method,
    body,
    headers: { apikey: c.key, Authorization: `Bearer ${c.key}`, ...headers },
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
}

const fail = async (what: string, res: Response) => new Error(`Supabase Storage ${what}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);

/** Creates the bucket (private) if it is not there yet. */
export async function ensureBucket(bucket: string) {
  const res = await call("GET", `bucket/${bucket}`);
  if (res.ok) return;
  const made = await call("POST", "bucket", JSON.stringify({ id: bucket, name: bucket, public: false }), { "Content-Type": "application/json" });
  if (!made.ok) throw await fail(`create bucket ${bucket}`, made);
}

/** Uploads (or replaces) a file. */
export async function putFile(bucket: string, path: string, data: Buffer, contentType: string) {
  const res = await call("POST", `object/${bucket}/${path}`, new Uint8Array(data), { "Content-Type": contentType, "x-upsert": "true" });
  if (!res.ok) throw await fail(`upload ${path}`, res);
}

/** Downloads a file. */
export async function getFile(bucket: string, path: string): Promise<Buffer> {
  const res = await call("GET", `object/authenticated/${bucket}/${path}`);
  if (!res.ok) throw await fail(`download ${path}`, res);
  return Buffer.from(await res.arrayBuffer());
}
