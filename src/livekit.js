// LiveKit に入るための「入室券」（JWT）を作る。SDK を使わず Web Crypto だけで署名する。
// https://docs.livekit.io/home/get-started/authentication/

import { base64url } from "./crypto.js";

const enc = new TextEncoder();

function b64json(obj) {
  return base64url(enc.encode(JSON.stringify(obj)));
}

export async function livekitToken({ apiKey, apiSecret, room, identity, name, ttlSeconds = 60 * 60 }) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: apiKey,
    sub: identity,
    name,
    nbf: now - 10,
    exp: now + ttlSeconds,
    video: {
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: ["microphone"], // 音声だけ。カメラや画面共有は使わない
    },
  };
  const body = `${b64json(header)}.${b64json(payload)}`;
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return `${body}.${base64url(sig)}`;
}
