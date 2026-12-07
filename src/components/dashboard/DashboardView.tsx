"use client";

import React, { useState, useEffect } from "react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  formatShootingDistance,
  getLocalISODate,
  metersToYards
} from "@/lib/i18n/regionalUtils";
import { UserProfile, isLinkedToExternalCoach } from "@/lib/authService";
import { 
  getLocalSessions, 
  getLocalSetting, 
  saveLocalSetting, 
  athleteStarsStore,
  getLocalEvents,
  CalendarEvent,
  isFictitiousSession,
  isFictitiousUser
} from "@/lib/db/indexedDB";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Trophy, 
  Target, 
  ShieldAlert, 
  ArrowUpRight, 
  Lock, 
  Users,
  Calendar,
  CheckCircle2,
  TrendingUp,
  Activity,
  CheckSquare,
  Square,
  Plus,
  Gauge,
  Zap,
  Swords,
  Flame,
  ChevronRight,
  Star,
  X,
  RotateCcw
} from "lucide-react";
import ClubLogoIcon from "../ui/ClubLogoIcon";
import { RECURVE_STARS, COMPOUND_STARS } from "@/lib/starsManager";

import CoachPortalView from "../coach/CoachPortalView";
import { getSessionArrows, getSessionScore, getSessionMaxScore, hasRealScore } from "@/lib/scoring/sessionMetrics";

type Screen = "HOME" | "TARGET" | "ANALYSIS" | "HISTORY" | "CALENDAR" | "PROFILE" | "MATCHPLAY_LOBBY" | "MATCHPLAY_ARENA";

interface SavedQuickSetup {
  practiceType: "Control" | "Práctica" | "Volumen";
  format: string;
  targetType: string;
  bowType: "Recurve" | "Compound" | "Barebow";
  distance: number;
  endsCount: number;
  arrowsPerEnd: number;
}

const LAST_SETUP_STORAGE_PREFIX = "archery101010_last_session_cfg_";

interface DashboardViewProps {
  user: UserProfile;
  coachViewMode?: boolean;
  onNavigate: (screen: Screen, tab?: "SESSIONS" | "VOLUME" | "ANALYSIS") => void;
  onUserUpdate?: (updated: UserProfile) => void;
  activeDraft?: any | null;
  onResumeDraft?: () => void;
  onDiscardDraft?: () => void;
  onStartQuickSession?: (config: any) => void;
  onStartPresetSession?: (preset: Partial<SavedQuickSetup>) => void;
}

import { COUNTRIES } from "@/lib/countries";

