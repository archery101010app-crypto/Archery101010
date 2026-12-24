"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  formatRegionalDate,
  formatWalkedDistanceRegional,
  parseLocaleDecimal
} from "@/lib/i18n/regionalUtils";
import { UserProfile } from "@/lib/authService";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { saveLocalSession, generateResilientId, addToSyncQueue, getLocalSetting, deleteLocalSession, sanitizeForFirestore } from "@/lib/db/indexedDB";
import { runSync } from "@/lib/db/syncManager";
import FloatingClock from "./FloatingClock";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Target, Keyboard, Save, SkipForward, ArrowRight, MessageSquare, Maximize2, Undo2, Share2, Crosshair, Camera, Sparkles, Compass, X, Clock, Watch } from "lucide-react";
import confetti from "canvas-confetti";
import { calculateDispersionAnalysis, DispersionAnalysis, getConvexHull } from "@/lib/scoring/dispersionAnalytics";
import { shareTargetShotChart, shareScorecardWhatsAppNative, ShareTargetResult } from "@/lib/scoring/targetImageGenerator";
import * as biometricsEngine from "@/lib/scoring/biometricsEngine";
import {
  BiometricSessionSnapshot,
  calculateHaversineMeters,
  calculateActiveKcal,
  calculateArcheryKcal,
  estimateDistanceFromSteps,
  formatKmAndMiles,
  parseBowPoundageLbs,
  parseAthleteWeightKg,
  publishWatchState,
  subscribeWatchMessages
} from "@/lib/scoring/biometricsEngine";
import {
  WalkingFusionState,
  createGaitDetectorState,
  createGpsAnchorState,
  createWalkingFusionState,
  notifyScreenInteraction,
  processAccelerometerSample,
  processGpsCoordinateFix,
  recordFusedGpsMeters,
  recordFusedSteps,
  recordFusedWatchTelemetry
} from "@/lib/scoring/walkingTracker";
import SmartwatchMiniApp from "@/components/watch/SmartwatchMiniApp";
import BleHeartRateModal from "@/components/watch/BleHeartRateModal";
import {
  BleHeartRateSessionTracker,
  BleHeartRateStatus,
  getBleHeartRateStatus,
  requestWatchAppHeartRate,
  resetBleHeartRateSessionStats,
  subscribeBleHeartRate,
  tryAutoReconnectBleHeartRate
} from "@/lib/scoring/bleHeartRateService";
import SharePreviewModal from "./StravaShareModal";
import { triggerHaptic } from "@/lib/haptics";
import { useWakeLock } from "@/lib/useWakeLock";
import { playRealisticMechanicalClockClick } from "@/lib/soundUtils";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";
import { showOledAlert, showOledConfirm } from "@/lib/oledDialog";
import { saveSightMark } from "@/lib/scoring/sightMarksStore";

interface ScoringViewProps {
  user: UserProfile;
  config: any; // configurations from SessionConfigView
  onBack: () => void;
  onSessionSaved: () => void;
  onPreserveSnapshot?: (snapshot: any | null) => void;
}

interface EndData {
  arrows: Array<string>; // "X", "10", "9", "8", ..., "1", "M"
  note: string;
}

interface ShotImpact {
  endIdx: number;
  arrowIdx: number;
  x: number; // percentage width of SVG
  y: number; // percentage height of SVG
  value: string;
}

export interface RingConfig {
  r: number;       // relative radius (0 to 50)
  v: string;       // value (X, 10, 9, 8...)
  fill: string;    // background color
  stroke: string;  // border color
  lbl?: string;    // label
}

