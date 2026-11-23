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
  progress: number; // 0-100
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

/** Try open/save source URL (m3u8/mp4). Browsers block bulk HLS; we still fetch blob when possible. */
export async function tryDownloadSource(
  url: string,
  fileName: string,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<"saved" | "opened" | "failed"> {
  if (!url) return "failed";
  try {
    const res = await fetch(url, {
      mode: "cors",
      credentials: "omit",
      signal,
    });
    if (!res.ok) throw new Error(String(res.status));
    const total = Number(res.headers.get("content-length") || 0);
    if (!res.body) {
      const blob = await res.blob();
      onProgress?.(1);
      triggerSave(blob, fileName);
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
    onProgress?.(1);
    const blob = new Blob(chunks, {
      type: res.headers.get("content-type") || "application/octet-stream",
    });
    triggerSave(blob, fileName);
    return "saved";
  } catch {
    try {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      onProgress?.(1);
      return "opened";
    } catch {
      return "failed";
    }
  }
}

function triggerSave(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = fileName.replace(/[^\w.\-() ]+/g, "_") || "opus-video";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}
