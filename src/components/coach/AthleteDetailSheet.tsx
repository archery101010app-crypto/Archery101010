"use client";

import React, { useState, useEffect } from "react";
import { UserProfile } from "@/lib/authService";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  formatRegionalDate,
  formatShootingDistance,
  formatWalkedDistanceRegional,
  formatHeightRegional,
  formatWeightRegional
} from "@/lib/i18n/regionalUtils";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  User,
  History,
  Activity,
  MessageSquare,
  ChevronDown,
  ChevronUp,
  Send,
  FileSpreadsheet,
  UserMinus,
  AlertTriangle,
  Star
} from "lucide-react";
import { CoachAthleteAnalysisInspector } from "../analysis/AnalysisInspectorShared";
import { getLocalSetting, saveLocalSetting } from "@/lib/db/indexedDB";
import { RECURVE_STARS, COMPOUND_STARS } from "@/lib/starsManager";
import { DIANA_PRESETS, getDianaPresetKey } from "../scoring/ScoringView";
import {
  calculateDispersionStats,
  calculateDispersionAnalysis
} from "@/lib/scoring/dispersionAnalytics";
import {
  getSessionArrows,
  getSessionScore,
  getSessionMaxScore,
  hasRealScore,
  getSessionHeartRateStats
} from "@/lib/scoring/sessionMetrics";
import {
  getSessionDistanceWalkedM,
  getSessionActiveKcal
} from "@/lib/scoring/biometricsEngine";

interface AthleteDetailSheetProps {
  athlete: UserProfile | null;
  onClose: () => void;
  sessions: any[];
  coachUid?: string;
  activeClubId?: string;
  onRestoreSession?: (sessionId: string) => void;
  onOpenPlanImporter?: (athleteId: string) => void;
  onUnlinkAthlete?: (athlete: UserProfile) => void;
}

type SubTab = "RESUMEN" | "SESIONES" | "ANALISIS" | "NOTAS";

