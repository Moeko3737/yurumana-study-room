// 「Googleでログイン」（OpenID Connect）。
// 受け取るのは、その人を見分けるための ID（sub）だけ。scope を openid だけにしているので、
// メールアドレスや本名、プロフィール写真は Google から送られてこない。

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export function googleEnabled(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

export function redirectUri(url) {
  return `${url.origin}/api/auth/google/callback`;
}

export function authUrl(env, url, state) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(url),
    response_type: "code",
    scope: "openid",
    state,
    prompt: "select_account",
  });
  return `${AUTH_URL}?${q}`;
}

function decodePart(part) {
  const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

// 認可コードを Google に渡して、その人の ID（sub）を受け取る。
// ID トークンはサーバーから Google へ直接（HTTPS で、秘密鍵つきで）取りに行くので、
// 中身の発行元・宛先・期限を確かめれば十分（OpenID Connect の仕様で認められているやり方）
export async function exchangeCode(env, url, code, fetchImpl = fetch) {
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(url),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error("token");
  const data = await res.json();
  const parts = String(data.id_token || "").split(".");
  if (parts.length !== 3) throw new Error("id_token");
  const claims = decodePart(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (!ISSUERS.includes(claims.iss)) throw new Error("iss");
  if (claims.aud !== env.GOOGLE_CLIENT_ID) throw new Error("aud");
  if (typeof claims.exp !== "number" || claims.exp < now - 60) throw new Error("exp");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("sub");
  return claims.sub;
}
