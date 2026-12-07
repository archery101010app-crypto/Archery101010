"use client";

import React, { useState, useEffect } from "react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  formatRegionalDate,
  formatShootingDistance,
  formatWalkedDistanceRegional,
  getLocalISODate
} from "@/lib/i18n/regionalUtils";
import { UserProfile } from "@/lib/authService";
import { getLocalSessions, deleteLocalSession, addToSyncQueue, generateResilientId, getLocalSession, saveLocalSession, getLocalSetting, isFictitiousSession, sanitizeForFirestore } from "@/lib/db/indexedDB";
import { runSync } from "@/lib/db/syncManager";
import { motion, AnimatePresence } from "framer-motion";
import { Filter, Target, Trash2, ArrowLeft, Share2, FileText, ChevronRight, Download, Edit3, Check, X, TrendingUp, Crosshair } from "lucide-react";
import { DIANA_PRESETS, getDianaPresetKey } from "../scoring/ScoringView";
import { calculateDispersionStats, calculateDispersionAnalysis } from "@/lib/scoring/dispersionAnalytics";
import { shareTargetShotChart, ShareTargetResult } from "@/lib/scoring/targetImageGenerator";
import {
  getSessionDistanceWalkedM,
  getSessionActiveKcal,
  getSessionHeartRateStats,
  parseBowPoundageLbs
} from "@/lib/scoring/biometricsEngine";
import StravaShareModal from "../scoring/StravaShareModal";
import { isVolumeSession, isAnalysisOnlySession, getSessionArrows, getSessionScore, getSessionMaxScore, hasRealScore } from "@/lib/scoring/sessionMetrics";
import { AnalysisHistoryListSection } from "../analysis/AnalysisInspectorShared";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";
import { downloadOrShareFile } from "@/lib/fileDownload";

interface HistoryViewProps {
  user: UserProfile;
  initialTab?: "SESSIONS" | "VOLUME" | "ANALYSIS";
  initialSessionId?: string | null;
  onConsumeInitialSessionId?: () => void;
  coachViewMode?: boolean;
  onBack: () => void;
}

