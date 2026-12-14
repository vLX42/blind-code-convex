import "server-only";
import { ConvexHttpClient } from "convex/browser";

export function convexClient(): ConvexHttpClient {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new Error("NEXT_PUBLIC_CONVEX_URL is not set");
  return new ConvexHttpClient(url);
}

/** Shared secret that lets this server write scores and read hidden halves in Convex. */
export function renderServerKey(): string {
  const key = process.env.RENDER_SERVER_KEY;
  if (!key) throw new Error("RENDER_SERVER_KEY is not set");
  return key;
}
