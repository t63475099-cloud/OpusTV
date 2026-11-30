"use client";

import { useWatchLaterStore } from "@/lib/watchLater";

import AmbientGlow from "@/components/AmbientGlow";
import FloatingReactions from "@/components/FloatingReactions";
import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Player from "./Player";
import { getImageUrl } from "@/lib/api";
import type { Movie, Server, MovieListItem } from "@/lib/types";
import { sanitizeHtml } from "@/lib/sanitize";
import { useFavoritesStore } from "@/lib/favorites";
import { useHistoryStore } from "@/lib/history";
import VideoSocial from "@/components/VideoSocial";
import RelatedInfinite from "@/components/RelatedInfinite";
import { useEventStore } from "@/lib/eventCoins";
import { useOfflineQueue, tryDownloadSource } from "@/lib/offlineQueue";
import ProgressDownloadButton from "@/components/download/ProgressDownloadButton";
import { useSettingsStore } from "@/lib/settings";
import { pickBestServerIndex } from "@/lib/i18n/messages";
import type { LocaleCode } from "@/lib/i18n/types";
import {
  Copy,
  ExternalLink,
  Check,
  Heart,
  Share2,
  Download,
  Clapperboard,
  X,
} from "lucide-react";

interface WatchPageClientProps {
  movie: Movie;
  episodes: Server[];
  related?: MovieListItem[];
  categorySlug?: string;
}

function isDubServer(name: string) {
  const n = name.toLowerCase();
  return (
    n.includes("lồng") ||
    n.includes("long") ||
    n.includes("thuyết") ||
    n.includes("thuyet") ||
    n.includes("tm") ||
    n.includes("lt")
  );
}

function findEpisodeIndex(server: Server | undefined, epSlug: string | null) {
  if (!server || !epSlug) return 0;
  const i = server.server_data.findIndex(
    (e) => e.slug === epSlug || e.name === epSlug
  );
  return i >= 0 ? i : 0;
}