export const DIANA_PRESETS: Record<string, RingConfig[]> = {
  // Diana oficial WA completa (10 a 1) para Recurvo y Barebow outdoor (30m, 50m, 60m, 70m)
  WA_10_122: [
    { r: 48, v: "1", fill: "#FFFFFF", stroke: "#E2E8F0" },
    { r: 43.2, v: "2", fill: "#FFFFFF", stroke: "#E2E8F0" },
    { r: 38.4, v: "3", fill: "#000000", stroke: "#404040" },
    { r: 33.6, v: "4", fill: "#000000", stroke: "#404040" },
    { r: 28.8, v: "5", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 24, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 19.2, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 14.4, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 9.6, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.8, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 2.4, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ],
  // Diana Recurvo 18m: borra la línea del 5, 4, 3, 2, 1 (anillos 6 al 10 + X, 10 reglamentario 4cm)
  WA_RECURVE_18: [
    { r: 48.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 38.4, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 28.8, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 19.2, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 9.6, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.8, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ],
  // Diana Compuesto 50m: de la línea del 5 hacia adentro (elimina 4, 3, 2, 1)
  WA_COMPOUND_50: [
    { r: 48.0, v: "5", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 40.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 32.0, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 24.0, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 16.0, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 8.0, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.0, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ],
  // Diana Compuesto 18m Vegas 300: anillos 6 al 10 + X (10 completo, elimina 5, 4, 3, 2, 1)
  VEGAS_300: [
    { r: 48.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 38.4, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 28.8, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 19.2, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 9.6, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.8, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ],
  // Diana Compuesto 18m WA 300: NUEVA diana oficial World Archery con el 10 más pequeño
  // Según reglamento WA: sólo el anillo interior de 2cm es 10 (radio 4.8). El resto del anillo amarillo (radio 9.6) puntúa 9.
  WA_300_COMPOUND: [
    { r: 48.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 38.4, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 28.8, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 19.2, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 9.6, v: "9", fill: "#FDD835", stroke: "#B45309" }, // Línea intermedia en amarillo, cuenta como 9
    { r: 4.8, v: "10", fill: "#FDD835", stroke: "#171717" }, // 10 oficial WA Compuesto (radio 4.8, 2cm de diámetro)
    { r: 2.4, v: "X", fill: "#FDD835", stroke: "#171717" }   // X oficial WA Compuesto (radio 2.4)
  ],
  // Aliases de compatibilidad retroactiva
  WA_COMPOUND_18: [
    { r: 48.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 38.4, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 28.8, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 19.2, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 9.6, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.8, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ],
  WA_6c: [
    { r: 48.0, v: "5", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 40.0, v: "6", fill: "#1E88E5", stroke: "#1565C0" },
    { r: 32.0, v: "7", fill: "#E53935", stroke: "#C62828" },
    { r: 24.0, v: "8", fill: "#E53935", stroke: "#C62828" },
    { r: 16.0, v: "9", fill: "#FDD835", stroke: "#F57F17" },
    { r: 8.0, v: "10", fill: "#FDD835", stroke: "#F57F17" },
    { r: 4.0, v: "X", fill: "#FDD835", stroke: "#F57F17" }
  ]
};

export function getDianaPresetKey(
  bowType?: string,
  distance?: number,
  format?: string,
  targetType?: string
): string {
  // 1. Compuesto (Compound)
  if (bowType === "Compound") {
    if (distance === 18 || format === "WA 300" || format === "Vegas 300" || format === "Indoor 300") {
      if (format === "Vegas 300" || targetType === "Vegas 300") {
        return "VEGAS_300";
      }
      // Por defecto para Compuesto 18m / WA 300: Diana oficial WA con 10 pequeño (Reglamento World Archery)
      return "WA_300_COMPOUND";
    }
    // Compuesto 50m y exteriores: de la línea del 5 hacia adentro (elimina 4, 3, 2, 1)
    return "WA_COMPOUND_50";
  }

  // 2. Recurvo (Recurve)
  if (bowType === "Recurve") {
    // En recurvo 18mts: borra la línea del 5, 4, 3, 2, 1 (anillos 6 al 10 + X)
    if (distance === 18 || format === "WA 300" || format === "Vegas 300" || format === "Indoor 300") {
      return "WA_RECURVE_18";
    }
    return "WA_10_122";
  }

  // 3. Barebow y otros
  if (distance === 18 && (format === "WA 300" || format === "Vegas 300" || format === "Indoor 300")) {
    return "WA_RECURVE_18";
  }

  return "WA_10_122";
}

function buildInitialScoringEnds(cfg: any): EndData[] {
  const endsCount = Math.max(1, Number(cfg?.endsCount) || 10);
  const arrowsPerEnd = Math.max(1, Number(cfg?.arrowsPerEnd) || 3);
  if (cfg?.isDraft && Array.isArray(cfg.ends) && cfg.ends.length > 0) {
    return cfg.ends.map((e: any) => ({
      arrows: Array.isArray(e?.arrows)
        ? e.arrows.map((a: any) => (typeof a === "string" ? a : a ? String(a) : ""))
        : Array.from({ length: arrowsPerEnd }, () => ""),
      note: typeof e?.note === "string" ? e.note : ""
    }));
  }
  return Array.from({ length: endsCount }, () => ({
    arrows: Array.from({ length: arrowsPerEnd }, () => ""),
    note: ""
  }));
}

function resolveInitialScoringCursor(cfg: any, initialEnds: EndData[]): { endIdx: number; arrowIdx: number } {
  const endsCount = Math.max(1, initialEnds.length || Number(cfg?.endsCount) || 1);
  const arrowsPerEnd = Math.max(1, Number(cfg?.arrowsPerEnd) || 3);
  if (
    cfg?.isDraft &&
    typeof cfg.currentEndIdx === "number" &&
    Number.isFinite(cfg.currentEndIdx) &&
    cfg.currentEndIdx >= 0 &&
    cfg.currentEndIdx < endsCount
  ) {
    const safeEnd = Math.floor(cfg.currentEndIdx);
    const safeArrow =
      typeof cfg.currentArrowIdx === "number" && Number.isFinite(cfg.currentArrowIdx)
        ? Math.max(0, Math.min(arrowsPerEnd - 1, Math.floor(cfg.currentArrowIdx)))
        : 0;
    return { endIdx: safeEnd, arrowIdx: safeArrow };
  }
  if (cfg?.isDraft && initialEnds.length > 0) {
    for (let e = 0; e < endsCount; e++) {
      const arr = initialEnds[e]?.arrows || [];
      for (let a = 0; a < arrowsPerEnd; a++) {
        if (arr[a] === "" || arr[a] === undefined) {
          return { endIdx: e, arrowIdx: a };
        }
      }
    }
    return { endIdx: endsCount - 1, arrowIdx: arrowsPerEnd - 1 };
  }
  return { endIdx: 0, arrowIdx: 0 };
}

export default function ScoringView({ user, config, onBack, onSessionSaved, onPreserveSnapshot }: ScoringViewProps) {
  const { language, unitSystem, t, tx } = useLanguage();
  const isEs = language === "es";
  useWakeLock(true); // Keep display awake during active shooting session
  const isBlockFormat = config.format === "WA 600" || config.format === "WA 720";
  const shootingDistanceLabel =
    config?.distanceUnit === "yd" && config?.distanceValue
      ? `${config.distanceValue} yd`
      : `${config?.distance || 18}m`;

  const presetType = useMemo(() => {
    return getDianaPresetKey(config.bowType, config.distance, config.format, config.targetType);
  }, [config.bowType, config.distance, config.format, config.targetType]);

  const presetRings = DIANA_PRESETS[presetType] || DIANA_PRESETS.WA_10_122;

  // Touch magnifier states & refs
  interface LupaState {
    active: boolean;
    x: number;
    y: number;
    clientX: number;
    clientY: number;
    value: string;
  }

  const [lupaState, setLupaState] = useState<LupaState>({
    active: false,
    x: 50,
    y: 50,
    clientX: 0,
    clientY: 0,
    value: ""
  });
  const [estaScrolleando, setEstaScrolleando] = useState(false);
  const [animatingValue, setAnimatingValue] = useState<{ value: string; id: number } | null>(null);

  // Auto-clear shot value pop animation after 800ms
  useEffect(() => {
    if (!animatingValue) return;
    const timer = setTimeout(() => {
      setAnimatingValue(null);
    }, 800);
    return () => clearTimeout(timer);
  }, [animatingValue]);

  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const lupaTimer = useRef<NodeJS.Timeout | null>(null);
  const estaScrolleandoRef = useRef(false);

  // Mode state: Target (Diana) vs Keyboard (Teclado)
  const [mode, setMode] = useState<"TARGET" | "KEYBOARD">(() =>
    config?.mode === "KEYBOARD" ? "KEYBOARD" : "TARGET"
  );
  
  // Floating clock synchronization states
  const [clockDisabled, setClockDisabled] = useState(false);
  const [clockTimeStr, setClockTimeStr] = useState("");
  const [clockPhase, setClockPhase] = useState<"prep" | "shoot" | "stop" | null>(null);
  const [clockIsOver, setClockIsOver] = useState(false);
  const [clockIsWarn, setClockIsWarn] = useState(false);

  // Scoring data states (initialized synchronously from draft/live snapshot so tab switches have 0ms flash)
  const [ends, setEnds] = useState<EndData[]>(() => buildInitialScoringEnds(config));
  const [currentEndIdx, setCurrentEndIdx] = useState<number>(() => {
    const initialEnds = buildInitialScoringEnds(config);
    return resolveInitialScoringCursor(config, initialEnds).endIdx;
  });
  const [currentArrowIdx, setCurrentArrowIdx] = useState<number>(() => {
    const initialEnds = buildInitialScoringEnds(config);
    return resolveInitialScoringCursor(config, initialEnds).arrowIdx;
  });
  const [editingArrowSlot, setEditingArrowSlot] = useState<number | null>(null);
  const [impacts, setImpacts] = useState<ShotImpact[]>(() =>
    config?.isDraft && Array.isArray(config.impacts)
      ? config.impacts.map((imp: any) => ({ ...imp }))
      : []
  );

  // Exit states
  const [isExitModalOpen, setIsExitModalOpen] = useState(false);
  const [fontSize, setFontSize] = useState("normal");

  // Volume Confirmation States
  const [isConfirmingVolume, setIsConfirmingVolume] = useState(false);
  const [confirmedVolume, setConfirmedVolume] = useState(0);
  const [saveType, setSaveType] = useState<"full" | "partial">("full");

  // Tally Counter State for Volume session
  const [tallyCount, setTallyCount] = useState<number>(() => {
    if (typeof config?.tallyCount === "number" && Number.isFinite(config.tallyCount)) {
      return Math.max(0, Math.floor(config.tallyCount));
    }
    if (config?.isDraft && config?.practiceType === "Volumen") {
      return Math.max(0, Number(config?.totalArrowsVolume) || 0);
    }
    return 0;
  });

  // Synchronous refs so rapid or queued watch commands in the same JS tick never read stale state
  const endsRef = useRef<EndData[]>(ends);
  endsRef.current = ends;
  const currentEndIdxRef = useRef<number>(currentEndIdx);
  currentEndIdxRef.current = currentEndIdx;
  const currentArrowIdxRef = useRef<number>(currentArrowIdx);
  currentArrowIdxRef.current = currentArrowIdx;
  const editingArrowSlotRef = useRef<number | null>(editingArrowSlot);
  editingArrowSlotRef.current = editingArrowSlot;
  const tallyCountRef = useRef<number>(tallyCount);
  tallyCountRef.current = tallyCount;
  const sessionTimestampRef = useRef<number>(Number(config?.timestamp) || Date.now());
  const onPreserveSnapshotRef = useRef(onPreserveSnapshot);
  onPreserveSnapshotRef.current = onPreserveSnapshot;
  const latestLiveSnapshotRef = useRef<any | null>(null);

  // Notes & Sight Mark state
  const [endNote, setEndNote] = useState<string>(() => {
    const initialEnds = buildInitialScoringEnds(config);
    const { endIdx } = resolveInitialScoringCursor(config, initialEnds);
    return initialEnds[endIdx]?.note || "";
  });
  const [sessionNote, setSessionNote] = useState<string>(() =>
    typeof config?.sessionNote === "string" ? config.sessionNote : ""
  );
  const [sightMarkInput, setSightMarkInput] = useState<string>(
    config?.sightMark !== undefined && config?.sightMark !== null ? String(config.sightMark) : ""
  );
  const [isFinishing, setIsFinishing] = useState(false); // Session summary modal state
  const [showDispersionDrawer, setShowDispersionDrawer] = useState(false); // Modal de Clics de Mira & Agrupación
  const [dispersionScope, setDispersionScope] = useState<"END" | "GLOBAL">("GLOBAL");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [sharePreview, setSharePreview] = useState<ShareTargetResult | null>(null);

  // Biometric GPS Distance + Active Kcal + Open Smartwatch Companion states
  const [gpsDistanceM, setGpsDistanceM] = useState<number>(
    () => Number(config?.gpsDistanceM) || Number(config?.distanceWalkedM) || 0
  );
  const [gpsActive, setGpsActive] = useState<boolean>(false);
  const [autoDetectEnabled, setAutoDetectEnabled] = useState<boolean>(false);
  const [isWatchModalOpen, setIsWatchModalOpen] = useState<boolean>(false);
  const [isBleHrModalOpen, setIsBleHrModalOpen] = useState<boolean>(false);
  const [bleHrStatus, setBleHrStatus] = useState<BleHeartRateStatus>(() => getBleHeartRateStatus());
  const bleHrStatusRef = useRef<BleHeartRateStatus>(bleHrStatus);
  bleHrStatusRef.current = bleHrStatus;
  const [watchLiveHr, setWatchLiveHr] = useState<{ bpm: number; at: number }>({ bpm: 0, at: 0 });
  const [hrClockMs, setHrClockMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setHrClockMs(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);
  const bleTrackerRef = useRef<BleHeartRateSessionTracker>(new BleHeartRateSessionTracker());
  const lastBleSampleAtRef = useRef<number>(0);
  const lastWatchArrowSeqRef = useRef<number>(0);
  const [watchPhysicalArrows, setWatchPhysicalArrows] = useState<number>(() =>
    typeof config?.watchPhysicalArrows === "number" && Number.isFinite(config.watchPhysicalArrows)
      ? Math.max(0, Math.floor(config.watchPhysicalArrows))
      : 0
  );
  const watchPhysicalArrowsRef = useRef<number>(watchPhysicalArrows);
  const [watchVolumeScore, setWatchVolumeScore] = useState<number>(() =>
    typeof config?.watchVolumeScore === "number" && Number.isFinite(config.watchVolumeScore)
      ? Math.max(0, Math.floor(config.watchVolumeScore))
      : 0
  );
  const watchFinishedSessionRef = useRef<boolean>(false);
  const lastGpsCoordRef = useRef<{ lat: number; lon: number; time: number } | null>(null);
  const gpsDistanceAccumRef = useRef<number>(
    Number(config?.gpsDistanceM) || Number(config?.distanceWalkedM) || 0
  );
  const stepsCountRef = useRef<number>(
    Number(config?.stepsCount) || Number(config?.biometrics?.stepsCount) || 0
  );
  const walkingFusionRef = useRef<WalkingFusionState>(
    createWalkingFusionState(
      Number(config?.gpsDistanceM) || Number(config?.distanceWalkedM) || 0,
      Number(config?.stepsCount) || Number(config?.biometrics?.stepsCount) || 0
    )
  );
  const [avgHeartRateBpm, setAvgHeartRateBpm] = useState<number>(
    () => Number(config?.avgHeartRateBpm) || Number(config?.biometrics?.avgHeartRateBpm) || 0
  );
  const [maxHeartRateBpm, setMaxHeartRateBpm] = useState<number>(
    () => Number(config?.maxHeartRateBpm) || Number(config?.biometrics?.maxHeartRateBpm) || 0
  );
  const hrSumRef = useRef<number>(
    typeof config?._hrSum === "number" && Number.isFinite(config._hrSum) ? config._hrSum : 0
  );
  const hrSamplesCountRef = useRef<number>(
    typeof config?._hrSamplesCount === "number" && Number.isFinite(config._hrSamplesCount)
      ? config._hrSamplesCount
      : 0
  );
  const avgHeartRateRef = useRef<number>(
    Number(config?.avgHeartRateBpm) || Number(config?.biometrics?.avgHeartRateBpm) || 0
  );
  const maxHeartRateRef = useRef<number>(
    Number(config?.maxHeartRateBpm) || Number(config?.biometrics?.maxHeartRateBpm) || 0
  );
  const lastStepTimeRef = useRef<number>(0);
  const isClosingSessionRef = useRef<boolean>(false);

  // Live Bluetooth Heart Rate Sensor (0x180D / 0x2A37) subscription + session avg/max integration
  useEffect(() => {
    const seedAvg = avgHeartRateRef.current;
    const seedMax = maxHeartRateRef.current;
    const resumedArrows = Array.isArray(config?.ends)
      ? config.ends.reduce(
          (acc: number, e: any) =>
            acc +
            (Array.isArray(e?.arrows)
              ? e.arrows.filter((a: any) => a !== "" && a !== undefined).length
              : 0),
          0
        )
      : 0;
    const seedWeight = Math.max(1, resumedArrows * 4);
    if (seedAvg >= 30 && hrSamplesCountRef.current === 0) {
      hrSumRef.current = seedAvg * seedWeight;
      hrSamplesCountRef.current = seedWeight;
    }
    resetBleHeartRateSessionStats(0, 0);
    bleTrackerRef.current.resetSessionStats(0, 0);
    tryAutoReconnectBleHeartRate();

    return subscribeBleHeartRate((next) => {
      bleHrStatusRef.current = next;
      setBleHrStatus(next);
      if (
        next.state === "connected" &&
        next.contactDetected !== false &&
        next.currentBpm >= 30 &&
        next.currentBpm <= 245 &&
        next.lastSampleAt > lastBleSampleAtRef.current
      ) {
        lastBleSampleAtRef.current = next.lastSampleAt;
        bleTrackerRef.current.recordSample(
          next.currentBpm,
          next.contactDetected,
          next.lastSampleAt
        );
        hrSumRef.current += next.currentBpm;
        hrSamplesCountRef.current += 1;
        const computedAvg = Math.round(hrSumRef.current / hrSamplesCountRef.current);
        avgHeartRateRef.current = computedAvg;
        setAvgHeartRateBpm(computedAvg);
        const computedMax = Math.max(maxHeartRateRef.current, next.currentBpm, computedAvg);
        if (computedMax > maxHeartRateRef.current) {
          maxHeartRateRef.current = computedMax;
          setMaxHeartRateBpm(computedMax);
        }
      }
    });
  }, []);

  const stopNativeLocationTracking = () => {
    try {
      if (typeof window !== "undefined" && (window as any).ArcheryLocationNativeBridge?.stopSessionTracking) {
        (window as any).ArcheryLocationNativeBridge.stopSessionTracking();
      }
    } catch {}
  };

  // Refs
  const dianaRef = useRef<SVGSVGElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  // Live Session GPS + Real Bipedal Walking Gait + Native Android Bridge Fusion
  useEffect(() => {
    if (typeof window === "undefined") return;

    const initialMeters = Number(config?.gpsDistanceM) || Number(config?.distanceWalkedM) || 0;
    const initialSteps = Number(config?.stepsCount) || Number(config?.biometrics?.stepsCount) || 0;
    gpsDistanceAccumRef.current = Math.max(gpsDistanceAccumRef.current, initialMeters);
    stepsCountRef.current = Math.max(stepsCountRef.current, initialSteps);
    walkingFusionRef.current = createWalkingFusionState(
      gpsDistanceAccumRef.current,
      stepsCountRef.current
    );

    const gaitState = createGaitDetectorState(stepsCountRef.current);
    const gpsAnchor = createGpsAnchorState(gpsDistanceAccumRef.current);
    let watchId: number | null = null;

    const handleScreenTouch = () => {
      notifyScreenInteraction(gaitState, Date.now());
    };
    window.addEventListener("pointerdown", handleScreenTouch, { passive: true });
    window.addEventListener("touchstart", handleScreenTouch, { passive: true });

    // Bind Native Android 50Hz Accelerometer + Hardware GNSS Bridge (keeps counting in pocket / WakeLock)
    const handleNativeMovement = (
      nativeMeters: number,
      nativeHasFix: boolean,
      nativeSteps: number
    ) => {
      const now = Date.now();
      if (typeof nativeHasFix === "boolean" && nativeHasFix) {
        setGpsActive(true);
      }
      // Guard against screen-tap vibrations on older APKs
      const inTouchLockout = gaitState.lastTouchMs > 0 && now - gaitState.lastTouchMs < 1800;
      let fusedM = gpsDistanceAccumRef.current;

      if (!inTouchLockout && typeof nativeSteps === "number" && nativeSteps > stepsCountRef.current) {
        stepsCountRef.current = Math.round(nativeSteps);
        gaitState.creditedSteps = Math.max(gaitState.creditedSteps, stepsCountRef.current);
        fusedM = recordFusedSteps(
          walkingFusionRef.current,
          stepsCountRef.current,
          now,
          user.physicalData?.height
        );
      }
      if (typeof nativeMeters === "number" && Number.isFinite(nativeMeters) && nativeMeters > 0) {
        fusedM = Math.max(
          fusedM,
          recordFusedGpsMeters(walkingFusionRef.current, nativeMeters, now)
        );
      }
      if (fusedM > gpsDistanceAccumRef.current) {
        gpsDistanceAccumRef.current = fusedM;
        setGpsDistanceM((curr) => Math.max(curr, fusedM));
      }
    };

    (window as any).__onNativeMovementUpdate = handleNativeMovement;
    (window as any).__onNativeLocationUpdate = handleNativeMovement;
    try {
      const locBridge = (window as any).ArcheryLocationNativeBridge;
      if (locBridge?.startSessionTracking) {
        locBridge.startSessionTracking(gpsDistanceAccumRef.current);
      }
    } catch {}

    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            const now = Date.now();
            const { latitude, longitude, accuracy, speed } = pos.coords;
            const res = processGpsCoordinateFix(
              gpsAnchor,
              latitude,
              longitude,
              accuracy,
              now,
              speed
            );
            setGpsActive(res.hasSatelliteLock);
            if (res.accumulatedMeters > walkingFusionRef.current.lastGpsMeters) {
              const nextDistM = recordFusedGpsMeters(
                walkingFusionRef.current,
                res.accumulatedMeters,
                now
              );
              gpsDistanceAccumRef.current = Math.max(gpsDistanceAccumRef.current, nextDistM);
              setGpsDistanceM((curr) => Math.max(curr, gpsDistanceAccumRef.current));
            }
          },
          () => {
            setGpsActive(false);
          },
          {
            enableHighAccuracy: true,
            maximumAge: 1000,
            timeout: 15000
          }
        );
      } catch {}
    }

    const handleMotion = (ev: DeviceMotionEvent) => {
      const acc = ev.accelerationIncludingGravity;
      if (!acc) return;
      const now = Date.now();
      const prevSteps = stepsCountRef.current;
      const nextSteps = processAccelerometerSample(
        gaitState,
        acc.x || 0,
        acc.y || 0,
        acc.z || 0,
        now
      );
      if (nextSteps > prevSteps) {
        stepsCountRef.current = nextSteps;
        const nextDistM = recordFusedSteps(
          walkingFusionRef.current,
          nextSteps,
          now,
          user.physicalData?.height
        );
        gpsDistanceAccumRef.current = Math.max(gpsDistanceAccumRef.current, nextDistM);
        setGpsDistanceM((curr) => Math.max(curr, gpsDistanceAccumRef.current));
      }
    };

    if ("DeviceMotionEvent" in window) {
      window.addEventListener("devicemotion", handleMotion);
    }

    return () => {
      stopNativeLocationTracking();
      (window as any).__onNativeMovementUpdate = undefined;
      (window as any).__onNativeLocationUpdate = undefined;
      window.removeEventListener("pointerdown", handleScreenTouch);
      window.removeEventListener("touchstart", handleScreenTouch);
      if (watchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {}
      }
      window.removeEventListener("devicemotion", handleMotion);
    };
  }, []);

  // Intercept Android hardware back button so the archer does not accidentally exit an active scoring session
  useEffect(() => {
    return registerModalDismiss(() => setIsExitModalOpen(true));
  }, []);

  useEffect(() => {
    if (isExitModalOpen) {
      return registerModalDismiss(() => setIsExitModalOpen(false));
    }
  }, [isExitModalOpen]);

  useEffect(() => {
    if (isFinishing) {
      return registerModalDismiss(() => setIsFinishing(false));
    }
  }, [isFinishing]);

  useEffect(() => {
    if (showDispersionDrawer) {
      return registerModalDismiss(() => setShowDispersionDrawer(false));
    }
  }, [showDispersionDrawer]);

  useEffect(() => {
    if (isWatchModalOpen) {
      return registerModalDismiss(() => setIsWatchModalOpen(false));
    }
  }, [isWatchModalOpen]);

  useEffect(() => {
    if (isConfirmingVolume) {
      return registerModalDismiss(() => setIsConfirmingVolume(false));
    }
  }, [isConfirmingVolume]);

  useEffect(() => {
    if (sharePreview) {
      return registerModalDismiss(() => setSharePreview(null));
    }
  }, [sharePreview]);

  // Keep endNote synchronized with the currently selected End
  useEffect(() => {
    setEndNote(ends[currentEndIdx]?.note || "");
    setEditingArrowSlot(null);
  }, [currentEndIdx]);

  // Load settings and restore draft if applicable on mount
  useEffect(() => {
    isClosingSessionRef.current = false;

    async function loadInitialSettings() {
      const size = await getLocalSetting<string>("font_size_scoring", "normal");
      setFontSize(size);
    }
    loadInitialSettings();

    if (config.isDraft) {
      const clonedEnds = buildInitialScoringEnds(config);
      const clonedImpacts: ShotImpact[] = Array.isArray(config.impacts)
        ? config.impacts.map((imp: any) => ({ ...imp }))
        : [];
      endsRef.current = clonedEnds;
      setEnds(clonedEnds);
      setImpacts(clonedImpacts);
      setSessionNote(config.sessionNote || "");
      if (config.mode === "TARGET" || config.mode === "KEYBOARD") {
        setMode(config.mode);
      }
      if (typeof config.tallyCount === "number" && Number.isFinite(config.tallyCount)) {
        const nextTally = Math.max(0, Math.floor(config.tallyCount));
        tallyCountRef.current = nextTally;
        setTallyCount(nextTally);
      } else if (config.practiceType === "Volumen" && typeof config.totalArrowsVolume === "number") {
        const nextTally = Math.max(0, Math.floor(config.totalArrowsVolume));
        tallyCountRef.current = nextTally;
        setTallyCount(nextTally);
      }
      if (typeof config.watchPhysicalArrows === "number" && Number.isFinite(config.watchPhysicalArrows)) {
        const nextWatchArrows = Math.max(0, Math.floor(config.watchPhysicalArrows));
        watchPhysicalArrowsRef.current = nextWatchArrows;
        setWatchPhysicalArrows(nextWatchArrows);
      }
      if (typeof config.watchVolumeScore === "number" && Number.isFinite(config.watchVolumeScore)) {
        setWatchVolumeScore(Math.max(0, Math.floor(config.watchVolumeScore)));
      }
      if (config.sightMark !== undefined && config.sightMark !== null) {
        setSightMarkInput(String(config.sightMark));
      }
      const savedSteps = Number(config.stepsCount) || Number(config.biometrics?.stepsCount) || 0;
      if (savedSteps > 0) {
        stepsCountRef.current = Math.max(stepsCountRef.current, savedSteps);
      }
      const savedDist =
        typeof config.gpsDistanceM === "number" && config.gpsDistanceM > 0
          ? config.gpsDistanceM
          : typeof config.distanceWalkedM === "number" && config.distanceWalkedM > 0
            ? config.distanceWalkedM
            : typeof config.biometrics?.distanceWalkedM === "number" && config.biometrics.distanceWalkedM > 0
              ? config.biometrics.distanceWalkedM
              : 0;
      if (savedDist > 0) {
        gpsDistanceAccumRef.current = Math.max(gpsDistanceAccumRef.current, savedDist);
        setGpsDistanceM(savedDist);
      }

      const { endIdx: targetEnd, arrowIdx: targetArrow } = resolveInitialScoringCursor(config, clonedEnds);
      currentEndIdxRef.current = targetEnd;
      currentArrowIdxRef.current = targetArrow;
      setCurrentEndIdx(targetEnd);
      setCurrentArrowIdx(targetArrow);
      setEndNote(clonedEnds[targetEnd]?.note || "");
    } else {
      const initialEnds = buildInitialScoringEnds(config);
      endsRef.current = initialEnds;
      setEnds(initialEnds);
      setImpacts([]);
      currentEndIdxRef.current = 0;
      currentArrowIdxRef.current = 0;
      setCurrentEndIdx(0);
      setCurrentArrowIdx(0);
      setEndNote("");
    }
  }, [config]);

  // Synchronize tallyCount when ends state is loaded or updated
  useEffect(() => {
    if (config.practiceType === "Volumen" && ends.length > 0) {
      const shotCount = ends.reduce((sum, e) => sum + e.arrows.filter(a => a !== "").length, 0);
      setTallyCount(shotCount);
    }
  }, [ends, config.practiceType]);

  // Sum total score
  const getScoreValue = (val: string): number => {
    if (val === "X" || val === "10") return 10;
    if (val === "M" || val === "") return 0;
    return Number(val) || 0;
  };

  const calculateTotalScore = (): number => {
    let sum = 0;
    ends.forEach((e) => {
      e.arrows.forEach((a) => {
        sum += getScoreValue(a);
      });
    });
    return sum;
  };

  // Real-time Biometric Calculations: Walking Distance (GPS + Fallback) & Active Kcal (Bow Draw + Walking)
  const totalShotArrows = useMemo(() => {
    if (config.practiceType === "Volumen") return tallyCount;
    return ends.reduce((sum, e) => sum + e.arrows.filter((a) => a !== "").length, 0);
  }, [config.practiceType, tallyCount, ends]);

  const completedEndsCount = useMemo(() => {
    return ends.filter(
      (e) => e.arrows.length > 0 && e.arrows.every((a) => a !== "" && a !== undefined)
    ).length;
  }, [ends]);

  // Real-time Biometric Distance: 100% real movement during active session (never derived from arrow ends)
  const distanceWalkedM = useMemo(() => {
    return Math.max(0, Math.round(gpsDistanceM));
  }, [gpsDistanceM]);

  const bowPoundageLbs = useMemo(() => {
    const rawLb = config?.bowPoundageLbs ?? user?.bowConfig?.poundage;
    const localeParsed = parseLocaleDecimal(rawLb, NaN);
    if (Number.isFinite(localeParsed) && localeParsed >= 12 && localeParsed <= 85) {
      return localeParsed;
    }
    return parseBowPoundageLbs(user, config?.bowPoundageLbs);
  }, [user, config]);

  const athleteWeightKg = useMemo(() => {
    const localeParsed = parseLocaleDecimal(user?.physicalData?.weight, NaN);
    if (Number.isFinite(localeParsed) && localeParsed >= 30 && localeParsed <= 180) {
      return localeParsed;
    }
    return parseAthleteWeightKg(user);
  }, [user]);

  const normalizedSightMark = useMemo(() => {
    if (!sightMarkInput.trim()) return undefined;
    const parsed = parseLocaleDecimal(sightMarkInput, NaN);
    return Number.isFinite(parsed) ? parsed : undefined;
  }, [sightMarkInput]);

  // Auto-update the athlete's Sight Marks Notebook whenever a valid sight mark is entered
  const syncSightMarkToNotebook = (rawMark: string) => {
    const trimmed = rawMark.trim();
    if (!trimmed || !user?.uid) return;
    const parsed = parseLocaleDecimal(trimmed, NaN);
    if (!Number.isFinite(parsed)) return;
    saveSightMark(
      user.uid,
      Number(config.distance) || 18,
      trimmed,
      user?.bowConfig?.id || user?.bowConfig?.type || "default"
    );
  };

  useEffect(() => {
    if (normalizedSightMark === undefined || !sightMarkInput.trim() || !user?.uid) return;
    const timer = setTimeout(() => {
      saveSightMark(
        user.uid,
        Number(config.distance) || 18,
        sightMarkInput.trim(),
        user?.bowConfig?.id || user?.bowConfig?.type || "default"
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [normalizedSightMark, sightMarkInput, user?.uid, user?.bowConfig?.id, user?.bowConfig?.type, config.distance]);

  const activeKcal = useMemo(() => {
    return calculateActiveKcal({
      arrowsCount: totalShotArrows + (Number(config.warmupArrows) || 0),
      distanceWalkedM,
      bowPoundageLbs,
      athleteWeightKg
    });
  }, [totalShotArrows, config.warmupArrows, distanceWalkedM, bowPoundageLbs, athleteWeightKg]);

  // Canonical live draft ID per session + separate physical watch arrow counter for scored rounds
  const canonicalDraftId = useMemo(
    () => config.draftId || (config.isDraft && config.id ? config.id : "") || `SES-DRAFT-${user.uid}`,
    [config.draftId, config.isDraft, config.id, user.uid]
  );
  const activeSessionIdRef = useRef<string>(canonicalDraftId);
  const endNoteRef = useRef<string>(endNote);
  useEffect(() => {
    endNoteRef.current = endNote;
  }, [endNote]);

  useEffect(() => {
    activeSessionIdRef.current = canonicalDraftId;
  }, [canonicalDraftId]);

  const latestHrForWatchRef = useRef({
    bleState: bleHrStatus.state,
    bleBpm: bleHrStatus.currentBpm,
    watchBpm: watchLiveHr.bpm,
    watchAt: watchLiveHr.at,
    avgBpm: avgHeartRateBpm,
    maxBpm: maxHeartRateBpm
  });
  latestHrForWatchRef.current = {
    bleState: bleHrStatus.state,
    bleBpm: bleHrStatus.currentBpm,
    watchBpm: watchLiveHr.bpm,
    watchAt: watchLiveHr.at,
    avgBpm: avgHeartRateBpm,
    maxBpm: maxHeartRateBpm
  };

  const liveWatchSnapshot = useMemo<BiometricSessionSnapshot>(() => {
    const currentArrows = (ends[currentEndIdx]?.arrows || []).filter(
      (a) => a !== "" && a !== undefined
    );
    const effectiveWatchArrows =
      config.practiceType === "Volumen"
        ? tallyCount
        : Math.max(totalShotArrows, watchPhysicalArrows);
    const hrSnap = latestHrForWatchRef.current;
    const freshWatchBpm =
      hrSnap.watchBpm >= 30 && hrClockMs - hrSnap.watchAt <= 20_000 ? hrSnap.watchBpm : 0;
    const effectiveLiveBpm =
      hrSnap.bleState === "connected" && hrSnap.bleBpm >= 30
        ? hrSnap.bleBpm
        : freshWatchBpm >= 30
        ? freshWatchBpm
        : 0;
    return {
      sessionId: activeSessionIdRef.current,
      sessionActive: true,
      arrowsCount: effectiveWatchArrows,
      totalScore: config.practiceType === "Volumen" ? watchVolumeScore : calculateTotalScore(),
      distanceM: Number(config.distance) || 18,
      arrowsPerEnd: Number(config.arrowsPerEnd) || 6,
      endsCount: Number(config.endsCount) || 12,
      completedEnds: completedEndsCount,
      currentEndIndex: currentEndIdx,
      currentEndArrows: currentArrows,
      stepsCount: stepsCountRef.current,
      gpsDistanceM: Math.round(gpsDistanceM),
      distanceWalkedM,
      gpsActive,
      activeKcal,
      ...(effectiveLiveBpm >= 30 ? { heartRateBpm: effectiveLiveBpm } : {}),
      ...(hrSnap.avgBpm >= 30 ? { avgHeartRateBpm: hrSnap.avgBpm } : {}),
      ...(hrSnap.maxBpm >= 30 ? { maxHeartRateBpm: hrSnap.maxBpm } : {}),
      bowPoundageLbs,
      practiceType: config.practiceType || "Práctica",
      bowType: config.bowType || user.bowConfig?.type || "Recurve",
      autoDetectEnabled,
      analysisMode: false,
      updatedAt: Date.now()
    };
  }, [
    config.draftId,
    config.id,
    user.uid,
    tallyCount,
    totalShotArrows,
    watchPhysicalArrows,
    watchVolumeScore,
    ends,
    config.distance,
    config.arrowsPerEnd,
    config.endsCount,
    completedEndsCount,
    currentEndIdx,
    gpsDistanceM,
    distanceWalkedM,
    gpsActive,
    activeKcal,
    bowPoundageLbs,
    config.practiceType,
    config.bowType,
    user.bowConfig?.type,
    autoDetectEnabled
  ]);

  const latestWatchSnapshotRef = useRef<BiometricSessionSnapshot>(liveWatchSnapshot);
  latestWatchSnapshotRef.current = liveWatchSnapshot;

  // Initialize phone-watch cloud pairing code AND re-publish active session state + request live watch pulse
  useEffect(() => {
    if (!user?.uid || user.uid === "USR-GUEST-OFFLINE") return;
    let cancelled = false;
    const ensureScoringWatchReady = (uid: string) => {
      if (cancelled || !uid || uid === "USR-GUEST-OFFLINE") return;
      if (!watchFinishedSessionRef.current && !isClosingSessionRef.current) {
        publishWatchState(latestWatchSnapshotRef.current);
      }
      requestWatchAppHeartRate();
      try {
        biometricsEngine
          .getOrCreatePhoneWatchPairingCode(uid)
          .then(() => {
            if (!cancelled && !watchFinishedSessionRef.current && !isClosingSessionRef.current) {
              publishWatchState(latestWatchSnapshotRef.current);
              requestWatchAppHeartRate();
            }
          })
          .catch(() => {});
      } catch {}
    };

    if (auth.currentUser?.uid) {
      ensureScoringWatchReady(auth.currentUser.uid);
    } else {
      ensureScoringWatchReady(user.uid);
    }
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (fbUser?.uid) {
        ensureScoringWatchReady(fbUser.uid);
      }
    });
    const watchHrKeepalive = setInterval(() => {
      if (cancelled || watchFinishedSessionRef.current || isClosingSessionRef.current) return;
      if (getBleHeartRateStatus().state !== "connected") {
        requestWatchAppHeartRate({ unmute: false });
      }
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(watchHrKeepalive);
      unsubAuth();
    };
  }, [user?.uid]);

  const publishResetWatchState = () => {
    watchPhysicalArrowsRef.current = 0;
    setWatchPhysicalArrows(0);
    publishWatchState({
      ...liveWatchSnapshot,
      sessionId: "",
      sessionActive: false,
      arrowsCount: 0,
      totalScore: 0,
      completedEnds: 0,
      currentEndIndex: 0,
      currentEndArrows: [],
      updatedAt: Date.now()
    });
  };

  // Publish live state to Open Smartwatch Companion (Wear OS, Connect IQ, /watch)
  useEffect(() => {
    if (watchFinishedSessionRef.current || isClosingSessionRef.current) return;
    publishWatchState(liveWatchSnapshot);
  }, [liveWatchSnapshot]);

  // Debounced hot autosave (`600ms` + immediate flush on visibilitychange / unmount)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingAutoSaveRef = useRef(false);
  const flushDraftSaveRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (isClosingSessionRef.current) return;
    if (ends.length === 0) return;

    // Evitamos autoguardar si es el estado inicial vacío
    const hasAnyShot = ends.some((e) => e.arrows.some((a) => a !== ""));
    if (!hasAnyShot && impacts.length === 0 && tallyCount === 0) return;

    const sessionId = canonicalDraftId;
    const totalScoreSnapshot =
      config.practiceType === "Volumen" ? 0 : Math.min(2000, calculateTotalScore());

    const persistDraftNow = async () => {
      if (isClosingSessionRef.current) return;
      hasPendingAutoSaveRef.current = false;
      const nowTs = Date.now();
      const draftObj = sanitizeForFirestore({
        id: sessionId,
        userId: user.uid,
        userName: user.fullName || user.nickname || "Arquero",
        clubId: user.clubId || null,
        timestamp: config.timestamp || nowTs,
        updatedAt: nowTs,
        practiceType: config.practiceType || "Práctica",
        bowType: config.bowType || "Recurve",
        distance: parseLocaleDecimal(config.distance, 18) || 18,
        ...(config.distanceUnit ? { distanceUnit: config.distanceUnit } : {}),
        ...(config.distanceValue ? { distanceValue: parseLocaleDecimal(config.distanceValue, 18) } : {}),
        ...(normalizedSightMark !== undefined ? { sightMark: normalizedSightMark } : {}),
        format: config.format || "Libre",
        endsCount: Math.min(100, Number(config.endsCount) || 10),
        arrowsPerEnd: Math.min(20, Number(config.arrowsPerEnd) || 3),
        maxScore: Math.min(2000, Number(config.maxScore) || 300),
        score: totalScoreSnapshot,
        isVolumeOnly: config.practiceType === "Volumen",
        totalArrowsVolume: config.practiceType === "Volumen" ? tallyCount : totalShotArrows,
        distanceWalkedM,
        gpsDistanceM: Math.round(gpsDistanceM),
        stepsCount: stepsCountRef.current,
        activeKcal,
        bowPoundageLbs,
        ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
        ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {}),
        biometrics: {
          activeKcal,
          distanceWalkedM,
          stepsCount: stepsCountRef.current,
          ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
          ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {})
        },
        ends: ends.slice(0, 100),
        sessionNote: sessionNote || "",
        impacts: impacts.slice(0, 500),
        isDraft: true
      });

      try {
        if (isClosingSessionRef.current) return;
        await saveLocalSession(sessionId, draftObj);

        if (isClosingSessionRef.current) return;
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "sessions",
          operation: "UPDATE",
          payloadId: sessionId,
          payload: draftObj,
          timestamp: nowTs
        });
      } catch (err) {
        console.error("Hot autosave failed", err);
      }
    };

    flushDraftSaveRef.current = persistDraftNow;
    hasPendingAutoSaveRef.current = true;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistDraftNow();
    }, 600);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    ends,
    impacts,
    sessionNote,
    tallyCount,
    distanceWalkedM,
    activeKcal,
    normalizedSightMark,
    canonicalDraftId
  ]);

  // Keep an always-fresh in-memory snapshot of the live scoring session so switching tabs
  // (e.g. Sesión <-> Análisis) restores every arrow, impact, end cursor, note & biometric instantly
  useEffect(() => {
    if (isClosingSessionRef.current || ends.length === 0) return;
    const nowTs = Date.now();
    latestLiveSnapshotRef.current = {
      ...config,
      id: canonicalDraftId,
      draftId: canonicalDraftId,
      isDraft: true,
      timestamp: sessionTimestampRef.current,
      updatedAt: nowTs,
      ends: ends.map((e) => ({ arrows: [...e.arrows], note: e.note || "" })),
      impacts: impacts.map((imp) => ({ ...imp })),
      currentEndIdx,
      currentArrowIdx,
      mode,
      sessionNote,
      ...(normalizedSightMark !== undefined
        ? { sightMark: normalizedSightMark }
        : sightMarkInput.trim()
          ? { sightMark: sightMarkInput.trim() }
          : {}),
      tallyCount,
      totalArrowsVolume: config.practiceType === "Volumen" ? tallyCount : totalShotArrows,
      watchPhysicalArrows,
      watchVolumeScore,
      distanceWalkedM,
      gpsDistanceM: Math.round(gpsDistanceM),
      stepsCount: stepsCountRef.current,
      activeKcal,
      ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
      ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {}),
      _hrSum: hrSumRef.current,
      _hrSamplesCount: hrSamplesCountRef.current,
      biometrics: {
        activeKcal,
        distanceWalkedM,
        stepsCount: stepsCountRef.current,
        ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
        ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {})
      }
    };
  }, [
    config,
    canonicalDraftId,
    ends,
    impacts,
    currentEndIdx,
    currentArrowIdx,
    mode,
    sessionNote,
    normalizedSightMark,
    sightMarkInput,
    tallyCount,
    totalShotArrows,
    watchPhysicalArrows,
    watchVolumeScore,
    distanceWalkedM,
    gpsDistanceM,
    activeKcal,
    avgHeartRateBpm,
    maxHeartRateBpm
  ]);

  useEffect(() => {
    const handleVisibilityFlush = () => {
      if (
        document.visibilityState === "hidden" &&
        hasPendingAutoSaveRef.current &&
        !isClosingSessionRef.current
      ) {
        if (autoSaveTimerRef.current) {
          clearTimeout(autoSaveTimerRef.current);
          autoSaveTimerRef.current = null;
        }
        void flushDraftSaveRef.current?.();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityFlush);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityFlush);
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (!isClosingSessionRef.current && latestLiveSnapshotRef.current) {
        onPreserveSnapshotRef.current?.(latestLiveSnapshotRef.current);
      }
      if (hasPendingAutoSaveRef.current && !isClosingSessionRef.current) {
        void flushDraftSaveRef.current?.();
      }
    };
  }, []);

  // Scroll active row into view in keyboard table
  useEffect(() => {
    if (tableContainerRef.current && mode === "KEYBOARD") {
      const container = tableContainerRef.current;
      const activeRow = container.querySelector(`tr[data-active="true"]`);
      if (activeRow) {
        activeRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, [currentEndIdx, mode]);

  const calculateEndTotal = (endIdx: number): number => {
    if (!ends[endIdx]) return 0;
    return ends[endIdx].arrows.reduce((sum, val) => sum + getScoreValue(val), 0);
  };

  const calculateRunningTotal = (endIdx: number): number => {
    let runningSum = 0;
    for (let i = 0; i <= endIdx; i++) {
      runningSum += calculateEndTotal(i);
    }
    return runningSum;
  };

  // Verifica si el end actual tiene todas sus flechas anotadas
  const isCurrentEndComplete = useMemo(() => {
    const curEnd = ends[currentEndIdx];
    if (!curEnd || !curEnd.arrows || curEnd.arrows.length === 0) return false;
    return (
      curEnd.arrows.length === config.arrowsPerEnd &&
      curEnd.arrows.every((a) => a !== "" && a !== undefined)
    );
  }, [ends, currentEndIdx, config.arrowsPerEnd]);

  // Keyboard tactile touch event handler
  const handleScoreInput = (
    value: string,
    fromTargetShot: boolean = false,
    fromWatch: boolean = false
  ) => {
    const liveEnds = endsRef.current;
    const startEndIdx = currentEndIdxRef.current;
    const startArrowIdx = currentArrowIdxRef.current;
    const activeEditSlot = fromWatch ? null : editingArrowSlotRef.current;

    if (startEndIdx >= config.endsCount) return;

    let targetEndIdx = startEndIdx;
    let targetArrowIdx = startArrowIdx;

    // Si el end ya tiene todas las flechas registradas:
    // - desde el reloj (fromWatch): avanzar automáticamente al siguiente end para no perder ningún tiro
    // - desde pantalla táctil sin casilla en edición: bloquear hasta confirmar end
    const currentEnd = liveEnds[targetEndIdx];
    const isEndFull =
      currentEnd &&
      currentEnd.arrows.length === config.arrowsPerEnd &&
      currentEnd.arrows.every((a) => a !== "" && a !== undefined);

    if (isEndFull && activeEditSlot === null) {
      if (fromWatch && targetEndIdx < config.endsCount - 1) {
        targetEndIdx = targetEndIdx + 1;
        targetArrowIdx = 0;
        currentEndIdxRef.current = targetEndIdx;
        setCurrentEndIdx(targetEndIdx);
      } else {
        return;
      }
    } else if (fromWatch) {
      const targetArr = liveEnds[targetEndIdx]?.arrows || [];
      if (targetArr[targetArrowIdx] && targetArr[targetArrowIdx] !== "") {
        const emptySlot = targetArr.findIndex((a) => !a || a === "");
        if (emptySlot !== -1) {
          targetArrowIdx = emptySlot;
        }
      }
    }

    if (value === "X" || value === "10") {
      triggerHaptic("gold");
    } else if (value === "M") {
      triggerHaptic("miss");
    } else {
      triggerHaptic("arrow");
    }

    if (!fromTargetShot && value === "M") {
      setImpacts((prev) =>
        prev.filter((imp) => !(imp.endIdx === targetEndIdx && imp.arrowIdx === targetArrowIdx))
      );
    }

    const existingArrows = liveEnds[targetEndIdx]?.arrows || [];
    const updatedArrowsPreview = [...existingArrows];
    updatedArrowsPreview[targetArrowIdx] = value;

    const nextEnds = [...liveEnds];
    if (nextEnds[targetEndIdx]) {
      nextEnds[targetEndIdx] = {
        ...nextEnds[targetEndIdx],
        arrows: updatedArrowsPreview
      };
    }
    endsRef.current = nextEnds;
    setEnds(nextEnds);

    editingArrowSlotRef.current = null;
    setEditingArrowSlot(null);

    if (targetEndIdx !== startEndIdx) {
      const nextEmpty = updatedArrowsPreview.findIndex((a, idx) => idx > 0 && (!a || a === ""));
      const nextSlot = nextEmpty !== -1 ? nextEmpty : Math.min(1, config.arrowsPerEnd - 1);
      currentArrowIdxRef.current = nextSlot;
      setCurrentArrowIdx(nextSlot);
    } else {
      // Advance cell pointer index to next empty slot (sin avanzar de end automáticamente)
      advanceCell(updatedArrowsPreview, targetArrowIdx);
    }
  };

  const advanceCell = (arrowsAfterShot?: string[], fromArrowIdx?: number) => {
    const baseArrowIdx = typeof fromArrowIdx === "number" ? fromArrowIdx : currentArrowIdxRef.current;
    const arr = arrowsAfterShot || endsRef.current[currentEndIdxRef.current]?.arrows || [];
    // Seek next empty slot starting after baseArrowIdx, then wrap from 0
    for (let i = baseArrowIdx + 1; i < config.arrowsPerEnd; i++) {
      if (!arr[i] || arr[i] === "") {
        currentArrowIdxRef.current = i;
        setCurrentArrowIdx(i);
        return;
      }
    }
    for (let i = 0; i < baseArrowIdx; i++) {
      if (!arr[i] || arr[i] === "") {
        currentArrowIdxRef.current = i;
        setCurrentArrowIdx(i);
        return;
      }
    }
    if (baseArrowIdx < config.arrowsPerEnd - 1) {
      currentArrowIdxRef.current = baseArrowIdx + 1;
      setCurrentArrowIdx(baseArrowIdx + 1);
    }
  };

  const handleConfirmEnd = () => {
    const curEndIdx = currentEndIdxRef.current;
    const liveEndArrows = endsRef.current[curEndIdx]?.arrows || [];
    const liveEndComplete =
      liveEndArrows.length === config.arrowsPerEnd &&
      liveEndArrows.every((a) => a !== "" && a !== undefined);
    // Blindaje: No permitir pasar al siguiente end si no se han anotado las flechas
    if (!liveEndComplete) {
      return;
    }

    triggerHaptic("confirm");
    const noteToSave = endNoteRef.current;
    setEnds((prevEnds) => {
      const newEnds = [...prevEnds];
      if (newEnds[curEndIdx]) {
        newEnds[curEndIdx] = {
          ...newEnds[curEndIdx],
          note: noteToSave || newEnds[curEndIdx].note || "",
        };
      }
      endsRef.current = newEnds;
      return newEnds;
    });
    endNoteRef.current = "";
    setEndNote("");

    if (curEndIdx < config.endsCount - 1) {
      currentEndIdxRef.current = curEndIdx + 1;
      currentArrowIdxRef.current = 0;
      setCurrentEndIdx(curEndIdx + 1);
      setCurrentArrowIdx(0);
    } else {
      // Completed all ends, trigger session summary notes modal
      setIsFinishing(true);
    }
  };

  const handleBackspace = () => {
    const liveEnds = endsRef.current;
    const curEndIdx = currentEndIdxRef.current;
    const curArrowIdx = currentArrowIdxRef.current;
    let targetArrow = curArrowIdx;
    let targetEnd = curEndIdx;

    // Si ya completamos todos los ends y la planilla está llena, retrocedemos al último casillero
    if (curEndIdx >= config.endsCount) {
      targetEnd = config.endsCount - 1;
      targetArrow = config.arrowsPerEnd - 1;
    } else {
      // Verificamos si la celda actual tiene valor
      const currentValue = liveEnds[curEndIdx]?.arrows[curArrowIdx];
      if (currentValue !== undefined && currentValue !== "") {
        // Si no está vacía, borramos el valor actual sin mover el cursor
        targetEnd = curEndIdx;
        targetArrow = curArrowIdx;
      } else {
        // Si está vacía, retrocedemos y borramos la celda anterior
        if (curArrowIdx > 0) {
          targetArrow = curArrowIdx - 1;
        } else if (curEndIdx > 0) {
          targetEnd = curEndIdx - 1;
          targetArrow = config.arrowsPerEnd - 1;
        } else {
          return; // ya estamos en la primera celda vacía
        }
      }
    }

    currentEndIdxRef.current = targetEnd;
    currentArrowIdxRef.current = targetArrow;
    setCurrentEndIdx(targetEnd);
    setCurrentArrowIdx(targetArrow);
    triggerHaptic("undo");

    // Clear the impact marker independently (no nested setState)
    setImpacts((prev) =>
      prev.filter((imp) => !(imp.endIdx === targetEnd && imp.arrowIdx === targetArrow))
    );

    // Clear the score value in ends
    const nextEnds = liveEnds.map((e, eIdx) => {
      if (eIdx !== targetEnd) return e;
      const arrows = [...e.arrows];
      arrows[targetArrow] = "";
      return { ...e, arrows };
    });
    endsRef.current = nextEnds;
    setEnds(nextEnds);
  };

  // Scorecard Sharing (Diana + Planilla Image + Clean Scorecard Text without homepage URL)
  const handleShareScorecardWhatsApp = async () => {
    setIsGeneratingImage(true);
    try {
      const isVolMode = config.practiceType === "Volumen";
      const totalScore = isVolMode ? 0 : calculateTotalScore();
      const maxScore = isVolMode
        ? 0
        : config.maxScore || config.endsCount * config.arrowsPerEnd * 10;
      const tens = isVolMode
        ? 0
        : ends.reduce((acc, e) => acc + e.arrows.filter((a) => a === "10" || a === "X").length, 0);
      const xs = isVolMode
        ? 0
        : ends.reduce((acc, e) => acc + e.arrows.filter((a) => a === "X").length, 0);
      const volumeArrows =
        isFinishing && confirmedVolume > 0 ? confirmedVolume : tallyCount;
      const archerName = user.nickname || user.fullName || "Arquero";

      const result = await shareScorecardWhatsAppNative({
        impacts: isVolMode ? [] : impacts,
        ends,
        presetType,
        score: totalScore,
        maxScore,
        tensCount: tens,
        xsCount: xs,
        isVolumeOnly: isVolMode,
        practiceType: config.practiceType,
        arrowsCount: isVolMode ? volumeArrows : totalShotArrows,
        arrowsPerEnd: config.arrowsPerEnd,
        distanceM: config.distance || 70,
        distanceLabel: shootingDistanceLabel,
        bowType: config.bowType || user.bowConfig?.type || "Recurve",
        format: config.format || "World Archery",
        archerName,
        dateStr: formatRegionalDate(new Date(), language),
        sessionNote,
        dispersion: isVolMode ? null : globalDispersion,
        activeKcal,
        distanceWalkedM,
        bowPoundageLbs,
        ...(avgHeartRateBpm >= 30 ? { avgHeartRateBpm } : {}),
        ...(maxHeartRateBpm >= 30 ? { maxHeartRateBpm } : {}),
        lang: language,
        unitSystem
      });
      setSharePreview(result);
    } catch (err) {
      console.error("Error sharing WhatsApp scorecard:", err);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  // Helper to convert client coordinates to relative SVG percent coordinates
  const getCoordsFromClient = (clientX: number, clientY: number) => {
    const svgElement = dianaRef.current;
    if (!svgElement) return null;

    const rect = svgElement.getBoundingClientRect();
    const pctX = ((clientX - rect.left) / rect.width) * 100;
    const pctY = ((clientY - rect.top) / rect.height) * 100;

    // Clamp coordinates inside diana bounds (0 to 100)
    const clampedX = Math.max(0, Math.min(100, pctX));
    const clampedY = Math.max(0, Math.min(100, pctY));

    // Calculate score value based on distance from center (50, 50)
    const dx = clampedX - 50;
    const dy = clampedY - 50;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Dynamic scoring based on presetRings
    const sortedRings = [...presetRings].sort((a, b) => a.r - b.r);
    const matchingRing = sortedRings.find((ring) => distance <= ring.r);
    const value = matchingRing ? matchingRing.v : "M";

    return { x: clampedX, y: clampedY, value };
  };

  const registerShot = (x: number, y: number, value: string) => {
    const activeEndIdx = currentEndIdxRef.current;
    const activeArrowIdx = currentArrowIdxRef.current;
    const activeEditSlot = editingArrowSlotRef.current;
    if (activeEndIdx >= config.endsCount) return;

    // Si el end actual ya está completo y el usuario NO seleccionó una casilla específica para corregir, bloquear
    const currentEnd = endsRef.current[activeEndIdx];
    const isEndFull =
      currentEnd &&
      currentEnd.arrows.length === config.arrowsPerEnd &&
      currentEnd.arrows.every((a) => a !== "" && a !== undefined);
    if (isEndFull && activeEditSlot === null) {
      return;
    }

    const newImpact: ShotImpact = {
      endIdx: activeEndIdx,
      arrowIdx: activeArrowIdx,
      x,
      y,
      value
    };

    // Replace any existing impact for the same (endIdx, arrowIdx) so correcting an arrow never duplicates dots
    setImpacts((prev) => [
      ...prev.filter((imp) => !(imp.endIdx === activeEndIdx && imp.arrowIdx === activeArrowIdx)),
      newImpact
    ]);
    handleScoreInput(value, true);

    // Trigger pop animation
    setAnimatingValue({ value, id: Date.now() });

    // Haptic feedback
    if (navigator.vibrate) {
      navigator.vibrate(40);
    }
  };

  const lupaStateRef = useRef(lupaState);
  const getCoordsFromClientRef = useRef(getCoordsFromClient);
  const registerShotRef = useRef(registerShot);
  const scoringConfigRef = useRef(config);
  useEffect(() => {
    lupaStateRef.current = lupaState;
    getCoordsFromClientRef.current = getCoordsFromClient;
    registerShotRef.current = registerShot;
    scoringConfigRef.current = config;
  });

  useEffect(() => {
    const diana = dianaRef.current;
    if (!diana) return;

    const cancelActiveLupa = () => {
      if (lupaTimer.current) {
        clearTimeout(lupaTimer.current);
        lupaTimer.current = null;
      }
      estaScrolleandoRef.current = true;
      setLupaState((prev) =>
        prev.active ? { active: false, x: 50, y: 50, clientX: 0, clientY: 0, value: "" } : prev
      );
    };

    const onStart = (clientX: number, clientY: number) => {
      const liveEndIdx = currentEndIdxRef.current;
      const liveCfg = scoringConfigRef.current;
      const currentArrows = endsRef.current[liveEndIdx]?.arrows || [];
      const actualShots = currentArrows.filter((a) => a !== "").length;
      if (
        liveEndIdx >= liveCfg.endsCount ||
        (actualShots >= liveCfg.arrowsPerEnd && editingArrowSlotRef.current === null)
      ) {
        return;
      }

      touchStartX.current = clientX;
      touchStartY.current = clientY;
      estaScrolleandoRef.current = false;

      const coords = getCoordsFromClientRef.current(clientX, clientY);
      if (!coords) return;

      if (lupaTimer.current) clearTimeout(lupaTimer.current);

      lupaTimer.current = setTimeout(() => {
        if (!estaScrolleandoRef.current) {
          setLupaState({
            active: true,
            x: coords.x,
            y: coords.y,
            clientX,
            clientY,
            value: coords.value
          });
          if (navigator.vibrate) {
            navigator.vibrate(20);
          }
        }
      }, 220);
    };

    const onMove = (clientX: number, clientY: number, e: Event) => {
      const dx = clientX - touchStartX.current;
      const dy = clientY - touchStartY.current;

      if (!lupaStateRef.current.active && Math.sqrt(dx * dx + dy * dy) > 10) {
        estaScrolleandoRef.current = true;
        if (lupaTimer.current) {
          clearTimeout(lupaTimer.current);
          lupaTimer.current = null;
        }
      }

      if (lupaStateRef.current.active || lupaTimer.current) {
        if (e.cancelable) {
          e.preventDefault();
        }

        const coords = getCoordsFromClientRef.current(clientX, clientY);
        if (coords) {
          setLupaState((prev) => {
            if (!prev.active) return prev;
            return {
              ...prev,
              x: coords.x,
              y: coords.y,
              clientX,
              clientY,
              value: coords.value
            };
          });
        }
      }
    };

    const onEnd = (clientX: number, clientY: number, e: Event) => {
      if (lupaTimer.current) {
        clearTimeout(lupaTimer.current);
        lupaTimer.current = null;
      }

      const active = lupaStateRef.current.active;
      const x = lupaStateRef.current.x;
      const y = lupaStateRef.current.y;
      const value = lupaStateRef.current.value;

      if (active) {
        registerShotRef.current(x, y, value);
        setLupaState({ active: false, x: 50, y: 50, clientX: 0, clientY: 0, value: "" });
        if (e.cancelable) e.preventDefault();
      } else if (!estaScrolleandoRef.current) {
        const coords = getCoordsFromClientRef.current(clientX, clientY);
        if (coords) {
          registerShotRef.current(coords.x, coords.y, coords.value);
        }
        if (e.cancelable) e.preventDefault();
      }
    };

    // Single-finger Touch Event Handlers (multi-touch / pinch-zoom safely cancelled)
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        cancelActiveLupa();
        return;
      }
      const touch = e.touches[0];
      onStart(touch.clientX, touch.clientY);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        cancelActiveLupa();
        return;
      }
      const touch = e.touches[0];
      onMove(touch.clientX, touch.clientY, e);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      onEnd(touch.clientX, touch.clientY, e);
    };

    // Mouse Event Handlers
    const handleMouseDown = (e: MouseEvent) => {
      onStart(e.clientX, e.clientY);

      const handleMouseMove = (mvEvent: MouseEvent) => {
        onMove(mvEvent.clientX, mvEvent.clientY, mvEvent);
      };

      const handleMouseUp = (upEvent: MouseEvent) => {
        onEnd(upEvent.clientX, upEvent.clientY, upEvent);
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
      };

      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    };

    diana.addEventListener("touchstart", handleTouchStart, { passive: false });
    diana.addEventListener("touchmove", handleTouchMove, { passive: false });
    diana.addEventListener("touchend", handleTouchEnd, { passive: false });
    diana.addEventListener("touchcancel", cancelActiveLupa);
    diana.addEventListener("mousedown", handleMouseDown);

    return () => {
      diana.removeEventListener("touchstart", handleTouchStart);
      diana.removeEventListener("touchmove", handleTouchMove);
      diana.removeEventListener("touchend", handleTouchEnd);
      diana.removeEventListener("touchcancel", cancelActiveLupa);
      diana.removeEventListener("mousedown", handleMouseDown);
    };
  }, [mode, config.practiceType]);

  // Keep confirmedVolume synced whenever the Finish modal opens
  useEffect(() => {
    if (isFinishing) {
      const scoredArrowsCount = ends.reduce((sum, e) => sum + e.arrows.filter((a) => a !== "").length, 0);
      const initVol =
        config.practiceType === "Volumen"
          ? tallyCount + (config.warmupArrows || 0)
          : scoredArrowsCount + (config.warmupArrows || 0);
      setConfirmedVolume(initVol);
      setSaveType("full");
    }
  }, [isFinishing, ends, tallyCount, config.practiceType, config.warmupArrows]);

  const handleSaveDraft = async () => {
    isClosingSessionRef.current = true;
    hasPendingAutoSaveRef.current = false;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const sessionId = canonicalDraftId;
    const nowTs = Date.now();
    const draftObj = sanitizeForFirestore({
      id: sessionId,
      userId: user.uid,
      userName: user.fullName || user.nickname || "Arquero",
      clubId: user.clubId || null,
      timestamp: config.timestamp || nowTs,
      updatedAt: nowTs,
      practiceType: config.practiceType || "Práctica",
      bowType: config.bowType || "Recurve",
      distance: parseLocaleDecimal(config.distance, 18) || 18,
      ...(config.distanceUnit ? { distanceUnit: config.distanceUnit } : {}),
      ...(config.distanceValue ? { distanceValue: parseLocaleDecimal(config.distanceValue, 18) } : {}),
      ...(normalizedSightMark !== undefined ? { sightMark: normalizedSightMark } : {}),
      format: config.format || "Libre",
      endsCount: Math.min(100, Number(config.endsCount) || 10),
      arrowsPerEnd: Math.min(20, Number(config.arrowsPerEnd) || 3),
      maxScore: Math.min(2000, Number(config.maxScore) || 300),
      score: config.practiceType === "Volumen" ? 0 : Math.min(2000, calculateTotalScore()),
      isVolumeOnly: config.practiceType === "Volumen",
      totalArrowsVolume: config.practiceType === "Volumen" ? tallyCount : totalShotArrows,
      distanceWalkedM,
      gpsDistanceM: Math.round(gpsDistanceM),
      stepsCount: stepsCountRef.current,
      activeKcal,
      bowPoundageLbs,
      ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
      ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {}),
      biometrics: {
        activeKcal,
        distanceWalkedM,
        stepsCount: stepsCountRef.current,
        ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
        ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {})
      },
      ends: ends.slice(0, 100),
      sessionNote: sessionNote || "",
      impacts: impacts.slice(0, 500),
      isDraft: true
    });

    try {
      if (normalizedSightMark !== undefined && sightMarkInput.trim()) {
        syncSightMarkToNotebook(sightMarkInput);
      }
      await saveLocalSession(sessionId, draftObj);
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "UPDATE",
        payloadId: sessionId,
        payload: draftObj,
        timestamp: nowTs
      });
      runSync().catch(() => {});
      latestLiveSnapshotRef.current = null;
      onPreserveSnapshotRef.current?.(null);
      onBack(); // returns to Home
    } catch (err) {
      isClosingSessionRef.current = false;
      console.error("Failed to save session draft", err);
    }
  };

  const cleanupLiveDrafts = async (preserveId?: string) => {
    const draftIds = Array.from(
      new Set(
        [config.draftId, config.id, `SES-DRAFT-${user.uid}`, "SES-TEMP-DRAFT"].filter(
          (id) => Boolean(id) && id !== preserveId
        )
      )
    ) as string[];

    for (const dId of draftIds) {
      await deleteLocalSession(dId);
      if (dId.startsWith("SES-DRAFT-") || dId === config.draftId) {
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "sessions",
          operation: "DELETE",
          payloadId: dId,
          payload: null,
          timestamp: Date.now()
        });
      }
    }
  };

  const handleConfirmAbandon = async () => {
    isClosingSessionRef.current = true;
    bleTrackerRef.current.resetSessionStats(0, 0);
    resetBleHeartRateSessionStats(0, 0);
    publishResetWatchState();
    stopNativeLocationTracking();
    await cleanupLiveDrafts();
    latestLiveSnapshotRef.current = null;
    onPreserveSnapshotRef.current?.(null);
    onBack(); // exits to Home
  };

  const handleDiscard = handleConfirmAbandon;

  const handleRequestDiscard = async () => {
    const confirmed = await showOledConfirm(
      tx(
        "¿Seguro que quieres descartar este entrenamiento? Se perderán todas las flechas registradas.",
        "Are you sure you want to discard this training session? All recorded arrows will be lost."
      ),
      {
        confirmLabel: tx("Sí, Descartar", "Yes, Discard"),
        cancelLabel: tx("Cancelar", "Cancel")
      }
    );
    if (!confirmed) return;
    await handleDiscard();
  };

  const triggerSaveFlow = (type: "full" | "partial") => {
    const scoredArrowsCount = ends.reduce((sum, e) => sum + e.arrows.filter(a => a !== "").length, 0);
    const halfEnds = Math.floor(config.endsCount / 2);
    const actualArrows = type === "partial" 
      ? ends.slice(0, halfEnds).reduce((sum, e) => sum + e.arrows.filter(a => a !== "").length, 0)
      : config.practiceType === "Volumen"
        ? tallyCount
        : scoredArrowsCount;
      
    const totalVolumeInit = actualArrows + (config.warmupArrows || 0);
    
    setSaveType(type);
    setConfirmedVolume(totalVolumeInit);
    setIsConfirmingVolume(true);
    setIsFinishing(false);
  };

  const handleFinishFirstBlockOnly = async () => {
    if (
      !(await showOledConfirm(
        tx(
          "¿Deseas finalizar el entrenamiento aquí guardando únicamente el 1er Bloque (primera mitad de flechas)?",
          "Finish training here and save only Block 1 (first half of arrows)?"
        )
      ))
    ) {
      return;
    }
    triggerSaveFlow("partial");
  };

  const executeSavePartialBlock = async (finalVolume: number) => {
    isClosingSessionRef.current = true;
    bleTrackerRef.current.resetSessionStats(0, 0);
    resetBleHeartRateSessionStats(0, 0);
    publishResetWatchState();
    stopNativeLocationTracking();
    await cleanupLiveDrafts();

    const halfEnds = Math.floor(config.endsCount / 2);
    const truncatedEnds = ends.slice(0, halfEnds);
    const truncatedImpacts = impacts.filter((imp) => imp.endIdx < halfEnds);
    const maxB1 = halfEnds * config.arrowsPerEnd * 10;
    
    let scoreB1 = 0;
    truncatedEnds.forEach((e) => {
      e.arrows.forEach((a) => {
        scoreB1 += getScoreValue(a);
      });
    });

    const nowTs = Date.now();
    const durationMinutes = Math.max(1, Math.round((nowTs - (config.timestamp || nowTs)) / 60000));
    const effectiveTotalVolume = Math.min(
      10000,
      typeof finalVolume === "number" && !isNaN(finalVolume) && finalVolume >= 0
        ? Math.round(finalVolume)
        : 0
    );
    const recalculatedKcal = calculateArcheryKcal({
      arrowsShot: effectiveTotalVolume,
      drawWeightLbs: bowPoundageLbs,
      distanceWalkedM,
      durationMinutes,
      archerWeightKg: athleteWeightKg
    });

    const sessionId = generateResilientId("SES");
    const sessionObj = sanitizeForFirestore({
      id: sessionId,
      userId: user.uid,
      userName: user.fullName || user.nickname || "Arquero",
      clubId: user.clubId || null,
      timestamp: nowTs,
      updatedAt: nowTs,
      practiceType: config.practiceType || "Práctica",
      bowType: config.bowType || "Recurve",
      distance: parseLocaleDecimal(config.distance, 18) || 18,
      ...(config.distanceUnit ? { distanceUnit: config.distanceUnit } : {}),
      ...(config.distanceValue ? { distanceValue: parseLocaleDecimal(config.distanceValue, 18) } : {}),
      ...(normalizedSightMark !== undefined ? { sightMark: normalizedSightMark } : {}),
      format: `${config.format || "WA 720"} (Bloque 1)`,
      endsCount: Math.min(100, halfEnds),
      arrowsPerEnd: Math.min(20, Number(config.arrowsPerEnd) || 6),
      maxScore: Math.min(2000, maxB1),
      score: Math.min(2000, scoreB1),
      ends: truncatedEnds.slice(0, 100),
      sessionNote: sessionNote ? `${sessionNote} [Finalizado en primer bloque]` : "[Finalizado en primer bloque]",
      impacts: truncatedImpacts.slice(0, 500),
      isDraft: false,
      singleBlockSaved: true,
      totalArrowsVolume: effectiveTotalVolume,
      distanceWalkedM,
      gpsDistanceM: Math.round(gpsDistanceM),
      activeKcal: recalculatedKcal,
      bowPoundageLbs,
      ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
      ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {}),
      biometrics: {
        activeKcal: recalculatedKcal,
        distanceWalkedM,
        stepsCount: stepsCountRef.current,
        ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
        ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {})
      },
      blockStats: {
        b1Score: scoreB1,
        b2Score: 0,
        diff: 0,
        completedB2: false
      }
    });

    try {
      if (normalizedSightMark !== undefined && sightMarkInput.trim()) {
        syncSightMarkToNotebook(sightMarkInput);
      }
      await saveLocalSession(sessionId, sessionObj);
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "INSERT",
        payloadId: sessionId,
        payload: sessionObj,
        timestamp: nowTs
      });

      confetti({
        particleCount: 120,
        spread: 60,
        origin: { y: 0.8 },
        colors: ["#00E5FF", "#FFF200", "#FF3B30", "#00C853"]
      });

      try {
        const { checkAndAwardStar } = await import("@/lib/starsManager");
        await checkAndAwardStar(
          user.uid,
          user.fullName,
          config.bowType,
          config.distance,
          halfEnds,
          config.arrowsPerEnd,
          scoreB1,
          sessionId
        );
      } catch (starErr) {
        console.error("Error checking star achievements on partial block:", starErr);
      }

      runSync();
      latestLiveSnapshotRef.current = null;
      onPreserveSnapshotRef.current?.(null);
      onSessionSaved();
    } catch (err) {
      console.error("Failed to save partial block session", err);
    }
  };

  const handleFinishAndSave = async () => {
    await executeFinalSave(confirmedVolume);
  };

  const executeSaveFull = async (finalVolume: number) => {
    isClosingSessionRef.current = true;
    bleTrackerRef.current.resetSessionStats(0, 0);
    resetBleHeartRateSessionStats(0, 0);
    publishResetWatchState();
    stopNativeLocationTracking();
    await cleanupLiveDrafts();

    const isVolMode = config.practiceType === "Volumen";
    const finalScore = isVolMode ? 0 : calculateTotalScore();
    const sessionId = generateResilientId("SES");
    const halfEnds = Math.floor(config.endsCount / 2);

    let blockStats: Record<string, any> | undefined = undefined;
    if (isBlockFormat && !isVolMode) {
      let b1Score = 0;
      let b2Score = 0;
      ends.forEach((e, idx) => {
        e.arrows.forEach((a) => {
          if (idx < halfEnds) {
            b1Score += getScoreValue(a);
          } else {
            b2Score += getScoreValue(a);
          }
        });
      });
      blockStats = {
        b1Score,
        b2Score,
        diff: b2Score - b1Score,
        completedB2: true
      };
    }

    const scoredEndsList = isVolMode
      ? ends.slice(0, 100)
      : ends.filter((e) => e.arrows.some((a) => a !== "" && a !== undefined));
    const effectiveEnds = scoredEndsList.length > 0 ? scoredEndsList : ends.slice(0, 100);
    const hasExplicitFinalVolume =
      typeof finalVolume === "number" && !isNaN(finalVolume) && finalVolume >= 0;
    const effectiveTotalVolume = Math.min(
      10000,
      hasExplicitFinalVolume
        ? Math.round(finalVolume)
        : isVolMode
          ? tallyCount
          : totalShotArrows
    );
    const effectiveEndsCount = isVolMode
      ? Math.min(100, Math.ceil(effectiveTotalVolume / (config.arrowsPerEnd || 3)))
      : effectiveEnds.length;
    const effectiveMaxScore = isVolMode
      ? 0
      : totalShotArrows > 0
        ? Math.min(2000, totalShotArrows * 10)
        : Math.min(2000, effectiveEndsCount * (Number(config.arrowsPerEnd) || 3) * 10);

    const nowTs = Date.now();
    const durationMinutes = Math.max(1, Math.round((nowTs - (config.timestamp || nowTs)) / 60000));
    const recalculatedKcal = calculateArcheryKcal({
      arrowsShot: effectiveTotalVolume,
      drawWeightLbs: bowPoundageLbs,
      distanceWalkedM,
      durationMinutes,
      archerWeightKg: athleteWeightKg
    });
    const rawSessionObj: Record<string, any> = {
      id: sessionId,
      userId: user.uid,
      userName: user.fullName || user.nickname || "Arquero",
      clubId: user.clubId || null,
      timestamp: nowTs,
      updatedAt: nowTs,
      practiceType: config.practiceType || "Práctica",
      bowType: config.bowType || "Recurve",
      distance: parseLocaleDecimal(config.distance, 18) || 18,
      ...(config.distanceUnit ? { distanceUnit: config.distanceUnit } : {}),
      ...(config.distanceValue ? { distanceValue: parseLocaleDecimal(config.distanceValue, 18) } : {}),
      ...(normalizedSightMark !== undefined ? { sightMark: normalizedSightMark } : {}),
      format: config.format || "Libre",
      endsCount: Math.min(100, effectiveEndsCount),
      arrowsPerEnd: Math.min(20, Number(config.arrowsPerEnd) || 3),
      maxScore: effectiveMaxScore,
      score: Math.min(2000, finalScore),
      ends: effectiveEnds.slice(0, 100),
      sessionNote: sessionNote || "",
      impacts: impacts.slice(0, 500),
      isDraft: false,
      isVolumeOnly: isVolMode,
      totalArrowsVolume: effectiveTotalVolume,
      distanceWalkedM,
      gpsDistanceM: Math.round(gpsDistanceM),
      activeKcal: recalculatedKcal,
      bowPoundageLbs,
      ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
      ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {}),
      biometrics: {
        activeKcal: recalculatedKcal,
        distanceWalkedM,
        stepsCount: stepsCountRef.current,
        ...(avgHeartRateRef.current >= 30 ? { avgHeartRateBpm: avgHeartRateRef.current } : {}),
        ...(maxHeartRateRef.current >= 30 ? { maxHeartRateBpm: maxHeartRateRef.current } : {})
      }
    };
    if (blockStats) {
      rawSessionObj.blockStats = blockStats;
    }

    const sessionObj = sanitizeForFirestore(rawSessionObj);

    try {
      if (normalizedSightMark !== undefined && sightMarkInput.trim()) {
        syncSightMarkToNotebook(sightMarkInput);
      }
      await saveLocalSession(sessionId, sessionObj);

      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "INSERT",
        payloadId: sessionId,
        payload: sessionObj,
        timestamp: nowTs
      });

      confetti({
        particleCount: 120,
        spread: 60,
        origin: { y: 0.8 },
        colors: ["#00E5FF", "#FFF200", "#FF3B30", "#00C853"]
      });

      if (!isVolMode) {
        try {
          const { checkAndAwardStar } = await import("@/lib/starsManager");
          await checkAndAwardStar(
            user.uid,
            user.fullName,
            config.bowType,
            config.distance,
            effectiveEndsCount,
            config.arrowsPerEnd,
            finalScore,
            sessionId
          );
        } catch (starErr) {
          console.error("Error checking star achievements on full block:", starErr);
        }
      }

      runSync();
      latestLiveSnapshotRef.current = null;
      onPreserveSnapshotRef.current?.(null);
      onSessionSaved();
    } catch (err) {
      console.error("Failed to save session", err);
    }
  };

  const executeFinalSave = async (finalVolume: number) => {
    setIsConfirmingVolume(false);
    setIsFinishing(false);
    if (saveType === "partial") {
      await executeSavePartialBlock(finalVolume);
    } else {
      await executeSaveFull(finalVolume);
    }
  };

  const getArrowColorClass = (val: string) => {
    if (val === "X" || val === "10" || val === "9") return "bg-yellow-gold text-black border-yellow-gold/30";
    if (val === "8" || val === "7") return "bg-red-500 text-white border-red-500/30";
    if (val === "6" || val === "5") return "bg-blue-500 text-white border-blue-500/30";
    if (val === "4" || val === "3") return "bg-neutral-900 border-neutral-700 text-white";
    if (val === "M") return "bg-red-rival text-white border-red-rival/30";
    if (val === "") return "bg-transparent border-gray-border text-transparent";
    return "bg-white text-black border-white/20"; // 1-2 rings
  };

  // Centroid and Dispersion calculations for the current End & Full Session (Memoized for 60/120 FPS performance)
  const currentEndImpacts = useMemo(() => {
    return impacts.filter((imp) => imp.endIdx === currentEndIdx);
  }, [impacts, currentEndIdx]);

  const { centroid, dispersion, groupingHullPoints } = useMemo(() => {
    const N = currentEndImpacts.length;
    if (N < 1) return { centroid: null, dispersion: null, groupingHullPoints: null };

    const sumX = currentEndImpacts.reduce((sum, imp) => sum + imp.x, 0);
    const sumY = currentEndImpacts.reduce((sum, imp) => sum + imp.y, 0);
    const meanX = sumX / N;
    const meanY = sumY / N;
    const c = { x: meanX, y: meanY };

    if (N < 2) return { centroid: c, dispersion: null, groupingHullPoints: null };

    const hull = getConvexHull(currentEndImpacts.map((imp) => ({ x: imp.x, y: imp.y })));
    const hullPointsStr = hull.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");

    // Cobertura completa de la dispersión de las flechas
    const maxDistX = Math.max(...currentEndImpacts.map((imp) => Math.abs(imp.x - meanX)));
    const maxDistY = Math.max(...currentEndImpacts.map((imp) => Math.abs(imp.y - meanY)));
    const d = {
      rx: Math.max(2.8, maxDistX + 1.2),
      ry: Math.max(2.8, maxDistY + 1.2)
    };
    return { centroid: c, dispersion: d, groupingHullPoints: hullPointsStr };
  }, [currentEndImpacts]);

  // Smart Dispersion and Sight Adjustment Analytics con dimensiones oficiales exactas
  const currentEndAnalysis = useMemo(() => {
    return calculateDispersionAnalysis(
      currentEndImpacts,
      config.distance || 70,
      config.bowType || "Recurve",
      presetType,
      config.format,
      config.targetType,
      language
    );
  }, [currentEndImpacts, config, presetType, language]);

  const globalDispersion = useMemo(() => {
    return calculateDispersionAnalysis(
      impacts,
      config.distance || 70,
      config.bowType || "Recurve",
      presetType,
      config.format,
      config.targetType,
      language
    );
  }, [impacts, config, presetType, language]);

  const activeAnalysis = dispersionScope === "END" ? currentEndAnalysis : globalDispersion;

  // Shot Chart Share Handler (HD Target Image with official 101010 THE APP watermark)
  const handleShareShotChart = async () => {
    setIsGeneratingImage(true);
    try {
      const isVolMode = config.practiceType === "Volumen";
      const archerName = user.nickname || user.fullName || "Arquero";
      const totalScore = isVolMode ? 0 : calculateTotalScore();
      const tens = isVolMode
        ? 0
        : ends.reduce((acc, e) => acc + e.arrows.filter((a) => a === "10" || a === "X").length, 0);
      const xs = isVolMode
        ? 0
        : ends.reduce((acc, e) => acc + e.arrows.filter((a) => a === "X").length, 0);
      const volumeArrows =
        isFinishing && confirmedVolume > 0 ? confirmedVolume : tallyCount;

      const result = await shareTargetShotChart({
        impacts: isVolMode ? [] : impacts,
        ends,
        presetType: presetType,
        score: totalScore,
        maxScore: isVolMode ? 0 : config.maxScore,
        tensCount: tens,
        xsCount: xs,
        isVolumeOnly: isVolMode,
        practiceType: config.practiceType,
        arrowsCount: isVolMode ? volumeArrows : totalShotArrows,
        arrowsPerEnd: config.arrowsPerEnd,
        distanceM: config.distance || 70,
        distanceLabel: shootingDistanceLabel,
        bowType: config.bowType || "Recurve",
        format: config.format || "World Archery",
        archerName,
        dateStr: formatRegionalDate(new Date(), language),
        sessionNote,
        dispersion: isVolMode ? null : globalDispersion,
        activeKcal,
        distanceWalkedM,
        bowPoundageLbs,
        ...(avgHeartRateBpm >= 30 ? { avgHeartRateBpm } : {}),
        ...(maxHeartRateBpm >= 30 ? { maxHeartRateBpm } : {}),
        lang: language,
        unitSystem
      });
      setSharePreview(result);
    } catch (err) {
      console.error("Error sharing target shot chart:", err);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const playTallyClickSound = () => {
    playRealisticMechanicalClockClick();
    triggerHaptic("tick");
  };

  const handleTallyDecrement = () => {
    const activeCount = tallyCountRef.current;
    if (activeCount <= 0) return;
    playTallyClickSound();
    const nextCount = Math.max(0, activeCount - 1);
    tallyCountRef.current = nextCount;
    setTallyCount(nextCount);

    const updatedEnds = [...endsRef.current];
    const activeEndIdx = currentEndIdxRef.current;
    const activeArrowIdx = currentArrowIdxRef.current;
    let prevArrowIdx = activeArrowIdx - 1;
    let prevEndIdx = activeEndIdx;
    if (prevArrowIdx < 0) {
      prevEndIdx = Math.max(0, activeEndIdx - 1);
      prevArrowIdx = (config.arrowsPerEnd || 3) - 1;
    }
    if (updatedEnds[prevEndIdx]) {
      const targetEnd = { ...updatedEnds[prevEndIdx] };
      const targetArrows = [...targetEnd.arrows];
      targetArrows[prevArrowIdx] = "";
      targetEnd.arrows = targetArrows;
      updatedEnds[prevEndIdx] = targetEnd;
      endsRef.current = updatedEnds;
      setEnds(updatedEnds);
    }
    currentArrowIdxRef.current = prevArrowIdx;
    currentEndIdxRef.current = prevEndIdx;
    setCurrentArrowIdx(prevArrowIdx);
    setCurrentEndIdx(prevEndIdx);
  };

  const handleTallyIncrement = () => {
    const activeEndIdx = currentEndIdxRef.current;
    const activeArrowIdx = currentArrowIdxRef.current;
    if (config.practiceType !== "Volumen" && activeEndIdx >= config.endsCount) {
      void showOledAlert(
        tx(
          "Has alcanzado el límite de ends programados. Puedes finalizar el entrenamiento o agregar más ends.",
          "You have reached the scheduled end limit. Finish the session or add more ends."
        )
      );
      return;
    }
    
    playTallyClickSound();
    
    const nextCount = tallyCountRef.current + 1;
    tallyCountRef.current = nextCount;
    setTallyCount(nextCount);
    
    const updatedEnds = [...endsRef.current];
    
    // Dynamically grow the array in volume mode if the current index is out of bounds
    while (activeEndIdx >= updatedEnds.length) {
      updatedEnds.push({
        arrows: Array.from({ length: config.arrowsPerEnd || 3 }, () => ""),
        note: ""
      });
    }
    
    const currentEnd = { ...updatedEnds[activeEndIdx] };
    const currentArrows = [...currentEnd.arrows];
    
    currentArrows[activeArrowIdx] = "10";
    currentEnd.arrows = currentArrows;
    updatedEnds[activeEndIdx] = currentEnd;
    
    let nextArrowIdx = activeArrowIdx + 1;
    let nextEndIdx = activeEndIdx;
    
    if (nextArrowIdx >= config.arrowsPerEnd) {
      nextArrowIdx = 0;
      nextEndIdx = activeEndIdx + 1;
    }
    
    // Ensure the next index also exists in volume mode
    if (config.practiceType === "Volumen") {
      while (nextEndIdx >= updatedEnds.length) {
        updatedEnds.push({
          arrows: Array.from({ length: config.arrowsPerEnd || 3 }, () => ""),
          note: ""
        });
      }
    }
    
    endsRef.current = updatedEnds;
    setEnds(updatedEnds);
    currentArrowIdxRef.current = nextArrowIdx;
    currentEndIdxRef.current = nextEndIdx;
    setCurrentArrowIdx(nextArrowIdx);
    setCurrentEndIdx(nextEndIdx);
  };

  // Handle commands coming from Open Smartwatch Companion (/watch or native Wear OS / Connect IQ)
  const handleWatchArrowDelta = (delta: number, targetArrowsCount?: number, cmdSeq?: number) => {
    watchFinishedSessionRef.current = false;
    if (typeof cmdSeq === "number" && cmdSeq > 0) {
      if (cmdSeq < lastWatchArrowSeqRef.current) {
        return;
      }
      lastWatchArrowSeqRef.current = cmdSeq;
    }

    let effectiveDelta = Math.round(Number(delta) || 0);
    if (typeof targetArrowsCount === "number" && Number.isFinite(targetArrowsCount) && targetArrowsCount >= 0) {
      const currentCount =
        config.practiceType === "Volumen"
          ? tallyCountRef.current
          : watchPhysicalArrowsRef.current;
      effectiveDelta = Math.round(targetArrowsCount) - currentCount;
    }

    if (effectiveDelta === 0) return;

    if (config.practiceType === "Volumen") {
      const steps = Math.min(100, Math.abs(effectiveDelta));
      if (effectiveDelta > 0) {
        for (let i = 0; i < steps; i++) {
          handleTallyIncrement();
        }
      } else {
        for (let i = 0; i < steps; i++) {
          handleTallyDecrement();
        }
      }
    } else {
      // Scored rounds (Control / Práctica): track physical watch arrow counter separately;
      // NEVER inject a fake "10" into scorecard ends (scores come strictly from SCORE_INPUT or phone input).
      const nextPhysical = Math.max(0, watchPhysicalArrowsRef.current + effectiveDelta);
      watchPhysicalArrowsRef.current = nextPhysical;
      setWatchPhysicalArrows(nextPhysical);
      playTallyClickSound();
    }
  };

  const watchMessageHandlerRef = useRef<(msg: any) => void>(() => {});
  watchMessageHandlerRef.current = (msg: any) => {
    if (!msg || !msg.type) return;
    if (msg.type === "INCREMENT_ARROW") {
      const rawTarget = msg.targetArrowsCount ?? msg.payload?.targetArrowsCount;
      const targetNum =
        typeof rawTarget === "number" && Number.isFinite(rawTarget) ? rawTarget : undefined;
      const seqNum = Number(msg._cmdSeq ?? msg.cmdSeq) || undefined;
      handleWatchArrowDelta(msg.delta ?? 1, targetNum, seqNum);
    } else if (msg.type === "DECREMENT_ARROW") {
      if (config.practiceType === "Volumen") {
        const incomingTotal = Number(msg.payload?.totalScore ?? msg.totalScore);
        setWatchVolumeScore((prev) =>
          !isNaN(incomingTotal) && incomingTotal >= 0 ? incomingTotal : Math.max(0, prev - 10)
        );
      }
      const rawTarget = msg.targetArrowsCount ?? msg.payload?.targetArrowsCount;
      const targetNum =
        typeof rawTarget === "number" && Number.isFinite(rawTarget) ? rawTarget : undefined;
      const seqNum = Number(msg._cmdSeq ?? msg.cmdSeq) || undefined;
      handleWatchArrowDelta(msg.delta ?? -1, targetNum, seqNum);
    } else if (msg.type === "UNDO_ARROW") {
      watchFinishedSessionRef.current = false;
      if (config.practiceType === "Volumen") {
        const incomingTotal = Number(msg.payload?.totalScore ?? msg.totalScore);
        setWatchVolumeScore((prev) =>
          !isNaN(incomingTotal) && incomingTotal >= 0 ? incomingTotal : Math.max(0, prev - 10)
        );
        handleTallyDecrement();
      } else {
        const currentEndArrows = endsRef.current[currentEndIdxRef.current]?.arrows || [];
        if (currentEndArrows.some((a) => a !== "" && a !== undefined)) {
          handleBackspace();
        }
      }
    } else if (msg.type === "SCORE_INPUT") {
      watchFinishedSessionRef.current = false;
      const scoreVal = msg.payload?.value ?? msg.value;
      if (scoreVal) {
        if (config.practiceType === "Volumen") {
          const pts = getScoreValue(String(scoreVal));
          const incomingTotal = Number(msg.payload?.totalScore ?? msg.totalScore);
          setWatchVolumeScore((prev) =>
            !isNaN(incomingTotal) && incomingTotal > 0 ? incomingTotal : prev + pts
          );
          handleTallyIncrement();
        } else {
          handleScoreInput(String(scoreVal), false, true);
        }
      }
    } else if (msg.type === "NEXT_END") {
      watchFinishedSessionRef.current = false;
      const activeEndIdx = currentEndIdxRef.current;
      const activeEndArrows = endsRef.current[activeEndIdx]?.arrows || [];
      const activeEndComplete =
        activeEndArrows.length === config.arrowsPerEnd &&
        activeEndArrows.every((a) => a !== "" && a !== undefined);
      if (activeEndComplete) {
        handleConfirmEnd();
      }
    } else if (msg.type === "SYNC_TELEMETRY_FROM_WATCH") {
      const incomingSteps = Number(msg.payload?.stepsCount ?? msg.stepsCount) || 0;
      const incomingDist = Number(msg.payload?.distanceWalkedM ?? msg.distanceWalkedM) || 0;
      const nextSteps = Math.max(stepsCountRef.current, incomingSteps);
      stepsCountRef.current = nextSteps;
      const nextDistM = recordFusedWatchTelemetry(
        walkingFusionRef.current,
        nextSteps,
        incomingDist,
        Date.now(),
        user.physicalData?.height
      );
      gpsDistanceAccumRef.current = Math.max(gpsDistanceAccumRef.current, nextDistM);
      setGpsDistanceM((curr) => Math.max(curr, gpsDistanceAccumRef.current));

      const rawHr = Number(msg.payload?.heartRateBpm ?? msg.heartRateBpm) || 0;
      const rawAvgHr = Number(msg.payload?.avgHeartRateBpm ?? msg.avgHeartRateBpm) || 0;
      const rawMaxHr = Number(msg.payload?.maxHeartRateBpm ?? msg.maxHeartRateBpm) || 0;
      if (rawHr >= 30 && rawHr <= 245 && !(msg as any)._isHistoricalReplay) {
        const nowHrMs = Date.now();
        setWatchLiveHr({ bpm: Math.round(rawHr), at: nowHrMs });
        setHrClockMs(nowHrMs);

        // Never overwrite dedicated BLE strap session stats when a BLE strap is connected
        const bleSnap = bleTrackerRef.current.getSnapshot();
        const hasDedicatedBleHr =
          (bleHrStatusRef.current.state === "connected" && bleHrStatusRef.current.source === "ble") ||
          (bleHrStatusRef.current.source === "ble" && bleSnap.samplesCount > 0);
        if (!hasDedicatedBleHr) {
          if (rawAvgHr >= 30 && rawAvgHr <= 250) {
            avgHeartRateRef.current = Math.round(rawAvgHr);
            setAvgHeartRateBpm(avgHeartRateRef.current);
          } else {
            hrSumRef.current += rawHr;
            hrSamplesCountRef.current += 1;
            avgHeartRateRef.current = Math.round(hrSumRef.current / hrSamplesCountRef.current);
            setAvgHeartRateBpm(avgHeartRateRef.current);
          }
          const candidateMax = Math.max(
            rawMaxHr >= 30 && rawMaxHr <= 250 ? Math.round(rawMaxHr) : 0,
            Math.round(rawHr),
            avgHeartRateRef.current
          );
          if (candidateMax >= 30 && candidateMax > maxHeartRateRef.current) {
            maxHeartRateRef.current = candidateMax;
            setMaxHeartRateBpm(candidateMax);
          }
        }
      }
    } else if (msg.type === "TOGGLE_AUTO_DETECT") {
      setAutoDetectEnabled(Boolean(msg.enabled));
    } else if (msg.type === "FINISH_SESSION_FROM_WATCH") {
      watchFinishedSessionRef.current = true;
      publishResetWatchState();
      setIsWatchModalOpen(false);
      setIsFinishing(true);
    } else if (msg.type === "REQUEST_STATE") {
      if (!watchFinishedSessionRef.current && !isClosingSessionRef.current) {
        publishWatchState(liveWatchSnapshot);
      }
    }
  };

  useEffect(() => {
    const unsub = subscribeWatchMessages((msg) => {
      watchMessageHandlerRef.current(msg);
    });
    return unsub;
  }, []);

  const handleTallyReset = async () => {
    if (
      !(await showOledConfirm(
        tx(
          "¿Deseas reiniciar el contador de flechas a cero?",
          "Reset the arrow counter to zero?"
        )
      ))
    )
      return;
    
    playTallyClickSound();
    tallyCountRef.current = 0;
    currentEndIdxRef.current = 0;
    currentArrowIdxRef.current = 0;
    setTallyCount(0);
    setWatchVolumeScore(0);
    setCurrentEndIdx(0);
    setCurrentArrowIdx(0);
    
    const resetEnds = endsRef.current.map(e => ({
      ...e,
      arrows: Array(config.arrowsPerEnd).fill("")
    }));
    endsRef.current = resetEnds;
    setEnds(resetEnds);
  };

  return (
    <div className="flex flex-col gap-2 py-1.5 min-h-full w-full max-w-full overflow-x-hidden">
      {/* Top Config info Header + Integrated Clock & Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setIsExitModalOpen(true)}
            aria-label={t("back")}
            className="w-9 h-9 rounded-xl bg-[#0D1017] border border-white/[0.08] text-white hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition"
          >
            <ArrowLeft size={16} className="rtl:rotate-180" />
          </button>
          <div className="min-w-0">
            <h3 className="text-white text-xs sm:text-sm font-black uppercase tracking-wide break-words leading-tight tabular-nums">
              {config.format === "Libre" ? tx("Ajuste libre", "Custom") : config.format} · {shootingDistanceLabel}
              {presetType === "WA_300_COMPOUND" && tx(" · 10 Oficial", " · Official 10")}
              {presetType === "VEGAS_300" && " · Vegas 10"}
            </h3>
            <p className="text-[11px] text-white uppercase tracking-wider break-words leading-tight">
              {config.practiceType === "Control"
                ? t("practiceControl")
                : config.practiceType === "Práctica"
                ? t("practicePractice")
                : t("practiceVolume")}{" "}
              ·{" "}
              {config.bowType === "Recurve"
                ? t("bowRecurve")
                : config.bowType === "Compound"
                ? t("bowCompound")
                : config.bowType === "Barebow"
                ? t("bowBarebow")
                : config.bowType}
            </p>
          </div>
        </div>

        {/* Mode Switcher (hidden in Volumen mode) */}
        {config.practiceType !== "Volumen" && (
          <div
            className="flex items-center gap-1.5 shrink-0"
            role="group"
            aria-label={tx("Modo de anotación", "Scoring input mode")}
          >
            <div className="flex bg-[#0D1017] p-0.5 rounded-xl border border-white/[0.10]">
              <button
                type="button"
                onClick={() => setMode("TARGET")}
                aria-label={tx("Modo Diana", "Target Mode")}
                aria-pressed={mode === "TARGET"}
                className={`min-h-[36px] px-2.5 py-1.5 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-black uppercase tracking-wide whitespace-nowrap cursor-pointer transition ${
                  mode === "TARGET" ? "bg-cyan-neon text-black" : "text-white hover:text-white"
                }`}
              >
                <Target size={14} className="shrink-0" aria-hidden="true" />
                <span>{tx("Diana", "Target")}</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("KEYBOARD")}
                aria-label={tx("Modo Teclado", "Keypad Mode")}
                aria-pressed={mode === "KEYBOARD"}
                className={`min-h-[36px] px-2.5 py-1.5 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-black uppercase tracking-wide whitespace-nowrap cursor-pointer transition ${
                  mode === "KEYBOARD" ? "bg-cyan-neon text-black" : "text-white hover:text-white"
                }`}
              >
                <Keyboard size={14} className="shrink-0" aria-hidden="true" />
                <span>{tx("Teclado", "Keypad")}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Floating clock controller integration (Full-screen overlay only) */}
      <FloatingClock
        arrowsPerEnd={config.arrowsPerEnd}
        onClockDisabledChange={setClockDisabled}
        onTimeUpdate={(timeStr, phase, isOver, isWarn) => {
          setClockTimeStr(timeStr);
          setClockPhase(phase);
          setClockIsOver(isOver);
          setClockIsWarn(isWarn);
        }}
      />

      {/* Unified Matte-OLED Telemetry HUD (Score + End + Active Arrows in 1 compact block) */}
      {config.practiceType === "Volumen" ? (
        <div className="bg-[#0D1017] border border-white/[0.08] rounded-2xl px-3.5 py-2.5 flex justify-between items-center gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[10.5px] text-white font-bold tracking-widest uppercase">
              {t("distance")}
            </span>
            <span className="text-xl font-black text-white leading-none tabular-nums">
              {config.distanceUnit === "yd" && config.distanceValue
                ? config.distanceValue
                : config.distance}{" "}
              <span className="text-xs text-white">
                {config.distanceUnit === "yd" ? "yd" : "m"}
              </span>
            </span>
          </div>
          <span className="text-[10.5px] text-cyan-neon font-black tracking-wider uppercase bg-cyan-neon/10 px-2.5 py-1 rounded-full border border-cyan-neon/25 whitespace-nowrap">
            {t("practiceVolume")}
          </span>
        </div>
      ) : (
        <div className="bg-[#0D1017] border border-white/[0.08] rounded-2xl px-3 sm:px-3.5 py-2.5 flex flex-col gap-2">
          <div className="flex flex-wrap justify-between items-center gap-x-2 gap-y-1.5 min-w-0">
            <div className="flex flex-wrap items-baseline gap-1.5 sm:gap-2 min-w-0">
              <span className="text-[11.5px] sm:text-[12px] text-white font-bold tracking-wider sm:tracking-widest uppercase shrink-0">
                {tx("Puntos", "Score")}
              </span>
              <span className="text-[22px] sm:text-[25px] font-black text-white leading-none tabular-nums break-words leading-tight">
                {calculateTotalScore()} <span className="text-[12.6px] sm:text-[14px] text-white font-bold">/ {config.maxScore}</span>
              </span>
              {isBlockFormat && currentEndIdx >= Math.floor(config.endsCount / 2) && (
                <button
                  onClick={handleFinishFirstBlockOnly}
                  className="text-[11px] sm:text-[11.5px] font-black uppercase text-yellow-gold border border-yellow-gold/30 bg-yellow-gold/5 px-1.5 sm:px-2 py-0.5 rounded-lg hover:bg-yellow-gold/15 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  {tx("1er Bloque", "1st Block")}
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 max-w-full">
              {ends.some((e) => e.arrows.some((a) => a !== "")) && (
                <button
                  type="button"
                  onClick={() => setIsFinishing(true)}
                  className="text-[11px] sm:text-[11.5px] font-black uppercase text-black bg-cyan-neon hover:bg-[#19c8ff] px-2 sm:px-2.5 py-1 rounded-full transition cursor-pointer whitespace-nowrap shadow-sm"
                >
                  {tx("Finalizar", "Finish")}
                </button>
              )}
              <span className="text-[11.5px] sm:text-[12px] text-cyan-neon font-black tracking-wide sm:tracking-wider uppercase bg-cyan-neon/10 px-2 sm:px-2.5 py-0.5 rounded-full border border-cyan-neon/25 tabular-nums whitespace-nowrap">
                End {currentEndIdx + 1}/{config.endsCount}
              </span>
              <span className="text-[12px] sm:text-[12.6px] text-white font-bold tabular-nums whitespace-nowrap">
                {tx("Fl.", "Arr.")} {currentArrowIdx + 1}/{config.arrowsPerEnd}
              </span>
            </div>
          </div>

          {mode === "TARGET" && (
            <div className="flex justify-between items-center gap-1.5 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap gap-1 gap-y-1.5">
                  {ends[currentEndIdx]?.arrows.map((a, arrowIdx) => {
                    const isCellEditing = currentArrowIdx === arrowIdx;
                    return (
                      <div
                        key={arrowIdx}
                        onClick={() => {
                          setCurrentArrowIdx(arrowIdx);
                          setEditingArrowSlot(arrowIdx);
                        }}
                        className={`${config.arrowsPerEnd > 3 ? "w-7 h-7 sm:w-8 sm:h-8" : "w-8 h-8"} rounded-xl flex items-center justify-center font-black text-xs border-2 tabular-nums transition-all cursor-pointer shrink-0 ${getArrowColorClass(
                          a
                        )} ${
                          isCellEditing
                            ? "border-cyan-neon ring-1 ring-cyan-neon/40 bg-cyan-neon/10"
                            : "border-white/5 hover:border-white/20"
                        }`}
                      >
                        {a || "—"}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="px-2.5 py-1 rounded-xl bg-[#080A0F] border border-white/10 font-black text-[11.6px] text-cyan-neon shrink-0 whitespace-nowrap tabular-nums">
                End: {calculateEndTotal(currentEndIdx)} pts
              </div>
            </div>
          )}
        </div>
      )}

      {/* Biometric Telemetry Grid: 4 Cuadros Simétricos Individuales (Distancia · Kcal · Pulso · Smartwatch) */}
      <div className="grid grid-cols-[1fr_1fr_1fr_1.15fr] gap-1.5 sm:gap-2 w-full">
        {/* 1. Cuadro Distancia */}
        <div className="bg-[#080B11] border border-white/[0.11] rounded-[13px] min-h-[54px] px-1.5 sm:px-2.5 py-2 flex flex-col items-center justify-center text-center gap-1 min-w-0">
          <span className="text-[9.5px] sm:text-[11px] font-extrabold uppercase tracking-wide text-white flex items-center justify-center gap-1 leading-tight break-words max-w-full">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                gpsActive ? "bg-[#00A8F3]" : "bg-[#FFF200]"
              }`}
            />
            <span className="sm:hidden">{t("cardDistance")}</span>
            <span className="hidden sm:inline">{t("cardWalked")}</span>
          </span>
          <span className="text-[14.5px] sm:text-[16.5px] font-black text-white tabular-nums leading-tight break-words max-w-full">
            {formatWalkedDistanceRegional(distanceWalkedM, unitSystem)}
          </span>
        </div>

        {/* 2. Cuadro Kcal */}
        <div className="bg-[#080B11] border border-white/[0.11] rounded-[13px] min-h-[54px] px-1.5 sm:px-2.5 py-2 flex flex-col items-center justify-center text-center gap-1 min-w-0">
          <span className="text-[9.5px] sm:text-[11px] font-extrabold uppercase tracking-wide text-white leading-tight">
            KCAL
          </span>
          <span className="text-[14.5px] sm:text-[16.5px] font-black text-white tabular-nums leading-tight whitespace-nowrap">
            {activeKcal} <span className="text-[11.5px] sm:text-[13px] font-extrabold text-white">kcal</span>
          </span>
        </div>

        {/* 3. Cuadro Pulso */}
        <button
          type="button"
          onClick={() => setIsBleHrModalOpen(true)}
          aria-label={t("bleHrTitle")}
          className="bg-[#080B11] border border-white/[0.11] hover:border-white/25 rounded-[13px] min-h-[54px] px-1.5 sm:px-2.5 py-2 flex flex-col items-center justify-center text-center gap-1 min-w-0 cursor-pointer active:scale-95 transition"
        >
          <span className="text-[9.5px] sm:text-[11px] font-extrabold uppercase tracking-wide text-white flex items-center justify-center gap-1 leading-tight break-words max-w-full">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                (bleHrStatus.state === "connected" && bleHrStatus.currentBpm >= 30) ||
                (watchLiveHr.bpm >= 30 && hrClockMs - watchLiveHr.at <= 20_000)
                  ? "bg-[#00C853]"
                  : "bg-[#6E7785]"
              }`}
            />
            <span>{tx("PULSO", "BPM")}</span>
          </span>
          <span className="text-[14px] sm:text-[16.5px] font-black text-white tabular-nums leading-tight whitespace-nowrap">
            {bleHrStatus.state === "connected" && bleHrStatus.currentBpm >= 30
              ? `${bleHrStatus.currentBpm} BPM`
              : watchLiveHr.bpm >= 30 && hrClockMs - watchLiveHr.at <= 20_000
              ? `${watchLiveHr.bpm} BPM`
              : tx("Pulso BT", "BT HR")}
          </span>
        </button>

        {/* 4. Cuadro Smartwatch */}
        <button
          type="button"
          onClick={() => setIsWatchModalOpen(true)}
          aria-label="Smartwatch"
          className="bg-[#FFF200] hover:brightness-105 border border-[#FFF200] rounded-[13px] min-h-[54px] px-1.5 sm:px-2.5 py-2 text-[#020305] font-black flex items-center justify-center text-center min-w-0 cursor-pointer active:scale-95 transition"
        >
          <span className="text-[10.5px] sm:text-[12px] font-black uppercase tracking-wide leading-tight">
            Smartwatch
          </span>
        </button>
      </div>

      {/* SCORING COMPONENT MODES */}
      <div className="flex-1 flex flex-col justify-center min-h-[300px] py-1">
        {config.practiceType === "Volumen" ? (
          <div className="flex-1 w-full flex flex-col items-center justify-center gap-5 py-3">
            {/* Tally Counter Casing Container (responsive containment for 360px phones) */}
            <div className="relative flex flex-col items-center justify-center select-none mx-auto">
              {/* Metal hanger loop at the top */}
              <div
                className="w-[67px] h-[48px] -mb-2.5 rounded-t-full border-[6px] border-zinc-400 bg-transparent relative z-0 flex items-center justify-center"
                style={{
                  borderColor: "#a1a1aa",
                  boxShadow: "0 -2px 8px rgba(255,255,255,0.25), inset 0 2px 4px rgba(0,0,0,0.6)"
                }}
              >
                <div
                  className="w-[48px] h-[29px] rounded-t-full bg-zinc-900 border-2 border-zinc-600 shadow-inner"
                  style={{ backgroundColor: "#18181b", borderColor: "#52525b" }}
                />
              </div>

              {/* Reset Knob on the side (top right position) */}
              <div className="absolute right-[-32px] sm:right-[-38px] top-[52px] sm:top-[58px] z-10 flex items-center">
                <div
                  className="w-[10px] sm:w-[14px] h-[24px] bg-zinc-500 border-y border-l border-zinc-400 rounded-l shadow"
                  style={{
                    background: "linear-gradient(180deg, #d4d4d8 0%, #71717a 50%, #3f3f46 100%)",
                    borderColor: "#a1a1aa"
                  }}
                />
                <button
                  type="button"
                  onClick={handleTallyReset}
                  className="w-[36px] sm:w-[38px] h-[36px] sm:h-[38px] rounded-full bg-gradient-to-r from-zinc-300 via-white to-zinc-500 border-2 border-zinc-400 flex items-center justify-center cursor-pointer shadow-md active:rotate-180 hover:brightness-110 active:scale-95 transition-transform duration-300"
                  style={{
                    background: "radial-gradient(circle at 35% 35%, #ffffff 0%, #d4d4d8 45%, #71717a 100%)",
                    borderColor: "#a1a1aa",
                    boxShadow: "0 4px 10px rgba(0,0,0,0.6), inset 0 2px 3px rgba(255,255,255,0.9)"
                  }}
                  title={tx("Reiniciar contador", "Reset counter")}
                >
                  <div
                    className="w-[17px] h-[17px] rounded-full bg-zinc-700 border border-zinc-500 flex items-center justify-center font-bold text-[9.6px] text-white"
                    style={{ backgroundColor: "#27272a", borderColor: "#71717a" }}
                  >
                    R
                  </div>
                </button>
              </div>

              {/* Main counter circular 3D chrome case */}
              <button
                type="button"
                onClick={handleTallyIncrement}
                className="w-[260px] h-[260px] sm:w-[288px] sm:h-[288px] rounded-full border-[9.5px] border-zinc-300 flex flex-col items-center justify-center gap-2 sm:gap-2.5 relative z-10 cursor-pointer hover:brightness-105 active:scale-[0.97] active:translate-y-0.5 transition group"
                style={{
                  background: "radial-gradient(circle at 35% 28%, #fafafa 0%, #e4e4e7 28%, #a1a1aa 68%, #52525b 100%)",
                  borderColor: "#d4d4d8",
                  boxShadow: "0 25px 50px rgba(0,0,0,0.85), 0 8px 20px rgba(0,0,0,0.6), inset 0 6px 14px rgba(255,255,255,0.95), inset 0 -8px 16px rgba(24,24,27,0.55)"
                }}
              >
                {/* Shiny highlight reflection */}
                <div
                  className="absolute inset-2.5 rounded-full pointer-events-none"
                  style={{
                    background: "linear-gradient(135deg, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0.08) 45%, transparent 100%)"
                  }}
                />

                {/* Lever/Button at the top center of the case */}
                <div
                  className="absolute top-[12px] sm:top-[14px] w-[104px] sm:w-[115px] h-[22px] sm:h-[24px] rounded border border-zinc-400 group-active:translate-y-1 transition"
                  style={{
                    background: "linear-gradient(180deg, #ffffff 0%, #d4d4d8 50%, #71717a 100%)",
                    borderColor: "#a1a1aa",
                    boxShadow: "0 4px 6px rgba(0,0,0,0.45), inset 0 1px 2px rgba(255,255,255,0.95)"
                  }}
                />

                {/* Display Window */}
                <div
                  className="w-[188px] sm:w-[206px] bg-zinc-950 border-4 border-zinc-700 p-2.5 sm:p-3.5 rounded-2xl mt-5 flex flex-col items-center gap-1.5 sm:gap-2 relative overflow-hidden"
                  style={{
                    backgroundColor: "#09090b",
                    borderColor: "#3f3f46",
                    boxShadow: "inset 0 5px 12px rgba(0,0,0,0.98), 0 2px 4px rgba(255,255,255,0.6)"
                  }}
                >
                  {/* Subtle inner reflection */}
                  <div className="absolute inset-0 bg-gradient-to-b from-white/5 to-transparent pointer-events-none" />
                  
                  {/* Label */}
                  <span className="text-[10.6px] sm:text-[11px] text-cyan-neon font-black tracking-wider uppercase whitespace-nowrap">
                    {tx("FLECHAS LANZADAS", "ARROWS SHOT")}
                  </span>

                  {/* Digits Roller Board */}
                  <div className="flex gap-1.5 mt-0.5">
                    {String(tallyCount).padStart(4, "0").split("").map((digit, idx) => (
                      <div
                        key={idx}
                        className="w-[34px] sm:w-[36px] h-[48px] sm:h-[52px] border border-zinc-800 rounded flex items-center justify-center font-black text-[29.5px] sm:text-[32px] text-white font-sans tabular-nums relative"
                        style={{
                          background: "linear-gradient(180deg, #18181b 0%, #09090b 50%, #18181b 100%)",
                          borderColor: "#27272a",
                          boxShadow: "inset 0 3px 6px rgba(0,0,0,0.95)"
                        }}
                      >
                        {/* Horizontal divider for roller visual look */}
                        <div className="absolute inset-x-0 h-[1px] bg-zinc-800/60 top-1/2" />
                        <span className="relative z-10">{digit}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Engraved bottom callout */}
                <div
                  className="text-[12.6px] sm:text-[13.8px] font-black tracking-wide sm:tracking-wider uppercase mt-1.5 sm:mt-2 transition whitespace-nowrap"
                  style={{
                    color: "#18181b",
                    textShadow: "0 1px 0 rgba(255,255,255,0.65)"
                  }}
                >
                  {tx("PULSAR PARA CONTAR", "TAP TO COUNT")}
                </div>
              </button>
            </div>

            {/* Quick action buttons */}
            <div className="flex gap-3 mt-1">
              <button
                type="button"
                onClick={handleTallyDecrement}
                disabled={tallyCount === 0}
                className="px-4 py-2 bg-white hover:bg-neutral-200 border border-white disabled:opacity-30 disabled:hover:bg-white text-black text-[11.6px] font-black uppercase tracking-wider rounded-xl cursor-pointer active:scale-95 transition"
              >
                {tx("Restar Flecha (-1)", "Subtract Arrow (-1)")}
              </button>
              <button
                type="button"
                onClick={() => setIsFinishing(true)}
                className="px-4 py-2 bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-[11.6px] uppercase tracking-wider rounded-xl cursor-pointer active:scale-95 transition"
              >
                {tx("Finalizar Práctica", "Finish Practice")}
              </button>
            </div>
          </div>
        ) : mode === "TARGET" ? (
          // TARGET MODE (Diana SVG)
          <div className="flex-1 flex flex-col items-center justify-between gap-2 relative w-full mx-auto">
            {/* Floating Animated Shot Value Badge */}
            <AnimatePresence>
              {animatingValue && (
                <motion.div
                  key={animatingValue.id}
                  initial={{ scale: 0.3, opacity: 0, y: 10 }}
                  animate={{ scale: [1, 1.4, 1], opacity: [0, 1, 1, 0], y: [0, -30, -50] }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.8, ease: "easeOut" }}
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "45%",
                    transform: "translate(-50%, -50%)",
                    zIndex: 9999,
                    pointerEvents: "none"
                  }}
                  className={`px-6 py-4 rounded-3xl border-2 font-black text-4xl shadow-2xl flex items-center justify-center ${
                    animatingValue.value === "X" || animatingValue.value === "10" || animatingValue.value === "9"
                      ? "bg-yellow-gold border-yellow-gold text-black"
                      : animatingValue.value === "8" || animatingValue.value === "7"
                      ? "bg-red-500 border-red-500 text-white"
                      : animatingValue.value === "6" || animatingValue.value === "5"
                      ? "bg-blue-500 border-blue-500 text-white"
                      : animatingValue.value === "4" || animatingValue.value === "3"
                      ? "bg-neutral-900 border-neutral-700 text-white"
                      : "bg-red-rival border-red-rival text-white"
                  }`}
                >
                  {animatingValue.value}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Botón Largo de Lado a Lado ARRIBA de la Diana: Foto Diana */}
            <button
              type="button"
              onClick={handleShareShotChart}
              disabled={isGeneratingImage}
              className="w-full min-h-[38px] py-2 px-3.5 rounded-xl bg-[#0B0E15] border border-yellow-gold/40 hover:border-yellow-gold text-yellow-gold font-black text-[12px] uppercase tracking-wider flex items-center justify-center gap-2 active:scale-[0.99] transition cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
              title={tx(
                "Generar y compartir imagen de la diana con sello 101010 THE APP",
                "Generate and share target image with 101010 THE APP stamp"
              )}
            >
              <span>{isGeneratingImage ? tx("Generando", "Generating") : tx("Compartir Diana", "Share Target")}</span>
            </button>
            
            {/* Diana Central (+10% adicional: 344px, centrada y armónica) */}
            <div className="flex justify-center items-center py-0.5 relative w-full">
              <div className="relative overflow-visible w-full max-w-[344px]">
                <svg
                  ref={dianaRef}
                  viewBox="0 0 100 100"
                  className="w-full max-w-[344px] aspect-square rounded-full border-4 border-neutral-900 shadow-2xl bg-black cursor-crosshair overflow-visible relative z-10"
                >
                  {/* Concentric rings rendered dynamically */}
                  {presetRings.map((ring, index) => (
                    <circle
                      key={index}
                      cx="50"
                      cy="50"
                      r={ring.r}
                      fill={ring.fill}
                      stroke={ring.stroke}
                      strokeWidth={ring.v === "X" ? 0.25 : ring.v === "10" && presetType === "WA_300_COMPOUND" ? 0.35 : 0.2}
                    />
                  ))}

                  {/* Línea representativa de la agrupación de flechas (continua, delgada y negra) */}
                  {currentEndImpacts.length === 2 && (
                    <line
                      x1={currentEndImpacts[0].x}
                      y1={currentEndImpacts[0].y}
                      x2={currentEndImpacts[1].x}
                      y2={currentEndImpacts[1].y}
                      stroke="#000000"
                      strokeWidth="0.45"
                      strokeLinecap="round"
                    />
                  )}

                  {currentEndImpacts.length >= 3 && groupingHullPoints && (
                    <polygon
                      points={groupingHullPoints}
                      fill="rgba(0, 0, 0, 0.05)"
                      stroke="#000000"
                      strokeWidth="0.45"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Cruz (+) delgada en el centro de la agrupación de flechas */}
                  {centroid && currentEndImpacts.length >= 1 && (
                    <g className="cursor-default pointer-events-none">
                      {/* Borde fino de contraste negro */}
                      <line x1={centroid.x - 3.0} y1={centroid.y} x2={centroid.x + 3.0} y2={centroid.y} stroke="#000000" strokeWidth="1.15" strokeLinecap="round" />
                      <line x1={centroid.x} y1={centroid.y - 3.0} x2={centroid.x} y2={centroid.y + 3.0} stroke="#000000" strokeWidth="1.15" strokeLinecap="round" />
                      {/* Cruz Cian delgada (+) */}
                      <line x1={centroid.x - 3.0} y1={centroid.y} x2={centroid.x + 3.0} y2={centroid.y} stroke="#00E5FF" strokeWidth="0.52" strokeLinecap="round" />
                      <line x1={centroid.x} y1={centroid.y - 3.0} x2={centroid.x} y2={centroid.y + 3.0} stroke="#00E5FF" strokeWidth="0.52" strokeLinecap="round" />
                      {/* Punto central del centroide */}
                      <circle cx={centroid.x} cy={centroid.y} r="0.45" fill="#00E5FF" stroke="#000000" strokeWidth="0.2" />
                    </g>
                  )}

                  {/* Render coordinate markers on the diana SVG */}
                  {impacts
                    .filter((imp) => imp.endIdx === currentEndIdx)
                    .map((imp, idx) => (
                      <g key={idx}>
                        {/* Bullet point */}
                        <circle cx={imp.x} cy={imp.y} r="3.2" fill="rgba(0,0,0,0.55)" />
                        <circle cx={imp.x} cy={imp.y} r="2.6" className="fill-yellow-gold stroke-black stroke-[0.45px]" />
                        {/* Show arrow shot order (1..N per end, resets on next end) */}
                        <text
                          x={imp.x}
                          y={imp.y + 0.08}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fontSize="3.1"
                          fontWeight="900"
                          fill="black"
                        >
                          {imp.arrowIdx + 1}
                        </text>
                      </g>
                    ))}
                </svg>
              </div>
            </div>

            {/* Botón Largo de Lado a Lado ABAJO de la Diana: Ajuste de Mira */}
            <button
              type="button"
              onClick={() => setShowDispersionDrawer(true)}
              className="w-full min-h-[38px] py-2 px-3.5 rounded-xl bg-[#0B0E15] border border-cyan-neon/35 hover:border-cyan-neon/65 text-white font-black text-[12px] uppercase tracking-wider flex items-center justify-center gap-2 active:scale-[0.99] transition cursor-pointer z-10"
            >
              <span>{tx("Ajuste de Mira", "Sight Adjust")}</span>
              {activeAnalysis && activeAnalysis.count > 0 && (
                <span className="text-[10.5px] px-1.5 py-0.5 rounded-md bg-cyan-neon/15 text-cyan-neon tabular-nums">
                  {activeAnalysis.clockDirection}
                </span>
              )}
            </button>

            {/* Puntuación por Ends Scrollable en Diana */}
            <div className="w-full flex flex-col gap-1.5 z-10">
              <div className="flex justify-between items-center text-[13.5px] font-black uppercase text-white tracking-[0.08em] px-1">
                <span>{tx("Puntuación", "Score")}</span>
                <span className="text-[14px] text-cyan-neon font-black tabular-nums">Total: {calculateTotalScore()} pts</span>
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
                {ends.map((e, idx) => {
                  const isCompleted = e.arrows.every(a => a !== "" && a !== undefined);
                  const total = calculateEndTotal(idx);
                  const isCurrent = idx === currentEndIdx;
                  
                  return (
                    <div 
                      key={idx} 
                      onClick={() => {
                        if (idx <= currentEndIdx) {
                          setCurrentEndIdx(idx);
                          setCurrentArrowIdx(0);
                        }
                      }}
                      className={`flex flex-col items-center justify-center p-1.5 rounded-xl border min-w-[54px] cursor-pointer transition-all text-white ${
                        isCurrent 
                          ? "border-cyan-neon bg-cyan-neon/15" 
                          : isCompleted 
                            ? "border-neutral-800 bg-neutral-900/60 hover:border-neutral-700" 
                            : "border-neutral-900/35 bg-neutral-950/45"
                      }`}
                    >
                      <span className="text-[11px] uppercase font-black tracking-wider text-white tabular-nums">{String(idx + 1).padStart(2, "0")}</span>
                      <span className="text-xs font-black mt-0.5 text-white tabular-nums">
                        {isCompleted || (idx === currentEndIdx && total > 0) ? total : "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Action buttons (Undo, Miss & Confirm End) */}
            <div className="w-full flex items-center gap-2 z-10 mt-0.5 px-0.5">
              <button
                onClick={handleBackspace}
                disabled={currentEndIdx === 0 && currentArrowIdx === 0 && (!ends[0] || ends[0].arrows[0] === "")}
                className="flex-1 py-3 rounded-xl border border-white/10 bg-neutral-900 text-white font-bold text-xs uppercase cursor-pointer hover:text-white transition disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 active:scale-95"
              >
                <Undo2 size={13} />
                <span>{tx("Deshacer", "Undo")}</span>
              </button>
              <button
                onClick={() => handleScoreInput("M")}
                className="flex-1 py-3 rounded-xl border border-white bg-white hover:bg-neutral-200 text-black font-black text-xs uppercase cursor-pointer transition active:scale-95"
              >
                {tx("Fallo (M)", "Miss (M)")}
              </button>
              <button
                onClick={handleConfirmEnd}
                disabled={!isCurrentEndComplete}
                className={`flex-1 py-3 px-2 rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center text-center whitespace-nowrap transition active:scale-95 ${
                  isCurrentEndComplete
                    ? "bg-cyan-neon hover:bg-[#19c8ff] text-black cursor-pointer"
                    : "bg-neutral-900 border border-white/5 text-white opacity-40 cursor-not-allowed pointer-events-none shadow-none"
                }`}
              >
                <span>{tx("Confirmar", "Confirm")}</span>
              </button>
            </div>
          </div>
        ) : (
          // KEYBOARD MODE (tactile grid cells & 4x4 keypad)
          <div className="flex-1 min-w-0 flex flex-col gap-3 justify-between">
            {/* Table view Grid row (with max-height and auto-scroll container ref) */}
            <div
              ref={tableContainerRef}
              className="w-full overflow-x-auto overflow-y-auto border border-gray-border/40 rounded-2xl bg-neutral-950/40 max-h-[160px]"
            >
              <table className="w-full text-start text-xs border-collapse tabular-nums">
                <thead>
                  <tr className="bg-neutral-900 text-white font-bold uppercase text-[10.5px] tracking-wider border-b border-gray-border/40">
                    <th className="py-2 px-3 text-center">End</th>
                    <th className="py-2 px-3 text-center">{tx("Flechas", "Arrows")}</th>
                    <th className="py-2 px-3 text-center">Total</th>
                    <th className="py-2 px-3 text-center">{tx("Acum", "Cumul")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ends.map((e, idx) => {
                    const isCurrent = currentEndIdx === idx;
                    const halfEnds = Math.floor(config.endsCount / 2);
                    
                    return (
                      <React.Fragment key={idx}>
                        {isBlockFormat && idx === halfEnds && (
                          <tr className="bg-neutral-900/80 border-y border-cyan-neon/20">
                            <td colSpan={4} className="py-1.5 px-3 text-center text-[10.5px] font-black text-cyan-neon tracking-widest uppercase">
                              {tx("--- Bloque 2 (Segunda Mitad) ---", "--- Block 2 (Second Half) ---")}
                            </td>
                          </tr>
                        )}
                        <tr
                          data-active={isCurrent}
                          className={`border-b border-gray-border/20 transition ${
                            isCurrent ? "bg-cyan-brand/5" : ""
                          }`}
                        >
                        <td className="py-2 px-3 font-black text-center text-white tabular-nums">{String(idx + 1).padStart(2, "0")}</td>
                        <td className="py-2 px-3 flex items-center justify-center gap-1">
                          {e.arrows.map((a, arrowIdx) => {
                            const isCellEditing = isCurrent && currentArrowIdx === arrowIdx;
                            
                            // Dynamic font class to satisfy font size requirements without layout overflow
                            const textFontClass = fontSize === "large" ? "text-base" : fontSize === "xlarge" ? "text-lg" : "text-sm";
                            
                            return (
                              <div
                                key={arrowIdx}
                                onClick={() => {
                                  if (idx <= currentEndIdx) {
                                    setCurrentEndIdx(idx);
                                    setCurrentArrowIdx(arrowIdx);
                                    setEditingArrowSlot(arrowIdx);
                                  }
                                }}
                                className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center font-bold border transition-all cursor-pointer tabular-nums ${textFontClass} ${getArrowColorClass(
                                  a
                                )} ${
                                  isCellEditing
                                    ? "border-cyan-neon ring-1 ring-cyan-neon shadow-glow-cyan bg-cyan-neon/5"
                                    : ""
                                }`}
                              >
                                {a}
                              </div>
                            );
                          })}
                        </td>
                        <td className="py-2 px-3 text-center font-extrabold text-white tabular-nums">
                          {calculateEndTotal(idx)}
                        </td>
                        <td className="py-2 px-3 text-center font-extrabold text-white tabular-nums">
                          {calculateRunningTotal(idx)}
                        </td>
                      </tr>
                    </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Keypad Buttons 4x4 */}
            <div className="grid grid-cols-4 gap-2 mt-2">
              {/* Max points */}
              {["X", "10", "9"].map((key) => (
                <button
                  key={key}
                  onClick={() => handleScoreInput(key)}
                  className="py-3.5 min-h-[48px] rounded-xl border border-yellow-gold/60 bg-yellow-gold/10 text-yellow-gold font-black text-base flex items-center justify-center cursor-pointer hover:bg-yellow-gold/20 active:scale-95 transition"
                >
                  {key}
                </button>
              ))}
              {/* Backspace */}
              <button
                onClick={handleBackspace}
                className="py-3.5 min-h-[48px] rounded-xl border border-white/10 bg-[#0D1017] text-white font-black text-base flex items-center justify-center cursor-pointer hover:text-white active:scale-95 transition"
              >
                ⌫
              </button>

              {/* Red points 8-7 */}
              {["8", "7"].map((key) => (
                <button
                  key={key}
                  onClick={() => handleScoreInput(key)}
                  className="py-3.5 min-h-[48px] rounded-xl border border-red-rival/60 bg-red-rival/10 text-red-rival font-black text-base flex items-center justify-center cursor-pointer hover:bg-red-rival/20 active:scale-95 transition"
                >
                  {key}
                </button>
              ))}

              {/* Blue points 6-5 */}
              {["6", "5"].map((key) => {
                const isEnabled = presetRings.some(r => r.v === key);
                return (
                  <button
                    key={key}
                    onClick={() => handleScoreInput(key)}
                    disabled={!isEnabled}
                    className={`py-3.5 min-h-[48px] rounded-xl border border-blue-500/60 bg-blue-500/10 text-cyan-neon font-black text-base flex items-center justify-center transition ${
                      isEnabled
                        ? "cursor-pointer hover:bg-blue-500/20 active:scale-95"
                        : "opacity-20 pointer-events-none line-through border-neutral-800 bg-neutral-950 text-white"
                    }`}
                  >
                    {key}
                  </button>
                );
              })}

              {/* Dark points 4-3 */}
              {["4", "3"].map((key) => {
                const isEnabled = presetRings.some(r => r.v === key);
                return (
                  <button
                    key={key}
                    onClick={() => handleScoreInput(key)}
                    disabled={!isEnabled}
                    className={`py-3.5 min-h-[48px] rounded-xl border border-white/15 bg-[#0D1017] text-white font-black text-base flex items-center justify-center transition ${
                      isEnabled
                        ? "cursor-pointer hover:bg-neutral-800 hover:text-white active:scale-95"
                        : "opacity-20 pointer-events-none line-through border-neutral-800 bg-neutral-950 text-white"
                    }`}
                  >
                    {key}
                  </button>
                );
              })}

              {/* White points 2-1 */}
              {["2", "1"].map((key) => {
                const isEnabled = presetRings.some(r => r.v === key);
                return (
                  <button
                    key={key}
                    onClick={() => handleScoreInput(key)}
                    disabled={!isEnabled}
                    className={`py-3.5 min-h-[48px] rounded-xl border border-white/40 bg-white/[0.06] text-white font-black text-base flex items-center justify-center transition ${
                      isEnabled
                        ? "cursor-pointer hover:bg-white/15 active:scale-95"
                        : "opacity-20 pointer-events-none line-through border-neutral-800 bg-neutral-950 text-white"
                    }`}
                  >
                    {key}
                  </button>
                );
              })}

              {/* Miss */}
              <button
                onClick={() => handleScoreInput("M")}
                className="col-span-2 py-3.5 min-h-[48px] rounded-xl border-2 border-neutral-700 bg-neutral-900 text-white font-black text-xs flex items-center justify-center uppercase cursor-pointer hover:bg-neutral-800 hover:text-white active:scale-95 transition"
              >
                {tx("Fallo (M)", "Miss (M)")}
              </button>

              {/* Confirm Round/End */}
              <button
                onClick={handleConfirmEnd}
                disabled={!isCurrentEndComplete}
                className={`col-span-2 py-3.5 min-h-[48px] rounded-xl font-black text-xs flex items-center justify-center uppercase whitespace-nowrap transition gap-1.5 active:scale-95 ${
                  isCurrentEndComplete
                    ? "bg-cyan-neon hover:bg-[#19c8ff] text-black cursor-pointer"
                    : "bg-neutral-900 border border-white/5 text-white opacity-40 cursor-not-allowed pointer-events-none shadow-none"
                }`}
              >
                <span>{tx("Confirmar End", "Confirm End")}</span>
                <ArrowRight size={14} className="rtl:rotate-180" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Barra de Cronómetro Oficial WA (idéntica a NUEVO ENTRENAMIENTO) ubicada encima de Notas del End */}
      {currentEndIdx < config.endsCount && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("open-archery-clock"))}
          title={tx("Abrir Cronómetro Oficial WA", "Open Official WA Timer")}
          className="w-full h-14 mt-2 rounded-2xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-[16.3px] sm:text-[18.6px] tracking-[0.12em] uppercase transition-colors cursor-pointer flex justify-center items-center gap-2.5 active:scale-[0.99] text-center px-4"
        >
          {clockTimeStr && (
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 animate-pulse ${
                clockPhase === "prep" || clockPhase === "stop" || clockIsOver
                  ? "bg-red-600"
                  : clockIsWarn
                  ? "bg-yellow-500"
                  : "bg-black"
              }`}
            />
          )}
          <span className="break-words leading-tight tabular-nums">
            {clockTimeStr ? `${tx("CRONÓMETRO", "TIMER")} · ${clockTimeStr}` : tx("CRONÓMETRO", "TIMER")}
          </span>
        </button>
      )}

      {/* End Note expansion (during the session) */}
      {config.includeNotes && currentEndIdx < config.endsCount && (
        <div className="flex flex-col gap-1.5 mt-2 bg-neutral-900/30 p-3.5 rounded-2xl border border-white/5">
          <div className="flex items-center gap-1.5 text-xs text-white font-bold uppercase tracking-wider">
            <MessageSquare size={13} className="text-cyan-neon" />
            <span>{tx("Nota del End", "End Note")} {String(currentEndIdx + 1).padStart(2, "0")}</span>
          </div>
          <textarea
            value={endNote}
            onChange={(e) => {
              const val = e.target.value;
              setEndNote(val);
              setEnds((prevEnds) => {
                if (!prevEnds[currentEndIdx]) return prevEnds;
                const newEnds = [...prevEnds];
                newEnds[currentEndIdx] = { ...newEnds[currentEndIdx], note: val };
                return newEnds;
              });
            }}
            placeholder={t("endNotePlaceholder")}
            className="w-full bg-neutral-950/60 border border-gray-border focus:border-cyan-neon text-white text-xs p-2.5 rounded-xl outline-none transition-all duration-200 resize-none h-14"
          />
        </div>
      )}



      {/* MODAL: Post-session Summary Notes (Final Save screen) */}
      <AnimatePresence>
        {isFinishing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[99999] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 overflow-hidden overscroll-contain"
          >
            <motion.div
              initial={{ scale: 0.9, y: 15 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 15 }}
              className="w-full max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain bg-neutral-900 border border-gray-border p-5 sm:p-6 rounded-3xl flex flex-col gap-5 shadow-2xl text-start"
            >
              <div>
                <h3 className="text-white text-lg font-black uppercase tracking-wide">
                  {tx("Terminar Entrenamiento", "Finish Training")}
                </h3>
                <p className="text-xs text-white mt-0.5">
                  {tx("Resumen de sesión y notas finales", "Session summary and final notes")}
                </p>
              </div>

              {/* Summary Stats box */}
              {config.practiceType === "Volumen" ? (
                <div className="bg-neutral-950/60 p-4 rounded-2xl border border-white/5 grid grid-cols-2 gap-3 text-center">
                  <div>
                    <span className="text-[10.5px] text-white uppercase font-bold">{t("cardArrows")}</span>
                    <p className="text-2xl font-black text-cyan-neon mt-0.5 tabular-nums">
                      {tallyCount}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-white uppercase font-bold">{t("distance")}</span>
                    <p className="text-2xl font-black text-yellow-gold mt-0.5 tabular-nums">
                      {shootingDistanceLabel}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="bg-neutral-950/60 p-4 rounded-2xl border border-white/5 grid grid-cols-2 gap-3 text-center">
                  <div>
                    <span className="text-[10.5px] text-white uppercase font-bold">{t("cardScore")}</span>
                    <p className="text-2xl font-black text-cyan-neon mt-0.5 tabular-nums">
                      {calculateTotalScore()}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-white uppercase font-bold">{t("precisionLabel")}</span>
                    <p className="text-2xl font-black text-yellow-gold mt-0.5 tabular-nums">
                      {(() => {
                        const shotArrowsCount = ends.reduce(
                          (sum, e) => sum + e.arrows.filter((a) => a !== "" && a !== undefined).length,
                          0
                        );
                        const effectiveModalMaxScore =
                          shotArrowsCount > 0 ? Math.min(2000, shotArrowsCount * 10) : config.maxScore;
                        return effectiveModalMaxScore > 0
                          ? Math.round((calculateTotalScore() / effectiveModalMaxScore) * 100)
                          : 0;
                      })()}%
                    </p>
                  </div>
                </div>
              )}

              {/* Biometric Summary in Finish Modal (Kcal + Distancia Recorrida for Archer & Coach) */}
              <div className="bg-neutral-950/60 p-3.5 rounded-2xl border border-white/10 grid grid-cols-2 gap-3 text-center">
                <div className="flex flex-col items-center justify-center">
                  <span className="text-[12px] text-white uppercase font-black tracking-wider block">
                    KCAL
                  </span>
                  <p className="text-xl font-black text-white mt-0.5 tabular-nums">
                    {activeKcal} <span className="text-sm font-black text-white">kcal</span>
                  </p>
                </div>
                <div className="flex flex-col items-center justify-center">
                  <span className="text-[12px] text-white uppercase font-black tracking-wider block">
                    {t("cardWalked")}
                  </span>
                  <p className="text-[19px] font-black text-white mt-0.5 tabular-nums">
                    {formatWalkedDistanceRegional(distanceWalkedM, unitSystem)}
                  </p>
                </div>
              </div>

              {/* Bloques y Fatiga report (para WA600/720 con puntaje) */}
              {isBlockFormat && config.practiceType !== "Volumen" && (
                <div className="bg-neutral-950/60 p-4 rounded-2xl border border-white/5 flex flex-col gap-2 text-xs">
                  <span className="text-[10.5px] text-white uppercase font-bold">{tx("Rendimiento por Bloques", "Block Performance")}</span>
                  <div className="flex justify-between text-white">
                    <span>{tx("Bloque 1 (Mitad 1):", "Block 1 (1st Half):")}</span>
                    <span className="font-extrabold text-cyan-neon tabular-nums">
                      {ends.slice(0, Math.floor(config.endsCount / 2)).reduce((sum, e) => sum + e.arrows.reduce((s, a) => s + getScoreValue(a), 0), 0)} pts
                    </span>
                  </div>
                  <div className="flex justify-between text-white">
                    <span>{tx("Bloque 2 (Mitad 2):", "Block 2 (2nd Half):")}</span>
                    <span className="font-extrabold text-cyan-neon tabular-nums">
                      {ends.slice(Math.floor(config.endsCount / 2)).reduce((sum, e) => sum + e.arrows.reduce((s, a) => s + getScoreValue(a), 0), 0)} pts
                    </span>
                  </div>
                  {(() => {
                    const b1 = ends.slice(0, Math.floor(config.endsCount / 2)).reduce((sum, e) => sum + e.arrows.reduce((s, a) => s + getScoreValue(a), 0), 0);
                    const b2 = ends.slice(Math.floor(config.endsCount / 2)).reduce((sum, e) => sum + e.arrows.reduce((s, a) => s + getScoreValue(a), 0), 0);
                    const diff = b2 - b1;
                    return (
                      <div className="flex justify-between items-center border-t border-white/5 pt-1.5 mt-0.5">
                        <span>{tx("Consistencia:", "Consistency:")}</span>
                        <span className={`font-black uppercase text-[11.6px] tabular-nums ${diff < 0 ? "bg-white text-black px-2 py-0.5 rounded-md" : "text-cyan-neon"}`}>
                          {diff > 0 ? `+${diff}` : diff} pts {diff < 0 ? tx("(Fatiga)", "(Fatigue)") : tx("(Excelente)", "(Strong)")}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Textarea post-session notes */}
              {config.includeNotes && (
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs text-white font-bold uppercase tracking-wider">
                    {tx("Notas de la Sesión", "Session Notes")}
                  </label>
                  <textarea
                    value={sessionNote}
                    onChange={(e) => setSessionNote(e.target.value)}
                    placeholder={t("sessionNotePlaceholder")}
                    className="w-full bg-neutral-950/60 border border-cyan-brand focus:border-cyan-neon text-white text-xs p-3.5 rounded-2xl outline-none transition duration-200 min-h-[80px] resize-none caret-yellow-gold"
                  />
                  <p className="text-[10.5px] text-white">
                    {tx(
                      "Estas notas se guardan en tu historial y son visibles para el Coach.",
                      "These notes are saved to your history and visible to your Coach."
                    )}
                  </p>
                </div>
              )}

              {/* Direct Volume Confirmation inside Finish Modal (1-click Save) */}
              <div className="bg-neutral-950/70 p-3 rounded-2xl border border-white/10 flex flex-col gap-2.5">
                <div className="flex flex-col min-w-0">
                  <span className="text-[10.5px] text-cyan-neon font-black uppercase tracking-wider">
                    {tx("Volumen Total de Flechas", "Total Arrow Volume")}
                  </span>
                  <span className="text-[10px] text-white">
                    {tx("Para tu historial de volumen", "For your volume history")}
                  </span>
                </div>
                <div className="flex items-center justify-between bg-black border border-white/10 rounded-xl px-1.5 py-1.5 w-full tabular-nums gap-1">
                  <button
                    type="button"
                    onClick={() => setConfirmedVolume(Math.max(0, confirmedVolume - 3))}
                    aria-label={tx("Restar 3 flechas", "Subtract 3 arrows")}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] text-cyan-neon font-black text-xs cursor-pointer active:scale-95 tabular-nums transition"
                  >
                    -3
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmedVolume(Math.max(0, confirmedVolume - 1))}
                    aria-label={tx("Restar 1 flecha", "Subtract 1 arrow")}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] text-white font-black text-xs cursor-pointer active:scale-95 tabular-nums transition"
                  >
                    -1
                  </button>
                  <input
                    type="number"
                    value={confirmedVolume}
                    onChange={(e) => setConfirmedVolume(Math.max(0, Math.round(parseLocaleDecimal(e.target.value, 0))))}
                    className="w-16 text-center font-black text-white text-lg bg-transparent outline-none border-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    onClick={() => setConfirmedVolume(confirmedVolume + 1)}
                    aria-label={tx("Sumar 1 flecha", "Add 1 arrow")}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] text-white font-black text-xs cursor-pointer active:scale-95 tabular-nums transition"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmedVolume(confirmedVolume + 3)}
                    aria-label={tx("Sumar 3 flechas", "Add 3 arrows")}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.10] text-cyan-neon font-black text-xs cursor-pointer active:scale-95 tabular-nums transition"
                  >
                    +3
                  </button>
                </div>
              </div>

              {/* Group Dispersion Summary in Finish Modal */}
              {globalDispersion && impacts.length > 0 && (
                <div className="bg-neutral-950/60 p-3.5 rounded-2xl border border-white/5 flex flex-col gap-1.5 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-[10.5px] text-white uppercase font-bold flex items-center gap-1">
                      <Crosshair size={11} className="text-cyan-neon" />
                      {tx("Agrupación & Mira", "Grouping & Sight")}
                    </span>
                    <span className="text-cyan-neon tabular-nums font-bold text-[11.6px]">
                      Ø {globalDispersion.spreadCm.toFixed(1)} cm
                    </span>
                  </div>
                  <div className="flex justify-between text-white text-[12.8px]">
                    <span>{tx("Centro del grupo:", "Group center:")}</span>
                    <span className="font-bold text-yellow-gold">{globalDispersion.clockDirection}</span>
                  </div>
                  <p className="text-[11.6px] text-white leading-snug">
                    {globalDispersion.adviceText}
                  </p>
                </div>
              )}

              {/* Action buttons: Guardar Entrenamiento #1 primary on top */}
              <div className="flex flex-col gap-2.5 mt-2">
                <button
                  onClick={handleFinishAndSave}
                  className="w-full min-h-[48px] py-2.5 px-3 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer active:scale-95 transition"
                >
                  <Save size={15} />
                  <span>{tx("Guardar Entrenamiento", "Save Training")}</span>
                </button>
                <button
                  onClick={handleShareShotChart}
                  disabled={isGeneratingImage}
                  className="w-full h-11 rounded-xl bg-white hover:bg-neutral-200 text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 whitespace-nowrap transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Camera size={16} />
                  <span>{isGeneratingImage ? t("loading") : t("shareNativeBtn")}</span>
                </button>
                <button
                  onClick={handleShareScorecardWhatsApp}
                  disabled={isGeneratingImage}
                  className="w-full h-11 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 whitespace-nowrap transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
                >
                  <Share2 size={16} aria-hidden="true" />
                  <span>
                    {config.practiceType === "Volumen"
                      ? tx("Compartir Resumen", "Share Summary")
                      : t("shareScorecardMessaging")}
                  </span>
                </button>
                <button
                  onClick={() => {
                    watchFinishedSessionRef.current = false;
                    setIsFinishing(false);
                    publishWatchState(liveWatchSnapshot);
                  }}
                  className="w-full h-11 rounded-xl bg-transparent border border-white/10 text-white hover:text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition cursor-pointer"
                >
                  {tx("Seguir Tirando", "Keep Shooting")}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MODAL: Exit / Pause Session Dialog */}
      <AnimatePresence>
        {isExitModalOpen && (
          <div className="fixed inset-0 z-[9000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6">
            <div className="bg-[#0D1017] border border-white/10 rounded-3xl p-6 w-full max-w-xs flex flex-col gap-4 text-center">
              <h3 className="text-white text-base font-black uppercase [text-wrap:balance]">
                {tx("¿Finalizar o Pausar Sesión?", "Finish or Pause Session?")}
              </h3>
              <p className="text-xs text-white [text-wrap:pretty]">
                {tx(
                  "Puedes finalizar y guardar la sesión en tu historial con los tiros actuales, pausarla como borrador, o descartarla.",
                  "You can finish and save this session to your history with your current shots, pause it as a draft, or discard it."
                )}
              </p>
              
              <div className="flex flex-col gap-2.5 mt-2">
                {(ends.some((e) => e.arrows.some((a) => a !== "")) || tallyCount > 0) && (
                  <button
                    onClick={() => {
                      setIsExitModalOpen(false);
                      setIsFinishing(true);
                    }}
                    className={
                      isEs
                        ? "w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition shadow-sm"
                        : "w-full min-h-11 py-2.5 px-3 max-w-full rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-xs uppercase tracking-wider flex items-center justify-center text-center leading-tight cursor-pointer transition shadow-sm"
                    }
                  >
                    {tx("Guardar y Finalizar en Historial", "Save & Finish to History")}
                  </button>
                )}
                <button
                  onClick={handleSaveDraft}
                  className={
                    isEs
                      ? "w-full h-11 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-extrabold text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition"
                      : "w-full min-h-11 py-2.5 px-3 max-w-full rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-extrabold text-xs uppercase tracking-wider flex items-center justify-center text-center leading-tight cursor-pointer transition"
                  }
                >
                  {tx("Pausar y Guardar Borrador", "Pause & Save Draft")}
                </button>
                <button
                  onClick={handleRequestDiscard}
                  className={
                    isEs
                      ? "w-full h-11 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer active:scale-95 transition"
                      : "w-full min-h-11 py-2.5 px-3 max-w-full rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider flex items-center justify-center text-center leading-tight cursor-pointer active:scale-95 transition"
                  }
                >
                  {tx("Descartar Entrenamiento", "Discard Training")}
                </button>
                <button
                  onClick={() => setIsExitModalOpen(false)}
                  className={
                    isEs
                      ? "w-full h-11 rounded-xl bg-transparent border border-white/10 text-white hover:text-white font-bold text-xs uppercase flex items-center justify-center whitespace-nowrap cursor-pointer transition"
                      : "w-full min-h-11 py-2.5 px-3 max-w-full rounded-xl bg-transparent border border-white/10 text-white hover:text-white font-bold text-xs uppercase flex items-center justify-center text-center leading-tight cursor-pointer transition"
                  }
                >
                  {tx("Seguir Tirando", "Keep Shooting")}
                </button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL: Confirm Carga Total de Volumen */}
      <AnimatePresence>
        {isConfirmingVolume && (
          <div className="fixed inset-0 z-[9000] bg-black/85 backdrop-blur-md flex items-center justify-center p-6">
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 w-full max-w-xs flex flex-col gap-4 text-center">
              <div>
                <span className="text-[11.6px] text-cyan-neon font-black tracking-widest uppercase">
                  {tx("Control de Carga Física", "Physical Load Tracking")}
                </span>
                <h3 className="text-white text-base font-black uppercase mt-1">
                  {tx("Confirmar Volumen Total", "Confirm Total Volume")}
                </h3>
              </div>

              <p className="text-xs text-white leading-relaxed">
                {config.practiceType === "Volumen" 
                  ? tx(
                      "Confirma la cantidad total de flechas lanzadas en esta práctica:",
                      "Confirm the total number of arrows shot in this practice:"
                    )
                  : tx(
                      "Confirma la cantidad exacta de flechas tiradas hoy para tus estadísticas de volumen:",
                      "Confirm the exact number of arrows shot today for your volume statistics:"
                    )
                }
              </p>

              <div className="flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-2xl py-2.5 px-2 mt-2 gap-1 tabular-nums">
                <button
                  type="button"
                  onClick={() => setConfirmedVolume(Math.max(0, confirmedVolume - 3))}
                  aria-label={tx("Restar 3 flechas", "Subtract 3 arrows")}
                  className="px-2.5 py-1.5 text-cyan-neon font-black text-sm cursor-pointer active:scale-95 hover:bg-neutral-900 rounded-lg tabular-nums"
                >
                  -3
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmedVolume(Math.max(0, confirmedVolume - 1))}
                  aria-label={tx("Restar 1 flecha", "Subtract 1 arrow")}
                  className="px-2.5 py-1.5 text-white font-black text-sm cursor-pointer active:scale-95 hover:bg-neutral-900 rounded-lg tabular-nums"
                >
                  -1
                </button>
                <input
                  type="number"
                  value={confirmedVolume}
                  onChange={(e) => setConfirmedVolume(Math.max(0, Math.round(parseLocaleDecimal(e.target.value, 0))))}
                  className="w-16 text-center font-black text-white text-2xl bg-transparent outline-none border-none tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <button
                  type="button"
                  onClick={() => setConfirmedVolume(confirmedVolume + 1)}
                  aria-label={tx("Sumar 1 flecha", "Add 1 arrow")}
                  className="px-2.5 py-1.5 text-white font-black text-sm cursor-pointer active:scale-95 hover:bg-neutral-900 rounded-lg tabular-nums"
                >
                  +1
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmedVolume(confirmedVolume + 3)}
                  aria-label={tx("Sumar 3 flechas", "Add 3 arrows")}
                  className="px-2.5 py-1.5 text-cyan-neon font-black text-sm cursor-pointer active:scale-95 hover:bg-neutral-900 rounded-lg tabular-nums"
                >
                  +3
                </button>
              </div>

              <div className="flex flex-col gap-2 mt-4">
                <button
                  onClick={() => executeFinalSave(confirmedVolume)}
                  className="w-full h-11 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-extrabold text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition"
                >
                  {tx("Confirmar y Guardar", "Confirm & Save")}
                </button>
                <button
                  onClick={() => setIsConfirmingVolume(false)}
                  className="w-full h-11 rounded-xl bg-transparent border border-white/10 text-white hover:text-white font-bold text-xs uppercase flex items-center justify-center whitespace-nowrap cursor-pointer transition"
                >
                  {tx("Regresar", "Go Back")}
                </button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>



      {/* MODAL: Análisis Inteligente de Dispersión y Ajuste de Mira */}
      <AnimatePresence>
        {showDispersionDrawer && (
          <div className="fixed inset-0 z-[100000] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-contain">
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              className="bg-[#0B0E15] border border-white/[0.12] rounded-[26px] p-5 w-full max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain flex flex-col gap-3.5 text-start shadow-2xl"
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-cyan-neon/12 border border-cyan-neon/30 flex items-center justify-center text-cyan-neon shrink-0">
                    <Crosshair size={18} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-white text-[13.5px] sm:text-sm font-black uppercase tracking-wide break-words leading-tight">
                      {tx("Centro y Ajuste de Mira", "Group Center & Sight Adjustment")}
                    </h3>
                    <p className="text-xs font-semibold text-[#94A3B8] break-words leading-tight tabular-nums mt-0.5">
                      {config.bowType === "Recurve"
                        ? t("bowRecurve")
                        : config.bowType === "Compound"
                        ? t("bowCompound")
                        : t("bowBarebow")}{" "}
                      · {shootingDistanceLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDispersionDrawer(false)}
                  aria-label={tx("Cerrar", "Close")}
                  className="w-8 h-8 rounded-full bg-white/[0.06] border border-white/10 hover:bg-white/12 text-white flex items-center justify-center transition cursor-pointer shrink-0"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>

              {/* Scope Switcher: End actual vs Toda la sesión */}
              <div className="grid grid-cols-2 gap-1.5 bg-[#06080C] p-1 rounded-[13px] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setDispersionScope("END")}
                  className={`h-9 rounded-[9px] font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition cursor-pointer tabular-nums ${
                    dispersionScope === "END"
                      ? "bg-cyan-neon text-[#020305]"
                      : "text-[#CBD5E1] hover:text-white"
                  }`}
                >
                  End {currentEndIdx + 1} ({currentEndImpacts.length} {tx("fl.", "arr.")})
                </button>
                <button
                  type="button"
                  onClick={() => setDispersionScope("GLOBAL")}
                  className={`h-9 rounded-[9px] font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition cursor-pointer tabular-nums ${
                    dispersionScope === "GLOBAL"
                      ? "bg-cyan-neon text-[#020305]"
                      : "text-[#CBD5E1] hover:text-white"
                  }`}
                >
                  {tx("Sesión", "Session")} ({impacts.length} {tx("fl.", "arr.")})
                </button>
              </div>

              {/* Content */}
              {activeAnalysis && activeAnalysis.count > 0 ? (
                <div className="flex flex-col gap-3">
                  {/* 1. Dirección del Grupo + Distancia al Centro (2 columnas grandes y limpias) */}
                  <div className="bg-[#06080D] border border-white/[0.09] rounded-[18px] py-3.5 px-4 grid grid-cols-[1fr_1px_1fr] items-center gap-3">
                    <div className="flex flex-col items-center justify-center text-center gap-1 min-w-0">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8] leading-tight break-words">
                        {tx("Dirección del Grupo", "Group Direction")}
                      </span>
                      <span className="text-[25px] font-black text-white leading-none tabular-nums">
                        {activeAnalysis.clockDirection}
                      </span>
                    </div>
                    <div className="w-[1px] h-9 bg-white/10" />
                    <div className="flex flex-col items-center justify-center text-center gap-1 min-w-0">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8] leading-tight break-words">
                        {tx("Distancia al Centro", "From Center")}
                      </span>
                      <span className="text-[23px] font-black text-cyan-neon leading-none tabular-nums">
                        {activeAnalysis.distanceFromCenterCm.toFixed(1)}{" "}
                        <span className="text-[13.5px] font-extrabold">cm</span>
                      </span>
                    </div>
                  </div>

                  {/* 2. Hacia dónde mover tu mira (2 tarjetas simétricas con acción directa) */}
                  <div className="flex flex-col gap-2">
                    <span className="text-[10.5px] font-black uppercase tracking-widest text-[#94A3B8] px-1">
                      {tx("Hacia dónde mover tu mira", "Where to move your sight")}
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      {/* Horizontal */}
                      <div className="bg-[#06080D] border border-white/10 rounded-[18px] py-3.5 px-3 flex flex-col items-center text-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8]">
                          {tx("Horizontal", "Horizontal")}
                        </span>
                        <div className="w-full min-h-[36px] rounded-[11px] bg-yellow-gold/10 border border-yellow-gold/35 px-2 py-1.5 text-[12.5px] font-black uppercase tracking-wide text-yellow-gold flex items-center justify-center whitespace-nowrap">
                          {activeAnalysis.horizontalDirection === "DERECHA"
                            ? `→ ${tx("Derecha", "Right")}`
                            : activeAnalysis.horizontalDirection === "IZQUIERDA"
                            ? `← ${tx("Izquierda", "Left")}`
                            : `● ${tx("Centrado", "Centered")}`}
                        </div>
                        <span className="text-[12.5px] font-bold text-white tabular-nums leading-tight break-words">
                          {activeAnalysis.deltaXCm === 0
                            ? tx("0.0 cm centrado", "0.0 cm centered")
                            : `${Math.abs(activeAnalysis.deltaXCm).toFixed(1)} cm ${
                                activeAnalysis.deltaXCm > 0
                                  ? tx("a la derecha", "right")
                                  : tx("a la izquierda", "left")
                              }`}
                        </span>
                      </div>

                      {/* Vertical */}
                      <div className="bg-[#06080D] border border-white/10 rounded-[18px] py-3.5 px-3 flex flex-col items-center text-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#94A3B8]">
                          {tx("Vertical", "Vertical")}
                        </span>
                        <div className="w-full min-h-[36px] rounded-[11px] bg-yellow-gold/10 border border-yellow-gold/35 px-2 py-1.5 text-[12.5px] font-black uppercase tracking-wide text-yellow-gold flex items-center justify-center whitespace-nowrap">
                          {activeAnalysis.verticalDirection === "ARRIBA"
                            ? `↑ ${tx("Arriba", "Up")}`
                            : activeAnalysis.verticalDirection === "ABAJO"
                            ? `↓ ${tx("Abajo", "Down")}`
                            : `● ${tx("Centrado", "Centered")}`}
                        </div>
                        <span className="text-[12.5px] font-bold text-white tabular-nums leading-tight break-words">
                          {activeAnalysis.deltaYCm === 0
                            ? tx("0.0 cm centrado", "0.0 cm centered")
                            : `${Math.abs(activeAnalysis.deltaYCm).toFixed(1)} cm ${
                                activeAnalysis.deltaYCm > 0
                                  ? tx("arriba", "high")
                                  : tx("abajo", "low")
                              }`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 3. Resumen directo: Sigue el impacto */}
                  <div className="bg-[#06080D] border border-cyan-neon/25 rounded-[14px] py-2.5 px-3.5 text-[12.5px] text-[#E2E8F0] font-semibold leading-snug flex items-center gap-2.5">
                    <Compass size={17} aria-hidden="true" className="text-cyan-neon shrink-0" />
                    <span className="[text-wrap:pretty]">{activeAnalysis.adviceText}</span>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-white flex flex-col items-center gap-2">
                  <Target size={28} aria-hidden="true" className="text-white" />
                  <span className="[text-wrap:pretty]">
                    {tx(
                      "Aún no hay impactos registrados en este ámbito. Dispara y marca tus flechas en la diana.",
                      "No arrow impacts plotted in this scope yet. Shoot and mark your arrows on the target."
                    )}
                  </span>
                </div>
              )}

              {/* 4. Sight Mark Decimal Input */}
              <div className="bg-[#06080D] border border-white/10 rounded-2xl py-3 px-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[11.5px] font-black uppercase text-white tracking-wider block leading-tight">
                    {tx("Marca de Mira", "Sight Mark")} ({shootingDistanceLabel})
                  </span>
                  {normalizedSightMark !== undefined ? (
                    <span className="text-[10.5px] text-cyan-neon font-bold tabular-nums mt-0.5 block">
                      = {normalizedSightMark}
                    </span>
                  ) : (
                    <span className="text-[10.5px] text-[#94A3B8] font-semibold mt-0.5 block">
                      {tx("Anota tu referencia actual", "Save your current mark")}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={sightMarkInput}
                  onChange={(e) => setSightMarkInput(e.target.value)}
                  onBlur={() => syncSightMarkToNotebook(sightMarkInput)}
                  placeholder="4.85 / 4,85"
                  className="w-28 h-9 bg-[#0B0F17] border border-white/15 focus:border-cyan-neon rounded-xl px-2.5 text-center text-xs font-black text-white tabular-nums outline-none transition shrink-0"
                />
              </div>

              {/* 5. Close Button */}
              <button
                type="button"
                onClick={() => {
                  syncSightMarkToNotebook(sightMarkInput);
                  setShowDispersionDrawer(false);
                }}
                className="w-full h-11 rounded-[14px] bg-[#1A202C] hover:bg-[#232B3A] border border-white/10 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition"
              >
                {tx("Cerrar", "Close")}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Touch Magnifier Circle Overlay (20% más grande, clamped inside narrow 360px viewports) */}
      {lupaState.active && (() => {
        const vw = typeof window !== "undefined" ? window.innerWidth : 360;
        const vh = typeof window !== "undefined" ? window.innerHeight : 640;
        const clampedLeft = Math.max(8, Math.min(Math.max(8, vw - 180), lupaState.clientX - 86));
        const preferredTop = lupaState.clientY - 185;
        const clampedTop =
          preferredTop < 8
            ? Math.min(Math.max(8, vh - 180), lupaState.clientY + 24)
            : Math.max(8, Math.min(Math.max(8, vh - 180), preferredTop));
        return (
        <div
          style={{
            position: "fixed",
            left: clampedLeft,
            top: clampedTop,
            width: 172,
            height: 172,
            pointerEvents: "none",
            zIndex: 99999
          }}
          className="rounded-full border-2 border-cyan-neon bg-black shadow-2xl overflow-hidden flex items-center justify-center"
        >
          <svg
            viewBox={`${lupaState.x - 12} ${lupaState.y - 12} 24 24`}
            className="w-full h-full bg-black"
          >
            {presetRings.map((ring, index) => (
              <circle
                key={index}
                cx="50"
                cy="50"
                r={ring.r}
                fill={ring.fill}
                stroke={ring.stroke}
                strokeWidth={ring.v === "X" ? 0.25 : ring.v === "10" && presetType === "WA_300_COMPOUND" ? 0.35 : 0.2}
              />
            ))}

            {/* Línea representativa de agrupación en Lupa (continua, delgada y negra) */}
            {currentEndImpacts.length === 2 && (
              <line
                x1={currentEndImpacts[0].x}
                y1={currentEndImpacts[0].y}
                x2={currentEndImpacts[1].x}
                y2={currentEndImpacts[1].y}
                stroke="#000000"
                strokeWidth="0.35"
              />
            )}
            {currentEndImpacts.length >= 3 && groupingHullPoints && (
              <polygon
                points={groupingHullPoints}
                fill="rgba(0, 0, 0, 0.05)"
                stroke="#000000"
                strokeWidth="0.35"
              />
            )}
            {centroid && (
              <g>
                <line x1={centroid.x - 2.5} y1={centroid.y} x2={centroid.x + 2.5} y2={centroid.y} stroke="#000000" strokeWidth="0.95" strokeLinecap="round" />
                <line x1={centroid.x} y1={centroid.y - 2.5} x2={centroid.x} y2={centroid.y + 2.5} stroke="#000000" strokeWidth="0.95" strokeLinecap="round" />
                <line x1={centroid.x - 2.5} y1={centroid.y} x2={centroid.x + 2.5} y2={centroid.y} stroke="#00E5FF" strokeWidth="0.45" strokeLinecap="round" />
                <line x1={centroid.x} y1={centroid.y - 2.5} x2={centroid.x} y2={centroid.y + 2.5} stroke="#00E5FF" strokeWidth="0.45" strokeLinecap="round" />
                <circle cx={centroid.x} cy={centroid.y} r="0.38" fill="#00E5FF" stroke="#000" strokeWidth="0.18" />
              </g>
            )}

            {impacts
              .filter((imp) => imp.endIdx === currentEndIdx)
              .map((imp, idx) => (
                <g key={idx}>
                  <circle cx={imp.x} cy={imp.y} r="1.7" fill="rgba(0,0,0,0.6)" />
                  <circle cx={imp.x} cy={imp.y} r="1.35" className="fill-yellow-gold stroke-black stroke-[0.22px]" />
                  <text
                    x={imp.x}
                    y={imp.y + 0.04}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize="1.55"
                    fontWeight="900"
                    fill="black"
                  >
                    {imp.arrowIdx + 1}
                  </text>
                </g>
              ))}
          </svg>

          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-4 h-0.5 bg-cyan-neon shadow-glow-cyan" />
            <div className="h-4 w-0.5 bg-cyan-neon shadow-glow-cyan absolute" />
            <div className="w-1.5 h-1.5 rounded-full bg-cyan-neon border border-black absolute" />
          </div>

          <div className="absolute bottom-1 bg-black/80 border border-cyan-neon/30 px-2 py-0.5 rounded-md text-[10.5px] font-black text-cyan-neon uppercase tracking-wider">
            {lupaState.value}
          </div>
        </div>
        );
      })()}

      {/* Open Smartwatch Companion Mini-App Modal */}
      <SmartwatchMiniApp
        isOpen={isWatchModalOpen}
        onClose={() => setIsWatchModalOpen(false)}
        liveSnapshot={liveWatchSnapshot}
        onIncrementArrow={(delta) => handleWatchArrowDelta(delta)}
        onToggleAutoDetect={(enabled) => setAutoDetectEnabled(enabled)}
        onFinishAndSendToCoach={() => {
          setIsWatchModalOpen(false);
          setIsFinishing(true);
        }}
      />

      {/* Open Bluetooth Heart Rate Sensor Modal */}
      <BleHeartRateModal
        isOpen={isBleHrModalOpen}
        userUid={user?.uid}
        onClose={() => setIsBleHrModalOpen(false)}
      />

      {/* Share Preview Modal */}
      <SharePreviewModal
        shareResult={sharePreview}
        onClose={() => setSharePreview(null)}
      />
    </div>
  );
}
