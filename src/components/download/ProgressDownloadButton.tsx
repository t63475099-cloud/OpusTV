"use client";

/* Lucian UX/UI Prompt #004 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#004 */

import { useCallback, useEffect, useRef, useState } from "react";
import "./progress-download.css";

export type ProgressDownloadState = "idle" | "run" | "fold" | "done";

type Props = {
  fileName: string;
  fileSizeLabel?: string;
  /** When provided, drives real progress 0..1. If omitted, uses internal simulated curve. */
  progress?: number;
  state?: ProgressDownloadState;
  onStart?: () => void;
  onCancel?: () => void;
  onComplete?: () => void;
  className?: string;
  /** Auto-reset after done (ms). 0 = stay done */
  resetAfterMs?: number;
  disabled?: boolean;
};

export default function ProgressDownloadButton({
  fileName,
  fileSizeLabel = "",
  progress: controlledProgress,
  state: controlledState,
  onStart,
  onCancel,
  onComplete,
  className = "",
  resetAfterMs = 3400,
  disabled = false,
}: Props) {
  const [internalState, setInternalState] = useState<ProgressDownloadState>("idle");
  const [internalP, setInternalP] = useState(0);
  const [eta, setEta] = useState("Đang ước tính…");
  const [live, setLive] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);
  const timersRef = useRef<number[]>([]);
  const t0Ref = useRef(0);
  const rm =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const state = controlledState ?? internalState;
  const p = controlledProgress ?? internalP;
  const isControlled = controlledState != null;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current = [];
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      if (rootRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  const setP = useCallback(
    (v: number) => {
      if (!isControlled) setInternalP(v);
    },
    [isControlled],
  );

  const setS = useCallback(
    (s: ProgressDownloadState) => {
      if (!isControlled) setInternalState(s);
    },
    [isControlled],
  );

  const curve = (x: number) =>
    Math.min(1, x + Math.sin(x * Math.PI * 3) * 0.045 * (1 - x));

  const finish = useCallback(() => {
    setS("fold");
    setLive("Tải xong");
    later(() => setS("done"), rm ? 100 : 650);
    onComplete?.();
    if (resetAfterMs > 0) {
      later(() => {
        clearTimers();
        setS("idle");
        setP(0);
        setLive("");
        setEta("Đang ước tính…");
      }, rm ? 1600 : resetAfterMs);
    }
  }, [clearTimers, later, onComplete, resetAfterMs, rm, setP, setS]);

  // Simulated progress when uncontrolled and running
  useEffect(() => {
    if (isControlled || state !== "run") return;
    const DUR = rm ? 600 : 3200;
    const delay = rm ? 0 : 260;
    const startId = window.setTimeout(() => {
      t0Ref.current = performance.now();
      const step = (now: number) => {
        if (!rootRef.current) return;
        const x = Math.min(1, (now - t0Ref.current) / DUR);
        const v = curve(x);
        setInternalP(v);
        const left = Math.max(0, Math.ceil((1 - x) * (DUR / 1000) * 2.2));
        setEta(left > 0 ? `Còn ~${left}s` : "Sắp xong…");
        if (x < 1) rafRef.current = requestAnimationFrame(step);
        else finish();
      };
      rafRef.current = requestAnimationFrame(step);
    }, delay);
    timersRef.current.push(startId);
    return () => {
      clearTimeout(startId);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [finish, isControlled, rm, state]);

  // Controlled: when progress hits 1, finish animation
  useEffect(() => {
    if (!isControlled || state !== "run") return;
    if ((controlledProgress ?? 0) >= 0.999) {
      finish();
    } else {
      const left = Math.max(0, Math.ceil((1 - (controlledProgress ?? 0)) * 8));
      setEta(left > 0 ? `Còn ~${left}s` : "Sắp xong…");
    }
  }, [controlledProgress, finish, isControlled, state]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const onClick = () => {
    if (disabled) return;
    if (state === "run") {
      clearTimers();
      setS("idle");
      setP(0);
      setLive("Đã hủy tải");
      onCancel?.();
      return;
    }
    if (state !== "idle") {
      clearTimers();
      setS("idle");
      setP(0);
      setLive("");
      return;
    }
    clearTimers();
    setP(0);
    setS("run");
    setLive("Bắt đầu tải");
    onStart?.();
  };

  const pctLabel = `${Math.round(p * 100)}%`;

  return (
    <div
      ref={rootRef}
      className={`ux u004 ${className}`}
      data-state={state}
      data-theme={undefined}
    >
      <p className="u004-file">
        <span className="u004-pdf" aria-hidden="true" />
        <span className="u004-fname">{fileName}</span>
        {fileSizeLabel ? <small>{fileSizeLabel}</small> : null}
      </p>
      <button
        className="u004-btn"
        type="button"
        disabled={disabled && state === "idle"}
        aria-label={
          state === "run"
            ? "Hủy tải xuống"
            : state === "done" || state === "fold"
              ? "Đã lưu"
              : `Tải ${fileName}`
        }
        onClick={onClick}
        style={{ ["--p" as string]: p.toFixed(4) }}
      >
        <span className="u004-track" aria-hidden="true">
          <span className="u004-bar" />
        </span>
        <span className="u004-idle" aria-hidden="true">
          <span className="u004-arw">
            <svg viewBox="0 0 24 24">
              <g className="u004-a">
                <path d="M12 4.5v11M7 11l5 5 5-5" />
              </g>
              <path d="M5 19.5h14" />
            </svg>
          </span>
          <b>Tải xuống</b>
          {fileSizeLabel ? <small>{fileSizeLabel}</small> : <small>HD</small>}
        </span>
        <span className="u004-run" aria-hidden="true">
          <b className="u004-pct">{pctLabel}</b>
          <small className="u004-eta">{eta}</small>
        </span>
        <span className="u004-ok" aria-hidden="true">
          <i>
            <svg viewBox="0 0 16 16">
              <path d="M3.5 8.4l3 3 6-6.4" />
            </svg>
          </i>
          <span>Đã lưu</span>
        </span>
      </button>
      <span className="u004-live" aria-live="polite">
        {live}
      </span>
    </div>
  );
}