export default function HistoryView({
  user,
  initialTab,
  initialSessionId,
  onConsumeInitialSessionId,
  coachViewMode = false,
  onBack
}: HistoryViewProps) {
  const { language, unitSystem, t, tx } = useLanguage();
  const isEs = language === "es";
  const isCoachResultsView = Boolean(
    coachViewMode &&
      (user?.clubId ||
        user?.role === "coach" ||
        user?.role === "team_admin" ||
        user?.role === "team_admin_coach")
  );
  const effectiveClubId = user?.clubId || (user?.uid ? `CLB-${user.uid}` : "");
  const canonicalClubId = user?.uid ? `CLB-${user.uid.replace("USR-", "")}` : "";
  const [athleteNamesByUid, setAthleteNamesByUid] = useState<Record<string, string>>({});

  const defaultArcherLabel = t("roleAthlete");

  const getSessionAthleteName = (session: any): string => {
    if (!session) return defaultArcherLabel;
    if (session.userName && String(session.userName).trim()) return String(session.userName).trim();
    const uidKey = session.userId || session.userUid || "";
    if (uidKey && athleteNamesByUid[uidKey]) return athleteNamesByUid[uidKey];
    if (uidKey && uidKey === user?.uid) return user.fullName || user.nickname || defaultArcherLabel;
    return defaultArcherLabel;
  };

  const getLocalizedBowName = (bowType?: string): string => {
    const raw =
      bowType === "Recurve"
        ? t("bowRecurve")
        : bowType === "Compound"
        ? t("bowCompound")
        : bowType === "Barebow"
        ? t("bowBarebow")
        : bowType || t("bowRecurve");
    return isEs ? raw : raw.replace(/\s*\([^)]*\)/g, "").trim() || raw;
  };

  const getLocalizedPracticeName = (practiceType?: string): string => {
    const raw =
      practiceType === "Control"
        ? t("practiceControl")
        : practiceType === "Práctica"
        ? t("practicePractice")
        : practiceType === "Volumen"
        ? t("practiceVolume")
        : practiceType === "Análisis"
        ? t("navAnalysis")
        : practiceType || "";
    return isEs ? raw : raw.replace(/\s*\([^)]*\)/g, "").trim() || raw;
  };

  const getSessionShootingDistLabel = (session: any): string => {
    if (session?.distanceUnit === "yd" && session?.distanceValue) {
      return `${session.distanceValue} yd`;
    }
    return formatShootingDistance(
      Number(session?.distance) || 18,
      unitSystem,
      session?.distanceUnit,
      session?.distanceValue
    );
  };
  
  // Data State
  const [sessions, setSessions] = useState<any[]>([]);
  const [filteredSessions, setFilteredSessions] = useState<any[]>([]);
  const [selectedSession, setSelectedSession] = useState<any | null>(null);
  
  // Navigation State
  const [activeTab, setActiveTab] = useState<"SESSIONS" | "VOLUME" | "ANALYSIS">(initialTab || "SESSIONS");

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);
  
  // Filter States
  const [dateFilter, setDateFilter] = useState<"7DAYS" | "MONTH" | "ALL">("ALL");
  const [practiceFilter, setPracticeFilter] = useState<string>("ALL");
  const [bowFilter, setBowFilter] = useState<string>("ALL");
  const [showFilters, setShowFilters] = useState<boolean>(false);
  
  // Delete confirm state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [stravaSharePreview, setStravaSharePreview] = useState<ShareTargetResult | null>(null);

  // Inline note editor state
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [isSavingNote, setIsSavingNote] = useState(false);

  // Auto-open a specific session when initialSessionId is passed from parent
  useEffect(() => {
    if (!initialSessionId || sessions.length === 0) return;
    const found = sessions.find((s) => s.id === initialSessionId || s.uid === initialSessionId);
    if (found) {
      if (isAnalysisOnlySession(found)) {
        setActiveTab("ANALYSIS");
      } else if (isVolumeSession(found)) {
        setActiveTab("VOLUME");
      } else {
        setActiveTab("SESSIONS");
      }
      setSelectedSession(found);
      onConsumeInitialSessionId?.();
    }
  }, [initialSessionId, sessions, onConsumeInitialSessionId]);

  // Reset inline note editor whenever selected session changes
  useEffect(() => {
    setIsEditingNote(false);
    setNoteDraft(selectedSession?.sessionNote || "");
  }, [selectedSession?.id]);

  // Intercept Android hardware back button when viewing session detail, delete confirmation, or share modal
  useEffect(() => {
    if (selectedSession) {
      return registerModalDismiss(() => setSelectedSession(null));
    }
  }, [selectedSession]);

  useEffect(() => {
    if (confirmDeleteId) {
      return registerModalDismiss(() => setConfirmDeleteId(null));
    }
  }, [confirmDeleteId]);

  useEffect(() => {
    if (stravaSharePreview) {
      return registerModalDismiss(() => setStravaSharePreview(null));
    }
  }, [stravaSharePreview]);

  const handleShareSessionShotChart = async (session: any) => {
    if (!session) return;
    setIsGeneratingImage(true);
    try {
      const isVol = isVolumeSession(session);
      const sessionArrows = getSessionArrows(session);
      const archerName = isCoachResultsView
        ? getSessionAthleteName(session)
        : user.nickname || user.fullName || defaultArcherLabel;
      const presetType = getDianaPresetKey(session.bowType, session.distance, session.format, session.targetType);
      const tens = isVol
        ? 0
        : (session.ends || []).reduce((acc: number, e: any) => acc + (e.arrows || []).filter((a: string) => a === "10" || a === "X").length, 0);
      const xs = isVol
        ? 0
        : (session.ends || []).reduce((acc: number, e: any) => acc + (e.arrows || []).filter((a: string) => a === "X").length, 0);
      const dispersion = !isVol && session.impacts && session.impacts.length > 0
        ? calculateDispersionAnalysis(
            session.impacts,
            Number(session.distance) || 18,
            session.bowType || "Recurve",
            presetType,
            session.format,
            session.targetType,
            language
          )
        : null;
      const dateStr = formatRegionalDate(session.timestamp, language);
      const distanceLabel = getSessionShootingDistLabel(session);

      const result = await shareTargetShotChart({
        impacts: isVol ? [] : session.impacts || [],
        ends: session.ends || [],
        presetType,
        score: getSessionScore(session),
        maxScore: getSessionMaxScore(session),
        tensCount: tens,
        xsCount: xs,
        isVolumeOnly: isVol,
        practiceType: session.practiceType,
        arrowsCount: sessionArrows,
        arrowsPerEnd: Number(session.arrowsPerEnd) || 6,
        distanceM: Number(session.distance) || 18,
        distanceLabel,
        bowType: session.bowType || "Recurve",
        format: session.format || "World Archery",
        archerName,
        dateStr,
        sessionNote: session.sessionNote,
        dispersion,
        activeKcal: getSessionActiveKcal(session, user),
        distanceWalkedM: getSessionDistanceWalkedM(session),
        bowPoundageLbs: parseBowPoundageLbs(user, session.bowPoundageLbs),
        ...getSessionHeartRateStats(session),
        lang: language,
        unitSystem
      });
      setStravaSharePreview(result);
    } catch (err) {
      console.error("Error sharing target shot chart from History:", err);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleSaveSessionNote = async () => {
    if (!selectedSession) return;
    setIsSavingNote(true);
    try {
      const existing = (await getLocalSession(selectedSession.id)) || selectedSession;
      const updatedAt = Date.now();
      const updatedSession = sanitizeForFirestore({
        ...existing,
        sessionNote: noteDraft.trim(),
        updatedAt
      });
      await saveLocalSession(selectedSession.id, updatedSession);
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "sessions",
        operation: "UPDATE",
        payloadId: selectedSession.id,
        payload: updatedSession,
        timestamp: updatedAt
      });
      runSync();
      setSelectedSession(updatedSession);
      setSessions((prev) =>
        prev.map((s) => (s.id === selectedSession.id ? updatedSession : s))
      );
      setIsEditingNote(false);
    } catch (err) {
      console.error("Could not save session note:", err);
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleExportCsv = async (customSessions?: any[]) => {
    const sourceList =
      customSessions ||
      (activeTab === "VOLUME"
        ? dateFilteredSessions.filter((s) => getSessionArrows(s) > 0)
        : filteredSessions);
    if (!sourceList || sourceList.length === 0) return;

    const isEs = language === "es";
    const headers = isEs
      ? [
          "Fecha",
          "Atleta",
          "Tipo",
          "Formato",
          "Arco",
          "Distancia",
          "Flechas",
          "Puntaje",
          "Puntaje Máx",
          "Promedio",
          "10s",
          "Xs",
          "Kcal",
          "Recorrido",
          "BPM Promedio",
          "BPM Máx",
          "Notas"
        ]
      : [
          "Date",
          "Athlete",
          "Practice Type",
          "Format",
          "Bow",
          "Distance",
          "Arrows",
          "Score",
          "Max Score",
          "Average",
          "10s",
          "Xs",
          "Kcal",
          "Walked Distance",
          "Avg BPM",
          "Max BPM",
          "Notes"
        ];

    const escapeCsvField = (val: unknown): string => {
      const str = val === undefined || val === null ? "" : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const rows = sourceList.map((s) => {
      const arrows = getSessionArrows(s);
      const score = isVolumeSession(s) ? 0 : getSessionScore(s);
      const maxSc = isVolumeSession(s) ? 0 : getSessionMaxScore(s);
      const avg = !isVolumeSession(s) && arrows > 0 ? (score / arrows).toFixed(2) : "0.00";
      const tens = (s.ends || []).reduce(
        (acc: number, e: any) =>
          acc + (e.arrows || []).filter((a: string) => a === "10" || a === "X").length,
        0
      );
      const xs = (s.ends || []).reduce(
        (acc: number, e: any) => acc + (e.arrows || []).filter((a: string) => a === "X").length,
        0
      );
      const hrStats = getSessionHeartRateStats(s);
      return [
        formatRegionalDate(s.timestamp, language),
        getSessionAthleteName(s),
        getLocalizedPracticeName(s.practiceType),
        s.format === "Libre" && !isEs ? "Custom" : s.format || "",
        getLocalizedBowName(s.bowType),
        getSessionShootingDistLabel(s),
        arrows,
        score,
        maxSc,
        avg,
        tens,
        xs,
        getSessionActiveKcal(s, user),
        formatWalkedDistanceRegional(getSessionDistanceWalkedM(s), unitSystem),
        hrStats.avgHeartRateBpm ?? "",
        hrStats.maxHeartRateBpm ?? "",
        s.sessionNote || ""
      ];
    });

    const csvContent =
      [headers, ...rows].map((row) => row.map(escapeCsvField).join(",")).join("\r\n");
    const fileName = `Archery101010-${getLocalISODate(new Date())}.csv`;

    await downloadOrShareFile({
      fileName,
      mimeType: "text/csv;charset=utf-8",
      data: csvContent,
      addUtf8Bom: true,
      shareTitle: fileName
    });
  };

  const loadSessions = async () => {
    const [list, cachedUsers] = await Promise.all([
      getLocalSessions(),
      getLocalSetting<UserProfile[]>("simulated_users", [])
    ]);

    if (cachedUsers.length > 0) {
      const map: Record<string, string> = {};
      for (const u of cachedUsers) {
        if (u?.uid) {
          map[u.uid] = u.fullName || u.nickname || "Arquero";
        }
      }
      if (user?.uid) {
        map[user.uid] = user.fullName || user.nickname || "Arquero";
      }
      setAthleteNamesByUid(map);
    }

    const targetClubId = user?.clubId || (user?.uid ? `CLB-${user.uid}` : "");
    const altCoachClubId = user?.uid ? `CLB-${user.uid}` : "";
    const ownList: any[] = [];

    for (const s of list) {
      if (isFictitiousSession(s, s.id)) continue;
      if (s.isDuel) continue; // duels live in the Matchplay history
      if (s.deletedByArcher === true) continue;

      if (isCoachResultsView) {
        if (s.isDraft) continue;
        const matchesClub =
          Boolean(s.clubId) &&
          (s.clubId === targetClubId ||
            (Boolean(canonicalClubId) && s.clubId === canonicalClubId) ||
            (Boolean(altCoachClubId) && s.clubId === altCoachClubId));
        if (!matchesClub) continue;
        ownList.push(s);
        continue;
      }

      const isMine = s.userId === user.uid || s.userUid === user.uid;
      if (!isMine) continue;

      // Auto-rescue any draft session that already has scored arrows so the user never loses a session
      if (s.isDraft) {
        if (isAnalysisOnlySession(s)) continue;
        const hasArrows =
          (s.score || 0) > 0 ||
          (Array.isArray(s.ends) && s.ends.some((e: any) => Array.isArray(e.arrows) && e.arrows.some((a: string) => a !== "" && a !== undefined)));
        if (!hasArrows) continue;

        const allEndsComplete =
          Array.isArray(s.ends) &&
          s.ends.length > 0 &&
          s.ends.every((e: any) => Array.isArray(e.arrows) && e.arrows.length > 0 && e.arrows.every((a: string) => a !== "" && a !== undefined));

        if (allEndsComplete) {
          const draftTs = Number(s.timestamp) || 0;
          const finalId = String(s.id || "").startsWith("SES-DRAFT-")
            ? draftTs > 0
              ? `SES-RESCUED-${user.uid}-${draftTs}`
              : generateResilientId("SES")
            : s.id;
          const volumeDraft = isVolumeSession(s);
          const rescued = sanitizeForFirestore({
            ...s,
            id: finalId,
            userId: user.uid,
            userName: user.fullName || user.nickname || "Arquero",
            clubId: user.clubId || s.clubId || null,
            isDraft: false,
            isVolumeOnly: volumeDraft,
            score: volumeDraft ? 0 : s.score,
            maxScore: volumeDraft ? 0 : s.maxScore,
            totalArrowsVolume: s.totalArrowsVolume || getSessionArrows({ ...s, totalArrowsVolume: 0 }),
            updatedAt: Date.now()
          });
          await saveLocalSession(finalId, rescued);
          if (finalId !== s.id) {
            await deleteLocalSession(s.id);
          }
          await addToSyncQueue({
            id: generateResilientId("TXN"),
            collection: "sessions",
            operation: "INSERT",
            payloadId: finalId,
            payload: rescued,
            timestamp: Date.now()
          });
          ownList.push(rescued);
          continue;
        }
      }

      ownList.push(s);
    }

    ownList.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    setSessions(ownList);
    setFilteredSessions(ownList);
  };

  useEffect(() => {
    loadSessions();
    let cancelled = false;
    let unsubAuth: (() => void) | null = null;

    // Pull user's own (or club's, in Coach mode) sessions from Firestore for 100% cloud-to-history consistency
    async function syncOwnSessionsFromCloud() {
      if (
        cancelled ||
        typeof navigator === "undefined" ||
        !navigator.onLine ||
        !user?.uid ||
        user.uid === "USR-GUEST-OFFLINE"
      ) {
        return;
      }
      try {
        const [{ collection, query, where, limit, getDocs }, { onAuthStateChanged }, { db, auth }] =
          await Promise.all([
            import("firebase/firestore"),
            import("firebase/auth"),
            import("@/lib/firebase")
          ]);
        if (cancelled) return;
        if (!auth.currentUser) {
          if (!unsubAuth) {
            unsubAuth = onAuthStateChanged(auth, (fbUser) => {
              if (!cancelled && fbUser && fbUser.uid === user.uid) {
                unsubAuth?.();
                unsubAuth = null;
                void syncOwnSessionsFromCloud();
              }
            });
          }
          return;
        }

        const queries = [query(collection(db, "sessions"), where("userId", "==", user.uid), limit(250))];
        if (isCoachResultsView) {
          const clubIdsToFetch = new Set<string>(
            [effectiveClubId, canonicalClubId, `CLB-${user.uid}`].filter(Boolean)
          );
          for (const cid of clubIdsToFetch) {
            queries.push(query(collection(db, "sessions"), where("clubId", "==", cid), limit(250)));
          }
        }

        const snaps = await Promise.allSettled(queries.map((qItem) => getDocs(qItem)));
        let changed = false;
        for (const res of snaps) {
          if (res.status !== "fulfilled") continue;
          for (const d of res.value.docs) {
            const data = d.data();
            if (data && !isFictitiousSession(data, d.id)) {
              const existing = await getLocalSession(d.id);
              const shouldUpdate =
                !existing ||
                data.restoredByCoach === true ||
                (data.coachFeedback && data.coachFeedback !== existing.coachFeedback) ||
                (data.updatedAt && data.updatedAt > (existing.updatedAt || existing.timestamp || 0));
              if (shouldUpdate) {
                await saveLocalSession(d.id, { ...data, id: d.id, syncedAt: data?.syncedAt || Date.now() });
                changed = true;
              }
            }
          }
        }
        if (changed && !cancelled) {
          loadSessions();
        }
      } catch (err) {
        console.warn("Could not fetch sessions from cloud:", err);
      }
    }
    syncOwnSessionsFromCloud();

    const handleDbChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (
        !customEvent.detail ||
        customEvent.detail.store === "sessions_local" ||
        customEvent.detail.store === "simulated_users"
      ) {
        loadSessions();
      }
    };
    window.addEventListener("local-db-change", handleDbChange);
    return () => {
      cancelled = true;
      unsubAuth?.();
      window.removeEventListener("local-db-change", handleDbChange);
    };
  }, [user?.uid, user?.clubId, coachViewMode, isCoachResultsView]);

  // Date-filtered sessions shared across all 3 tabs (Puntuaciones, Volumen, Análisis)
  const dateFilteredSessions = React.useMemo(() => {
    const active = sessions.filter((s) => s.deletedByArcher !== true);
    if (dateFilter === "ALL") return active;
    const now = Date.now();
    const limitMs =
      dateFilter === "7DAYS"
        ? now - 7 * 24 * 60 * 60 * 1000
        : now - 30 * 24 * 60 * 60 * 1000;
    return active.filter((s) => (s.timestamp || 0) >= limitMs);
  }, [sessions, dateFilter]);

  const hasActiveFilters = dateFilter !== "ALL" || practiceFilter !== "ALL" || bowFilter !== "ALL";
  const handleClearFilters = () => {
    setDateFilter("ALL");
    setPracticeFilter("ALL");
    setBowFilter("ALL");
  };

  // Filter application trigger (only scored sessions for Puntuaciones tab)
  useEffect(() => {
    let result = dateFilteredSessions.filter((s) => hasRealScore(s));

    // Practice Type filter
    if (practiceFilter !== "ALL") {
      result = result.filter((s) => s.practiceType === practiceFilter);
    }

    // Bow Type filter
    if (bowFilter !== "ALL") {
      result = result.filter((s) => s.bowType === bowFilter);
    }

    setFilteredSessions(result);
  }, [dateFilteredSessions, practiceFilter, bowFilter]);

  // Personal Best (Best Score) calculation separated by athlete (in Coach mode) + format + bowType + distance + maxScore
  const getCategoryKey = (s: any) =>
    `${isCoachResultsView ? `${s.userId || s.userUid || "own"}_` : ""}${s.bowType || "Recurve"}_${s.format || "Libre"}_${s.distance || 18}_${s.maxScore || 300}`;

  const pbByCategory = React.useMemo(() => {
    const map: Record<string, number> = {};
    sessions
      .filter((s) => !s.deletedByArcher && hasRealScore(s))
      .forEach((s) => {
        const key = getCategoryKey(s);
        const sc = getSessionScore(s);
        if (sc > 0 && (!map[key] || sc > map[key])) {
          map[key] = sc;
        }
      });
    return map;
  }, [sessions, isCoachResultsView]);

  const isSessionPB = (s: any): boolean => {
    if (!hasRealScore(s)) return false;
    const key = getCategoryKey(s);
    const best = pbByCategory[key] || 0;
    return best > 0 && getSessionScore(s) === best;
  };

  const handleDelete = async (id: string) => {
    try {
      const session = await getLocalSession(id);
      if (!session) return;

      if (session.isDraft) {
        // Borrado físico para borradores locales
        await deleteLocalSession(id);
      } else {
        // Borrado lógico (suave) para sesiones completadas
        const updatedSession = { ...session, deletedByArcher: true };
        await saveLocalSession(id, updatedSession);
        
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "sessions",
          operation: "UPDATE",
          payloadId: id,
          payload: updatedSession,
          timestamp: Date.now()
        });
      }

      // Trigger sync in background
      runSync();

      setSelectedSession(null);
      setConfirmDeleteId(null);
      
      // Reload sessions list
      loadSessions();
    } catch (e) {
      console.error("Could not delete session", e);
    }
  };

  const getArrowColorClass = (val: string) => {
    if (val === "X" || val === "10" || val === "9") return "bg-yellow-gold text-black border-yellow-gold/20";
    if (val === "8" || val === "7") return "bg-red-500 text-white border-red-500/20";
    if (val === "6" || val === "5") return "bg-blue-500 text-white border-blue-500/20";
    if (val === "4" || val === "3") return "bg-neutral-900 border-neutral-700 text-white";
    if (val === "M") return "bg-red-rival text-white border-red-rival/20";
    return "bg-white text-black border-white/20";
  };

  const formatDate = (timestamp: number) => {
    return formatRegionalDate(timestamp, language, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  };

  // Volume stats calculations (respecting active timeframe filter)
  const volumeSessions = React.useMemo(
    () => dateFilteredSessions.filter((s) => getSessionArrows(s) > 0),
    [dateFilteredSessions]
  );

  const calculateVolumeStats = () => {
    let total = 0;
    let recurve = 0;
    let compound = 0;
    let barebow = 0;
    let control = 0;
    let practice = 0;
    let volume = 0;

    dateFilteredSessions.forEach((s) => {
      const arrows = getSessionArrows(s);
      total += arrows;
      
      if (s.bowType === "Recurve") recurve += arrows;
      else if (s.bowType === "Compound") compound += arrows;
      else if (s.bowType === "Barebow") barebow += arrows;

      if (s.practiceType === "Control") control += arrows;
      else if (s.practiceType === "Práctica") practice += arrows;
      else if (s.practiceType === "Volumen") volume += arrows;
    });

    return { total, recurve, compound, barebow, control, practice, volume };
  };

  const volStats = calculateVolumeStats();

  const formatSpreadMetric = (cmValue: number): string => {
    const safe = Number(cmValue) || 0;
    if (unitSystem === "imperial") {
      return `${(safe / 2.54).toFixed(1)} in`;
    }
    return `${safe.toFixed(1)} cm`;
  };

  return (
    <div className="flex flex-col gap-3.5 py-3 min-h-full">
      {/* Header with Title on top and Centered Puntuaciones / Volumen below */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label={t("back")}
              className="w-9 h-9 rounded-xl bg-[#0D1017] border border-white/[0.08] text-white hover:bg-white/[0.05] flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition"
            >
              <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-white text-[18px] sm:text-[20px] font-black uppercase tracking-wide leading-tight">
                  {isCoachResultsView ? t("navResults") : t("navHistory")}
                </h2>
                {isCoachResultsView && (
                  <span className="text-[9.5px] bg-yellow-gold/15 text-yellow-gold font-black uppercase px-2 py-0.5 rounded-full border border-yellow-gold/30 shrink-0 whitespace-nowrap">
                    {t("roleCoach")}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/70 font-semibold uppercase tracking-wider leading-tight mt-0.5 break-words leading-tight">
                {isCoachResultsView ? tx("Sesiones y Volumen del Equipo", "Team Sessions & Volume") : t("historyTitle")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={() => handleExportCsv()}
                className="h-9 px-2.5 sm:px-3 rounded-xl border bg-[#0D1017] border-white/[0.08] text-white hover:bg-white/[0.05] text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95 transition"
                title={t("exportCsvBtn")}
              >
                <Download size={13} className="text-cyan-neon shrink-0" />
                <span className="hidden sm:inline">{t("exportCsvBtn")}</span>
                <span className="sm:hidden">CSV</span>
              </button>
            )}

            {activeTab === "SESSIONS" && (
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-[11px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95 transition ${
                  showFilters || practiceFilter !== "ALL" || bowFilter !== "ALL"
                    ? "bg-cyan-neon/15 border-cyan-neon/35 text-cyan-neon"
                    : "bg-[#0D1017] border-white/[0.08] text-white hover:bg-white/[0.05]"
                }`}
                title={tx("Filtrar sesiones", "Filter sessions")}
              >
                <Filter size={13} />
                <span>{tx("Filtrar", "Filter")}</span>
                {(practiceFilter !== "ALL" || bowFilter !== "ALL") && (
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-neon" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Full-width centered 3-column switcher: Puntuaciones / Volumen / Análisis */}
        <div className="grid grid-cols-3 gap-1.5 bg-[#0D1017] p-1.5 rounded-2xl border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setActiveTab("SESSIONS")}
            className={`${isEs ? "" : "min-w-0 "}h-9 px-2 rounded-xl text-[11px] sm:text-[11.5px] font-black uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition ${
              activeTab === "SESSIONS"
                ? "bg-cyan-neon text-black shadow-sm"
                : "text-white/80 hover:text-white hover:bg-white/[0.04]"
            }`}
          >
            <span className={isEs ? "break-words leading-tight" : "break-words leading-tight max-w-full text-center"}>{getLocalizedPracticeName("Control")}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("VOLUME")}
            className={`${isEs ? "" : "min-w-0 "}h-9 px-2 rounded-xl text-[11px] sm:text-[11.5px] font-black uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition ${
              activeTab === "VOLUME"
                ? "bg-cyan-neon text-black shadow-sm"
                : "text-white/80 hover:text-white hover:bg-white/[0.04]"
            }`}
          >
            <span className={isEs ? "break-words leading-tight" : "break-words leading-tight max-w-full text-center"}>{getLocalizedPracticeName("Volumen")}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("ANALYSIS")}
            className={`${isEs ? "" : "min-w-0 "}h-9 px-2 rounded-xl text-[11px] sm:text-[11.5px] font-black uppercase tracking-wider flex items-center justify-center whitespace-nowrap cursor-pointer transition ${
              activeTab === "ANALYSIS"
                ? "bg-cyan-neon text-black shadow-sm"
                : "text-white/80 hover:text-white hover:bg-white/[0.04]"
            }`}
          >
            <span className={isEs ? "break-words leading-tight" : "break-words leading-tight max-w-full text-center"}>{t("navAnalysis")}</span>
          </button>
        </div>

        {/* Quick Timeframe Filter Pills (7D | 30D | Todo) shared across all 3 tabs */}
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { id: "7DAYS" as const, label: tx("7D", "7D") },
            { id: "MONTH" as const, label: tx("30D", "30D") },
            { id: "ALL" as const, label: tx("Todo", "All") }
          ].map((tf) => {
            const active = dateFilter === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                onClick={() => setDateFilter(tf.id)}
                className={`h-8 px-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center justify-center cursor-pointer transition tabular-nums whitespace-nowrap border ${
                  active
                    ? "bg-cyan-neon/15 border-cyan-neon/40 text-cyan-neon"
                    : "bg-[#0D1017] border-white/[0.07] text-white/80 hover:text-white hover:bg-white/[0.04]"
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "SESSIONS" ? (
        <>
          {/* Collapsible Filter Panel */}
          <AnimatePresence>
            {showFilters && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="bg-[#0D1017] p-3.5 rounded-2xl border border-white/[0.08] flex flex-col gap-2.5 text-start">
                  {/* Practice Type Filters */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                    <span className="text-[11px] text-white font-bold uppercase tracking-wider min-w-[46px] shrink-0">
                      {tx("Tipo:", "Type:")}
                    </span>
                    <div className="flex gap-1.5">
                      {[
                        { id: "ALL", label: t("filterAll") },
                        { id: "Control", label: getLocalizedPracticeName("Control") },
                        { id: "Práctica", label: getLocalizedPracticeName("Práctica") }
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setPracticeFilter(f.id)}
                          className={`min-h-[36px] h-9 px-3 rounded-lg text-[11.6px] font-bold flex items-center justify-center cursor-pointer transition shrink-0 whitespace-nowrap ${
                            practiceFilter === f.id
                              ? "bg-cyan-neon/15 text-cyan-neon border border-cyan-neon/35"
                              : "bg-[#090B0E] border border-white/[0.06] text-white hover:text-white"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Bow Type Filters */}
                  <div className="flex items-center gap-2 overflow-x-auto">
                    <span className="text-[11px] text-white font-bold uppercase tracking-wider min-w-[46px] shrink-0">
                      {tx("Arco:", "Bow:")}
                    </span>
                    <div className="flex gap-1.5">
                      {[
                        { id: "ALL", label: t("filterAll") },
                        { id: "Recurve", label: getLocalizedBowName("Recurve") },
                        { id: "Compound", label: getLocalizedBowName("Compound") },
                        { id: "Barebow", label: getLocalizedBowName("Barebow") }
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setBowFilter(f.id)}
                          className={`min-h-[36px] h-9 px-3 rounded-lg text-[11.6px] font-bold flex items-center justify-center cursor-pointer transition shrink-0 whitespace-nowrap ${
                            bowFilter === f.id
                              ? "bg-cyan-neon/15 text-cyan-neon border border-cyan-neon/35"
                              : "bg-[#090B0E] border border-white/[0.06] text-white hover:text-white"
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Evolution Sparkline Card (>= 2 scored sessions) */}
          {filteredSessions.length >= 2 && (() => {
            const sparkSessions = filteredSessions.slice(0, 8).reverse();
            const points = sparkSessions.map((s) => {
              const sc = getSessionScore(s);
              const mx = getSessionMaxScore(s);
              const pct = mx > 0 ? Math.max(0, Math.min(1, sc / mx)) : 0;
              return { id: s.id, score: sc, maxScore: mx, pct };
            });
            const minPct = Math.min(...points.map((p) => p.pct));
            const maxPct = Math.max(...points.map((p) => p.pct));
            const range = Math.max(0.08, maxPct - minPct);
            const padX = 14;
            const width = 240;
            const topY = 12;
            const bottomY = 48;
            const coords = points.map((p, idx) => {
              const x =
                points.length > 1
                  ? padX + (idx / (points.length - 1)) * (width - padX * 2)
                  : width / 2;
              const norm = (p.pct - minPct) / range;
              const y = bottomY - norm * (bottomY - topY);
              return { ...p, x, y };
            });
            const pathD = coords
              .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
              .join(" ");
            const latest = points[points.length - 1];
            const prev = points[points.length - 2];
            const pctDelta = Math.round((latest.pct - prev.pct) * 100);

            return (
              <div className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3.5 flex flex-col gap-2 text-start">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <TrendingUp size={13} className="text-cyan-neon shrink-0" />
                    <span className="text-[11px] text-white font-black uppercase tracking-wider break-words leading-tight">
                      {tx("Evolución (últimas sesiones)", "Trend (recent sessions)")}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                    <span className="text-xs font-black text-white">
                      {Math.round(latest.pct * 100)}%
                    </span>
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded-md border ${
                        pctDelta >= 0
                          ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-400"
                          : "bg-white/10 border-white/20 text-white"
                      }`}
                    >
                      {pctDelta >= 0 ? `+${pctDelta}%` : `${pctDelta}%`}
                    </span>
                  </div>
                </div>
                <svg viewBox="0 0 240 60" className="w-full h-14 overflow-visible">
                  <line x1="10" y1="48" x2="230" y2="48" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#00BFFF"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {coords.map((pt, idx) => {
                    const isLast = idx === coords.length - 1;
                    return (
                      <g key={pt.id || idx}>
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isLast ? 3.5 : 2.3}
                          fill={isLast ? "#FFE500" : "#00BFFF"}
                          stroke="#06080C"
                          strokeWidth="1"
                        />
                        {(isLast || idx === 0) && (
                          <text
                            x={pt.x}
                            y={pt.y > 22 ? pt.y - 6 : pt.y + 11}
                            textAnchor="middle"
                            fontSize="8.5"
                            fontWeight="800"
                            fill={isLast ? "#FFE500" : "rgba(255,255,255,0.85)"}
                          >
                            {pt.score}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            );
          })()}

          {/* Session list items */}
          <div className="flex-1 flex flex-col gap-2.5">
            {filteredSessions.length === 0 ? (
              <div className="bg-[#0D1017]/70 border border-white/[0.06] rounded-3xl py-12 px-6 flex flex-col items-center justify-center text-center gap-2 my-2">
                <span className="text-white font-bold text-sm">
                  {tx("No se encontraron sesiones registradas", "No recorded sessions found")}
                </span>
                <span className="text-white/60 text-xs max-w-[260px]">
                  {hasActiveFilters
                    ? tx(
                        "No hay sesiones que coincidan con los filtros activos.",
                        "No sessions match your active filters."
                      )
                    : tx(
                        "Tus sesiones de entrenamiento y controles aparecerán aquí automáticamente.",
                        "Your training and scoring sessions will appear here automatically."
                      )}
                </span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="mt-2 h-9 px-4 rounded-xl bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/35 text-cyan-neon text-xs font-black uppercase tracking-wider cursor-pointer active:scale-95 transition"
                  >
                    {tx("Limpiar filtros", "Clear filters")}
                  </button>
                )}
              </div>
            ) : (
              filteredSessions.map((session) => {
                const isPB = isSessionPB(session);
                
                return (
                  <motion.div
                    key={session.id}
                    onClick={() => setSelectedSession(session)}
                    whileHover={{ scale: 1.01 }}
                    className="bg-[#0D1017] border border-white/[0.08] p-4 rounded-2xl cursor-pointer hover:border-cyan-neon/20 transition-all duration-200 flex items-center justify-between group"
                  >
                    <div className="flex flex-col gap-1 w-[70%] min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isCoachResultsView && (
                          <span className="text-[9.5px] bg-cyan-neon/10 text-cyan-neon px-2 py-0.5 rounded-md border border-cyan-neon/25 font-black uppercase tracking-wider break-words leading-tight max-w-[150px]">
                            {getSessionAthleteName(session)}
                          </span>
                        )}
                        <span className="text-[11.6px] text-white font-bold">{formatDate(session.timestamp)}</span>
                        <span className="text-[9.3px] bg-neutral-950 text-cyan-neon px-1.5 py-0.5 rounded border border-cyan-neon/10 font-bold uppercase">
                          {getLocalizedPracticeName(session.practiceType)}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-1.5 mt-0.5 tabular-nums">
                        {isVolumeSession(session) ? (
                          <>
                            <span className="text-xl font-black text-cyan-neon tabular-nums">{getSessionArrows(session)}</span>
                            <span className="text-[11.6px] text-white font-bold">{t("arrowsLabel")}</span>
                          </>
                        ) : (
                          <>
                            <span className="text-xl font-black text-white tabular-nums">{getSessionScore(session)}</span>
                            <span className="text-[11.6px] text-white tabular-nums">/ {getSessionMaxScore(session)} pts</span>
                            {getSessionMaxScore(session) > 0 && (
                              <span className="text-[12.8px] text-yellow-gold font-bold ml-1 tabular-nums">
                                {Math.round((getSessionScore(session) / getSessionMaxScore(session)) * 100)}%
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <span className="text-[11.6px] text-white tabular-nums break-words leading-tight">
                        {session.format === "Libre" ? tx("Libre", "Custom") : session.format} · {getLocalizedBowName(session.bowType)} · {getSessionShootingDistLabel(session)}
                      </span>
                      <span className="text-[10.5px] font-bold text-white tabular-nums break-words leading-tight">
                        {getSessionActiveKcal(session, user)} kcal · {formatWalkedDistanceRegional(getSessionDistanceWalkedM(session), unitSystem)}
                        {(() => {
                          const hr = getSessionHeartRateStats(session);
                          return hr.avgHeartRateBpm ? ` · ${hr.avgHeartRateBpm} BPM` : "";
                        })()}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {isPB && (
                        <span className="bg-yellow-gold/10 text-yellow-gold font-black border border-yellow-gold/25 text-[9.3px] px-2 py-0.5 rounded-full uppercase inline-flex items-center">
                          PB
                        </span>
                      )}
                      <ChevronRight size={16} className="text-white group-hover:text-white transition-colors rtl:rotate-180" />
                    </div>
                  </motion.div>
                );
              })
            )}
          </div>
        </>
      ) : activeTab === "VOLUME" ? (
        /* VOLUME TAB VIEW */
        <div className="flex-1 flex flex-col gap-4">
          
          {/* Card Volume Giant */}
          <div className="bg-[#0D1017] p-5 rounded-3xl border border-white/[0.08] flex flex-col items-center text-center gap-1.5 relative overflow-hidden shadow-sm">
            <span className="text-[11px] text-cyan-neon font-black tracking-widest uppercase">
              {tx("Volumen Acumulado", "Cumulative Volume")}
            </span>
            <div className="flex items-baseline justify-center gap-2">
              <span className="text-4xl font-extrabold text-white tabular-nums">{volStats.total}</span>
              <span className="text-xs text-white/80 font-bold uppercase tracking-wider">
                {tx("flechas registradas", "logged arrows")}
              </span>
            </div>
            <p className="text-[11.5px] text-white/70 leading-relaxed max-w-[320px]">
              {tx(
                "Cada tiro registrado en tus prácticas libres, de volumen o controles oficiales suma a tu carga total.",
                "Every arrow logged in open practice, volume training, or official scoring counts toward your total load."
              )}
            </p>
          </div>

          {/* Volume by Bow & Practice Type */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            
            {/* Widget: Arco Volumen */}
            <div className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3 sm:p-4 flex flex-col gap-3 min-w-0 text-start">
              <span className="text-[10.5px] text-yellow-gold font-black tracking-wider uppercase break-words leading-tight">
                {tx("Por Tipo de Arco", "By Bow Type")}
              </span>
              
              <div className="flex flex-col gap-2.5">
                {[
                  { name: getLocalizedBowName("Recurve"), val: volStats.recurve },
                  { name: getLocalizedBowName("Compound"), val: volStats.compound },
                  { name: getLocalizedBowName("Barebow"), val: volStats.barebow }
                ].map((item) => {
                  const percent = volStats.total > 0 ? Math.round((item.val / volStats.total) * 100) : 0;
                  return (
                    <div key={item.name} className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 text-[12.6px] sm:text-[13.2px] tracking-tight font-bold text-white min-w-0">
                        <span className="min-w-0 break-words leading-tight">{item.name}</span>
                        <span className="text-yellow-gold tabular-nums shrink-0 whitespace-nowrap">{item.val} ({percent}%)</span>
                      </div>
                      <div className="w-full bg-neutral-950 h-1.5 rounded-full overflow-hidden border border-white/5">
                        <div
                          className="bg-yellow-gold h-full rounded-full"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Widget: Práctica Volumen */}
            <div className="bg-[#0D1017] border border-white/[0.08] rounded-2xl p-3 sm:p-4 flex flex-col gap-3 min-w-0 text-start">
              <span className="text-[10.5px] text-cyan-brand font-black tracking-wider uppercase break-words leading-tight">
                {tx("Por Práctica", "By Practice")}
              </span>
              
              <div className="flex flex-col gap-2.5">
                {[
                  { name: getLocalizedPracticeName("Control"), val: volStats.control },
                  { name: getLocalizedPracticeName("Práctica"), val: volStats.practice },
                  { name: getLocalizedPracticeName("Volumen"), val: volStats.volume }
                ].map((item) => {
                  const percent = volStats.total > 0 ? Math.round((item.val / volStats.total) * 100) : 0;
                  return (
                    <div key={item.name} className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 text-[12.6px] sm:text-[13.2px] tracking-tight font-bold text-white min-w-0">
                        <span className="min-w-0 break-words leading-tight">{item.name}</span>
                        <span className="text-cyan-neon tabular-nums shrink-0 whitespace-nowrap">{item.val} ({percent}%)</span>
                      </div>
                      <div className="w-full bg-neutral-950 h-1.5 rounded-full overflow-hidden border border-white/5">
                        <div
                          className="bg-cyan-neon h-full rounded-full"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

          </div>

          {/* Simplified List of Volume sessions (only total arrows shot per session including scored sessions) */}
          <div className="flex flex-col gap-2 text-start">
            <h4 className="text-white text-xs font-black uppercase tracking-wider ps-1">
              {tx("Flechas Tiradas por Sesión", "Arrows Shot per Session")}
            </h4>
            
            <div className="flex flex-col gap-2">
              {volumeSessions.length === 0 ? (
                <div className="text-center py-8 px-4 bg-[#0D1017]/60 border border-white/[0.06] rounded-2xl flex flex-col items-center gap-2">
                  <span className="text-white text-xs font-bold">
                    {tx("No hay sesiones para calcular volumen.", "No sessions available to calculate volume.")}
                  </span>
                  {dateFilter !== "ALL" && (
                    <button
                      type="button"
                      onClick={() => setDateFilter("ALL")}
                      className="h-8 px-3.5 rounded-xl bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/35 text-cyan-neon text-[11px] font-black uppercase tracking-wider cursor-pointer active:scale-95 transition"
                    >
                      {tx("Limpiar filtros", "Clear filters")}
                    </button>
                  )}
                </div>
              ) : (
                volumeSessions.map((s) => {
                  const arrows = getSessionArrows(s);
                  return (
                    <motion.div
                      key={s.id}
                      onClick={() => setSelectedSession(s)}
                      whileHover={{ scale: 1.01 }}
                      className="bg-[#0D1017] border border-white/[0.08] hover:border-cyan-neon/25 p-3.5 rounded-2xl flex justify-between items-center gap-2 cursor-pointer transition-all duration-200 group"
                    >
                      <div className="flex flex-col gap-0.5 min-w-0 pe-2 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isCoachResultsView && (
                            <span className="text-[9px] bg-cyan-neon/10 text-cyan-neon px-1.5 py-0.5 rounded border border-cyan-neon/25 font-black uppercase tracking-wider break-words leading-tight max-w-[140px]">
                              {getSessionAthleteName(s)}
                            </span>
                          )}
                          <span className="text-xs font-extrabold text-white uppercase">{formatDate(s.timestamp)}</span>
                        </div>
                        <span className="text-[10.5px] text-white tabular-nums">{getLocalizedPracticeName(s.practiceType)} · {getSessionShootingDistLabel(s)}</span>
                        <span className="text-[10px] font-bold text-white tabular-nums">
                          {getSessionActiveKcal(s, user)} kcal · {formatWalkedDistanceRegional(getSessionDistanceWalkedM(s), unitSystem)}
                          {(() => {
                            const hr = getSessionHeartRateStats(s);
                            return hr.avgHeartRateBpm ? ` · ${hr.avgHeartRateBpm} BPM` : "";
                          })()}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-end">
                          <span className="text-base font-black text-cyan-neon tabular-nums">{arrows}</span>
                          <span className="text-[10.5px] text-white block font-bold">
                            {t("arrowsLabel")}
                          </span>
                        </div>
                        <ChevronRight size={16} className="text-white/70 group-hover:text-white transition-colors rtl:rotate-180 shrink-0" />
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>
          </div>

        </div>
      ) : null}

      {activeTab === "ANALYSIS" && (
        <AnalysisHistoryListSection
          sessions={dateFilteredSessions}
          isCoachResultsView={isCoachResultsView}
          onDeleteSession={(id) => setConfirmDeleteId(id)}
        />
      )}

      {/* DETAILED EXPANDED SESSION MODAL (Full screen overlay) */}
      <AnimatePresence>
        {selectedSession && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9999] bg-black-oled overflow-y-auto p-5 flex flex-col gap-5 pt-10 text-start"
          >
            {/* Top Toolbar */}
            <div className="flex justify-between items-center">
              <button
                type="button"
                onClick={() => setSelectedSession(null)}
                aria-label={t("back")}
                className="w-9 h-9 flex items-center justify-center rounded-xl bg-neutral-900 border border-gray-border text-white hover:bg-neutral-800 cursor-pointer transition"
              >
                <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleExportCsv([selectedSession])}
                  aria-label={t("exportCsvBtn")}
                  className="w-9 h-9 flex items-center justify-center rounded-xl bg-neutral-900 border border-gray-border text-white hover:border-cyan-neon transition cursor-pointer"
                  title={t("exportCsvBtn")}
                >
                  <Download size={15} aria-hidden="true" />
                </button>
                {(!isCoachResultsView || !selectedSession.userId || selectedSession.userId === user.uid) && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(selectedSession.id)}
                    aria-label={t("delete")}
                    className="w-9 h-9 flex items-center justify-center rounded-xl bg-white hover:bg-neutral-200 border border-white text-black cursor-pointer transition"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            {/* Title / Header */}
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-white text-lg font-black uppercase tracking-wide">
                  {t("details")}
                </h3>
                {isCoachResultsView && (
                  <span className="text-[10px] bg-cyan-neon/10 text-cyan-neon px-2 py-0.5 rounded-md border border-cyan-neon/25 font-black uppercase tracking-wider">
                    {getSessionAthleteName(selectedSession)}
                  </span>
                )}
                {selectedSession.sightMark !== undefined &&
                  selectedSession.sightMark !== null &&
                  String(selectedSession.sightMark).trim() !== "" && (
                    <span className="text-[10.5px] bg-cyan-neon/15 text-cyan-neon px-2.5 py-0.5 rounded-full border border-cyan-neon/35 font-black uppercase tracking-wider inline-flex items-center gap-1 tabular-nums">
                      <Crosshair size={11} className="shrink-0" />
                      <span>
                        {tx("Marca de Mira", "Sight Mark")}: {selectedSession.sightMark}
                      </span>
                    </span>
                  )}
              </div>
              <p className="text-xs text-white mt-0.5">
                {formatDate(selectedSession.timestamp)} · {selectedSession.format === "Libre" ? tx("Libre", "Custom") : selectedSession.format}
              </p>
            </div>

            {/* Giant Score / Volume Summary */}
            {isVolumeSession(selectedSession) ? (
              <div className="bg-neutral-900/60 p-4 rounded-3xl border border-white/5 flex justify-between items-center">
                <div className="flex flex-col">
                  <span className="text-[10.5px] text-white font-bold uppercase tracking-widest">{t("totalVolume")}</span>
                  <span className="text-3xl font-black text-cyan-neon tabular-nums">
                    {getSessionArrows(selectedSession)} <span className="text-xs text-white">{t("arrowsLabel")}</span>
                  </span>
                </div>
                <div className="text-end">
                  <span className="text-[10.5px] text-white font-bold uppercase tracking-widest">{t("practiceType")}</span>
                  <p className="text-base font-black text-yellow-gold leading-tight">{t("practiceVolume")}</p>
                </div>
              </div>
            ) : (() => {
              const tensCount = (selectedSession.ends || []).reduce(
                (acc: number, e: any) =>
                  acc + (e.arrows || []).filter((a: string) => a === "10" || a === "X").length,
                0
              );
              const xsCount = (selectedSession.ends || []).reduce(
                (acc: number, e: any) => acc + (e.arrows || []).filter((a: string) => a === "X").length,
                0
              );
              return (
                <div className="bg-neutral-900/60 p-4 rounded-3xl border border-white/5 flex flex-col gap-3">
                  <div className="flex justify-between items-center">
                    <div className="flex flex-col">
                      <span className="text-[10.5px] text-white font-bold uppercase tracking-widest">{t("totalPoints")}</span>
                      <span className="text-3xl font-black text-white tabular-nums">
                        {getSessionScore(selectedSession)} <span className="text-xs text-white">/ {getSessionMaxScore(selectedSession)}</span>
                      </span>
                      <span className="text-[10.5px] text-white font-bold mt-0.5 tabular-nums">{getSessionArrows(selectedSession)} {t("arrowsLabel")}</span>
                    </div>
                    <div className="text-end">
                      <span className="text-[10.5px] text-white font-bold uppercase tracking-widest">{t("precisionLabel")}</span>
                      <p className="text-2xl font-black text-yellow-gold leading-tight tabular-nums">
                        {getSessionMaxScore(selectedSession) > 0 ? Math.round((getSessionScore(selectedSession) / getSessionMaxScore(selectedSession)) * 100) : 0}%
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-white/[0.06] tabular-nums">
                    <div className="bg-neutral-950/60 border border-white/[0.06] rounded-xl px-3 py-1.5 flex items-center justify-between">
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-white/80">
                        10s ({tx("incl. X", "incl. X")})
                      </span>
                      <span className="text-sm font-black text-yellow-gold">{tensCount}</span>
                    </div>
                    <div className="bg-neutral-950/60 border border-white/[0.06] rounded-xl px-3 py-1.5 flex items-center justify-between">
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-white/80">
                        Xs
                      </span>
                      <span className="text-sm font-black text-cyan-neon">{xsCount}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Metadata Chips Grid (2x2 clean layout) */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-neutral-900/30 border border-white/5 px-3 py-2.5 rounded-xl text-center min-w-0">
                <span className="text-[10px] text-white/80 uppercase font-bold tracking-wider block break-words leading-tight w-full text-center">
                  {t("distance")}
                </span>
                <span className="text-xs font-extrabold text-cyan-neon mt-0.5 block break-words leading-tight w-full text-center tabular-nums">
                  {getSessionShootingDistLabel(selectedSession)}
                </span>
              </div>
              <div className="bg-neutral-900/30 border border-white/5 px-3 py-2.5 rounded-xl text-center min-w-0">
                <span className="text-[10px] text-white/80 uppercase font-bold tracking-wider block break-words leading-tight w-full text-center">
                  {t("bowType")}
                </span>
                <span className="text-xs font-extrabold text-cyan-neon mt-0.5 block break-words leading-tight w-full text-center">
                  {getLocalizedBowName(selectedSession.bowType)}
                </span>
              </div>
              <div className="bg-neutral-900/30 border border-white/5 px-3 py-2.5 rounded-xl text-center min-w-0">
                <span className="text-[10px] text-white/80 uppercase font-bold tracking-wider block break-words leading-tight w-full text-center">
                  {t("practiceType")}
                </span>
                <span className="text-xs font-extrabold text-cyan-neon mt-0.5 block break-words leading-tight w-full text-center">
                  {getLocalizedPracticeName(selectedSession.practiceType)}
                </span>
              </div>
              <div className="bg-neutral-900/30 border border-white/5 px-3 py-2.5 rounded-xl text-center min-w-0">
                <span className="text-[10px] text-white/80 uppercase font-bold tracking-wider block break-words leading-tight w-full text-center">
                  {t("rounds")}
                </span>
                <span className="text-xs font-extrabold text-cyan-neon mt-0.5 block break-words leading-tight w-full text-center tabular-nums">
                  {selectedSession.endsCount || (selectedSession.ends?.length ?? 0)} {t("rounds")}
                </span>
              </div>
            </div>

            {/* Biometric Summary: Kcal + Distancia Recorrida + Pulsaciones (cuando existe) */}
            {(() => {
              const hr = getSessionHeartRateStats(selectedSession);
              return (
                <div className={`grid ${hr.avgHeartRateBpm ? "grid-cols-3" : "grid-cols-2"} gap-2.5`}>
                  <div className="bg-neutral-900/40 border border-white/10 p-3 rounded-2xl min-w-0">
                    <span className="text-[10px] text-white uppercase font-black tracking-wider block">
                      KCAL
                    </span>
                    <span className="text-base font-black text-white mt-0.5 block tabular-nums break-words leading-tight">
                      {getSessionActiveKcal(selectedSession, user)} kcal
                    </span>
                  </div>
                  <div className="bg-neutral-900/40 border border-white/10 p-3 rounded-2xl min-w-0">
                    <span className="text-[10px] text-white uppercase font-black tracking-wider block break-words leading-tight">
                      {t("cardWalked")}
                    </span>
                    <span className="text-base font-black text-white mt-0.5 block tabular-nums break-words leading-tight">
                      {formatWalkedDistanceRegional(getSessionDistanceWalkedM(selectedSession), unitSystem)}
                    </span>
                  </div>
                  {hr.avgHeartRateBpm && (
                    <div className="bg-neutral-900/40 border border-white/10 p-3 rounded-2xl min-w-0">
                      <span className="text-[10px] text-white uppercase font-black tracking-wider block break-words leading-tight">
                        {t("cardHeartRate")}
                      </span>
                      <span className="text-base font-black text-white mt-0.5 block tabular-nums break-words leading-tight">
                        {hr.avgHeartRateBpm} BPM
                      </span>
                      {hr.maxHeartRateBpm && (
                        <span className="text-[9.5px] font-bold text-yellow-gold tabular-nums block break-words leading-tight">
                          {tx("Máx", "Max")} {hr.maxHeartRateBpm}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Bloques y Fatiga report (para WA600/720 en Historial) */}
            {selectedSession.blockStats && (
              <div className="bg-neutral-900/60 p-4 rounded-2xl border border-white/5 flex flex-col gap-2 text-xs">
                <span className="text-[10.5px] text-white uppercase font-bold">
                  {tx("Rendimiento por Bloques", "Block Performance")}
                </span>
                <div className="flex justify-between text-white">
                  <span>{tx("Bloque 1 (Primera Mitad):", "Block 1 (First Half):")}</span>
                  <span className="font-extrabold text-cyan-neon tabular-nums">{selectedSession.blockStats.b1Score} pts</span>
                </div>
                {selectedSession.blockStats.completedB2 ? (
                  <>
                    <div className="flex justify-between text-white">
                      <span>{tx("Bloque 2 (Segunda Mitad):", "Block 2 (Second Half):")}</span>
                      <span className="font-extrabold text-cyan-neon tabular-nums">{selectedSession.blockStats.b2Score} pts</span>
                    </div>
                    <div className="flex justify-between items-center border-t border-white/5 pt-1.5 mt-0.5">
                      <span>{tx("Consistencia:", "Consistency:")}</span>
                      <span className={`font-black uppercase text-[11.6px] tabular-nums ${selectedSession.blockStats.diff < 0 ? "bg-white text-black px-2 py-0.5 rounded-md" : "text-cyan-neon"}`}>
                        {selectedSession.blockStats.diff > 0 ? `+${selectedSession.blockStats.diff}` : selectedSession.blockStats.diff} pts {selectedSession.blockStats.diff < 0 ? tx("(Fatiga)", "(Fatigue)") : tx("(Excelente)", "(Strong)")}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="text-[11.6px] text-yellow-gold italic mt-0.5 border-t border-white/5 pt-1">
                    {tx(
                      "Sesión finalizada anticipadamente (Bloque 2 no realizado).",
                      "Session ended early (Block 2 not completed)."
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Ends breakdown lists (scored sessions only — volume sessions have no real points per arrow) */}
            {!isVolumeSession(selectedSession) && (
            <div className="bg-neutral-900/40 border border-white/5 rounded-2xl overflow-hidden p-4 flex flex-col gap-3">
              <h4 className="text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5">
                <FileText size={14} className="text-cyan-neon" />
                {tx("Desglose de Rondas", "End Breakdown")}
              </h4>
              <div className="flex flex-col gap-2">
                {selectedSession.ends?.map((e: any, idx: number) => (
                  <div key={idx} className="flex flex-col border-b border-gray-border/20 pb-2 last:border-b-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-white font-black tabular-nums shrink-0">{String(idx + 1).padStart(2, "0")}</span>
                      <div className="flex items-center justify-center gap-1 flex-wrap flex-1 min-w-0">
                        {e.arrows.map((a: string, arrowIdx: number) => (
                          <div
                            key={arrowIdx}
                            className={`w-6 h-6 rounded-md flex items-center justify-center font-bold text-xs border tabular-nums shrink-0 ${getArrowColorClass(
                              a
                            )}`}
                          >
                            {a}
                          </div>
                        ))}
                      </div>
                      <span className="text-xs font-extrabold text-white min-w-[28px] text-end tabular-nums shrink-0">
                        {e.arrows.reduce((acc: number, val: string) => acc + (val === "X" || val === "10" ? 10 : val === "M" || val === "" ? 0 : Number(val)), 0)}
                      </span>
                    </div>
                    {e.note && (
                      <p className="text-[11.6px] text-white italic mt-1 ps-1">
                        &ldquo;{e.note}&rdquo;
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
            )}

            {/* Target SVG Impact Map (Overlay plots of shots) */}
            {selectedSession.impacts && selectedSession.impacts.length > 0 && (
              <div className="bg-neutral-900/40 border border-white/5 rounded-2xl p-4 flex flex-col gap-3 items-center">
                <h4 className="text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 self-start">
                  <Target size={14} className="text-cyan-neon" />
                  {t("impactsMap")}
                </h4>
                {(() => {
                  const presetType = getDianaPresetKey(selectedSession.bowType, selectedSession.distance, selectedSession.format, selectedSession.targetType);
                  const presetRings = DIANA_PRESETS[presetType] || DIANA_PRESETS.WA_10_122;
                  const disp = calculateDispersionStats(
                    selectedSession.impacts,
                    Number(selectedSession.distance) || 18,
                    selectedSession.bowType,
                    selectedSession.format,
                    selectedSession.targetType,
                    language
                  );
                  
                  return (
                    <>
                      <svg
                        viewBox="0 0 100 100"
                        className="w-full max-w-[242px] aspect-square rounded-full border-2 border-neutral-800 bg-black overflow-visible relative mt-2"
                      >
                        {presetRings.map((ring, index) => (
                          <circle
                            key={index}
                            cx="50"
                            cy="50"
                            r={ring.r}
                            fill={ring.fill}
                            stroke={ring.stroke}
                            strokeWidth={ring.v === "X" ? 0.15 : 0.2}
                          />
                        ))}

                        {disp && (
                          <g className="pointer-events-none">
                            {disp.hullPolygon.length >= 3 && (
                              <polygon
                                points={disp.hullPolygon.map(p => `${p.x},${p.y}`).join(" ")}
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
                            <line x1={disp.centroidX - 2.2} y1={disp.centroidY} x2={disp.centroidX + 2.2} y2={disp.centroidY} stroke="#000000" strokeWidth="0.9" strokeLinecap="round" />
                            <line x1={disp.centroidX} y1={disp.centroidY - 2.2} x2={disp.centroidX} y2={disp.centroidY + 2.2} stroke="#000000" strokeWidth="0.9" strokeLinecap="round" />
                            <line x1={disp.centroidX - 2.0} y1={disp.centroidY} x2={disp.centroidX + 2.0} y2={disp.centroidY} stroke="#00E5FF" strokeWidth="0.55" strokeLinecap="round" />
                            <line x1={disp.centroidX} y1={disp.centroidY - 2.0} x2={disp.centroidX} y2={disp.centroidY + 2.0} stroke="#00E5FF" strokeWidth="0.55" strokeLinecap="round" />
                          </g>
                        )}
                        
                        {selectedSession.impacts.map((imp: any, idx: number) => (
                          <g key={idx}>
                            <circle cx={imp.x} cy={imp.y} r="1.4" className="fill-yellow-gold stroke-black stroke-[0.3px]" />
                            <text x={imp.x} y={imp.y + 0.5} textAnchor="middle" fontSize="1.3" fontWeight="black" fill="black">
                              {imp.value === "X" ? "X" : imp.value}
                            </text>
                          </g>
                        ))}
                      </svg>
                      {disp && (
                        <div className="w-full grid grid-cols-2 gap-2 mt-2 text-center">
                          <div className="bg-neutral-950/60 border border-white/5 rounded-xl p-2">
                            <span className="text-[9.3px] text-white uppercase font-bold block">
                              {tx("Agrupación Real", "Group Spread")}
                            </span>
                            <span className="text-xs font-black text-cyan-neon tabular-nums">
                              {formatSpreadMetric(disp.groupRadiusCm)}
                            </span>
                          </div>
                          <div className="bg-neutral-950/60 border border-white/5 rounded-xl p-2">
                            <span className="text-[9.3px] text-white uppercase font-bold block">
                              {tx("Centro (+) vs X", "Center (+) vs X")}
                            </span>
                            <span className="text-xs font-black text-white tabular-nums">
                              {formatSpreadMetric(Math.hypot(disp.offsetCmX, disp.offsetCmY))}
                            </span>
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            )}

            {/* Single Primary Share Action -> Opens Telemetry Share Modal */}
            <button
              type="button"
              onClick={() => handleShareSessionShotChart(selectedSession)}
              disabled={isGeneratingImage}
              className="w-full py-3.5 rounded-xl bg-white hover:bg-neutral-200 text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <Share2 size={15} aria-hidden="true" />
              <span>{isGeneratingImage ? t("loading") : tx("Compartir", "Share")}</span>
            </button>

            {/* Session final Notes summary & quick inline editor */}
            {(() => {
              const canEditNote =
                !isCoachResultsView ||
                !selectedSession.userId ||
                selectedSession.userId === user.uid;
              if (!selectedSession.sessionNote && !canEditNote) return null;
              return (
                <div className="bg-neutral-900/40 border border-white/5 rounded-2xl p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-white font-bold uppercase tracking-wider">
                      {tx("Notas de la Sesión", "Session Notes")}
                    </span>
                    {canEditNote && !isEditingNote && (
                      <button
                        type="button"
                        onClick={() => {
                          setNoteDraft(selectedSession.sessionNote || "");
                          setIsEditingNote(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/35 text-cyan-neon text-[10.5px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition"
                      >
                        <Edit3 size={11} />
                        <span>
                          {selectedSession.sessionNote
                            ? tx("Editar nota", "Edit note")
                            : tx("Añadir nota", "Add note")}
                        </span>
                      </button>
                    )}
                  </div>

                  {isEditingNote ? (
                    <div className="flex flex-col gap-2">
                      <textarea
                        rows={3}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder={tx(
                          "Anota sensaciones, viento, ajustes de mira o técnica...",
                          "Log feel, wind, sight adjustments, or form cues..."
                        )}
                        className="w-full bg-neutral-950 border border-cyan-neon/40 rounded-xl p-3 text-xs text-white outline-none resize-y leading-relaxed placeholder:text-white/40"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingNote(false);
                            setNoteDraft(selectedSession.sessionNote || "");
                          }}
                          disabled={isSavingNote}
                          className="h-9 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition"
                        >
                          <X size={12} />
                          <span>{t("cancel")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveSessionNote}
                          disabled={isSavingNote}
                          className="h-9 px-3.5 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black text-xs font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
                        >
                          <Check size={12} />
                          <span>{isSavingNote ? t("loading") : t("save")}</span>
                        </button>
                      </div>
                    </div>
                  ) : selectedSession.sessionNote ? (
                    <p className="text-xs text-white leading-relaxed italic break-words">
                      &ldquo;{selectedSession.sessionNote}&rdquo;
                    </p>
                  ) : (
                    <p className="text-xs text-white/55">
                      {tx("Sin notas registradas para esta sesión.", "No notes logged for this session.")}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* Bottom spacer */}
            <div className="h-10" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* CONFIRM DELETE MODAL OVERLAY */}
      <AnimatePresence>
        {confirmDeleteId && (
          <div className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6">
            <div className="bg-neutral-900 border border-gray-border rounded-3xl p-6 w-full max-w-xs flex flex-col gap-4 text-center">
              <h3 className="text-white text-base font-black uppercase">
                {tx("¿Eliminar Sesión?", "Delete Session?")}
              </h3>
              <p className="text-xs text-white">
                {tx(
                  "Esta acción no se puede deshacer. Se eliminará también de la nube cuando te conectes.",
                  "This action cannot be undone. It will also be removed from cloud sync."
                )}
              </p>
              <div className="flex gap-3 mt-2">
                <button
                  onClick={() => handleDelete(confirmDeleteId)}
                  className="flex-1 py-3 rounded-full bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase cursor-pointer transition"
                >
                  {t("delete")}
                </button>
                <button
                  onClick={() => setConfirmDeleteId(null)}
                  className="flex-1 py-3 rounded-full bg-transparent border border-gray-border text-white hover:text-white font-bold text-xs uppercase cursor-pointer"
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* Strava-Style Share Preview Modal */}
      <StravaShareModal
        shareResult={stravaSharePreview}
        onClose={() => setStravaSharePreview(null)}
      />
    </div>
  );
}
