"use client";

import React from "react";
import { UserProfile } from "@/lib/authService";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import { formatRegionalDate } from "@/lib/i18n/regionalUtils";
import {
  Calendar,
  AlertTriangle,
  Target,
  Users
} from "lucide-react";
import {
  isVolumeSession,
  isAnalysisOnlySession,
  getSessionArrows,
  getSessionScore,
  countScoredArrows
} from "@/lib/scoring/sessionMetrics";

interface CoachOverviewTabProps {
  user: UserProfile;
  athletes: UserProfile[];
  attendance: Record<string, boolean>;
  onToggleAttendance: (uid: string) => void;
  recentActivities: any[];
  allSessions?: any[];
  onViewAthlete: (athlete: UserProfile) => void;
  onNavigate: (screen: string) => void;
}

export default function CoachOverviewTab({
  user,
  athletes,
  attendance,
  onToggleAttendance,
  recentActivities,
  allSessions,
  onViewAthlete,
  onNavigate
}: CoachOverviewTabProps) {
  const { language, t, tx } = useLanguage();
  const isEs = language === "es";
  const presentCount = Object.values(attendance).filter(Boolean).length;

  const getSafeActivityArrows = (act: any): number => {
    if (act?.isDraft) {
      return Math.max(
        Number(act.totalArrowsVolume) || 0,
        countScoredArrows(act) + (Number(act.warmupArrows) || 0)
      );
    }
    return getSessionArrows(act);
  };

  // Find inactive athletes (no session in last 7 days across full club session history)
  const activityPool = allSessions || recentActivities;
  const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const inactiveAthletes = athletes.filter((ath) => {
    const athActivities = activityPool.filter(
      (a) =>
        !a?.deletedByArcher &&
        (a.userId === ath.uid || a.userUid === ath.uid || a.athleteId === ath.uid)
    );
    if (athActivities.length === 0) return true;
    const lastActivity = Math.max(...athActivities.map((a) => a.updatedAt || a.timestamp || 0));
    return lastActivity < oneWeekAgo;
  });

  const totalArrowsAccumulated = activityPool
    .filter((act) => !act?.isDuel && !act?.deletedByArcher)
    .reduce((acc, act) => acc + getSafeActivityArrows(act), 0);
  const weeklyArrowsTotal = activityPool
    .filter(
      (act) =>
        !act?.isDuel &&
        !act?.deletedByArcher &&
        (act.updatedAt || act.timestamp || 0) >= oneWeekAgo
    )
    .reduce((acc, act) => acc + getSafeActivityArrows(act), 0);

  const formatBowType = (type?: string) => {
    const raw =
      !type || type === "Recurve"
        ? t("bowRecurve")
        : type === "Compound"
        ? t("bowCompound")
        : type === "Barebow"
        ? t("bowBarebow")
        : type;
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

  const formatSessionFormat = (rawFormat?: string) => {
    if (isEs) return rawFormat || "";
    const f = rawFormat || "";
    if (f === "Libre") return "Custom";
    return f.replace(/\(Bloque\s*(\d+)\)/gi, "(Block $1)");
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Saludo de contexto */}
      <div className="bg-[#0D0F12] p-4 rounded-2xl border border-white/[0.08]">
        <h3 className="text-white text-sm font-bold">
          {tx(`¡Hola, Coach ${user.fullName}!`, `Hello, Coach ${user.fullName}!`)}
        </h3>
        <p className="text-[12.8px] text-white mt-1">
          {tx("Tu equipo tiene ", "Your roster has ")}
          <span className="text-cyan-neon font-bold tabular-nums">
            {tx(`${athletes.length} atletas activos`, `${athletes.length} active athletes`)}
          </span>
          {tx(
            " esta semana. Aquí tienes el resumen del día para tus alumnos.",
            " this week. Here is today's summary for your athletes."
          )}
        </p>
      </div>

      {/* Bento Grid de Métricas */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="bg-neutral-900/60 backdrop-blur-md p-2.5 sm:p-3 rounded-2xl border border-white/5 flex flex-col justify-between min-h-[104px] min-w-0">
          <span className="text-[11px] sm:text-[12px] text-white font-black uppercase tracking-tight tabular-nums leading-tight">
            {tx("Atletas", "Athletes")}
          </span>
          <div className="flex flex-col min-w-0">
            <span className="text-2xl font-black text-white break-words leading-tight tabular-nums">
              {athletes.length}
            </span>
            <span className="text-[10.5px] sm:text-[11px] text-white break-words leading-tight">
              {tx("Registrados", "Registered")}
            </span>
          </div>
        </div>
        <div className="bg-neutral-900/60 backdrop-blur-md p-2.5 sm:p-3 rounded-2xl border border-white/5 flex flex-col justify-between min-h-[104px] min-w-0">
          <span className="text-[11px] sm:text-[12px] text-white font-black uppercase tracking-tight tabular-nums leading-tight">
            {t("practiceVolume")}
          </span>
          <div className="flex flex-col min-w-0">
            <span className="text-2xl font-black text-cyan-neon break-words leading-tight tabular-nums">
              {totalArrowsAccumulated}
            </span>
            <span className="text-[10px] sm:text-[10.5px] text-white font-semibold break-words leading-tight">
              {tx("Total acumulado", "All-time total")}
            </span>
            <span className="text-[9.5px] text-cyan-neon/90 font-bold break-words leading-tight tabular-nums mt-0.5">
              {tx(`Esta semana: ${weeklyArrowsTotal}`, `This week: ${weeklyArrowsTotal}`)}
            </span>
          </div>
        </div>
        <div className="bg-neutral-900/60 backdrop-blur-md p-2.5 sm:p-3 rounded-2xl border border-white/5 flex flex-col justify-between min-h-[104px] min-w-0">
          <span className="text-[11px] sm:text-[12px] text-white font-black uppercase tracking-tight tabular-nums leading-tight">
            {tx("Asistencia", "Attendance")}
          </span>
          <div className="flex flex-col min-w-0">
            <span className="text-2xl font-black text-yellow-gold break-words leading-tight tabular-nums">
              {presentCount}
            </span>
            <span className="text-[10.5px] sm:text-[11px] text-white break-words leading-tight">
              {tx("Presentes hoy", "Present today")}
            </span>
          </div>
        </div>
      </div>

      {/* Asistencia del Día */}
      <div className="bg-neutral-900/40 backdrop-blur-md p-4 rounded-3xl border border-white/10 flex flex-col gap-3">
        <div className="flex justify-between items-center gap-2">
          <div className="min-w-0">
            <h4 className="text-white text-xs font-black uppercase tracking-wider">
              {tx("Control de Asistencia del Día", "Daily Attendance Check")}
            </h4>
            <p className="text-[10.5px] text-white mt-0.5">
              {tx(
                "Marca los arqueros que asisten al entrenamiento de hoy",
                "Mark the archers attending today's session"
              )}
            </p>
          </div>
          <span className="text-[11.6px] px-2.5 py-0.5 rounded-full bg-cyan-neon/10 border border-cyan-neon/20 text-cyan-neon font-black shrink-0 whitespace-nowrap tabular-nums">
            {presentCount} / {athletes.length}
          </span>
        </div>

        <div className="flex flex-col gap-2 mt-1">
          {athletes.length === 0 ? (
            <div className="py-6 px-4 rounded-2xl bg-neutral-950/40 border border-white/[0.06] text-center flex flex-col items-center gap-1.5">
              <Users size={22} className="text-white/75" />
              <p className="text-xs text-white font-bold">
                {tx(
                  "Aún no hay alumnos registrados para pasar lista.",
                  "No athletes registered for attendance yet."
                )}
              </p>
              <p className="text-[10.8px] text-white/70 max-w-[260px] leading-relaxed">
                {tx(
                  "Comparte tu código de 6 dígitos arriba o crea una ficha manual en la pestaña Alumnos.",
                  "Share your 6-digit invite code above or create a manual profile in the Athletes tab."
                )}
              </p>
            </div>
          ) : (
            athletes.map((ath) => {
              const isPresent = !!attendance[ath.uid];
              return (
                <div
                  key={ath.uid}
                  onClick={() => onToggleAttendance(ath.uid)}
                  className={`flex justify-between items-center gap-2 p-2.5 rounded-xl border transition-all cursor-pointer ${
                    isPresent
                      ? "border-cyan-neon/30 bg-cyan-neon/5"
                      : "border-white/[0.03] bg-neutral-950/20"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-full bg-neutral-800 border border-neutral-700 flex items-center justify-center font-black text-[11.6px] text-white shrink-0">
                      {(ath.fullName || ath.email || "?").trim().slice(0, 2).toUpperCase() || "?"}
                    </div>
                    <div className="flex flex-col min-w-0 flex-1">
                      <span className="text-white text-xs font-bold leading-tight break-words">
                        {ath.fullName}
                      </span>
                      <span className="text-[10.5px] text-white mt-0.5 break-words leading-tight tabular-nums">
                        {formatBowType(ath.bowConfig?.type)} ·{" "}
                        {ath.bowConfig?.poundage ? `${ath.bowConfig.poundage}#` : "—"}
                      </span>
                    </div>
                  </div>
                  <div className="text-white shrink-0">
                    {isPresent ? (
                      <span className="text-[10.5px] bg-cyan-neon text-black font-extrabold px-2 py-1 rounded-full uppercase tracking-wider whitespace-nowrap">
                        {tx("Presente", "Present")}
                      </span>
                    ) : (
                      <span className="text-[10.5px] bg-neutral-900 text-white font-bold px-2 py-1 rounded-full uppercase tracking-wider border border-white/5 whitespace-nowrap">
                        {tx("Ausente", "Absent")}
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Inactividad Alertas */}
      {inactiveAthletes.length > 0 && (
        <div className="bg-neutral-900/50 border border-white/15 p-3 rounded-2xl flex items-start gap-2.5">
          <AlertTriangle className="text-white shrink-0 mt-0.5" size={16} />
          <div className="flex flex-col">
            <span className="text-white text-xs font-bold">
              {tx("Atletas sin actividad esta semana", "Inactive athletes this week")}
            </span>
            <p className="text-[10.5px] text-white mt-0.5">
              {tx(
                "Los siguientes arqueros no han registrado tiros en los últimos 7 días:",
                "The following archers have not logged shots in the past 7 days:"
              )}
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {inactiveAthletes.map((ath) => (
                <button
                  key={ath.uid}
                  onClick={() => onViewAthlete(ath)}
                  className="text-[10.5px] bg-white text-black hover:bg-neutral-200 border border-white px-2.5 py-0.5 rounded-full font-black transition cursor-pointer"
                >
                  {ath.fullName} →
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Feed de Actividad Reciente */}
      <div className="bg-neutral-900/40 backdrop-blur-md p-4 rounded-3xl border border-white/10 flex flex-col gap-3">
        <h4 className="text-white text-xs font-black uppercase tracking-wider">
          {tx("Actividad Reciente del Equipo", "Recent Team Activity")}
        </h4>

        <div className="flex flex-col gap-3 mt-1 relative before:absolute before:start-3.5 before:top-2.5 before:bottom-2.5 before:w-[1px] before:bg-white/10">
          {recentActivities.length === 0 ? (
            <p className="text-[11.6px] text-white text-center py-2">
              {tx("No hay actividad reciente registrada.", "No recent activity logged yet.")}
            </p>
          ) : (
            recentActivities.map((act) => {
              const actTime = act.updatedAt || act.timestamp || Date.now();
              const dateStr = formatRegionalDate(actTime, language, {
                day: "numeric",
                month: "short"
              });
              const liveArrows = getSafeActivityArrows(act);

              return (
                <div key={act.id || act.uid} className="flex gap-3 relative">
                  {/* Timeline dot */}
                  <div
                    className={`w-7 h-7 rounded-full bg-[#0D0F12] border flex items-center justify-center z-10 shrink-0 ${
                      act.isDraft
                        ? "border-emerald-500/40 text-emerald-400"
                        : "border-white/10 text-cyan-neon"
                    }`}
                  >
                    <Target size={12} />
                  </div>

                  <div className="flex-1 flex flex-col">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="text-white text-xs font-bold leading-tight break-words">
                          {act.userName || t("roleAthlete")}
                        </span>
                        {act.isDraft && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 font-black uppercase tracking-wider shrink-0">
                            ● {tx("EN VIVO", "LIVE")}
                          </span>
                        )}
                      </div>
                      <span className="text-[9.3px] text-white font-bold uppercase shrink-0">
                        {dateStr}
                      </span>
                    </div>
                    <p className="text-[11.6px] text-white mt-0.5 tabular-nums">
                      {act.isDraft ? (
                        <span>
                          {tx("Tirando sesión en vivo", "Shooting live session")} (
                          {isEs
                            ? act.format || act.practiceType || t("practicePractice")
                            : act.format
                            ? formatSessionFormat(act.format)
                            : formatPracticeType(act.practiceType, t("practicePractice"))}
                          ) ·{" "}
                          <span className="text-emerald-400 font-extrabold">
                            {getSessionScore(act) > 0 ? `${getSessionScore(act)} pts · ` : ""}
                            {liveArrows} {t("arrowsLabel")}
                          </span>
                        </span>
                      ) : act.isDuel ? (
                        <span>
                          {tx("Completó un Duelo con", "Completed a Duel vs")}{" "}
                          <span className="text-cyan-neon font-extrabold">{act.opponent}</span> ·{" "}
                          <span
                            className={
                              act.outcome === "win"
                                ? "text-cyan-neon font-black"
                                : act.outcome === "loss"
                                ? "text-red-rival font-black"
                                : "text-yellow-gold font-black"
                            }
                          >
                            {act.outcome === "win"
                              ? tx("Ganó", "Won")
                              : act.outcome === "loss"
                              ? tx("Perdió", "Lost")
                              : tx("Empató", "Tied")}
                          </span>
                        </span>
                      ) : isAnalysisOnlySession(act) ? (
                        <span>
                          {tx("Registró sesión de", "Logged")}{" "}
                          <span className="text-white font-bold">{t("navAnalysis")}</span> ·{" "}
                          <span className="text-cyan-neon font-extrabold tabular-nums">
                            {liveArrows} {t("arrowsLabel")}
                            {act?.biometrics?.avgStabilityPct
                              ? ` · ${act.biometrics.avgStabilityPct}%`
                              : ""}
                          </span>
                        </span>
                      ) : isVolumeSession(act) ? (
                        <span>
                          {tx("Registró sesión de", "Logged")}{" "}
                          <span className="text-white font-bold">{t("practiceVolume")}</span> ·{" "}
                          <span className="text-cyan-neon font-extrabold">
                            {liveArrows} {t("arrowsLabel")}
                          </span>
                        </span>
                      ) : (
                        <span>
                          {tx("Registró sesión de", "Logged")}{" "}
                          <span className="text-white font-bold">{formatPracticeType(act.practiceType)}</span> (
                          {formatSessionFormat(act.format)}) ·{" "}
                          <span className="text-cyan-neon font-extrabold">
                            {getSessionScore(act)} pts
                          </span>
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Programar Control Botón */}
      <button
        onClick={() => onNavigate("CALENDAR")}
        className="w-full py-4 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs tracking-wider uppercase transition-all cursor-pointer flex justify-center items-center gap-2"
      >
        <Calendar size={14} />
        <span>{tx("Programar Control en Calendario", "Schedule Control on Calendar")}</span>
      </button>
    </div>
  );
}