export default function WatchPageClient({
  movie,
  episodes,
  related = [],
  categorySlug = "phim-moi-cap-nhat",
}: WatchPageClientProps) {
  const historyItem = useHistoryStore((s) => s.getBySlug(movie.slug));
  const uiLanguage = useSettingsStore((s) => (s.settings.language || "vi") as LocaleCode);

  const defaultServerIdx = useMemo(() => {
    const fromHist =
      historyItem?.server != null
        ? episodes.findIndex((s) => s.server_name === historyItem.server)
        : -1;
    if (fromHist >= 0) return fromHist;
    // Ưu tiên server khớp ngôn ngữ UI (Engsub, Chinese, Vietsub…)
    const byLang = pickBestServerIndex(episodes, uiLanguage);
    if (byLang > 0 || (byLang === 0 && episodes[0])) {
      const scoreTry = pickBestServerIndex(episodes, uiLanguage);
      // nếu có match rõ ràng hơn index 0 khi locale không phải vi
      if (uiLanguage !== "vi") return scoreTry;
    }
    const dub = episodes.findIndex((s) => isDubServer(s.server_name));
    if (uiLanguage === "vi" && dub >= 0) return dub;
    return pickBestServerIndex(episodes, uiLanguage);
  }, [episodes, historyItem?.server, uiLanguage]);

  const [serverIdx, setServerIdx] = useState(defaultServerIdx);
  useEffect(() => {
    setServerIdx(defaultServerIdx);
  }, [defaultServerIdx, uiLanguage]);
  const [epIdx, setEpIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const [reportMsg, setReportMsg] = useState("");
  const laterHas = useWatchLaterStore((s) => s.has(movie.slug));
  const laterAdd = useWatchLaterStore((s) => s.add);
  const laterRemove = useWatchLaterStore((s) => s.remove);
  const [theater, setTheater] = useState(false);
  const [resumed, setResumed] = useState(false);

  const toggleFav = useFavoritesStore((s) => s.toggle);
  const isFav = useFavoritesStore((s) => s.isFav(movie.slug));

  // Khôi phục tập/server từ URL ?ep= & ?server= hoặc lịch sử
  useEffect(() => {
    if (typeof window === "undefined" || resumed) return;
    const sp = new URLSearchParams(window.location.search);
    const epQ = sp.get("ep");
    const serverQ = sp.get("server");

    let sIdx = serverIdx;
    if (serverQ) {
      const i = episodes.findIndex((s) => s.server_name === serverQ);
      if (i >= 0) sIdx = i;
    } else if (historyItem?.server) {
      const i = episodes.findIndex((s) => s.server_name === historyItem.server);
      if (i >= 0) sIdx = i;
    }
    setServerIdx(sIdx);

    const server = episodes[sIdx] || episodes[0];
    const epSlug = epQ || historyItem?.episodeSlug || null;
    setEpIdx(findEpisodeIndex(server, epSlug));
    setResumed(true);
  }, [episodes, historyItem, resumed, serverIdx]);

  // Khóa body khi theater
  useEffect(() => {
    if (!theater) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [theater]);

  const currentServer = episodes[serverIdx] || episodes[0];
  const currentEpisodes = currentServer?.server_data || [];
  const currentEpisode = currentEpisodes[epIdx] || currentEpisodes[0];
  const nextEpisode = currentEpisodes[epIdx + 1] || null;
  const rawM3u8 = (currentEpisode?.link_m3u8 || "").trim();
  const rawEmbed = (currentEpisode?.link_embed || "").trim();
  const m3u8 = rawM3u8
    ? rawM3u8.startsWith("http://")
      ? "https://" + rawM3u8.slice(7)
      : rawM3u8
    : "";
  const embedUrl = rawEmbed
    ? rawEmbed.startsWith("http://")
      ? "https://" + rawEmbed.slice(7)
      : rawEmbed
    : "";
  const poster = getImageUrl(movie.poster_url || movie.thumb_url);

  const tryNextServer = () => {
    if (episodes.length <= 1) return;
    const next = (serverIdx + 1) % episodes.length;
    switchServer(next);
  };

  const switchServer = useCallback(
    (idx: number) => {
      const prevName = currentEpisode?.name;
      setServerIdx(idx);
      const next = episodes[idx];
      if (!next) return;
      // Giữ cùng tên tập nếu có
      if (prevName) {
        const match = next.server_data.findIndex(
          (e) => e.name === prevName || e.slug === currentEpisode?.slug
        );
        setEpIdx(match >= 0 ? match : 0);
      } else {
        setEpIdx(0);
      }
    },
    [currentEpisode, episodes]
  );

  const handleNext = () => {
    if (epIdx < currentEpisodes.length - 1) setEpIdx(epIdx + 1);
  };

  const copyLink = async () => {
    if (!m3u8) return;
    try {
      await navigator.clipboard.writeText(m3u8);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Sao chép link:", m3u8);
    }
  };


  const reportStream = async () => {
    try {
      const res = await fetch("/api/report-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          slug: movie.slug || movie._id,
          episode: currentEpisode?.name || currentEpisode?.slug || "",
          note: "Nguồn không phát được",
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setReportMsg("Đã gửi báo lỗi");
        try { useEventStore.getState().addMissionProgress("report"); } catch {}
      } else setReportMsg(data.error || "Không gửi được");
    } catch {
      setReportMsg("Lỗi mạng");
    }
  };

  const sharePage = async () => {
    try { useEventStore.getState().addMissionProgress("share"); } catch {}
    const url = typeof window !== "undefined" ? window.location.href : "";
    try {
      if (navigator.share) {
        await navigator.share({ title: movie.name, url });
      } else {
        await navigator.clipboard.writeText(url);
        setShared(true);
        setTimeout(() => setShared(false), 2000);
      }
    } catch {
      /* cancelled */
    }
  };

  const onToggleFav = () => {
    toggleFav({
      slug: movie.slug,
      name: movie.name,
      poster,
      year: movie.year,
      addedAt: Date.now(),
    });
  };

  const episodePanel = (
    <div className="space-y-3">
      {episodes.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            Server
          </h3>
          <div className="flex flex-wrap gap-2">
            {episodes.map((s, idx) => {
              const isDub = isDubServer(s.server_name);
              const active = idx === serverIdx;
              return (
                <button
                  key={s.server_name + idx}
                  type="button"
                  onClick={() => switchServer(idx)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium transition ui-border-contrast ${
                    active
                      ? isDub
                        ? "border-amber-500 bg-amber-500 text-black"
                        : "border-primary bg-primary text-primary-foreground"
                      : isDub
                        ? "border-amber-500/40 bg-surface text-foreground"
                        : "border-border bg-surface text-foreground"
                  }`}
                >
                  {isDub ? "Thuyết minh · " : ""}
                  {s.server_name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            Tập phim ({currentEpisodes.length})
          </h3>
          {currentEpisode ? (
            <span className="truncate text-xs text-foreground-muted">
              Đang xem: {currentEpisode.name}
            </span>
          ) : null}
        </div>
        <div className="grid max-h-64 grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 custom-scroll">
          {currentEpisodes.map((ep, idx) => {
            const label = (ep.name || "").replace(/^Tập\s*/i, "") || String(idx + 1);
            const active = idx === epIdx;
            return (
              <button
                key={(ep.slug || ep.name || "") + idx}
                type="button"
                onClick={() => setEpIdx(idx)}
                title={ep.name || `Tập ${label}`}
                className={`rounded-lg border px-1 py-2 text-center font-mono text-xs font-medium tabular-nums ui-border-contrast ${
                  active
                    ? "border-primary bg-primary font-semibold text-primary-foreground"
                    : "border-border-strong bg-surface text-foreground"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div
      className={`min-h-screen bg-background pt-14 text-foreground animate-fade-in ${
        theater ? "bg-black" : ""
      }`}
    >
      {/* Theater overlay dim */}
      {theater && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/80 backdrop-blur-sm"
          aria-label="Thoát chế độ rạp"
          onClick={() => setTheater(false)}
        />
      )}

      <div
        className={`max-w-[1600px] mx-auto px-0 md:px-4 lg:px-6 relative ${
          theater ? "z-40" : ""
        }`}
      >
        <div
          className={`grid grid-cols-1 gap-0 xl:gap-6 ${
            theater ? "" : "xl:grid-cols-[1fr_360px]"
          }`}
        >
          <div>
            <div
              className={`w-full bg-black overflow-hidden shadow-2xl ${
                theater
                  ? "fixed inset-x-0 top-[10%] z-40 max-w-6xl mx-auto rounded-xl"
                  : "xl:rounded-xl"
              }`}
            >
              {m3u8 ? (
                <AmbientGlow src={poster} className={theater ? "scale-[1.02]" : ""}>
                  <Player
                    key={`${serverIdx}-${epIdx}-${m3u8 || embedUrl}`}
                    m3u8={m3u8}
                    embedUrl={embedUrl}
                    movie={movie}
                    currentEpisode={currentEpisode}
                    serverName={currentServer?.server_name || ""}
                    nextEpisode={nextEpisode}
                    onNextEpisode={handleNext}
                    onStreamError={tryNextServer}
                  />
                </AmbientGlow>
              ) : (
                <div className="aspect-video bg-zinc-900 flex flex-col items-center justify-center gap-3 text-zinc-500 px-4 text-center">
                  <p>Không tìm thấy link phát cho tập này.</p>
                  {episodes.length > 1 && (
                    <button
                      type="button"
                      onClick={tryNextServer}
                      className="px-4 py-2 rounded-full bg-red-600 text-white text-sm"
                    >
                      Thử server khác
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Nút rạp + panel tập ngay dưới player */}
            <div
              className={`px-3 md:px-0 py-3 space-y-4 ${
                theater ? "fixed bottom-4 inset-x-0 z-40 max-w-6xl mx-auto px-4" : ""
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTheater((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm border transition ${
                    theater
                      ? "bg-white text-black border-white"
                      : "bg-zinc-800 text-zinc-200 border-zinc-700 hover:bg-zinc-700"
                  }`}
                >
                  {theater ? <X className="w-4 h-4" /> : <Clapperboard className="w-4 h-4" />}
                  {theater ? "Thoát rạp" : "Chế độ rạp"}
                </button>
                {historyItem && historyItem.currentTime > 10 && (
                  <span className="text-xs text-zinc-400">
                    Đã lưu tiến trình · {currentEpisode?.name || historyItem.episode}
                  </span>
                )}
              </div>

              {!theater && (
                <div className="rounded-2xl border border-border bg-surface p-3 sm:p-4 ui-border-contrast">
                  {episodePanel}
                </div>
              )}
            </div>

            {!theater && (
              <div className="px-3 md:px-0 py-4 space-y-4">
                <div>
                  <h1 className="text-lg md:text-2xl font-bold leading-snug text-foreground">
                    {movie.name}
                    {currentEpisode ? ` · ${currentEpisode.name}` : ""}
                  </h1>
                  <p className="mt-1 text-sm text-foreground-muted">
                    {movie.origin_name} · {movie.year} · {movie.quality} · {movie.lang}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={onToggleFav}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm border ${
                      isFav
                        ? "bg-red-600/20 border-red-500 text-red-400"
                        : "bg-zinc-800 border-zinc-700 text-zinc-300"
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? "fill-current" : ""}`} />
                    {isFav ? "Đã thích" : "Yêu thích"}
                  </button>
                  <button
                    type="button"
                    onClick={sharePage}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm bg-zinc-800 border border-zinc-700 text-zinc-300"
                  >
                    <Share2 className="w-4 h-4" />
                    {shared ? "Đã copy" : "Chia sẻ"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void reportStream()}
                    className="text-xs px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-zinc-300 transition"
                  >
                    {reportMsg || "Báo lỗi tập"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (laterHas) laterRemove(movie.slug);
                      else
                        laterAdd({
                          slug: movie.slug,
                          name: movie.name,
                          poster: movie.poster_url || movie.thumb_url,
                        });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm bg-zinc-800 border border-zinc-700 text-zinc-300"
                  >
                    {laterHas ? "Đã lưu xem sau" : "Xem sau"}
                  </button>
                  <div className="w-full max-w-[310px] sm:max-w-none">
                    <ProgressDownloadButton
                      fileName={`${movie.name}${currentEpisode?.name ? ` · ${currentEpisode.name}` : ""}.mp4`}
                      fileSizeLabel={movie.quality || "HD"}
                      onStart={() => {
                        const id = useOfflineQueue.getState().add({
                          slug: movie.slug,
                          name: movie.name,
                          poster: movie.poster_url || movie.thumb_url,
                          episodeName: currentEpisode?.name,
                          episodeSlug: currentEpisode?.slug,
                          quality: movie.quality || "HD",
                          sourceUrl: m3u8 || undefined,
                        });
                        const ctrl = new AbortController();
                        (window as unknown as { __opusDlAbort?: AbortController }).__opusDlAbort = ctrl;
                        const url = m3u8;
                        if (url) {
                          const safeTitle = `${movie.name}${currentEpisode?.name ? ` - ${currentEpisode.name}` : ""}`
                            .replace(/[\\/:*?"<>|]+/g, "_")
                            .slice(0, 120);
                          void tryDownloadSource(
                            url,
                            `${safeTitle || movie.slug}-${currentEpisode?.slug || "full"}.mp4`,
                            (ratio) => {
                              useOfflineQueue.getState().setProgress(id, Math.round(ratio * 100));
                            },
                            ctrl.signal,
                          ).then((result) => {
                            if (result !== "failed") {
                              useOfflineQueue.getState().markDone(id);
                            } else {
                              useOfflineQueue.getState().setProgress(id, 100, "done");
                            }
                          });
                        }
                      }}
                      onCancel={() => {
                        const id = `${movie.slug}:${currentEpisode?.slug || "full"}`;
                        useOfflineQueue.getState().cancel(id);
                        const ctrl = (window as unknown as { __opusDlAbort?: AbortController }).__opusDlAbort;
                        ctrl?.abort();
                      }}
                      onComplete={() => {
                        const id = `${movie.slug}:${currentEpisode?.slug || "full"}`;
                        useOfflineQueue.getState().markDone(id);
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={copyLink}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm bg-zinc-800 border border-zinc-700 text-zinc-300"
                  >
                    {copied ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
                    {copied ? "Đã copy" : "Copy link"}
                  </button>
                  {m3u8 && (
                    <a
                      href={m3u8}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm bg-zinc-800 border border-zinc-700 text-zinc-300"
                    >
                      <ExternalLink className="w-4 h-4" /> Mở nguồn
                    </a>
                  )}
                </div>

                <FloatingReactions />
                <VideoSocial slug={movie.slug} title={movie.name} />

                {(movie.content && String(movie.content).replace(/<[^>]+>/g, "").trim()) ? (
                  <div className="rounded-xl border border-border bg-surface p-4 ui-border-contrast">
                    <h3 className="mb-2 text-sm font-semibold text-foreground">Mô tả</h3>
                    <div
                      className="line-clamp-6 text-sm leading-relaxed text-foreground-muted"
                      dangerouslySetInnerHTML={{ __html: sanitizeHtml(movie.content) }}
                    />
                  </div>
                ) : (
                  <p className="text-sm text-foreground-muted">Chưa có mô tả chính thức</p>
                )}
              </div>
            )}
          </div>

          {!theater && (
            <aside className="px-3 md:px-0 pb-8 xl:pt-0 pt-2">
              <h3 className="sticky top-14 z-10 mb-3 bg-background py-2 text-sm font-semibold text-foreground">
                Video liên quan
              </h3>
              <RelatedInfinite
                initial={related}
                excludeSlug={movie.slug}
                categorySlug={categorySlug}
              />
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
