"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface OfflineItem {
  id: string;
  slug: string;
  name: string;
  poster?: string;
  episodeName?: string;
  episodeSlug?: string;
  quality: string;
  sourceUrl?: string;
  addedAt: number;
  progress: number;
  status: "queued" | "downloading" | "done" | "failed" | "canceled";
}

interface OfflineState {
  items: OfflineItem[];
  add: (
    item: Omit<OfflineItem, "id" | "addedAt" | "progress" | "status">,
  ) => string;
  remove: (id: string) => void;
  setProgress: (id: string, progress: number, status?: OfflineItem["status"]) => void;
  cancel: (id: string) => void;
  markDone: (id: string) => void;
  tick: () => void;
  clearDone: () => void;
  getById: (id: string) => OfflineItem | undefined;
}

export const useOfflineQueue = create<OfflineState>()(
  persist(
    (set, get) => ({
      items: [],
      add: (item) => {
        const id = `${item.slug}:${item.episodeSlug || "full"}`;
        const existing = get().items.find((x) => x.id === id);
        if (existing) {
          if (existing.status === "done") return id;
          set({
            items: get().items.map((x) =>
              x.id === id
                ? {
                    ...x,
                    status: "downloading",
                    progress: 0,
                    sourceUrl: item.sourceUrl || x.sourceUrl,
                  }
                : x,
            ),
          });
          return id;
        }
        set({
          items: [
            {
              ...item,
              id,
              addedAt: Date.now(),
              progress: 0,
              status: "downloading",
            },
            ...get().items,
          ].slice(0, 40),
        });
        return id;
      },
      remove: (id) => set({ items: get().items.filter((x) => x.id !== id) }),
      setProgress: (id, progress, status) => {
        set({
          items: get().items.map((x) =>
            x.id === id
              ? {
                  ...x,
                  progress: Math.max(0, Math.min(100, progress)),
                  status:
                    status ||
                    (progress >= 100
                      ? "done"
                      : progress > 0
                        ? "downloading"
                        : x.status),
                }
              : x,
          ),
        });
      },
      cancel: (id) => {
        set({
          items: get().items.map((x) =>
            x.id === id
              ? { ...x, status: "canceled", progress: 0 }
              : x,
          ),
        });
      },
      markDone: (id) => {
        set({
          items: get().items.map((x) =>
            x.id === id ? { ...x, status: "done", progress: 100 } : x,
          ),
        });
      },
      tick: () => {
        set({
          items: get().items.map((x) => {
            if (x.status !== "downloading" && x.status !== "queued") return x;
            const next = Math.min(100, x.progress + 6 + Math.floor(Math.random() * 10));
            return {
              ...x,
              status: next >= 100 ? "done" : "downloading",
              progress: next,
            };
          }),
        });
      },
      clearDone: () =>
        set({
          items: get().items.filter(
            (x) => x.status !== "done" && x.status !== "canceled",
          ),
        }),
      getById: (id) => get().items.find((x) => x.id === id),
    }),
    { name: "opus-offline-queue-v1" },
  ),
);

/** Luôn lưu với đuôi .mp4 (bỏ .m3u8 / đuôi lạ). */
export function ensureMp4FileName(name: string): string {
  const cleaned = (name || "opus-video")
    .replace(/[^\w.\-() \[\]\u00C0-\u024F\u1E00-\u1EFF]+/gi, "_")
    .replace(/\.m3u8$/i, "")
    .replace(/\.ts$/i, "")
    .replace(/\.mpd$/i, "")
    .trim();
  const base = cleaned.replace(/\.mp4$/i, "") || "opus-video";
  return `${base}.mp4`;
}

function isLikelyPlaylist(text: string): boolean {
  const head = text.slice(0, 400).toUpperCase();
  return head.includes("#EXTM3U") || head.includes("#EXT-X-");
}

function isLikelyVideoBlob(blob: Blob, contentType: string): boolean {
  const ct = (contentType || blob.type || "").toLowerCase();
  if (ct.includes("mpegurl") || ct.includes("application/vnd.apple")) return false;
  if (ct.includes("video/") || ct.includes("mp4") || ct.includes("octet-stream")) return true;
  if (blob.size > 512_000) return true;
  return false;
}

/** Thử đổi URL HLS sang file mp4 trực tiếp nếu CDN hỗ trợ. */
function candidateMp4Urls(source: string): string[] {
  const out: string[] = [];
  const add = (u: string) => {
    if (u && !out.includes(u)) out.push(u);
  };
  add(source);
  try {
    const u = new URL(source);
    const path = u.pathname;
    if (/\.m3u8$/i.test(path)) {
      u.pathname = path.replace(/\.m3u8$/i, ".mp4");
      add(u.toString());
      u.pathname = path.replace(/\.m3u8$/i, "/index.mp4");
      add(u.toString());
    }
    if (/\.mpd$/i.test(path)) {
      u.pathname = path.replace(/\.mpd$/i, ".mp4");
      add(u.toString());
    }
  } catch {
    add(source.replace(/\.m3u8(\?|$)/i, ".mp4$1"));
  }
  return out;
}

/**
 * Tải nguồn video và lưu file .mp4.
 * Ưu tiên URL/mp4 thật; tránh lưu playlist m3u8 dưới tên mp4.
 */
export async function tryDownloadSource(
  url: string,
  fileName: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<"saved" | "opened" | "failed"> {
  if (!url) return "failed";
  const mp4Name = ensureMp4FileName(fileName);
  const candidates = candidateMp4Urls(url);

  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, {
        mode: "cors",
        credentials: "omit",
        signal,
      });
      if (!res.ok) continue;

      const contentType = res.headers.get("content-type") || "";
      const total = Number(res.headers.get("content-length") || 0);

      if (!res.body) {
        const blob = await res.blob();
        if (isLikelyPlaylist(await blob.slice(0, 200).text().catch(() => ""))) {
          continue;
        }
        if (!isLikelyVideoBlob(blob, contentType) && candidates.length > 1 && candidate !== url) {
          continue;
        }
        onProgress?.(1);
        triggerSave(
          new Blob([blob], { type: "video/mp4" }),
          mp4Name,
        );
        return "saved";
      }

      const reader = res.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.length;
          if (total > 0) onProgress?.(Math.min(0.99, received / total));
          else onProgress?.(Math.min(0.95, received / (received + 500_000)));
        }
      }

      const blob = new Blob(chunks, {
        type: contentType || "application/octet-stream",
      });

      // Playlist m3u8 nhỏ → bỏ qua, thử candidate khác
      if (blob.size < 64_000) {
        const peek = await blob.slice(0, 400).text().catch(() => "");
        if (isLikelyPlaylist(peek)) continue;
      }

      if (
        !isLikelyVideoBlob(blob, contentType) &&
        /\.m3u8/i.test(candidate) &&
        candidates.some((c) => c !== candidate)
      ) {
        continue;
      }

      onProgress?.(1);
      triggerSave(new Blob([blob], { type: "video/mp4" }), mp4Name);
      return "saved";
    } catch {
      if (signal?.aborted) return "failed";
      continue;
    }
  }

  // Fallback: mở tab / gắn download .mp4
  try {
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.download = mp4Name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onProgress?.(1);
    return "opened";
  } catch {
    return "failed";
  }
}

function triggerSave(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = ensureMp4FileName(fileName);
  a.type = "video/mp4";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}