export default function AthleteDetailSheet({
  athlete,
  onClose,
  sessions,
  coachUid,
  activeClubId,
  onRestoreSession,
  onOpenPlanImporter,
  onUnlinkAthlete
}: AthleteDetailSheetProps) {
  const { language, unitSystem, t, tx } = useLanguage();
  const isEs = language === "es";
  const [activeTab, setActiveTab] = useState<SubTab>("RESUMEN");
  const [sessionsSubView, setSessionsSubView] = useState<"SCORES" | "VOLUME">("SCORES");
  const [trendFormatFilter, setTrendFormatFilter] = useState<string>("ALL");
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [showUnlinkConfirm, setShowUnlinkConfirm] = useState(false);

  // Android Back / Edge-Swipe dismissal: unlink confirmation modal pops first, then sheet itself
  useEffect(() => {
    if (athlete) {
      return registerModalDismiss(() => onClose());
    }
  }, [athlete, onClose]);

  useEffect(() => {
    if (showUnlinkConfirm) {
      return registerModalDismiss(() => setShowUnlinkConfirm(false));
    }
  }, [showUnlinkConfirm]);

  // Coach notes state
  const [notes, setNotes] = useState<Array<{ id: string; date: number; content: string }>>([]);
  const [newNoteText, setNewNoteText] = useState("");
  const [noteSentAck, setNoteSentAck] = useState(false);
  const [maxStar, setMaxStar] = useState<any | null>(null);

  useEffect(() => {
    if (!athlete) return;
    const athleteUid = athlete.uid;
    async function loadCoachNotes() {
      const key = `coach_notes_${athleteUid}`;
      const savedNotes = await getLocalSetting<
        Array<{ id: string; date: number; content: string }>
      >(key, []);
      let resolvedNotes = Array.isArray(savedNotes) ? savedNotes : [];
      setNotes(resolvedNotes);

      if (coachUid && typeof navigator !== "undefined" && navigator.onLine) {
        try {
          const { doc, getDoc } = await import("firebase/firestore");
          const { db } = await import("@/lib/firebase");
          const noteDocId = `NOTE-${coachUid}-${athleteUid}`;
          const snap = await getDoc(doc(db, "coach_records", noteDocId));
          if (snap.exists()) {
            const data = snap.data();
            const cloudNotesRaw = Array.isArray(data?.notes)
              ? data.notes
              : typeof data?.notes === "string" && data.notes.trim()
              ? [{ id: noteDocId, date: data.updatedAt || Date.now(), content: data.notes.trim() }]
              : [];
            if (cloudNotesRaw.length > 0) {
              const byId = new Map<string, { id: string; date: number; content: string }>();
              for (const n of resolvedNotes) {
                if (n && n.id) byId.set(n.id, n);
              }
              for (const cn of cloudNotesRaw) {
                if (cn && cn.id && cn.content) byId.set(cn.id, cn);
              }
              resolvedNotes = Array.from(byId.values()).sort(
                (a, b) => (b.date || 0) - (a.date || 0)
              );
              setNotes(resolvedNotes);
              await saveLocalSetting(key, resolvedNotes);
            }
          }
        } catch (err) {
          console.warn("Could not load cloud coach notes:", err);
        }
      }
    }
    async function loadAthleteStar() {
      try {
        const { athleteStarsStore } = await import("@/lib/db/indexedDB");
        const doc = await athleteStarsStore.getItem<any>(athleteUid);
        setMaxStar(doc);
      } catch (err) {
        console.error("Error loading athlete star in coach sheet:", err);
      }
    }
    loadCoachNotes();
    loadAthleteStar();
    setActiveTab("RESUMEN");
    setSessionsSubView("SCORES");
    setTrendFormatFilter("ALL");
    setExpandedSessionId(null);
    setShowUnlinkConfirm(false);
  }, [athlete, coachUid]);

  if (!athlete) return null;

  const formatBowLabel = (type?: string) => {
    const raw =
      type === "Recurve"
        ? t("bowRecurve")
        : type === "Compound"
        ? t("bowCompound")
        : type === "Barebow"
        ? t("bowBarebow")
        : type || "—";
    return isEs ? raw : raw.replace(/\s*\([^)]*\)/g, "").trim() || raw;
  };

  const formatPracticeType = (rawType?: string, fallback?: string) => {
    if (isEs) return rawType || fallback || "";
    if (!rawType) return fallback || "";
    const raw =
      rawType === "Control"
        ? t("practiceControl")
        : rawType === "Práctica"
        ? t("practicePractice")
        : rawType === "Volumen"
        ? t("practiceVolume")
        : rawType === "Análisis"
        ? t("navAnalysis")
        : rawType;
    return raw.replace(/\s*\([^)]*\)/g, "").trim() || raw;
  };

  const formatSessionFormat = (rawFormat?: string, fallback?: string) => {
    if (isEs) return rawFormat || fallback || "";
    const f = rawFormat || fallback || "";
    if (f === "Libre") return "Custom";
    return f.replace(/\(Bloque\s*(\d+)\)/gi, "(Block $1)");
  };

  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
  const liveAthleteSession = sessions.find(
    (s) =>
      (s.userId === athlete.uid || s.userUid === athlete.uid) &&
      !s.isDuel &&
      s.isDraft &&
      (s.updatedAt || s.timestamp || 0) >= Date.now() - SIX_HOURS_MS
  );

  // Filter athlete sessions (only completed shooting sessions, no duels/drafts)
  const athleteSessions = sessions.filter(
    (s) => (s.userId === athlete.uid || s.userUid === athlete.uid) && !s.isDuel && !s.isDraft
  );
  // Sessions with real points (volume sessions never count as score)
  const scoredSessions = athleteSessions.filter((s) => hasRealScore(s));

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteText.trim()) return;

    const nowTs = Date.now();
    const newNote = {
      id: `NOTE-${nowTs}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
      date: nowTs,
      content: newNoteText.trim()
    };

    const updatedNotes = [newNote, ...notes].slice(0, 195);
    setNotes(updatedNotes);
    setNewNoteText("");
    setNoteSentAck(true);
    window.setTimeout(() => setNoteSentAck(false), 2600);

    const key = `coach_notes_${athlete.uid}`;
    await saveLocalSetting(key, updatedNotes);

    if (coachUid) {
      const noteDocId = `NOTE-${coachUid}-${athlete.uid}`;
      const resolvedClubId = activeClubId || athlete.clubId || `CLB-${coachUid}`;
      const recordPayload = {
        id: noteDocId,
        coachId: coachUid,
        clubId: resolvedClubId,
        type: "note" as const,
        athleteUid: athlete.uid,
        notes: updatedNotes,
        updatedAt: nowTs
      };

      try {
        if (typeof navigator === "undefined" || navigator.onLine) {
          const { doc, setDoc } = await import("firebase/firestore");
          const { db } = await import("@/lib/firebase");
          await setDoc(doc(db, "coach_records", noteDocId), recordPayload, { merge: true });
        }
      } catch (cloudErr) {
        console.warn("Direct cloud note save deferred to sync queue:", cloudErr);
      }

      try {
        const { addToSyncQueue, generateResilientId } = await import("@/lib/db/indexedDB");
        const { runSync } = await import("@/lib/db/syncManager");
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "coach_records",
          operation: "UPDATE",
          payloadId: noteDocId,
          payload: recordPayload,
          timestamp: nowTs
        });
        runSync();
      } catch (syncErr) {
        console.warn("Note sync queue skipped:", syncErr);
      }
    }
  };

  // Rebuild PBs
  const getPBs = () => {
    const pbs: Record<string, { score: number; maxScore: number; date: number }> = {};
    scoredSessions.forEach((s) => {
      const format = isEs ? (s.format || tx("Libre", "Free")) : formatSessionFormat(s.format, "Custom");
      if (!pbs[format] || s.score > pbs[format].score) {
        pbs[format] = {
          score: s.score,
          maxScore: s.maxScore || 300,
          date: s.timestamp
        };
      }
    });
    return pbs;
  };
  const pbs = getPBs();

  const availableTrendFormats = Array.from(
    new Set(
      scoredSessions
        .filter((s) => s.deletedByArcher !== true)
        .map((s) => (isEs ? s.format || tx("Libre", "Free") : formatSessionFormat(s.format, "Custom")))
    )
  );
  const trendFilteredSessions = scoredSessions
    .filter((s) => s.deletedByArcher !== true)
    .filter((s) => {
      if (trendFormatFilter === "ALL") return true;
      const fmt = isEs ? s.format || tx("Libre", "Free") : formatSessionFormat(s.format, "Custom");
      return fmt === trendFormatFilter;
    });

  const getArrowColorClass = (val: string) => {
    if (val === "X" || val === "10" || val === "9") return "bg-yellow-gold text-black border-yellow-gold";
    if (val === "8" || val === "7") return "bg-red-500 text-white border-red-500/30";
    if (val === "6" || val === "5") return "bg-blue-500 text-white border-blue-500/30";
    if (val === "4" || val === "3") return "bg-neutral-900 text-white border-neutral-700";
    if (val === "M") return "bg-red-rival text-white border-red-rival/30";
    if (val === "2" || val === "1") return "bg-white text-black border-white/20";
    return "bg-neutral-950 text-white border-white/10";
  };

  const getEndScore = (arrows: string[] = []): number =>
    arrows.reduce((sum, v) => {
      if (v === "X" || v === "10") return sum + 10;
      if (v === "M" || v === "") return sum;
      return sum + (Number(v) || 0);
    }, 0);

  const formatSpreadMetric = (cmVal: number): string =>
    unitSystem === "imperial" ? `${(cmVal / 2.54).toFixed(1)} in` : `${cmVal.toFixed(1)} cm`;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex flex-col justify-end"
    >
      {/* Tap outside to close */}
      <div className="absolute inset-0 z-0" onClick={onClose} />

      {/* Sheet Content container */}
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 25, stiffness: 220 }}
        className="w-full max-w-md sm:max-w-lg mx-auto bg-neutral-950 border-t border-white/10 rounded-t-[32px] h-[92dvh] flex flex-col z-10 overflow-hidden relative shadow-2xl"
      >
        {/* Header indicator */}
        <div className="w-12 h-1 bg-white/20 rounded-full mx-auto my-3 shrink-0" />

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label={tx("Cerrar ficha del atleta", "Close athlete profile")}
          className="absolute top-3.5 end-4 w-9 h-9 flex items-center justify-center rounded-full bg-neutral-900 border border-white/5 text-white hover:bg-neutral-800 transition cursor-pointer"
        >
          <X size={16} aria-hidden="true" />
        </button>

        {/* Athlete Overview Card */}
        <div className="px-5 pb-3.5 pt-1 flex flex-col gap-3 shrink-0 border-b border-white/[0.06]">
          <div className="flex items-center gap-3.5 pe-9">
            <div className="w-12 h-12 rounded-full bg-cyan-brand/20 border border-cyan-neon/40 flex items-center justify-center font-black text-sm text-cyan-neon uppercase shrink-0">
              {(athlete.fullName || athlete.email || "?").trim().slice(0, 2).toUpperCase() || "?"}
            </div>
            <div className="flex flex-col flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-white text-base font-black break-words leading-tight uppercase tracking-wide">
                  {athlete.fullName}
                </h3>
                {athlete.nickname && (
                  <span className="text-[10.5px] text-cyan-neon font-bold break-words leading-tight select-text">
                    @{athlete.nickname}
                  </span>
                )}
                {liveAthleteSession && (
                  <span className="text-[9.5px] px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 font-black uppercase tracking-wider shrink-0">
                    ● {tx("EN VIVO", "LIVE")}
                  </span>
                )}
              </div>
              <p className="text-[11.6px] text-white/85 leading-snug mt-0.5 break-words leading-tight">
                {formatBowLabel(athlete.bowConfig?.type || "Barebow")} ·{" "}
                {athlete.gender === "M" ? t("genderM") : t("genderF")}
              </p>
            </div>
          </div>

          {(onOpenPlanImporter || onUnlinkAthlete) && (
            <div className="flex items-center gap-2 w-full">
              {onOpenPlanImporter && (
                <button
                  type="button"
                  onClick={() => onOpenPlanImporter(athlete.uid)}
                  className="flex-1 min-w-0 py-2.5 px-3 rounded-xl bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/40 text-cyan-neon text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-98"
                >
                  <FileSpreadsheet size={13} className="shrink-0" aria-hidden="true" />
                  <span className="break-words leading-tight">
                    {tx("Cargar Plan Mensual", "Import Monthly Plan")}
                  </span>
                </button>
              )}
              {onUnlinkAthlete && (
                <button
                  type="button"
                  onClick={() => setShowUnlinkConfirm(true)}
                  className="shrink-0 py-2.5 px-3 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-95"
                  title={tx("Desvincular alumno", "Unlink athlete")}
                >
                  <UserMinus size={13} className="shrink-0" />
                  <span>{tx("Desvincular", "Unlink")}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Single-row 4-tab navigation */}
        <div className="grid grid-cols-4 gap-1.5 px-4 sm:px-5 py-2.5 shrink-0 border-b border-white/[0.05]">
          {[
            { id: "RESUMEN", label: tx("Resumen", "Summary"), icon: User },
            { id: "SESIONES", label: tx("Sesiones", "Sessions"), icon: History },
            { id: "ANALISIS", label: t("navAnalysis"), icon: Activity },
            { id: "NOTAS", label: tx("Notas", "Notes"), icon: MessageSquare }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            const cleanLabel = isEs
              ? tab.label
              : tab.label.replace(/\s*\([^)]*\)/g, "").trim() || tab.label;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  const nextTab = tab.id as SubTab;
                  setActiveTab(nextTab);
                  if (nextTab === "SESIONES") {
                    const firstScored = scoredSessions.find((s) => s.deletedByArcher !== true);
                    setExpandedSessionId(firstScored ? firstScored.id : null);
                  }
                }}
                className={`min-w-0 flex flex-col items-center justify-center gap-1 px-1.5 py-2 rounded-xl text-[10.8px] sm:text-[11.2px] font-black uppercase tracking-tight transition-all border cursor-pointer ${
                  active
                    ? "bg-cyan-neon/15 border-cyan-neon/35 text-cyan-neon"
                    : "bg-neutral-900/60 border-white/5 text-white hover:text-white"
                }`}
              >
                <Icon size={13} className="shrink-0" />
                <span className="leading-tight break-words max-w-full text-center">
                  {cleanLabel}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tabs Content - scrollable area */}
        <div className="flex-1 overflow-y-auto px-5 py-4 pb-12">
          {/* TAB 1: RESUMEN (Perfil + Estrellas + Récords + Tendencias por formato) */}
          {activeTab === "RESUMEN" && (
            <div className="flex flex-col gap-4">
              {/* World Archery Stars */}
              <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-3">
                <span className="text-[11.6px] text-yellow-gold font-black tracking-wider uppercase flex items-center gap-1">
                  {t("starsShelfTitle")}
                </span>
                {maxStar ? (
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-2.5 bg-neutral-950/40 p-2.5 rounded-xl border border-white/5">
                      <div
                        className="w-10 h-10 rounded-full border flex items-center justify-center text-lg font-black shrink-0"
                        style={{
                          borderColor: maxStar.starColor,
                          color: maxStar.starColor,
                          backgroundColor: `${maxStar.starColor}15`
                        }}
                      >
                        <Star size={18} className="fill-current" />
                      </div>
                      <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
                        <span className="text-white text-xs font-black uppercase tracking-wide break-words leading-tight">
                          {maxStar.starName}
                        </span>
                        <span className="text-[9.3px] text-white mt-0.5 font-bold tabular-nums">
                          {t("recordLabel")} 720: {maxStar.highestScore} pts
                        </span>
                      </div>
                    </div>

                    {/* Progress indicator */}
                    {(() => {
                      const bow = maxStar.bowType;
                      const tiers = bow === "Compound" ? COMPOUND_STARS : RECURVE_STARS;
                      const currentLevel = maxStar.highestStarLevel;

                      if (currentLevel >= 8) {
                        return (
                          <div className="bg-cyan-brand/10 border border-cyan-neon/20 p-2 rounded-xl text-[10.5px] text-center text-cyan-neon font-black uppercase">
                            {t("maxStarAchieved")}
                          </div>
                        );
                      }

                      const nextStar = tiers[Math.max(0, currentLevel)] || tiers[0];
                      const safePrevIdx = Math.max(0, currentLevel - 1);
                      const prevMin = currentLevel <= 0 ? 0 : (tiers[safePrevIdx]?.minScore ?? 0);
                      const highestScore = maxStar.highestScore;
                      const targetMin = nextStar.minScore;
                      const spanDenom = Math.max(1, targetMin - prevMin);
                      const percent = Math.min(
                        100,
                        Math.max(0, ((highestScore - prevMin) / spanDenom) * 100)
                      );

                      return (
                        <div className="flex flex-col gap-1 mt-0.5">
                          <div className="flex justify-between text-[9.3px] text-white font-black uppercase">
                            <span>
                              {t("nextLabel")} {nextStar.name}
                            </span>
                            <span className="text-white tabular-nums">
                              {highestScore} / {targetMin} pts
                            </span>
                          </div>
                          <div className="w-full h-2 bg-neutral-950 rounded-full overflow-hidden border border-white/5">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${percent}%`,
                                backgroundColor: nextStar.color
                              }}
                            />
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="text-center bg-neutral-950/40 p-3.5 rounded-xl border border-dashed border-white/10 text-[10.5px] text-white font-bold uppercase">
                    {tx("Sin estrellas 101010 ganadas", "No 101010 stars unlocked yet")}
                  </div>
                )}
              </div>

              {/* Personal Bests (Records) */}
              <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-3">
                <span className="text-[11.6px] text-yellow-gold font-black tracking-wider uppercase">
                  {tx("Mejores Marcas (Récords)", "Personal Bests (Records)")}
                </span>
                {Object.keys(pbs).length === 0 ? (
                  <p className="text-xs text-white/75 text-center py-3 bg-neutral-950/40 rounded-xl border border-white/5">
                    {tx(
                      "Aún no hay mejores marcas registradas.",
                      "No personal best records logged yet."
                    )}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {Object.entries(pbs).map(([format, record]) => (
                      <div
                        key={format}
                        className="bg-neutral-950/60 p-3 rounded-xl border border-white/5 flex items-center justify-between gap-2"
                      >
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-white text-xs font-extrabold break-words leading-tight">
                            {format}
                          </span>
                          <span className="text-[10px] text-yellow-gold mt-0.5 tabular-nums">
                            {formatRegionalDate(record.date, language, {
                              day: "numeric",
                              month: "short",
                              year: "numeric"
                            })}
                          </span>
                        </div>
                        <div className="flex flex-col items-end shrink-0 tabular-nums">
                          <span className="text-lg font-black text-cyan-neon leading-tight">
                            {record.score}
                          </span>
                          <span className="text-[9.5px] text-white">/ {record.maxScore}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Performance Trends (filtered by format) */}
              <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <span className="text-[11.6px] text-cyan-neon font-black tracking-wider uppercase">
                    {tx("Tendencia de Rendimiento", "Performance Trend")}
                  </span>
                  {availableTrendFormats.length > 1 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setTrendFormatFilter("ALL")}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border transition cursor-pointer ${
                          trendFormatFilter === "ALL"
                            ? "bg-cyan-neon/15 border-cyan-neon/40 text-cyan-neon"
                            : "bg-neutral-950 border-white/10 text-white/80 hover:text-white"
                        }`}
                      >
                        {t("filterAll")}
                      </button>
                      {availableTrendFormats.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setTrendFormatFilter(fmt)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider border transition cursor-pointer ${
                            trendFormatFilter === fmt
                              ? "bg-cyan-neon/15 border-cyan-neon/40 text-cyan-neon"
                              : "bg-neutral-950 border-white/10 text-white/80 hover:text-white"
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {trendFilteredSessions.length < 2 ? (
                  <p className="text-xs text-white/75 text-center py-4 bg-neutral-950/40 rounded-xl border border-white/5">
                    {tx(
                      "Se necesitan al menos 2 sesiones de control en este formato para ver la tendencia.",
                      "At least 2 scored sessions in this format are required to show a trend."
                    )}
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    <div className="w-full h-28 relative">
                      <svg viewBox="0 0 100 40" className="w-full h-full overflow-visible">
                        <path
                          d={trendFilteredSessions
                            .slice(0, 6)
                            .reverse()
                            .map((s, idx, arr) => {
                              const step = arr.length > 1 ? 86 / (arr.length - 1) : 86;
                              const x = 7 + idx * step;
                              const pct =
                                getSessionMaxScore(s) > 0
                                  ? getSessionScore(s) / getSessionMaxScore(s)
                                  : 0;
                              const y = 35 - pct * 27;
                              return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(" ")}
                          fill="none"
                          stroke="#00E5FF"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {trendFilteredSessions
                          .slice(0, 6)
                          .reverse()
                          .map((s, idx, arr) => {
                            const step = arr.length > 1 ? 86 / (arr.length - 1) : 86;
                            const x = 7 + idx * step;
                            const labelX = Math.max(8, Math.min(92, x));
                            const pct =
                              getSessionMaxScore(s) > 0
                                ? getSessionScore(s) / getSessionMaxScore(s)
                                : 0;
                            const y = 35 - pct * 27;
                            return (
                              <g key={s.id || idx}>
                                <circle
                                  cx={x}
                                  cy={y}
                                  r="1.6"
                                  className="fill-cyan-neon stroke-black stroke-[0.4px]"
                                />
                                <text
                                  x={labelX}
                                  y={y - 2.6}
                                  fontSize="3.2"
                                  fontWeight="bold"
                                  fill="white"
                                  textAnchor="middle"
                                  className="tabular-nums"
                                >
                                  {getSessionScore(s)}
                                </text>
                              </g>
                            );
                          })}
                      </svg>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="bg-neutral-950/60 p-2.5 rounded-xl border border-white/5">
                        <span className="text-[9.5px] text-white/80 uppercase font-bold block">
                          {tx("Puntaje Promedio", "Average Score")}
                        </span>
                        <span className="text-base font-black text-white tabular-nums">
                          {Math.round(
                            trendFilteredSessions.reduce((acc, s) => acc + getSessionScore(s), 0) /
                              trendFilteredSessions.length
                          )}
                        </span>
                      </div>
                      <div className="bg-neutral-950/60 p-2.5 rounded-xl border border-white/5">
                        <span className="text-[9.5px] text-white/80 uppercase font-bold block">
                          {tx("Puntaje Máximo", "Highest Score")}
                        </span>
                        <span className="text-base font-black text-yellow-gold tabular-nums">
                          {Math.max(...trendFilteredSessions.map((s) => getSessionScore(s)))}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-3">
                <span className="text-[11.6px] text-cyan-neon font-black tracking-wider uppercase">
                  {t("bowConfig")}
                </span>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[10.5px] text-white block">{t("bowType")}</span>
                    <span className="text-white text-xs font-bold">
                      {formatBowLabel(athlete.bowConfig?.type)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-white block">
                      {tx("Orientación", "Handedness")}
                    </span>
                    <span className="text-cyan-neon text-xs font-bold">
                      {athlete.bowConfig?.hand === "LH" ||
                      athlete.physicalData?.dominantHand === "L"
                        ? tx("Zurdo (LH)", "Left-handed (LH)")
                        : tx("Diestro (RH)", "Right-handed (RH)")}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-white block">{t("poundage")}</span>
                    <span className="text-white text-xs font-bold tabular-nums">
                      {athlete.bowConfig?.poundage ? `${athlete.bowConfig.poundage} lbs` : "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-white block">
                      {tx("Apertura", "Draw Length")}
                    </span>
                    <span className="text-white text-xs font-bold tabular-nums">
                      {athlete.bowConfig?.drawLength ? `${athlete.bowConfig.drawLength}"` : "—"}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10.5px] text-white block">{t("bowBrand")}</span>
                    <span className="text-white text-xs font-bold break-words leading-tight block">
                      {athlete.bowConfig?.brand || "—"}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10.5px] text-white block">{t("bowModel")}</span>
                    <span className="text-white text-xs font-bold break-words leading-tight block">
                      {athlete.bowConfig?.model || "—"}
                    </span>
                  </div>
                </div>
              </div>

              {athlete.physicalData &&
                (athlete.physicalData.height > 0 || athlete.physicalData.weight > 0) && (
                  <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-3">
                    <span className="text-[11.6px] text-yellow-gold font-black tracking-wider uppercase">
                      {t("physicalData")}
                    </span>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <span className="text-[10.5px] text-white block">{t("height")}</span>
                        <span className="text-white text-xs font-bold tabular-nums">
                          {formatHeightRegional(athlete.physicalData?.height, unitSystem)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10.5px] text-white block">{t("weight")}</span>
                        <span className="text-white text-xs font-bold tabular-nums">
                          {formatWeightRegional(athlete.physicalData?.weight, unitSystem)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

              <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/5 flex flex-col gap-2">
                <span className="text-[11.6px] text-white font-black tracking-wider uppercase">
                  {tx("Información de Contacto", "Contact Information")}
                </span>
                <div className="min-w-0">
                  <span className="text-[10.5px] text-white block">{t("emailPlaceholder")}</span>
                  <span className="text-white text-xs font-medium break-all select-text">
                    {athlete.email?.endsWith("@placeholder.local")
                      ? tx("Sin correo registrado", "No email provided")
                      : athlete.email}
                  </span>
                </div>
                {athlete.whatsappNumber && (
                  <div className="mt-1">
                    <span className="text-[10.5px] text-white block">{t("messagingLabel")}</span>
                    <span className="text-white text-xs font-medium tabular-nums select-text">
                      {athlete.whatsappNumber}
                    </span>
                  </div>
                )}
                <div className="mt-1 min-w-0">
                  <span className="text-[10.5px] text-white block">{tx("ID Atleta", "Athlete ID")}</span>
                  <span className="text-white/80 text-[11px] font-medium tabular-nums break-all select-text">
                    {athlete.uid}
                  </span>
                </div>
              </div>

              {onUnlinkAthlete && (
                <div className="bg-neutral-900/40 p-4 rounded-2xl border border-white/10 flex flex-col gap-2.5 mt-1">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[11.6px] text-white font-black tracking-wider uppercase flex items-center gap-1.5">
                      <UserMinus size={13} />
                      <span>{tx("Vinculación con el Coach", "Coach Link")}</span>
                    </span>
                    <p className="text-[10.8px] text-white/75 leading-relaxed">
                      {tx(
                        "Retira a este atleta de tu lista de alumnos activos. Sus puntuaciones personales no se borrarán de su cuenta.",
                        "Remove this athlete from your active roster. Their personal scores will remain intact on their account."
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowUnlinkConfirm(true)}
                    className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer active:scale-98"
                  >
                    <UserMinus size={14} className="shrink-0" />
                    <span>{tx("Desvincular Alumno", "Unlink Athlete")}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SESIONES (Puntajes + Volumen) */}
          {activeTab === "SESIONES" && (() => {
            const activeScoredList = scoredSessions.filter((s) => s.deletedByArcher !== true);
            const volumeList = athleteSessions.filter(
              (s) => s.deletedByArcher !== true && getSessionArrows(s) > 0
            );
            const totalArrowsAll = volumeList.reduce(
              (acc, s) => acc + getSessionArrows(s),
              0
            );

            return (
            <div className="flex flex-col gap-4">
              {/* Sub-switcher: Puntajes | Volumen */}
              <div className="grid grid-cols-2 gap-1.5 bg-neutral-900/70 p-1 rounded-2xl border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setSessionsSubView("SCORES")}
                  className={`h-9 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer transition tabular-nums ${
                    sessionsSubView === "SCORES"
                      ? "bg-cyan-neon text-black"
                      : "text-white hover:bg-white/[0.05]"
                  }`}
                >
                  <span>{tx("Puntajes", "Scores")}</span>
                  <span className={sessionsSubView === "SCORES" ? "text-black/75" : "text-cyan-neon"}>
                    ({activeScoredList.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSessionsSubView("VOLUME")}
                  className={`h-9 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer transition tabular-nums ${
                    sessionsSubView === "VOLUME"
                      ? "bg-cyan-neon text-black"
                      : "text-white hover:bg-white/[0.05]"
                  }`}
                >
                  <span>{t("practiceVolume")}</span>
                  <span className={sessionsSubView === "VOLUME" ? "text-black/75" : "text-cyan-neon"}>
                    ({volumeList.length})
                  </span>
                </button>
              </div>

              {sessionsSubView === "VOLUME" ? (
                <div className="flex flex-col gap-4">
                  <div className="bg-neutral-900/50 p-4 rounded-2xl border border-white/5 flex items-center justify-between gap-2">
                    <div className="flex flex-col min-w-0">
                      <span className="text-[10.5px] text-cyan-neon font-black uppercase tracking-wider">
                        {t("totalVolume")}
                      </span>
                      <span className="text-[11.6px] text-white mt-0.5 break-words leading-tight">
                        {tx(
                          "Incluye sesiones de volumen y de puntajes",
                          "Includes both volume and scored sessions"
                        )}
                      </span>
                    </div>
                    <div className="flex flex-col text-end shrink-0">
                      <span className="text-2xl font-black text-cyan-neon tabular-nums">
                        {totalArrowsAll}
                      </span>
                      <span className="text-[9.3px] text-white font-bold uppercase">
                        {t("arrowsLabel")}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <span className="text-[10.5px] text-white font-black uppercase tracking-wider ps-1 tabular-nums">
                      {tx(
                        `Flechas Tiradas por Sesión (${volumeList.length})`,
                        `Arrows Shot per Session (${volumeList.length})`
                      )}
                    </span>
                    {volumeList.length === 0 ? (
                      <p className="text-[12.8px] text-white text-center py-6 bg-neutral-900/10 border border-white/5 rounded-2xl">
                        {tx(
                          "Este atleta aún no tiene flechas registradas.",
                          "This athlete has not logged any arrows yet."
                        )}
                      </p>
                    ) : (
                      volumeList.map((sess) => {
                        const dateStr = formatRegionalDate(sess.timestamp, language, {
                          weekday: "short",
                          day: "numeric",
                          month: "short"
                        });
                        const arrowsCount = getSessionArrows(sess);

                        return (
                          <div
                            key={sess.id}
                            className="bg-neutral-900/40 rounded-2xl border border-white/5 p-3.5 flex justify-between items-center gap-2"
                          >
                            <div className="flex flex-col min-w-0 flex-1">
                              <span className="text-[12.8px] text-white font-extrabold uppercase break-words leading-tight">
                                {dateStr}
                              </span>
                              <span className="text-[10.5px] text-white mt-0.5 break-words leading-tight tabular-nums">
                                {formatPracticeType(sess.practiceType, t("navSession"))} ·{" "}
                                {formatShootingDistance(
                                  Number(sess.distance) || 18,
                                  unitSystem,
                                  sess.distanceUnit,
                                  sess.distanceValue
                                )} ·{" "}
                                {getSessionActiveKcal(sess, athlete)} kcal ·{" "}
                                {formatWalkedDistanceRegional(
                                  getSessionDistanceWalkedM(sess),
                                  unitSystem
                                )}
                                {(() => {
                                  const hr = getSessionHeartRateStats(sess);
                                  return hr.avgHeartRateBpm ? ` · ${hr.avgHeartRateBpm} BPM` : "";
                                })()}
                              </span>
                            </div>
                            <div className="flex flex-col text-end shrink-0">
                              <span className="text-base font-black text-cyan-neon tabular-nums">
                                {arrowsCount}
                              </span>
                              <span className="text-[9.3px] text-white font-bold">
                                {t("arrowsLabel")}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
              <>
              <div className="flex flex-col gap-3">
                <span className="text-[10.5px] text-white font-black uppercase tracking-wider ps-1">
                  {tx("Puntajes Reportados", "Reported Scores")}
                </span>
                {activeScoredList.length === 0 ? (
                  <p className="text-[12.8px] text-white text-center py-6 bg-neutral-900/10 border border-white/5 rounded-2xl">
                    {tx(
                      "Este atleta no tiene puntuaciones reportadas aún.",
                      "This athlete has no reported scores yet."
                    )}
                  </p>
                ) : (
                  activeScoredList.map((sess) => {
                      const isExpanded = expandedSessionId === sess.id;
                      const dateStr = formatRegionalDate(sess.timestamp, language, {
                        weekday: "short",
                        day: "numeric",
                        month: "short"
                      });

                      return (
                        <div
                          key={sess.id}
                          className="bg-neutral-900/40 rounded-2xl border border-white/5 overflow-hidden transition-all duration-300"
                        >
                          <div
                            onClick={() => setExpandedSessionId(isExpanded ? null : sess.id)}
                            className="p-3.5 flex justify-between items-center gap-2 cursor-pointer hover:bg-neutral-900/60 transition"
                          >
                            <div className="flex flex-col min-w-0 flex-1">
                              <span className="text-[12.8px] text-white font-extrabold uppercase break-words leading-tight">
                                {formatPracticeType(sess.practiceType)} · {formatSessionFormat(sess.format)}
                              </span>
                              <span className="text-[10.5px] text-white mt-0.5 break-words leading-tight tabular-nums">
                                {dateStr} ·{" "}
                                {formatShootingDistance(
                                  Number(sess.distance) || 18,
                                  unitSystem,
                                  sess.distanceUnit,
                                  sess.distanceValue
                                )} ·{" "}
                                {getSessionActiveKcal(sess, athlete)} kcal ·{" "}
                                {formatWalkedDistanceRegional(
                                  getSessionDistanceWalkedM(sess),
                                  unitSystem
                                )}
                                {(() => {
                                  const hr = getSessionHeartRateStats(sess);
                                  return hr.avgHeartRateBpm ? ` · ${hr.avgHeartRateBpm} BPM` : "";
                                })()}
                              </span>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <div className="flex flex-col text-end tabular-nums">
                                <span className="text-sm font-black text-cyan-neon">
                                  {getSessionScore(sess)}
                                </span>
                                <span className="text-[9.3px] text-white">
                                  / {getSessionMaxScore(sess)} pts
                                </span>
                              </div>
                              {isExpanded ? (
                                <ChevronUp size={14} className="text-white shrink-0" />
                              ) : (
                                <ChevronDown size={14} className="text-white shrink-0" />
                              )}
                            </div>
                          </div>

                          <AnimatePresence>
                            {isExpanded && (
                              <motion.div
                                initial={{ height: 0 }}
                                animate={{ height: "auto" }}
                                exit={{ height: 0 }}
                                className="overflow-hidden border-t border-white/[0.03] bg-neutral-950/40"
                              >
                                <div className="p-4 flex flex-col gap-4">
                                  <div className="flex flex-col items-center gap-2">
                                    <span className="text-[10.5px] text-white font-black uppercase tracking-wider">
                                      {t("impactsMap")}
                                    </span>
                                    <div className="w-[212px] h-[212px] rounded-full border border-white/5 bg-black flex items-center justify-center shadow-lg relative p-2">
                                      {(() => {
                                        const presetType = getDianaPresetKey(
                                          sess.bowType || athlete.bowConfig?.type,
                                          sess.distance,
                                          sess.format,
                                          sess.targetType
                                        );
                                        const presetRings =
                                          DIANA_PRESETS[presetType] || DIANA_PRESETS.WA_10_122;
                                        const disp =
                                          sess.impacts && sess.impacts.length > 0
                                            ? calculateDispersionStats(
                                                sess.impacts,
                                                Number(sess.distance) || 18,
                                                sess.bowType || athlete.bowConfig?.type,
                                                sess.format,
                                                sess.targetType,
                                                language
                                              )
                                            : null;

                                        return (
                                          <svg viewBox="0 0 100 100" className="w-full h-full">
                                            {presetRings.map((ring, index) => (
                                              <circle
                                                key={index}
                                                cx="50"
                                                cy="50"
                                                r={ring.r}
                                                fill={ring.fill}
                                                stroke={ring.stroke}
                                                strokeWidth={0.1}
                                              />
                                            ))}
                                            {disp && (
                                              <g className="pointer-events-none">
                                                {disp.hullPolygon.length >= 3 && (
                                                  <polygon
                                                    points={disp.hullPolygon
                                                      .map((p) => `${p.x},${p.y}`)
                                                      .join(" ")}
                                                    fill="rgba(0, 229, 255, 0.15)"
                                                    stroke="#00E5FF"
                                                    strokeWidth="0.45"
                                                    strokeDasharray="1.2,0.8"
                                                  />
                                                )}
                                                {disp.hullPolygon.length === 2 && (
                                                  <line
                                                    x1={disp.hullPolygon[0].x}
                                                    y1={disp.hullPolygon[0].y}
                                                    x2={disp.hullPolygon[1].x}
                                                    y2={disp.hullPolygon[1].y}
                                                    stroke="#00E5FF"
                                                    strokeWidth="0.45"
                                                    strokeDasharray="1.2,0.8"
                                                  />
                                                )}
                                                <line
                                                  x1={disp.centroidX - 2.2}
                                                  y1={disp.centroidY}
                                                  x2={disp.centroidX + 2.2}
                                                  y2={disp.centroidY}
                                                  stroke="#000000"
                                                  strokeWidth="0.9"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX}
                                                  y1={disp.centroidY - 2.2}
                                                  x2={disp.centroidX}
                                                  y2={disp.centroidY + 2.2}
                                                  stroke="#000000"
                                                  strokeWidth="0.9"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX - 2.0}
                                                  y1={disp.centroidY}
                                                  x2={disp.centroidX + 2.0}
                                                  y2={disp.centroidY}
                                                  stroke="#00E5FF"
                                                  strokeWidth="0.55"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX}
                                                  y1={disp.centroidY - 2.0}
                                                  x2={disp.centroidX}
                                                  y2={disp.centroidY + 2.0}
                                                  stroke="#00E5FF"
                                                  strokeWidth="0.55"
                                                  strokeLinecap="round"
                                                />
                                              </g>
                                            )}
                                            {sess.impacts &&
                                              sess.impacts.map((imp: any, iIdx: number) => (
                                                <g key={iIdx}>
                                                  <circle
                                                    cx={imp.x}
                                                    cy={imp.y}
                                                    r="2"
                                                    fill="rgba(0,0,0,0.5)"
                                                  />
                                                  <circle
                                                    cx={imp.x}
                                                    cy={imp.y}
                                                    r="1.3"
                                                    fill="#FFF200"
                                                    stroke="black"
                                                    strokeWidth="0.3px"
                                                  />
                                                </g>
                                              ))}
                                          </svg>
                                        );
                                      })()}
                                    </div>
                                    {sess.impacts &&
                                      sess.impacts.length > 0 &&
                                      (() => {
                                        const presetType = getDianaPresetKey(
                                          sess.bowType || athlete.bowConfig?.type,
                                          sess.distance,
                                          sess.format,
                                          sess.targetType
                                        );
                                        const analysis = calculateDispersionAnalysis(
                                          sess.impacts,
                                          Number(sess.distance) || 18,
                                          sess.bowType || athlete.bowConfig?.type || "Recurve",
                                          presetType,
                                          sess.format,
                                          sess.targetType,
                                          language
                                        );
                                        if (!analysis) return null;
                                        return (
                                          <div className="w-full mt-2 bg-neutral-900/60 border border-white/5 rounded-2xl p-3 flex flex-col gap-1.5 text-start">
                                            <div className="flex items-center justify-between">
                                              <span className="text-[10.5px] font-black uppercase text-cyan-neon tracking-wider">
                                                {tx(
                                                  "Análisis de Grupo y Mira",
                                                  "Grouping & Sight Analysis"
                                                )}
                                              </span>
                                              <span className="text-[11.6px] tabular-nums font-black text-white">
                                                Ø {formatSpreadMetric(analysis.spreadCm)}
                                              </span>
                                            </div>
                                            <div className="flex items-center justify-between text-[11.6px]">
                                              <span className="text-white">
                                                {tx("Centro del grupo (+):", "Group center (+):")}
                                              </span>
                                              <span className="font-bold text-yellow-gold tabular-nums">
                                                {analysis.clockDirection} (
                                                {formatSpreadMetric(analysis.distanceFromCenterCm)})
                                              </span>
                                            </div>
                                            <div className="text-[11.6px] text-white leading-snug bg-neutral-950/70 border border-white/5 rounded-xl p-2 mt-0.5">
                                              <span>{analysis.adviceText}</span>
                                            </div>
                                          </div>
                                        );
                                      })()}
                                    {/* KCAL, DISTANCIA RECORRIDA y PULSACIONES */}
                                    {(() => {
                                      const hr = getSessionHeartRateStats(sess);
                                      return (
                                        <div className={`w-full grid ${hr.avgHeartRateBpm ? "grid-cols-3" : "grid-cols-2"} gap-2 mt-1`}>
                                          <div className="bg-neutral-900/70 border border-white/10 rounded-xl p-2.5 flex flex-col min-w-0">
                                            <span className="text-[9.5px] font-black uppercase text-white tracking-wider break-words leading-tight">
                                              {t("cardCalories")}
                                            </span>
                                            <span className="text-sm font-black text-white tabular-nums mt-0.5 break-words leading-tight">
                                              {getSessionActiveKcal(sess, athlete)} kcal
                                            </span>
                                          </div>
                                          <div className="bg-neutral-900/70 border border-white/10 rounded-xl p-2.5 flex flex-col min-w-0">
                                            <span className="text-[9.5px] font-black uppercase text-white tracking-wider break-words leading-tight">
                                              {t("cardWalked")}
                                            </span>
                                            <span className="text-sm font-black text-white tabular-nums mt-0.5 break-words leading-tight">
                                              {formatWalkedDistanceRegional(
                                                getSessionDistanceWalkedM(sess),
                                                unitSystem
                                              )}
                                            </span>
                                          </div>
                                          {hr.avgHeartRateBpm && (
                                            <div className="bg-neutral-900/70 border border-white/10 rounded-xl p-2.5 flex flex-col min-w-0">
                                              <span className="text-[9.5px] font-black uppercase text-white tracking-wider break-words leading-tight">
                                                {t("cardHeartRate")}
                                              </span>
                                              <span className="text-sm font-black text-white tabular-nums mt-0.5 break-words leading-tight">
                                                {hr.avgHeartRateBpm} BPM
                                              </span>
                                              {hr.maxHeartRateBpm && (
                                                <span className="text-[9px] font-bold text-yellow-gold tabular-nums break-words leading-tight">
                                                  {tx("Máx", "Max")} {hr.maxHeartRateBpm}
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </div>

                                  {sess.ends && (
                                    <div className="flex flex-col gap-1.5">
                                      <span className="text-[10.5px] text-white font-black uppercase tracking-wider">
                                        {tx("Puntajes por Tanda", "End Scores")}
                                      </span>
                                      <div className="flex flex-col gap-1">
                                        {sess.ends.map((end: any, idx: number) => {
                                          const endArrows: string[] = Array.isArray(end.arrows)
                                            ? end.arrows
                                            : [];
                                          const endTotal = getEndScore(endArrows);
                                          return (
                                            <div
                                              key={idx}
                                              className="flex justify-between items-center gap-2 text-[11.6px] bg-neutral-900/50 px-3 py-1.5 rounded-lg border border-white/[0.04]"
                                            >
                                              <span className="text-white font-black tabular-nums shrink-0">
                                                {String(idx + 1).padStart(2, "0")}
                                              </span>
                                              <div className="flex gap-1 flex-wrap justify-center flex-1 min-w-0">
                                                {endArrows.map((arr: string, aIdx: number) => (
                                                  <span
                                                    key={aIdx}
                                                    className={`w-5 h-5 rounded border flex items-center justify-center font-black text-[10.5px] tabular-nums shrink-0 ${getArrowColorClass(
                                                      arr
                                                    )}`}
                                                  >
                                                    {arr || "—"}
                                                  </span>
                                                ))}
                                              </div>
                                              <span className="text-white font-extrabold text-[11.2px] tabular-nums shrink-0 whitespace-nowrap min-w-[38px] text-end">
                                                {endTotal} pts
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  {sess.sessionNote && (
                                    <div className="flex flex-col gap-1">
                                      <span className="text-[10.5px] text-white font-black uppercase tracking-wider">
                                        {tx("Comentarios del Arquero", "Archer Comments")}
                                      </span>
                                      <div className="p-3 bg-neutral-900/50 rounded-xl border border-white/5 text-[12.8px] text-white italic select-text">
                                        &ldquo;{sess.sessionNote}&rdquo;
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })
                )}
              </div>

              {/* Puntuaciones Eliminadas por el Arquero */}
              {scoredSessions.filter((s) => s.deletedByArcher === true).length > 0 && (
                <div className="flex flex-col gap-3 mt-2 border-t border-white/[0.05] pt-4">
                  <span className="text-[10.5px] text-white font-black uppercase tracking-wider ps-1">
                    {tx("Puntuaciones Eliminadas por el Arquero", "Scores Deleted by Archer")}
                  </span>
                  {scoredSessions
                    .filter((s) => s.deletedByArcher === true)
                    .map((sess) => {
                      const isExpanded = expandedSessionId === sess.id;
                      const dateStr = formatRegionalDate(sess.timestamp, language, {
                        weekday: "short",
                        day: "numeric",
                        month: "short"
                      });

                      return (
                        <div
                          key={sess.id}
                          className="bg-neutral-950/40 rounded-2xl border border-white/15 overflow-hidden transition-all duration-305"
                        >
                          <div
                            onClick={() => setExpandedSessionId(isExpanded ? null : sess.id)}
                            className="p-3.5 flex justify-between items-center gap-2 cursor-pointer hover:bg-neutral-900/30 transition"
                          >
                            <div className="flex flex-col min-w-0 flex-1">
                              <span className="text-[12.8px] text-white font-extrabold uppercase flex items-center gap-1.5 flex-wrap">
                                <span className="break-words leading-tight">
                                  {formatPracticeType(sess.practiceType)} · {formatSessionFormat(sess.format)}
                                </span>
                                <span className="text-[8.7px] bg-white border border-white text-black px-1.5 rounded-full font-black uppercase leading-none py-0.5 shrink-0">
                                  {tx("ELIMINADA", "DELETED")}
                                </span>
                              </span>
                              <span className="text-[10.5px] text-white mt-0.5 tabular-nums">
                                {dateStr} ·{" "}
                                {formatShootingDistance(
                                  Number(sess.distance) || 18,
                                  unitSystem,
                                  sess.distanceUnit,
                                  sess.distanceValue
                                )}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                              <div className="flex flex-col text-end tabular-nums">
                                <span className="text-sm font-black text-white">
                                  {getSessionScore(sess)}
                                </span>
                                <span className="text-[9.3px] text-white">
                                  / {getSessionMaxScore(sess)} pts
                                </span>
                              </div>
                              {onRestoreSession && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onRestoreSession(sess.id);
                                  }}
                                  className="px-2 py-1 bg-cyan-neon/10 border border-cyan-neon/20 hover:border-cyan-neon text-cyan-neon rounded-lg text-[10.5px] font-black uppercase tracking-wider cursor-pointer active:scale-95 transition shrink-0"
                                >
                                  {tx("Restituir", "Restore")}
                                </button>
                              )}
                              {isExpanded ? (
                                <ChevronUp size={14} className="text-white shrink-0" />
                              ) : (
                                <ChevronDown size={14} className="text-white shrink-0" />
                              )}
                            </div>
                          </div>

                          <AnimatePresence>
                            {isExpanded && (
                              <motion.div
                                initial={{ height: 0 }}
                                animate={{ height: "auto" }}
                                exit={{ height: 0 }}
                                className="overflow-hidden border-t border-white/[0.03] bg-neutral-950/40"
                              >
                                <div className="p-4 flex flex-col gap-4">
                                  <div className="flex flex-col items-center gap-2">
                                    <span className="text-[10.5px] text-white font-black uppercase tracking-wider">
                                      {t("impactsMap")}
                                    </span>
                                    <div className="w-[212px] h-[212px] rounded-full border border-white/5 bg-black flex items-center justify-center shadow-lg relative p-2">
                                      {(() => {
                                        const presetType = getDianaPresetKey(
                                          sess.bowType || athlete.bowConfig?.type,
                                          sess.distance,
                                          sess.format,
                                          sess.targetType
                                        );
                                        const presetRings =
                                          DIANA_PRESETS[presetType] || DIANA_PRESETS.WA_10_122;
                                        const disp =
                                          sess.impacts && sess.impacts.length > 0
                                            ? calculateDispersionStats(
                                                sess.impacts,
                                                Number(sess.distance) || 18,
                                                sess.bowType || athlete.bowConfig?.type,
                                                sess.format,
                                                sess.targetType,
                                                language
                                              )
                                            : null;

                                        return (
                                          <svg viewBox="0 0 100 100" className="w-full h-full">
                                            {presetRings.map((ring, index) => (
                                              <circle
                                                key={index}
                                                cx="50"
                                                cy="50"
                                                r={ring.r}
                                                fill={ring.fill}
                                                stroke={ring.stroke}
                                                strokeWidth={0.1}
                                              />
                                            ))}
                                            {disp && (
                                              <g className="pointer-events-none">
                                                {disp.hullPolygon.length >= 3 && (
                                                  <polygon
                                                    points={disp.hullPolygon
                                                      .map((p) => `${p.x},${p.y}`)
                                                      .join(" ")}
                                                    fill="rgba(0, 229, 255, 0.15)"
                                                    stroke="#00E5FF"
                                                    strokeWidth="0.45"
                                                    strokeDasharray="1.2,0.8"
                                                  />
                                                )}
                                                {disp.hullPolygon.length === 2 && (
                                                  <line
                                                    x1={disp.hullPolygon[0].x}
                                                    y1={disp.hullPolygon[0].y}
                                                    x2={disp.hullPolygon[1].x}
                                                    y2={disp.hullPolygon[1].y}
                                                    stroke="#00E5FF"
                                                    strokeWidth="0.45"
                                                    strokeDasharray="1.2,0.8"
                                                  />
                                                )}
                                                <line
                                                  x1={disp.centroidX - 2.2}
                                                  y1={disp.centroidY}
                                                  x2={disp.centroidX + 2.2}
                                                  y2={disp.centroidY}
                                                  stroke="#000000"
                                                  strokeWidth="0.9"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX}
                                                  y1={disp.centroidY - 2.2}
                                                  x2={disp.centroidX}
                                                  y2={disp.centroidY + 2.2}
                                                  stroke="#000000"
                                                  strokeWidth="0.9"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX - 2.0}
                                                  y1={disp.centroidY}
                                                  x2={disp.centroidX + 2.0}
                                                  y2={disp.centroidY}
                                                  stroke="#00E5FF"
                                                  strokeWidth="0.55"
                                                  strokeLinecap="round"
                                                />
                                                <line
                                                  x1={disp.centroidX}
                                                  y1={disp.centroidY - 2.0}
                                                  x2={disp.centroidX}
                                                  y2={disp.centroidY + 2.0}
                                                  stroke="#00E5FF"
                                                  strokeWidth="0.55"
                                                  strokeLinecap="round"
                                                />
                                              </g>
                                            )}
                                            {sess.impacts &&
                                              sess.impacts.map((imp: any, iIdx: number) => (
                                                <g key={iIdx}>
                                                  <circle
                                                    cx={imp.x}
                                                    cy={imp.y}
                                                    r="2"
                                                    fill="rgba(0,0,0,0.5)"
                                                  />
                                                  <circle
                                                    cx={imp.x}
                                                    cy={imp.y}
                                                    r="1.3"
                                                    fill="#FFF200"
                                                    stroke="black"
                                                    strokeWidth="0.3px"
                                                  />
                                                </g>
                                              ))}
                                          </svg>
                                        );
                                      })()}
                                    </div>
                                  </div>

                                  {sess.ends && (
                                    <div className="flex flex-col gap-1.5">
                                      <span className="text-[10.5px] text-white font-black uppercase tracking-wider">
                                        {tx("Puntajes por Tanda", "End Scores")}
                                      </span>
                                      <div className="flex flex-col gap-1">
                                        {sess.ends.map((end: any, idx: number) => {
                                          const endArrows: string[] = Array.isArray(end.arrows)
                                            ? end.arrows
                                            : [];
                                          const endTotal = getEndScore(endArrows);
                                          return (
                                            <div
                                              key={idx}
                                              className="flex justify-between items-center gap-2 text-[11.6px] bg-neutral-900/50 px-3 py-1.5 rounded-lg border border-white/[0.04]"
                                            >
                                              <span className="text-white font-black tabular-nums shrink-0">
                                                {String(idx + 1).padStart(2, "0")}
                                              </span>
                                              <div className="flex gap-1 flex-wrap justify-center flex-1 min-w-0">
                                                {endArrows.map((arr: string, aIdx: number) => (
                                                  <span
                                                    key={aIdx}
                                                    className={`w-5 h-5 rounded border flex items-center justify-center font-black text-[10.5px] tabular-nums shrink-0 ${getArrowColorClass(
                                                      arr
                                                    )}`}
                                                  >
                                                    {arr || "—"}
                                                  </span>
                                                ))}
                                              </div>
                                              <span className="text-white font-extrabold text-[11.2px] tabular-nums shrink-0 whitespace-nowrap min-w-[38px] text-end">
                                                {endTotal} pts
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                </div>
              )}
              </>
              )}
            </div>
            );
          })()}

          {/* TAB 3: ANÁLISIS BIOMECÁNICO */}
          {activeTab === "ANALISIS" && (
            <CoachAthleteAnalysisInspector
              athleteFirstName={athlete.fullName?.trim().split(/\s+/)[0] || athlete.fullName}
              sessions={sessions.filter(
                (s) => (s.userId === athlete.uid || s.userUid === athlete.uid) && !s.isDuel
              )}
              savedNotes={notes}
              noteSentAck={noteSentAck}
              noteText={newNoteText}
              onNoteTextChange={setNewNoteText}
              onSendNote={handleAddNote}
            />
          )}

          {/* TAB 4: NOTAS COACH */}
          {activeTab === "NOTAS" && (
            <div className="flex flex-col gap-4">
              {/* Form to add note */}
              <form onSubmit={handleAddNote} className="flex gap-2 shrink-0">
                <input
                  type="text"
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  placeholder={tx(
                    "Añadir una observación de técnica...",
                    "Add a technical coaching note..."
                  )}
                  className="flex-1 min-w-0 bg-neutral-950 border border-white/10 focus:border-cyan-neon text-white text-xs px-3.5 py-2.5 rounded-xl outline-none placeholder:text-white/65 focus:ring-1 focus:ring-cyan-neon/30"
                />
                <button
                  type="submit"
                  aria-label={tx("Guardar nota", "Save note")}
                  className="w-10 h-10 rounded-xl bg-cyan-neon hover:bg-cyan-brand text-black flex items-center justify-center transition cursor-pointer shrink-0"
                >
                  <Send size={15} aria-hidden="true" />
                </button>
              </form>

              {/* Notes Timeline List */}
              <div className="flex flex-col gap-2.5 mt-1">
                {notes.length === 0 ? (
                  <p className="text-[12.8px] text-white text-center py-6">
                    {tx(
                      "No has añadido notas a este atleta. Tus anotaciones son privadas y te ayudan a estructurar su ciclo.",
                      "No coaching notes added for this athlete yet. Your notes are private and help structure their training cycle."
                    )}
                  </p>
                ) : (
                  notes.map((note) => {
                    const noteDate = formatRegionalDate(note.date, language, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit"
                    });

                    return (
                      <div
                        key={note.id}
                        className="bg-neutral-900/50 p-3 rounded-xl border border-white/5 flex flex-col gap-1.5"
                      >
                        <p className="text-white text-xs font-medium leading-relaxed break-words select-text">
                          {note.content}
                        </p>
                        <span className="text-[9.3px] text-white self-end font-bold uppercase tabular-nums">
                          {noteDate}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Confirmation Modal for Unlinking Athlete */}
        <AnimatePresence>
          {showUnlinkConfirm && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-30 bg-black/85 backdrop-blur-sm flex items-center justify-center p-5"
            >
              <motion.div
                initial={{ scale: 0.94, opacity: 0, y: 10 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.94, opacity: 0, y: 10 }}
                className="w-full max-w-sm bg-[#0D1017] border border-white/15 rounded-3xl p-5 flex flex-col gap-4 shadow-[0_20px_50px_rgba(0,0,0,0.9)]"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-white border border-white flex items-center justify-center text-black shrink-0">
                    <AlertTriangle size={20} />
                  </div>
                  <div className="flex flex-col min-w-0">
                    <h4 className="text-white text-sm font-black uppercase tracking-wider">
                      {tx("¿Desvincular Alumno?", "Unlink Athlete?")}
                    </h4>
                    <span className="text-xs text-cyan-neon font-bold break-words leading-tight">
                      {athlete.fullName}
                    </span>
                  </div>
                </div>

                <p className="text-xs text-white/85 leading-relaxed">
                  {tx(
                    "El alumno saldrá de tu lista de atletas del club y dejará de recibir planes de entrenamiento asignados. Si lo deseas, podrá volver a vincularse usando tu código de 6 dígitos.",
                    "The athlete will be removed from your club roster and will stop receiving assigned training plans. They can re-link anytime using your 6-digit invite code."
                  )}
                </p>

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowUnlinkConfirm(false)}
                    className="flex-1 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-white/10 text-white font-extrabold text-xs uppercase tracking-wider transition cursor-pointer"
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowUnlinkConfirm(false);
                      if (onUnlinkAthlete) {
                        onUnlinkAthlete(athlete);
                      }
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-95 shadow-lg"
                  >
                    <UserMinus size={14} />
                    <span>{tx("Sí, Desvincular", "Yes, Unlink")}</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