export default function DashboardView({
  user,
  coachViewMode = false,
  onNavigate,
  onUserUpdate,
  activeDraft,
  onResumeDraft,
  onDiscardDraft,
  onStartQuickSession,
  onStartPresetSession
}: DashboardViewProps) {
  const { language, unitSystem, t, tx } = useLanguage();
  const isEs = language === "es";
  const isNonLatinScript = /^(ko|ja|zh|ru|iw|he|ar)/i.test(language);

  const stripBowParenthetical = (raw: string) =>
    raw.replace(/\s*\([^)]*\)/g, "").trim() || raw;

  const getLocalizedStarName = (name: string) => {
    if (isEs) return name;
    const map: Record<string, string> = {
      "Estrella de Bronce": "Bronze Star",
      "Estrella de Plata": "Silver Star",
      "Estrella de Oro": "Gold Star",
      "Estrella Blanca": "White Star",
      "Estrella Negra": "Black Star",
      "Estrella Azul": "Blue Star",
      "Estrella Roja": "Red Star",
      "Estrella Amarilla": "Gold Star",
      "Estrella de Oro y Negro": "Gold & Black Star",
      "Estrella Púrpura": "Purple Star",
      "Estrella Naranja": "Orange Star",
      "Estrella de Diamante": "Diamond Star",
      "Estrella Diamante": "Diamond Star"
    };
    return map[name] || name;
  };

  const getLocalizedStarDescription = (star: { description?: string; minScore: number }) => {
    if (isEs) {
      return star.description || `Se obtiene con ${star.minScore}+ puntos en la ronda WA 720.`;
    }
    if (star.description) {
      const m = star.description.match(/^Lograda en (Recurvo 70m|Compuesto 50m) con (\d+)\+ puntos$/i);
      if (m) {
        const bowEn = m[1].toLowerCase().startsWith("recurvo") ? "Recurve 70m" : "Compound 50m";
        return `Earned in ${bowEn} with ${m[2]}+ points`;
      }
    }
    return `Earned with ${star.minScore}+ points in the WA 720 round.`;
  };
  const [sessions, setSessions] = useState<any[]>([]);
  const [athletes, setAthletes] = useState<UserProfile[]>([]);
  const [attendance, setAttendance] = useState<Record<string, boolean>>({});

  const [athleteStar, setAthleteStar] = useState<any | null>(null);
  const [isStarsDrawerOpen, setIsStarsDrawerOpen] = useState(false);
  const [activeStarTab, setActiveStarTab] = useState<"Recurve" | "Compound">("Recurve");
  const [selectedDetailStar, setSelectedDetailStar] = useState<any | null>(null);

  const [stats, setStats] = useState({
    lastScore: 0,
    lastMax: 0,
    totalArrows: 0,
    bestScore: 0,
    bestMax: 0,
    bestDate: 0
  });

  const [todayMission, setTodayMission] = useState<CalendarEvent | null>(null);
  const [upcomingCount, setUpcomingCount] = useState<number>(0);
  const [duelStats, setDuelStats] = useState<{ wins: number; total: number }>({ wins: 0, total: 0 });
  const [lastSavedSetup, setLastSavedSetup] = useState<SavedQuickSetup | null>(null);

  useEffect(() => {
    const readLastSetup = () => {
      if (typeof window === "undefined") return;
      try {
        const raw = localStorage.getItem(`${LAST_SETUP_STORAGE_PREFIX}${user.uid}`);
        if (!raw) {
          setLastSavedSetup(null);
          return;
        }
        const parsed = JSON.parse(raw) as Partial<SavedQuickSetup>;
        if (parsed && typeof parsed === "object" && typeof parsed.distance === "number") {
          setLastSavedSetup({
            practiceType:
              parsed.practiceType === "Control" ||
              parsed.practiceType === "Práctica" ||
              parsed.practiceType === "Volumen"
                ? parsed.practiceType
                : "Práctica",
            format: typeof parsed.format === "string" && parsed.format.trim() ? parsed.format : "Libre",
            targetType: typeof parsed.targetType === "string" && parsed.targetType.trim() ? parsed.targetType : "WA 300",
            bowType:
              parsed.bowType === "Recurve" ||
              parsed.bowType === "Compound" ||
              parsed.bowType === "Barebow"
                ? parsed.bowType
                : user?.bowConfig?.type || "Barebow",
            distance: Math.max(5, Math.min(150, Math.round(parsed.distance))),
            endsCount:
              typeof parsed.endsCount === "number"
                ? Math.max(1, Math.min(60, Math.round(parsed.endsCount)))
                : 10,
            arrowsPerEnd:
              typeof parsed.arrowsPerEnd === "number"
                ? Math.max(1, Math.min(12, Math.round(parsed.arrowsPerEnd)))
                : 3
          });
        } else {
          setLastSavedSetup(null);
        }
      } catch {
        setLastSavedSetup(null);
      }
    };
    readLastSetup();
    window.addEventListener("local-db-change", readLastSetup);
    return () => window.removeEventListener("local-db-change", readLastSetup);
  }, [user.uid, user?.bowConfig?.type]);

  const handleRepeatLastSession = () => {
    let cfgToRun = lastSavedSetup;
    if (!cfgToRun && typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(`${LAST_SETUP_STORAGE_PREFIX}${user.uid}`);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<SavedQuickSetup>;
          if (parsed && typeof parsed === "object" && typeof parsed.distance === "number") {
            cfgToRun = {
              practiceType:
                parsed.practiceType === "Control" ||
                parsed.practiceType === "Práctica" ||
                parsed.practiceType === "Volumen"
                  ? parsed.practiceType
                  : "Práctica",
              format: typeof parsed.format === "string" && parsed.format.trim() ? parsed.format : "Libre",
              targetType: typeof parsed.targetType === "string" && parsed.targetType.trim() ? parsed.targetType : "WA 300",
              bowType:
                parsed.bowType === "Recurve" ||
                parsed.bowType === "Compound" ||
                parsed.bowType === "Barebow"
                  ? parsed.bowType
                  : user?.bowConfig?.type || "Barebow",
              distance: Math.max(5, Math.min(150, Math.round(parsed.distance))),
              endsCount:
                typeof parsed.endsCount === "number"
                  ? Math.max(1, Math.min(60, Math.round(parsed.endsCount)))
                  : 10,
              arrowsPerEnd:
                typeof parsed.arrowsPerEnd === "number"
                  ? Math.max(1, Math.min(12, Math.round(parsed.arrowsPerEnd)))
                  : 3
            };
          }
        }
      } catch {}
    }

    if (cfgToRun && onStartQuickSession) {
      const safeArrowsPerEnd = Math.min(12, Math.max(1, cfgToRun.arrowsPerEnd));
      const safeMaxEnds = Math.min(60, Math.max(1, Math.floor(200 / safeArrowsPerEnd)));
      const safeEndsCount = Math.min(safeMaxEnds, Math.max(1, cfgToRun.endsCount));
      const resolvedTargetType =
        cfgToRun.format === "Vegas 300" || cfgToRun.targetType === "Vegas 300"
          ? "Vegas 300"
          : "WA 300";
      const useImperialDistance = cfgToRun.format === "Libre" && unitSystem === "imperial";

      onStartQuickSession({
        practiceType: cfgToRun.practiceType,
        format: cfgToRun.format,
        targetType: resolvedTargetType,
        bowType: cfgToRun.bowType,
        distance: cfgToRun.distance,
        distanceUnit: useImperialDistance ? "yd" : "m",
        distanceValue: useImperialDistance ? Math.round(metersToYards(cfgToRun.distance)) : cfgToRun.distance,
        autoScore: true,
        includeNotes: true,
        endsCount: safeEndsCount,
        arrowsPerEnd: safeArrowsPerEnd,
        maxScore: Math.min(2000, safeEndsCount * safeArrowsPerEnd * 10),
        warmupArrows: 0
      });
      return;
    }

    onNavigate("TARGET");
  };

  const needsSetup = user.profileSetupCompleted === false || 
                     (!user.profileSetupCompleted && user.birthDate === "1995-05-15");

  const [volumePeriod, setVolumePeriod] = useState<"TOTAL" | "YEAR" | "MONTH" | "WEEK">("TOTAL");

  const getVolumeCount = (period: "TOTAL" | "YEAR" | "MONTH" | "WEEK") => {
    let total = 0;
    const now = Date.now();
    let limit = 0;
    if (period === "YEAR") limit = now - 365 * 24 * 60 * 60 * 1000;
    else if (period === "MONTH") limit = now - 30 * 24 * 60 * 60 * 1000;
    else if (period === "WEEK") limit = now - 7 * 24 * 60 * 60 * 1000;

    sessions.forEach((s) => {
      if (period === "TOTAL" || s.timestamp >= limit) {
        total += getSessionArrows(s);
      }
    });
    return total;
  };

  // Load athlete highest star status
  useEffect(() => {
    async function loadAthleteStar() {
      try {
        const starDoc = await athleteStarsStore.getItem<any>(user.uid);
        setAthleteStar(starDoc);
        
        // Default star tab based on user bow configuration
        if (user.bowConfig?.type === "Compound") {
          setActiveStarTab("Compound");
        } else {
          setActiveStarTab("Recurve");
        }
      } catch (err) {
        console.error("Error loading athlete star doc:", err);
      }
    }
    loadAthleteStar();

    const handleStarChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail?.store === "athlete_stars") {
        loadAthleteStar();
      }
    };

    window.addEventListener("local-db-change", handleStarChange);
    return () => {
      window.removeEventListener("local-db-change", handleStarChange);
    };
  }, [user]);

  // Load today's mission and upcoming calendar events
  useEffect(() => {
    async function loadCalendarInfo() {
      try {
        const events = await getLocalEvents();
        const userVisibleEvents = events.filter((e) => {
          if (e.createdByUid === user.uid) return true;
          if (!user.clubId || e.clubId !== user.clubId) return false;
          if (e.assignedAthleteIds && e.assignedAthleteIds.length > 0) {
            return e.assignedAthleteIds.includes(user.uid);
          }
          return true;
        });
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        
        const todayEv = userVisibleEvents.find(e => e.date === todayStr);
        setTodayMission(todayEv || null);

        const futureEvs = userVisibleEvents.filter(e => e.date >= todayStr);
        setUpcomingCount(futureEvs.length);
      } catch (e) {
        console.error("Error loading calendar info:", e);
      }
    }
    loadCalendarInfo();

    const handleCalendarChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail?.store === "calendar_events") {
        loadCalendarInfo();
      }
    };

    window.addEventListener("local-db-change", handleCalendarChange);
    return () => {
      window.removeEventListener("local-db-change", handleCalendarChange);
    };
  }, [user.uid, user.clubId]);

  useEffect(() => {
    async function loadStats() {
      const localSess = await getLocalSessions();
      const ownDuels = localSess.filter(
        (s) =>
          !isFictitiousSession(s, s.id) &&
          s.isDuel === true &&
          s.deletedByArcher !== true &&
          (s.userId === user.uid || s.userUid === user.uid)
      );
      setDuelStats({
        wins: ownDuels.filter((s) => s.outcome === "win").length,
        total: ownDuels.length
      });

      const activeSess = localSess.filter(
        (s) =>
          !isFictitiousSession(s, s.id) &&
          !s.isDuel &&
          s.deletedByArcher !== true &&
          !s.isDraft &&
          (s.userId === user.uid || s.userUid === user.uid)
      );
      setSessions(activeSess);
      
      if (activeSess.length > 0) {
        let totalArrows = 0;
        let best = 0;
        let bestMax = 300;
        let bestDate = 0;
        
        activeSess.forEach((s) => {
          totalArrows += getSessionArrows(s);
          if (hasRealScore(s) && getSessionScore(s) >= best) {
            best = getSessionScore(s);
            bestMax = getSessionMaxScore(s) || 300;
            bestDate = s.timestamp;
          }
        });

        const scoredSess = activeSess
          .filter((s) => hasRealScore(s))
          .sort((a, b) => b.timestamp - a.timestamp);
        const last = scoredSess[0];
        setStats({
          lastScore: last ? getSessionScore(last) : 0,
          lastMax: last ? getSessionMaxScore(last) : 0,
          totalArrows: totalArrows,
          bestScore: best,
          bestMax: best > 0 ? bestMax : 0,
          bestDate: bestDate
        });
      } else {
        setStats({
          lastScore: 0,
          lastMax: 0,
          totalArrows: 0,
          bestScore: 0,
          bestMax: 0,
          bestDate: 0
        });
      }
    }
    loadStats();

    const handleDbChange = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (!customEvent.detail || customEvent.detail?.store === "sessions_local") {
        loadStats();
      }
    };

    window.addEventListener("local-db-change", handleDbChange);
    return () => {
      window.removeEventListener("local-db-change", handleDbChange);
    };
  }, [user.uid]);

  useEffect(() => {
    async function loadAthletes() {
      if ((user.role === "coach" || user.role === "team_admin_coach") && user.clubId && !isLinkedToExternalCoach(user)) {
        const list = await getLocalSetting<UserProfile[]>("simulated_users", []);
        const clubArchers = list.filter(
          (u) =>
            !isFictitiousUser(u) &&
            u.uid !== user.uid &&
            (u.coachId === user.uid || u.clubId === user.clubId)
        );
        setAthletes(clubArchers);

        const dateKey = getLocalISODate();
        const savedAttendance = await getLocalSetting<Record<string, boolean>>(`attendance_${user.clubId}_${dateKey}`, {});
        setAttendance(savedAttendance);
      }
    }
    loadAthletes();
  }, [user, coachViewMode]);

  const toggleAttendance = async (athleteUid: string) => {
    const nextAttendance = {
      ...attendance,
      [athleteUid]: !attendance[athleteUid]
    };
    setAttendance(nextAttendance);

    const dateKey = getLocalISODate();
    await saveLocalSetting(`attendance_${user.clubId}_${dateKey}`, nextAttendance);
  };

  const lastPercentage = stats.lastMax > 0 ? Math.round((stats.lastScore / stats.lastMax) * 100) : 0;
  const containerVariants: any = {
    animate: { transition: { staggerChildren: 0.05 } }
  };

  const cardVariants: any = {
    initial: { opacity: 0, scale: 0.95 },
    animate: { opacity: 1, scale: 1, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } }
  };

  const clubCountryObj = COUNTRIES.find(c => c.code === user.country) || COUNTRIES[0];
  const customClubName =
    user.clubName &&
    !["club archery 101010", "club olímpico", "club olimpico", "club deportivo", "arqueros"].includes(
      user.clubName.trim().toLowerCase()
    )
      ? user.clubName.trim()
      : "";

  if (coachViewMode && !isLinkedToExternalCoach(user)) {
    return (
      <CoachPortalView
        user={user}
        onNavigate={onNavigate}
        onUserUpdate={onUserUpdate}
      />
    );
  }

  return (
    <motion.div
      variants={containerVariants}
      initial="initial"
      animate="animate"
      className="flex flex-col gap-4 sm:gap-5 py-3 w-full max-w-full overflow-x-hidden"
    >
      {/* Titular Oficial: ARCHERY 101010 / THE APP (+15% Size) */}
      <div 
        dir="ltr"
        translate="no"
        className="notranslate w-full flex flex-col justify-center items-center pt-1 pb-2 sm:pb-4 select-none gap-1"
        style={{ fontFamily: "var(--font-family-logo, 'Good Times', sans-serif)" }}
      >
        <h1 className="flex items-baseline justify-center gap-x-1.5 sm:gap-x-3.5 text-[min(29.7px,7.8vw)] sm:text-[46.3px] md:text-[59.2px] leading-tight text-center whitespace-nowrap">
          <span className="text-white tracking-normal sm:tracking-wider font-extrabold">ARCHERY</span>
          <span className="inline-flex tracking-tight font-extrabold">
            <span className="text-cyan-neon">10</span>
            <span className="text-red-rival">10</span>
            <span className="text-yellow-gold">10</span>
          </span>
        </h1>
        <span className="text-[17px] sm:text-[20.4px] text-white font-bold tracking-[0.38em] uppercase text-center pl-1 whitespace-nowrap">
          THE APP
        </span>
      </div>

      {/* Cabecera Editorial Limpia */}
      <div className="flex items-center justify-between px-1 gap-2 sm:gap-3">
        <div className="flex flex-col min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-white text-[23px] sm:text-[26.4px] font-bold tracking-tight break-words leading-tight">
              {t("helloLabel")}{user.fullName?.split(" ")[0] || user.fullName}
            </h2>
            {customClubName && (
              <span className="text-cyan-neon text-[13.2px] font-bold bg-[#0D1017] px-2.5 py-0.5 rounded-full border border-white/15 tracking-wide break-words leading-tight max-w-[180px] shrink-0">
                {customClubName}
              </span>
            )}
            {user.plan === "PRO" && (
              <span className="text-yellow-gold text-[12.6px] font-bold bg-yellow-gold/10 px-2.5 py-0.5 rounded-md border border-yellow-gold/25 tracking-wider uppercase shrink-0">
                {t("proBadge")}
              </span>
            )}
          </div>
          <p className="text-[16.7px] text-white mt-0.5 break-words leading-tight flex items-center gap-1.5 font-semibold">
            <span className="text-[13.9px] font-bold uppercase tracking-wider text-white shrink-0">
              {clubCountryObj.flag}
            </span>
            <span className="text-white">·</span>
            {needsSetup ? (
              <span 
                onClick={() => onNavigate("PROFILE")} 
                className="px-2 py-0.5 rounded-full bg-white text-black font-black text-[12.6px] uppercase tracking-wider cursor-pointer break-words leading-tight"
              >
                {language === "es" ? "Completar perfil" : "Complete profile"}
              </span>
            ) : (
              <span className="text-white break-words leading-tight">
                {isEs
                  ? user?.bowConfig?.type === "Recurve"
                    ? "Recurvo"
                    : user?.bowConfig?.type === "Compound"
                      ? "Compuesto"
                      : user?.bowConfig?.type || "Barebow"
                  : stripBowParenthetical(
                      user?.bowConfig?.type === "Recurve"
                        ? t("bowRecurve")
                        : user?.bowConfig?.type === "Compound"
                          ? t("bowCompound")
                          : t("bowBarebow")
                    )}
              </span>
            )}
          </p>
        </div>

        {todayMission && (
          <button
            type="button"
            onClick={() => onNavigate("CALENDAR")}
            className="min-h-[36px] py-1.5 px-3 rounded-2xl bg-[#0D1017] border border-white/[0.1] hover:border-cyan-neon/40 text-[13.5px] sm:text-[14.5px] font-bold text-white flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors max-w-[165px] sm:max-w-[205px] text-start"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-neon shrink-0" />
            <span className="break-words leading-tight">{todayMission.title}</span>
          </button>
        )}
      </div>

      {/* Non-Blocking Paused Session Card (allows browsing History/Calendar/Profile freely) */}
      {activeDraft && (
        <motion.div
          variants={cardVariants}
          className="bg-[#0B0E14] rounded-2xl border border-yellow-gold/40 p-3.5 sm:p-4 flex flex-col gap-3"
        >
          {(() => {
            const isDraftVolume = Boolean(
              activeDraft.isVolumeOnly || activeDraft.practiceType === "Volumen"
            );
            const draftShotCount = isDraftVolume
              ? Number(activeDraft.totalArrowsVolume) || 0
              : Array.isArray(activeDraft.ends)
                ? activeDraft.ends.reduce(
                    (sum: number, e: any) =>
                      sum +
                      (Array.isArray(e?.arrows)
                        ? e.arrows.filter((a: string) => a !== "" && a !== undefined).length
                        : 0),
                    0
                  )
                : 0;
            const draftTotalArrows =
              (Number(activeDraft.endsCount) || 10) * (Number(activeDraft.arrowsPerEnd) || 3);
            const draftFormatLabel =
              activeDraft.format === "Libre"
                ? tx("Libre", "Custom")
                : activeDraft.format || tx("Libre", "Custom");
            const draftDistLabel = formatShootingDistance(
              Number(activeDraft.distance) || 18,
              activeDraft.format === "Libre" ? unitSystem : "metric",
              activeDraft.distanceUnit,
              activeDraft.distanceValue
            );
            const draftBowLabel = isEs
              ? activeDraft.bowType === "Recurve"
                ? "Recurvo"
                : activeDraft.bowType === "Compound"
                  ? "Compuesto"
                  : activeDraft.bowType || "Barebow"
              : stripBowParenthetical(
                  activeDraft.bowType === "Recurve"
                    ? t("bowRecurve")
                    : activeDraft.bowType === "Compound"
                      ? t("bowCompound")
                      : t("bowBarebow")
                );

            return (
              <>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <span className="text-[11.5px] font-black uppercase tracking-widest text-yellow-gold flex items-center gap-1.5">
                      <RotateCcw size={13} className="shrink-0" />
                      <span>{tx("Sesión en Pausa", "Paused Session")}</span>
                    </span>
                    <p className="text-[15.5px] font-extrabold text-white leading-tight break-words tabular-nums mt-0.5">
                      {isDraftVolume
                        ? `${tx("Volumen", "Volume")} · ${draftDistLabel} · ${draftBowLabel}`
                        : `${draftFormatLabel} · ${draftDistLabel} · ${draftBowLabel}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                    {!isDraftVolume && (
                      <span className="px-2.5 py-1 rounded-lg bg-[#080A0F] border border-cyan-neon/30 text-[12px] font-black text-cyan-neon whitespace-nowrap">
                        {Number(activeDraft.score) || 0} pts
                      </span>
                    )}
                    <span className="px-2.5 py-1 rounded-lg bg-[#080A0F] border border-white/10 text-[12px] font-bold text-white whitespace-nowrap">
                      {isDraftVolume
                        ? `${draftShotCount} ${isEs ? "fl." : t("arrowsLabel")}`
                        : `${draftShotCount}/${draftTotalArrows} ${isEs ? "fl." : t("arrowsLabel")}`}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-[1.4fr_1fr] gap-2">
                  <button
                    type="button"
                    onClick={() => (onResumeDraft ? onResumeDraft() : onNavigate("TARGET"))}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition text-center leading-tight"
                  >
                    <RotateCcw size={14} className="shrink-0" />
                    <span>{tx("Reanudar", "Resume")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscardDraft?.()}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider flex items-center justify-center cursor-pointer active:scale-[0.98] transition text-center leading-tight"
                  >
                    <span>{tx("Descartar", "Discard")}</span>
                  </button>
                </div>
              </>
            );
          })()}
        </motion.div>
      )}

      {/* Bento Grid Principal */}
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        {/* 1. Progreso Semanal + Telemetría Esencial Integrada (Ancho Completo) */}
        <motion.div
          variants={cardVariants}
          onClick={() => onNavigate("HISTORY")}
          className="col-span-3 bg-[#0D1017] rounded-2xl border border-white/[0.08] p-4 sm:p-5 flex flex-col justify-between min-h-[184px] cursor-pointer hover:border-white/20 transition-colors duration-200 group min-w-0 overflow-hidden"
        >
          {(() => {
            const scored = sessions
              .filter((s) => hasRealScore(s))
              .sort((a, b) => a.timestamp - b.timestamp)
              .slice(-6);

            const hasData = scored.length > 0;
            const latest = hasData ? scored[scored.length - 1] : null;
            const latestPct = latest ? Math.round((latest.score / latest.maxScore) * 100) : 0;

            const points = hasData
              ? scored.map((s, idx) => {
                  const x = scored.length === 1 ? 50 : 6 + (idx * 88) / (scored.length - 1);
                  const ratio = Math.max(0, Math.min(1, s.score / s.maxScore));
                  const y = 32 - ratio * 22;
                  return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
                })
              : [];

            const linePath = points
              .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x},${p.y}`)
              .join(" ");
            const areaPath =
              points.length > 1
                ? `${linePath} L ${points[points.length - 1].x},36 L ${points[0].x},36 Z`
                : "";

            return (
              <>
                <div className="flex flex-col gap-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.2px] text-white font-extrabold uppercase tracking-[0.08em] leading-none">
                      {t("weeklyProgress")}
                    </span>
                    {hasData && (
                      <span className="text-[13.2px] font-black text-cyan-neon tabular-nums leading-none">
                        {latestPct}%
                      </span>
                    )}
                  </div>
                  {hasData ? (
                    <span className="text-[16.7px] font-black text-white tabular-nums leading-tight">
                      {latest.score}<span className="text-white font-semibold"> / {latest.maxScore} pts</span>
                    </span>
                  ) : (
                    <span className="text-[13.2px] text-white font-semibold leading-tight">
                      {language === "es" ? "Sin rondas registradas" : "No rounds logged"}
                    </span>
                  )}
                </div>

                {hasData ? (
                  <div className="w-full h-14 my-1 relative">
                    <svg viewBox="0 0 100 38" className="w-full h-full overflow-visible">
                      {areaPath && (
                        <path
                          d={areaPath}
                          fill="rgba(0, 191, 255, 0.06)"
                        />
                      )}
                      <path
                        d={linePath}
                        fill="none"
                        stroke="#00BFFF"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      {points.map((p, idx) => (
                        <circle
                          key={idx}
                          cx={p.x}
                          cy={p.y}
                          r="2"
                          className="fill-cyan-neon stroke-[#0D1017] stroke-[1.2px]"
                        />
                      ))}
                    </svg>
                  </div>
                ) : (
                  <div className="my-2 rounded-xl bg-[#080B11] border border-white/[0.08] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <p className="text-[12.8px] text-[#CBD5E1] font-semibold leading-snug break-words">
                      {tx(
                        "Registra tu primera ronda puntuada para ver tu curva real de evolución.",
                        "Log your first scored round to see your real progress trend."
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigate("TARGET");
                      }}
                      className="min-h-[38px] px-3.5 py-2 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-[12px] uppercase tracking-wider flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition"
                    >
                      <Target size={14} className="shrink-0" />
                      <span>{tx("Iniciar primera ronda", "Start first round")}</span>
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.07] text-[13.2px] text-white tabular-nums leading-none">
                  <span dir={!isEs ? "ltr" : undefined} className="break-words leading-tight">
                    {language === "es" ? "Récord:" : "Best:"}{" "}
                    <strong className="text-white font-black">
                      {stats.bestScore > 0 ? `${stats.bestScore} pts` : "—"}
                    </strong>
                  </span>
                  <span dir={!isEs ? "auto" : undefined} className="shrink-0">
                    {language === "es" ? "Volumen:" : "Volume:"}{" "}
                    <strong className="text-white font-black">
                      {stats.totalArrows} {isEs ? "fl." : t("arrowsLabel")}
                    </strong>
                  </span>
                </div>
              </>
            );
          })()}
        </motion.div>

        {/* 2. Eliminatorias Online */}
        <motion.div
          variants={cardVariants}
          onClick={() => onNavigate("MATCHPLAY_LOBBY")}
          className="col-span-3 bg-[#0D1017] rounded-2xl border border-white/[0.1] hover:border-cyan-neon/50 p-4 sm:p-5 cursor-pointer transition-all duration-200 relative overflow-hidden group flex flex-col gap-3"
        >
          {/* Top Accent Hairline (WA Target Trio: Cyan / Red / Gold) */}
          <div dir="ltr" className="absolute top-0 left-0 right-0 h-[3px] flex">
            <div className="flex-1 bg-cyan-neon" />
            <div className="flex-1 bg-red-rival" />
            <div className="flex-1 bg-yellow-gold" />
          </div>

          {/* Row 1: Single-line Status Pill + Format Label */}
          <div className="flex items-center justify-between gap-2 pt-0.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#080A0F] border border-white/[0.12] shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-green-success shrink-0" />
              <span className="text-[12.2px] font-black uppercase tracking-wider text-white whitespace-nowrap">
                {t("liveArenaTitle")}
              </span>
            </div>

            <span className="text-[12.2px] font-extrabold uppercase tracking-[0.06em] text-white break-words leading-tight">
              {language === "es" ? "Sets y Acumulado" : "Sets & Cumulative"}
            </span>
          </div>

          {/* Row 2: Full-width Centered Title */}
          <div className="flex items-center justify-center w-full text-center py-1.5">
            <h3
              className="w-full text-white text-[20.4px] sm:text-[26.4px] font-black uppercase tracking-wider leading-tight group-hover:text-cyan-neon transition-colors text-center mx-auto"
              style={isNonLatinScript ? undefined : { fontFamily: "var(--font-family-logo, 'Good Times', sans-serif)" }}
            >
              {t("duelsTitle")}
            </h3>
          </div>

          {/* Row 3: Symmetrical 2-Column Footer (Real Duel Record + Clean CTA Button) */}
          <div className={`grid grid-cols-2 gap-2 sm:gap-2.5 pt-2.5 border-t border-white/[0.07] ${isEs ? "items-center" : "items-stretch"}`}>
            <div className="min-h-[44px] py-1 bg-[#080A0F] border border-white/[0.08] rounded-xl px-1.5 sm:px-2 flex flex-wrap items-center justify-center gap-1 gap-y-0.5 overflow-hidden tabular-nums">
              <div className="flex items-baseline gap-0.5 sm:gap-1 min-w-0">
                <span className="text-[12px] sm:text-[13px] font-black uppercase tracking-tighter text-cyan-neon">
                  {language === "es" ? "VICTORIAS" : "WINS"}
                </span>
                <span className="text-[16.7px] sm:text-[18px] font-black text-white tabular-nums">{duelStats.wins}</span>
              </div>
              <span className="text-white font-bold text-[10px] sm:text-xs leading-none">·</span>
              <div className="flex items-baseline gap-0.5 sm:gap-1 min-w-0">
                <span className="text-[12px] sm:text-[13px] font-black uppercase tracking-tighter text-yellow-gold">
                  {language === "es" ? "DUELOS" : "DUELS"}
                </span>
                <span className="text-[16.7px] sm:text-[18px] font-black text-white tabular-nums">{duelStats.total}</span>
              </div>
            </div>

            <div className="min-h-[44px] rounded-xl bg-cyan-neon group-hover:bg-[#19c8ff] text-black font-black text-[14.4px] sm:text-[15.6px] uppercase tracking-[0.12em] flex items-center justify-center transition-colors whitespace-nowrap px-4 overflow-hidden">
              <span className="break-words leading-tight">{language === "es" ? "Entrar" : "Enter"}</span>
            </div>
          </div>
        </motion.div>

        {/* 4. Botón Principal de Entrenamiento (Limpio y Directo) + Repetir última sesión (1 toque) */}
        <div className="col-span-3 flex flex-col gap-2.5">
          <motion.button
            variants={cardVariants}
            whileHover={{ scale: 1.005 }}
            whileTap={{ scale: 0.99 }}
            onClick={() => onNavigate("TARGET")}
            className="w-full h-14 rounded-2xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-[16.3px] sm:text-[18.6px] tracking-[0.12em] uppercase transition-colors cursor-pointer flex justify-center items-center active:scale-[0.99] text-center px-4"
          >
            <span className="break-words leading-tight">{t("newSession")}</span>
          </motion.button>

          <motion.button
            type="button"
            variants={cardVariants}
            whileTap={{ scale: 0.99 }}
            onClick={handleRepeatLastSession}
            className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-[#0D1017] hover:bg-[#131924] border border-cyan-neon/35 text-white font-extrabold text-[13.5px] sm:text-[14.5px] flex flex-wrap items-center justify-center gap-x-2 gap-y-1 cursor-pointer transition active:scale-[0.99] text-center"
          >
            <span className="inline-flex items-center gap-1.5 text-cyan-neon font-black uppercase tracking-wider">
              <RotateCcw size={15} className="shrink-0" aria-hidden="true" />
              <span>{tx("Repetir última sesión", "Repeat last session")}</span>
            </span>
            {lastSavedSetup && (
              <span className="text-[12px] font-bold text-white/90 bg-[#080B11] border border-white/10 px-2.5 py-0.5 rounded-lg tabular-nums">
                {lastSavedSetup.practiceType === "Volumen"
                  ? `${tx("Volumen", "Volume")} · ${formatShootingDistance(
                      lastSavedSetup.distance,
                      lastSavedSetup.format === "Libre" ? unitSystem : "metric"
                    )}`
                  : `${lastSavedSetup.format === "Libre" ? tx("Libre", "Custom") : lastSavedSetup.format} · ${formatShootingDistance(
                      lastSavedSetup.distance,
                      lastSavedSetup.format === "Libre" ? unitSystem : "metric"
                    )}`}
              </span>
            )}
          </motion.button>
        </div>

        {/* 5. Barra Integrada Estrellas 101010 */}
        <motion.div
          variants={cardVariants}
          onClick={() => setIsStarsDrawerOpen(true)}
          className="col-span-3 bg-[#0D1017] rounded-2xl border border-yellow-gold/25 hover:border-yellow-gold/50 px-4 py-3.5 cursor-pointer transition-all duration-200 flex items-center justify-between gap-3 group"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-yellow-gold/15 border border-yellow-gold/35 flex items-center justify-center text-yellow-gold shrink-0">
              <Star size={18} className="fill-yellow-gold text-yellow-gold" />
            </div>
            <div className="flex flex-col min-w-0 gap-0.5">
              <span dir={!isEs ? "ltr" : undefined} className="text-[13.2px] font-black uppercase tracking-[0.08em] text-white break-words leading-tight">
                {tx("Estrellas 101010 · WA 720", "101010 Stars · WA 720")}
              </span>
              <span dir={!isEs ? "ltr" : undefined} className="text-[12.6px] font-semibold text-white tabular-nums break-words leading-tight">
                {athleteStar && athleteStar.highestStarLevel > 0
                  ? tx(
                      `Nivel actual: Estrella ${athleteStar.highestStarLevel} (${athleteStar.highestScore} pts)`,
                      `Current tier: Star ${athleteStar.highestStarLevel} (${athleteStar.highestScore} pts)`
                    )
                  : tx(
                      "8 niveles oficiales · Recurvo 70 m y Compuesto 50 m",
                      "8 official tiers · Recurve 70 m & Compound 50 m"
                    )}
              </span>
            </div>
          </div>

          <span className="h-8 px-3.5 rounded-lg bg-yellow-gold text-black font-black text-[12.6px] uppercase tracking-wider flex items-center justify-center shrink-0">
            {language === "es" ? "Ver" : "View"}
          </span>
        </motion.div>
      </div>

      {/* Drawer Backdrop and Drawer Container */}
      <AnimatePresence>
        {isStarsDrawerOpen && (
          <>
            <div 
              onClick={() => setIsStarsDrawerOpen(false)}
              className="fixed inset-0 z-[45] bg-black/60 backdrop-blur-sm"
            />

            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="fixed top-0 left-0 h-full w-[306px] sm:w-[342px] max-w-[90vw] bg-neutral-950/95 border-r border-yellow-gold/25 shadow-[8px_0_30px_rgba(0,0,0,0.8)] z-[50] flex flex-col pt-4 pb-6 text-start"
            >
              {/* Header */}
              <div className="px-5 pb-4 border-b border-white/5 flex items-center justify-between">
                <div>
                  <h3 className="text-white text-sm font-black uppercase tracking-wide flex items-center gap-1.5">
                    <Star size={14} className="text-yellow-gold fill-yellow-gold shrink-0" />
                    <span>{tx("Estrellas 101010", "101010 Stars")}</span>
                  </h3>
                  <p className="text-[10.5px] text-white uppercase tracking-wider mt-0.5">
                    {tx("Reglamento Oficial WA 720", "Official WA 720 Rules")}
                  </p>
                </div>
                <button
                  onClick={() => setIsStarsDrawerOpen(false)}
                  className="w-8 h-8 rounded-lg bg-neutral-900 border border-white/5 hover:border-white/10 text-white hover:text-white transition cursor-pointer flex items-center justify-center"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Scrollable Content */}
              <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
                <p className="text-[11.6px] text-white leading-relaxed [text-wrap:pretty]">
                  {tx(
                    "Completa una sesión oficial WA 720 (72 flechas) a distancia reglamentaria (Recurvo 70 m o Compuesto 50 m) con un puntaje mínimo de 500 para ganar estrellas.",
                    "Complete an official WA 720 round (72 arrows) at regulation distance (Recurve 70 m or Compound 50 m) with a minimum score of 500 to earn stars."
                  )}
                </p>

                {/* Bow type tabs */}
                <div className="grid grid-cols-2 gap-1 bg-[#090B0E] p-1 rounded-xl border border-white/[0.08] w-full">
                  <button
                    onClick={() => setActiveStarTab("Recurve")}
                    className={`h-8 rounded-lg text-[11.6px] font-bold uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition ${
                      activeStarTab === "Recurve"
                        ? "bg-yellow-gold/15 text-yellow-gold border border-yellow-gold/30"
                        : "text-white hover:text-white"
                    }`}
                  >
                    {tx("Recurvo (70 m)", "Recurve (70 m)")}
                  </button>
                  <button
                    onClick={() => setActiveStarTab("Compound")}
                    className={`h-8 rounded-lg text-[11.6px] font-bold uppercase tracking-wider flex items-center justify-center whitespace-nowrap transition ${
                      activeStarTab === "Compound"
                        ? "bg-yellow-gold/15 text-yellow-gold border border-yellow-gold/30"
                        : "text-white hover:text-white"
                    }`}
                  >
                    {tx("Compuesto (50 m)", "Compound (50 m)")}
                  </button>
                </div>

                {/* Stars List */}
                <div className="flex flex-col gap-2.5">
                  {(() => {
                    const list = activeStarTab === "Compound" ? COMPOUND_STARS : RECURVE_STARS;
                    const bowStat = athleteStar?.bowStats?.[activeStarTab];
                    const unlockedLevel = bowStat
                      ? bowStat.highestStarLevel
                      : athleteStar && athleteStar.bowType === activeStarTab
                        ? athleteStar.highestStarLevel
                        : 0;

                    return list.map((star) => {
                      const isUnlocked = unlockedLevel >= star.level;
                      return (
                        <div
                          key={star.level}
                          onClick={() => setSelectedDetailStar({ star, bowType: activeStarTab, isUnlocked })}
                          className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between group ${
                            isUnlocked
                              ? "bg-neutral-900/50 border-white/10 hover:border-yellow-gold/30 hover:bg-neutral-900"
                              : "bg-neutral-950/20 border-white/5 opacity-55 hover:opacity-80"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            {/* Star Icon */}
                            <div 
                              className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-transform group-hover:scale-105 ${
                                isUnlocked 
                                  ? "bg-[#0D1017] border-white/10" 
                                  : "bg-neutral-950 border-white/5"
                              }`}
                              style={{ color: star.color }}
                            >
                              <Star size={18} className="fill-current" />
                            </div>
                            <div className="flex flex-col text-start">
                              <span className="text-xs font-black text-white group-hover:text-yellow-gold transition-colors">
                                {getLocalizedStarName(star.name)}
                              </span>
                              <span className="text-[10.5px] text-white font-bold mt-0.5 tabular-nums">
                                {tx(`Mínimo: ${star.minScore} pts`, `Minimum: ${star.minScore} pts`)}
                              </span>
                            </div>
                          </div>

                          {/* Right Indicator */}
                          <div>
                            {isUnlocked ? (
                              <span 
                                className="text-[9.3px] font-black px-2 py-0.5 rounded-full border uppercase tracking-wider"
                                style={{ 
                                  borderColor: `${star.color}30`, 
                                  backgroundColor: `${star.color}10`, 
                                  color: star.color 
                                }}
                              >
                                {tx("LOGRADO", "EARNED")}
                              </span>
                            ) : (
                              <div className="text-[11.6px] text-white bg-neutral-900/40 px-2 py-1 rounded-lg border border-white/5 font-black uppercase flex items-center justify-center">
                                <Lock size={11} />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Detail Star Modal Overlay */}
      <AnimatePresence>
        {selectedDetailStar && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-[#0B0E14] border border-white/10 rounded-3xl p-6 w-full max-w-sm text-center relative overflow-hidden"
            >
              <div className="relative z-10 flex flex-col items-center">
                {/* Large Star Icon */}
                <div
                  className="w-20 h-20 flex items-center justify-center rounded-2xl bg-[#111620] border border-white/10 mb-4 relative"
                  style={{ color: selectedDetailStar.star.color }}
                >
                  <Star size={34} className="fill-current" />
                  {!selectedDetailStar.isUnlocked && (
                    <div className="absolute -bottom-1 -right-1 bg-black border border-white/10 p-1 rounded-lg text-white leading-none">
                      <Lock size={11} />
                    </div>
                  )}
                </div>

                <span className="text-[11.6px] text-yellow-gold font-black tracking-widest uppercase block mb-1">
                  {tx("REGLAMENTO OFICIAL WA", "OFFICIAL WA RULES")}
                </span>
                <h3 className="text-white text-lg font-black uppercase tracking-wide">
                  {getLocalizedStarName(selectedDetailStar.star.name)}
                </h3>
                
                <div className="my-4 bg-[#111620] border border-white/[0.07] rounded-2xl px-4 py-3.5 w-full text-start flex flex-col gap-2">
                  <div className="flex justify-between items-center border-b border-white/5 pb-2">
                    <span className="text-[11.6px] text-white uppercase font-bold">
                      {tx("Modalidad", "Division")}
                    </span>
                    <span className="text-xs font-black text-white">
                      {selectedDetailStar.bowType === "Recurve"
                        ? tx("Arco Recurvo", "Recurve Bow")
                        : tx("Arco Compuesto", "Compound Bow")}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-b border-white/5 pb-2">
                    <span className="text-[11.6px] text-white uppercase font-bold">
                      {tx("Distancia Oficial", "Official Distance")}
                    </span>
                    <span className="text-xs font-black text-white">
                      {selectedDetailStar.bowType === "Recurve"
                        ? tx("70 metros", "70 meters")
                        : tx("50 metros", "50 meters")}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-b border-white/5 pb-2">
                    <span className="text-[11.6px] text-white uppercase font-bold">
                      {tx("Marca Mínima", "Minimum Score")}
                    </span>
                    <span className="text-xs font-black text-white tabular-nums">{selectedDetailStar.star.minScore} / 720 pts</span>
                  </div>
                  <div className="flex flex-col pt-1">
                    {(() => {
                      const detailBowStat = athleteStar?.bowStats?.[selectedDetailStar.bowType];
                      const userBest = detailBowStat
                        ? detailBowStat.highestScore
                        : athleteStar && athleteStar.bowType === selectedDetailStar.bowType
                          ? athleteStar.highestScore
                          : 0;
                      const percentage = Math.min(100, Math.round((userBest / selectedDetailStar.star.minScore) * 100));
                      const pointsNeeded = selectedDetailStar.star.minScore - userBest;

                      return (
                        <>
                          <div className="flex justify-between items-center text-[11.6px] text-white font-bold mb-1">
                            <span>{tx("Progreso de Puntuación", "Score Progress")}</span>
                            <span className="text-white font-extrabold tabular-nums">
                              {userBest > 0 ? `${userBest} pts` : tx("Sin Récord", "No Record")}
                            </span>
                          </div>
                          <div className="flex flex-col gap-1">
                            <div className="w-full h-1.5 bg-neutral-950 rounded-full overflow-hidden border border-white/5">
                              <div 
                                className="h-full rounded-full transition-all duration-500"
                                style={{ 
                                  width: `${percentage}%`,
                                  backgroundColor: selectedDetailStar.star.color
                                }}
                              />
                            </div>
                            <span className="text-[10.5px] font-bold text-white mt-0.5">
                              {selectedDetailStar.isUnlocked 
                                ? tx("Estrella obtenida y superada", "Star earned and surpassed")
                                : pointsNeeded > 0 
                                  ? tx(
                                      `Te faltan ${pointsNeeded} puntos para lograr esta estrella.`,
                                      `You need ${pointsNeeded} more points to earn this star.`
                                    )
                                  : tx("Estrella lograda", "Star earned")
                              }
                            </span>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>

                <p className="text-[11.6px] text-white leading-relaxed px-2 [text-wrap:pretty]">
                  {getLocalizedStarDescription(selectedDetailStar.star)}
                </p>

                <div className="mt-6 flex flex-col gap-2 w-full">
                  <button
                    onClick={() => {
                      const targetBowType: "Recurve" | "Compound" | "Barebow" =
                        selectedDetailStar.bowType === "Compound"
                          ? "Compound"
                          : user?.bowConfig?.type === "Barebow"
                            ? "Barebow"
                            : "Recurve";
                      const regulationDistance = targetBowType === "Compound" ? 50 : 70;
                      setSelectedDetailStar(null);
                      setIsStarsDrawerOpen(false);
                      if (onStartPresetSession) {
                        onStartPresetSession({
                          practiceType: "Control",
                          format: "WA 720",
                          targetType: "WA 300",
                          bowType: targetBowType,
                          distance: regulationDistance,
                          endsCount: 12,
                          arrowsPerEnd: 6
                        });
                      } else {
                        onNavigate("TARGET");
                      }
                    }}
                    className="w-full h-11 bg-yellow-gold hover:bg-[#ffe919] text-black font-black text-xs uppercase tracking-wider rounded-xl cursor-pointer active:scale-95 transition flex items-center justify-center whitespace-nowrap"
                  >
                    <span>{tx("Entrenar para Lograrlo", "Train to Earn It")}</span>
                  </button>
                  <button
                    onClick={() => setSelectedDetailStar(null)}
                    className="w-full h-11 bg-[#111620] border border-white/10 text-white hover:text-white font-black text-xs uppercase tracking-wider rounded-xl cursor-pointer transition flex items-center justify-center whitespace-nowrap"
                  >
                    {tx("Volver al Listado", "Back to List")}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
