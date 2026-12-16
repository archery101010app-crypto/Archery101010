"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  AnalysisMarkedImpact,
  AnalysisShotRecord,
  NormalizedTargetPoint,
  evaluateNormalizedTargetImpact
} from "@/lib/scoring/shotAnalysisEngine";

interface AnalysisDianaSvgProps {
  shot?: AnalysisShotRecord | null;
  sizePx?: number;
  replayTrigger?: number;
  markMode?: boolean;
  onMarkImpact?: (impact: AnalysisMarkedImpact) => void;
  compactWatchMode?: boolean;
}

const CX = 120;
const CY = 120;
const OUTER_R = 115;

function toSvgCoord(pt: NormalizedTargetPoint): { x: number; y: number } {
  return {
    x: Number((CX + pt.x * OUTER_R).toFixed(2)),
    y: Number((CY + pt.y * OUTER_R).toFixed(2))
  };
}

function buildSmoothPath(points: NormalizedTargetPoint[]): string {
  if (!points || points.length === 0) return "";
  const mapped = points.map(toSvgCoord);
  if (mapped.length === 1) {
    return `M ${mapped[0].x} ${mapped[0].y}`;
  }
  if (mapped.length === 2) {
    return `M ${mapped[0].x} ${mapped[0].y} L ${mapped[1].x} ${mapped[1].y}`;
  }
  let d = `M ${mapped[0].x} ${mapped[0].y}`;
  for (let i = 1; i < mapped.length - 1; i++) {
    const midX = Number(((mapped[i].x + mapped[i + 1].x) / 2).toFixed(2));
    const midY = Number(((mapped[i].y + mapped[i + 1].y) / 2).toFixed(2));
    d += ` Q ${mapped[i].x} ${mapped[i].y}, ${midX} ${midY}`;
  }
  const last = mapped[mapped.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function interpolatePolyline(
  points: NormalizedTargetPoint[],
  progress01: number
): NormalizedTargetPoint[] {
  if (!points || points.length === 0) return [];
  if (progress01 <= 0) return [points[0]];
  if (progress01 >= 1 || points.length === 1) return points;

  const scaled = progress01 * (points.length - 1);
  const wholeIdx = Math.floor(scaled);
  const frac = scaled - wholeIdx;
  const sub = points.slice(0, wholeIdx + 1);
  if (wholeIdx + 1 < points.length && frac > 0) {
    const a = points[wholeIdx];
    const b = points[wholeIdx + 1];
    sub.push({
      x: a.x + (b.x - a.x) * frac,
      y: a.y + (b.y - a.y) * frac
    });
  }
  return sub;
}

export default function AnalysisDianaSvg({
  shot,
  sizePx = 312,
  replayTrigger = 0,
  markMode = false,
  onMarkImpact,
  compactWatchMode = false
}: AnalysisDianaSvgProps) {
  const { tx } = useLanguage();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastReplayTriggerRef = useRef<number>(replayTrigger);
  const doneTimeoutRef = useRef<number | null>(null);
  const [replayProgress, setReplayProgress] = useState<number | null>(null);

  useEffect(() => {
    if (!shot) {
      setReplayProgress(null);
      lastReplayTriggerRef.current = replayTrigger;
      return;
    }
    if (!replayTrigger || replayTrigger === lastReplayTriggerRef.current) {
      return;
    }
    lastReplayTriggerRef.current = replayTrigger;
    if (doneTimeoutRef.current !== null) {
      window.clearTimeout(doneTimeoutRef.current);
      doneTimeoutRef.current = null;
    }

    const totalSec = Math.max(1.4, Math.min(7.5, (shot.prepSeconds || 1.5) + (shot.aimSeconds || 3.0)));
    const durationMs = totalSec * 1000;
    const startMs = performance.now();
    let rafId = 0;

    setReplayProgress(0);

    const step = (now: number) => {
      const t = Math.min(1, (now - startMs) / durationMs);
      setReplayProgress(t);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        doneTimeoutRef.current = window.setTimeout(() => {
          doneTimeoutRef.current = null;
          setReplayProgress(null);
        }, 350);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      if (doneTimeoutRef.current !== null) {
        window.clearTimeout(doneTimeoutRef.current);
        doneTimeoutRef.current = null;
      }
    };
  }, [replayTrigger, shot]);

  const renderedTrace = useMemo(() => {
    if (!shot) return null;
    const prepDur = Math.max(0.2, shot.prepSeconds || 1.5);
    const aimDur = Math.max(0.2, shot.aimSeconds || 3.0);
    const totalDur = prepDur + aimDur;
    const prepFraction = prepDur / totalDur;

    if (replayProgress === null) {
      return {
        prepPath: buildSmoothPath(shot.prepPoints),
        aimPath: buildSmoothPath(shot.aimPoints),
        cursor: null as { x: number; y: number; inAim: boolean } | null,
        showRelease: true
      };
    }

    if (replayProgress <= prepFraction) {
      const localP = prepFraction > 0 ? replayProgress / prepFraction : 1;
      const partialPrep = interpolatePolyline(shot.prepPoints, localP);
      const tip = partialPrep[partialPrep.length - 1] || shot.prepPoints[0];
      const svgTip = tip ? toSvgCoord(tip) : { x: CX, y: CY };
      return {
        prepPath: buildSmoothPath(partialPrep),
        aimPath: "",
        cursor: { x: svgTip.x, y: svgTip.y, inAim: false },
        showRelease: false
      };
    }

    const localAim = (replayProgress - prepFraction) / Math.max(0.001, 1 - prepFraction);
    const partialAim = interpolatePolyline(shot.aimPoints, localAim);
    const tip = partialAim[partialAim.length - 1] || shot.releasePoint;
    const svgTip = toSvgCoord(tip);
    return {
      prepPath: buildSmoothPath(shot.prepPoints),
      aimPath: buildSmoothPath(partialAim),
      cursor: { x: svgTip.x, y: svgTip.y, inAim: true },
      showRelease: localAim >= 0.99
    };
  }, [shot, replayProgress]);

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!markMode || !onMarkImpact || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const svgX = ((e.clientX - rect.left) / rect.width) * 240;
    const svgY = ((e.clientY - rect.top) / rect.height) * 240;
    const nx = (svgX - CX) / OUTER_R;
    const ny = (svgY - CY) / OUTER_R;
    onMarkImpact(evaluateNormalizedTargetImpact(nx, ny));
  };

  const relSvg = shot ? toSvgCoord(shot.releasePoint) : null;
  const impact = shot?.markedImpact || null;
  const impactSvg = impact ? toSvgCoord({ x: impact.x, y: impact.y }) : null;

  const impactFill = impact
    ? impact.ringNumber >= 9
      ? "#FFE500"
      : impact.ringNumber >= 7
      ? "#FF1E1E"
      : impact.ringNumber >= 5
      ? "#00BFFF"
      : "#FFFFFF"
    : "#FFE500";
  const impactTextFill =
    impact && (impact.ringNumber === 8 || impact.ringNumber === 7) ? "#FFFFFF" : "#000000";

  return (
    <svg
      ref={svgRef}
      width={sizePx}
      height={sizePx}
      viewBox="0 0 240 240"
      onPointerDown={handleSvgPointerDown}
      role="img"
      aria-label={tx("Diana de análisis biomecánico", "Biomechanical analysis target")}
      className={`select-none max-w-full h-auto ${
        markMode ? "cursor-crosshair ring-2 ring-[#FFE500]/70 rounded-full" : ""
      }`}
    >
      {/* Machined Titanium Outer Bezel & Pure Pitch-Black OLED Optical Lens */}
      <circle
        cx="120"
        cy="120"
        r="118.5"
        fill="#121620"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.4"
      />
      <circle
        cx="120"
        cy="120"
        r="109.5"
        fill="#020305"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="1.35"
      />

      {/* Bezel Degree Marks (Cardinals + 30/60 Degree Ticks) */}
      <g stroke="rgba(255,255,255,0.42)" strokeWidth="1.25" strokeLinecap="round">
        <line x1="120" y1="3.5" x2="120" y2="9.0" stroke="#FFFFFF" strokeWidth="2.1" />
        <line x1="120" y1="231.0" x2="120" y2="236.5" stroke="#FFFFFF" strokeWidth="2.1" />
        <line x1="3.5" y1="120" x2="9.0" y2="120" stroke="#FFFFFF" strokeWidth="2.1" />
        <line x1="231.0" y1="120" x2="236.5" y2="120" stroke="#FFFFFF" strokeWidth="2.1" />
        <line x1="175.8" y1="23.4" x2="178.3" y2="19.1" />
        <line x1="216.6" y1="64.2" x2="220.9" y2="61.8" />
        <line x1="216.6" y1="175.8" x2="220.9" y2="178.2" />
        <line x1="175.8" y1="216.6" x2="178.3" y2="220.9" />
        <line x1="64.2" y1="216.6" x2="61.7" y2="220.9" />
        <line x1="23.4" y1="175.8" x2="19.1" y2="178.2" />
        <line x1="23.4" y1="64.2" x2="19.1" y2="61.8" />
        <line x1="64.2" y1="23.4" x2="61.7" y2="19.1" />
      </g>

      {/* 3 Ultra-Clean Titanium Guide Rings */}
      <circle
        cx="120"
        cy="120"
        r="86.0"
        fill="none"
        stroke="rgba(184,196,216,0.18)"
        strokeWidth="1.1"
        strokeDasharray="3 4"
      />
      <circle
        cx="120"
        cy="120"
        r="62.0"
        fill="none"
        stroke="rgba(184,196,216,0.24)"
        strokeWidth="1.15"
      />
      <circle
        cx="120"
        cy="120"
        r="40.0"
        fill="rgba(255,255,255,0.015)"
        stroke="rgba(184,196,216,0.32)"
        strokeWidth="1.2"
      />

      {/* Precision Scope Reticle Hairlines (Broken Around Gold Core) */}
      <line x1="120" y1="12" x2="120" y2="94" stroke="rgba(255,255,255,0.18)" strokeWidth="1.0" />
      <line x1="120" y1="146" x2="120" y2="228" stroke="rgba(255,255,255,0.18)" strokeWidth="1.0" />
      <line x1="12" y1="120" x2="94" y2="120" stroke="rgba(255,255,255,0.18)" strokeWidth="1.0" />
      <line x1="146" y1="120" x2="228" y2="120" stroke="rgba(255,255,255,0.18)" strokeWidth="1.0" />

      {/* Micrometric Reticle Hash Ticks */}
      <g stroke="rgba(255,255,255,0.30)" strokeWidth="1.1">
        <line x1="48" y1="117.2" x2="48" y2="122.8" />
        <line x1="72" y1="117.6" x2="72" y2="122.4" />
        <line x1="168" y1="117.6" x2="168" y2="122.4" />
        <line x1="192" y1="117.2" x2="192" y2="122.8" />
        <line x1="117.2" y1="48" x2="122.8" y2="48" />
        <line x1="117.6" y1="72" x2="122.4" y2="72" />
        <line x1="117.6" y1="168" x2="122.4" y2="168" />
        <line x1="117.2" y1="192" x2="122.8" y2="192" />
      </g>

      {/* Official ARCHERY 101010 Yellow Outer Focal Ring Only (#FFE500) */}
      <circle
        cx="120"
        cy="120"
        r="23.0"
        fill="rgba(255,229,0,0.10)"
        stroke="#FFE500"
        strokeWidth="2.5"
      />

      {/* Precision Center Crosshair (+) */}
      <line x1="116.2" y1="120" x2="123.8" y2="120" stroke="#FFE500" strokeWidth="1.4" />
      <line x1="120" y1="116.2" x2="120" y2="123.8" stroke="#FFE500" strokeWidth="1.4" />

      {/* Preparatory Phase (White Dashed Path Over Dark Halo) */}
      {renderedTrace && renderedTrace.prepPath && (
        <>
          <path
            d={renderedTrace.prepPath}
            fill="none"
            stroke="#020306"
            strokeWidth="5.0"
            strokeLinecap="round"
          />
          <path
            d={renderedTrace.prepPath}
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.94"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="3.8 4.0"
          />
        </>
      )}

      {/* Aiming Phase (Cyan Solid Path Over Dark Halo) */}
      {renderedTrace && renderedTrace.aimPath && (
        <>
          <path
            d={renderedTrace.aimPath}
            fill="none"
            stroke="#020306"
            strokeWidth="5.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={renderedTrace.aimPath}
            fill="none"
            stroke="#00BFFF"
            strokeWidth="3.0"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {/* Live Replay Sight Cursor */}
      {renderedTrace?.cursor && (
        <circle
          cx={renderedTrace.cursor.x}
          cy={renderedTrace.cursor.y}
          r="5.2"
          fill={renderedTrace.cursor.inAim ? "#00BFFF" : "#FFFFFF"}
          stroke="#020306"
          strokeWidth="2.1"
        />
      )}

      {/* Crisp Release Point (#FFFFFF) */}
      {relSvg && renderedTrace?.showRelease && (
        <circle
          cx={relSvg.x}
          cy={relSvg.y}
          r="5.0"
          fill="#FFFFFF"
          stroke="#020306"
          strokeWidth="2.1"
        />
      )}

      {/* Real Marked Impact Pin (Only on Phone / Coach Views) */}
      {!compactWatchMode && impact && impactSvg && renderedTrace?.showRelease && (
        <g>
          <circle
            cx={impactSvg.x}
            cy={impactSvg.y}
            r="7.8"
            fill={impactFill}
            stroke="#020306"
            strokeWidth="2.0"
          />
          <text
            x={impactSvg.x}
            y={impactSvg.y + 3.3}
            textAnchor="middle"
            fontSize="9.6"
            fontWeight="900"
            fill={impactTextFill}
            fontFamily="Outfit, sans-serif"
          >
            {shot?.shotNumber || 1}
          </text>
        </g>
      )}
    </svg>
  );
}
