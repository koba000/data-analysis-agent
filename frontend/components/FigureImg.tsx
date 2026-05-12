"use client";

import { figureUrl } from "@/lib/api";
import { useStore } from "@/lib/store";

export function FigureImg({ figureId }: { figureId: string }) {
  const sessionId = useStore((s) => s.sessionId);
  if (!sessionId) return null;
  const src = figureUrl(sessionId, figureId);
  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      className="block overflow-hidden rounded-md border border-ink-700 bg-ink-900"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={`figure ${figureId}`}
        className="block max-h-[480px] w-full object-contain"
      />
    </a>
  );
}
