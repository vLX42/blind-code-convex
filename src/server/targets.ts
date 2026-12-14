import "server-only";
import { createHash } from "node:crypto";
import { UTApi } from "uploadthing/server";

// Target images: rendered from the reference solution at seed time, uploaded
// through the existing uploadthing setup, and cached in memory for scoring.

const pngByUrl = new Map<string, Promise<Buffer>>();
const urlByHash = new Map<string, string>();

/** The target PNG for a level (cached per server instance). */
export function getTargetPng(url: string): Promise<Buffer> {
  let p = pngByUrl.get(url);
  if (!p) {
    p = fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`Target image ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    });
    p.catch(() => pngByUrl.delete(url));
    pngByUrl.set(url, p);
  }
  return p;
}

/**
 * Upload a target PNG and return its public URL. Content-addressed: the same
 * image is uploaded once per server instance and shared by every game.
 */
export async function uploadTarget(png: Buffer, name: string): Promise<string> {
  const hash = createHash("sha256").update(png).digest("hex").slice(0, 16);
  const cached = urlByHash.get(hash);
  if (cached) return cached;

  const utapi = new UTApi();
  const file = new File([new Uint8Array(png)], `${name}-${hash}.png`, { type: "image/png" });
  const res = await utapi.uploadFiles(file);
  const url = res.data?.ufsUrl;
  if (!url) throw new Error(`Target upload failed: ${res.error?.message ?? "no url"}`);
  urlByHash.set(hash, url);
  pngByUrl.set(url, Promise.resolve(png));
  return url;
}
