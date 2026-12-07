"use client";

import React, { useState, useEffect } from "react";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  getLocalISODate,
  formatRegionalDate,
  formatShootingDistance,
  LANG_TO_BCP47,
  toStandardLangCode
} from "@/lib/i18n/regionalUtils";
import { UserProfile } from "@/lib/authService";
import { 
  getLocalSessions, 
  getLocalEvents, 
  saveLocalEvent, 
  deleteLocalEvent, 
  generateResilientId, 
  addToSyncQueue, 
  CalendarEvent,
  getLocalMacrocycles,
  saveLocalMacrocycle,
  deleteLocalMacrocycle,
  getLocalSetting,
  isFictitiousUser,
  isFictitiousSession
} from "@/lib/db/indexedDB";
import { getSessionArrows } from "@/lib/scoring/sessionMetrics";
import { Macrocycle, MacrocyclePhase, PHASE_CONFIG, SyncedCalendarEvent } from "@/lib/db/macrocycleTypes";
import { syncCycleToMonthCalendar, getRecommendedFocusPoints, saveDailyEntriesToCalendar, syncEntireMacrocycleToCalendar, unlinkAndPurgePlan, SyncCycleSummary } from "@/lib/cycleCalendarSync";
import dynamic from "next/dynamic";
import { showOledAlert, showOledConfirm } from "@/lib/oledDialog";
import { registerModalDismiss } from "@/lib/navigation/backNavigation";

const PlanImporterModal = dynamic(() => import("@/components/planning/PlanImporterModal"), {
  ssr: false
});
import { 
  ArrowLeft, 
  ChevronLeft, 
  ChevronRight, 
  Calendar as CalendarIcon, 
  Award, 
  Plus, 
  Trash2, 
  Edit, 
  Lock, 
  X, 
  Clock,
  Target,
  CheckCircle2,
  Shield,
  Flame,
  ArrowRight,
  Info,
  RefreshCw,
  Edit2,
  FileSpreadsheet,
  UploadCloud,
  ClipboardPaste,
  Download,
  AlertCircle,
  Unlink,
  UserMinus,
  User,
  Users,
  Search
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface CalendarViewProps {
  user: UserProfile;
  onBack: () => void;
  onNavigate?: (screen: any) => void;
  coachViewMode?: boolean;
}

export default function CalendarView({ user, onBack, onNavigate, coachViewMode = false }: CalendarViewProps) {
  const { language, unitSystem, t, tx } = useLanguage();
  const isEs = language === "es";
  const hasCoachRole =
    user.role === "coach" ||
    user.role === "team_admin_coach" ||
    user.role === "team_admin" ||
    user.role === "superadmin";
  const isCoach = Boolean(coachViewMode || hasCoachRole);
  const canonicalClubId =
    user.clubId && user.clubId !== "CLB-DEMO" ? user.clubId : `CLB-${user.uid}`;

  const [sessions, setSessions] = useState<any[]>([]);
  const [events, setEvents] = useState<SyncedCalendarEvent[]>([]);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [attendanceRate, setAttendanceRate] = useState(0);
  const [trainedDaysCount, setTrainedDaysCount] = useState(0);
  const [macrocycles, setMacrocycles] = useState<Macrocycle[]>([]);
  const [selectedMacrocycleId, setSelectedMacrocycleId] = useState<string>("ALL");
  const [eventSearchTerm, setEventSearchTerm] = useState<string>("");

  // Vista tipo Google Calendar: "month" (Cuadrícula) | "agenda" (Lista corrida día por día)
  const [calendarViewMode, setCalendarViewMode] = useState<"month" | "agenda">("month");
  const [agendaShowEmptyDays, setAgendaShowEmptyDays] = useState<boolean>(false);

  // Day Selection Modal (Athlete & Coach Daily Assignment Inspection)
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [showDayModal, setShowDayModal] = useState(false);

  // Cycle Sync Modal for Coach
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncMacroId, setSyncMacroId] = useState<string>("");
  const [isSyncing, setIsSyncing] = useState(false);

  // Edit / Add Daily Agenda Modal (Coach & Student)
  const [showAssignmentModal, setShowAssignmentModal] = useState(false);
  const [assignmentEventId, setAssignmentEventId] = useState<string | null>(null);
  const [assignTitle, setAssignTitle] = useState("");
  const [assignLinesText, setAssignLinesText] = useState("");
  const [assignTargetArrows, setAssignTargetArrows] = useState(0);
  const [assignFocusPoint, setAssignFocusPoint] = useState("");
  const [assignNotes, setAssignNotes] = useState("");
  const [assignDate, setAssignDate] = useState("");
  const [assignEventType, setAssignEventType] = useState<"training" | "competition" | "rest">("training");
  const [assignRepeatMode, setAssignRepeatMode] = useState<
    "none" | "same_weekday" | "mwf" | "tts" | "weekdays"
  >("none");
  const [assignRecipientMode, setAssignRecipientMode] = useState<
    "all" | "selected" | "personal"
  >("all");
  const [assignSelectedAthletes, setAssignSelectedAthletes] = useState<string[]>([]);

  // Regular Event Modal State (Add / Edit)
  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit">("add");
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [description, setDescription] = useState("");
  const [eventType, setEventType] = useState<"competition" | "training" | "meeting" | "other">("training");

  // Direct Excel / Google Sheets Importer states in Calendar
  const [showImportModal, setShowImportModal] = useState(false);
  const handleOpenImportModal = () => setShowImportModal(true);

  const handleImportSuccess = async ({ macrocycle, summary }: { macrocycle: Macrocycle; summary: SyncCycleSummary }) => {
    const updatedMacros = await getLocalMacrocycles();
    setMacrocycles(updatedMacros);
    const updatedEvents = await getLocalEvents();
    setEvents(updatedEvents);

    const firstDateObj = new Date(macrocycle.startDate + "T12:00:00");
    if (!isNaN(firstDateObj.getTime())) {
      setCurrentDate(new Date(firstDateObj.getFullYear(), firstDateObj.getMonth(), 1));
    }
    setSelectedMacrocycleId(macrocycle.id);

    const assignedIds = macrocycle.assignedAthleteIds || [];
    const recipientText = isCoach
      ? assignedIds.length > 0 && macrocycle.assignmentType !== "club"
        ? assignedIds.map((id) => roster.find((r) => r.uid === id)?.fullName || id).join(", ")
        : tx("Todos los alumnos del Club", "All Club Athletes")
      : tx("Mi Calendario Personal", "My Personal Calendar");

    await showOledAlert(
      tx(
        `¡Plan "${macrocycle.name}" Vinculado con Éxito al Calendario!\n\n` +
          `• Destinatario(s): ${recipientText}\n` +
          `• Días programados: ${summary.syncedDaysCount} (${summary.trainingDaysCount} entrenamientos, ${summary.restDaysCount} descansos)\n` +
          `• Flechas totales asignadas: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
          `Toca cualquier fecha en el calendario para ver el detalle exacto de cada día.`,
        `Plan "${macrocycle.name}" Linked to Calendar!\n\n` +
          `• Recipient(s): ${recipientText}\n` +
          `• Scheduled days: ${summary.syncedDaysCount} (${summary.trainingDaysCount} training, ${summary.restDaysCount} rest)\n` +
          `• Total assigned arrows: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
          `Tap any date on the calendar to inspect each day's exact schedule.`
      )
    );
  };

  // Unlink Plan states
  const [showUnlinkModal, setShowUnlinkModal] = useState(false);
  const [macroToUnlink, setMacroToUnlink] = useState<Macrocycle | null>(null);
  const [unlinkTargetAthleteId, setUnlinkTargetAthleteId] = useState<string>("ALL");
  const [isUnlinking, setIsUnlinking] = useState(false);

  // Coach Roster & Athlete Filter states
  const [roster, setRoster] = useState<UserProfile[]>([]);
  const [selectedAthleteFilter, setSelectedAthleteFilter] = useState<string>("ALL");

  // Register Android back button / edge-swipe dismissal for all Calendar modals
  useEffect(() => {
    if (showDayModal) {
      return registerModalDismiss(() => setShowDayModal(false));
    }
  }, [showDayModal]);

  useEffect(() => {
    if (showSyncModal) {
      return registerModalDismiss(() => setShowSyncModal(false));
    }
  }, [showSyncModal]);

  useEffect(() => {
    if (showAssignmentModal) {
      return registerModalDismiss(() => setShowAssignmentModal(false));
    }
  }, [showAssignmentModal]);

  useEffect(() => {
    if (showModal) {
      return registerModalDismiss(() => setShowModal(false));
    }
  }, [showModal]);

  useEffect(() => {
    if (showUnlinkModal) {
      return registerModalDismiss(() => {
        if (!isUnlinking) {
          setShowUnlinkModal(false);
          setMacroToUnlink(null);
        }
      });
    }
  }, [showUnlinkModal, isUnlinking]);

  const canUnlinkPlan = (plan?: Macrocycle | null): boolean => {
    if (!plan) return false;
    return isCoach || plan.coachId === user.uid;
  };

  const handleRequestUnlink = (macro: Macrocycle | null) => {
    if (!macro) return;
    setMacroToUnlink(macro);
    setUnlinkTargetAthleteId("ALL");
    setShowUnlinkModal(true);
  };

  const handleConfirmUnlink = async () => {
    if (!macroToUnlink) return;
    setIsUnlinking(true);
    try {
      const targetAthlete = unlinkTargetAthleteId !== "ALL" ? unlinkTargetAthleteId : undefined;
      const res = await unlinkAndPurgePlan(macroToUnlink.id, targetAthlete);

      const updatedMacros = await getLocalMacrocycles();
      setMacrocycles(updatedMacros);
      const updatedEvents = await getLocalEvents();
      setEvents(updatedEvents);

      if (selectedMacrocycleId === macroToUnlink.id) {
        setSelectedMacrocycleId("ALL");
      }

      setShowUnlinkModal(false);
      setShowDayModal(false);
      const planName = macroToUnlink.name;
      setMacroToUnlink(null);

      await showOledAlert(
        targetAthlete 
          ? tx(
              `Se ha desvinculado al alumno del plan "${planName}" y se retiraron sus tareas del calendario.`,
              `The athlete has been unlinked from plan "${planName}" and their tasks were removed from the calendar.`
            )
          : tx(
              `El plan "${planName}" ha sido desvinculado y se eliminaron ${res.deletedEventsCount} eventos del calendario.`,
              `Plan "${planName}" has been unlinked and ${res.deletedEventsCount} events were removed from the calendar.`
            )
      );
    } catch (e) {
      console.error("Error unlinking plan:", e);
      await showOledAlert(
        tx(
          "No se pudo desvincular el plan. Intenta de nuevo.",
          "Could not unlink the plan. Please try again."
        )
      );
    } finally {
      setIsUnlinking(false);
    }
  };


  // Load Sessions, Events and Macrocycles on Mount & on db change
  useEffect(() => {
    async function loadData() {
      const activeClubId = canonicalClubId;
      let linkedAthleteUids = new Set<string>();

      if (isCoach) {
        const allUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
        const unlinkedIds = await getLocalSetting<string[]>(`unlinked_athletes_${activeClubId}`, []);
        const athletes = (allUsers || []).filter(
          (u) =>
            !isFictitiousUser(u) &&
            u.uid !== user.uid &&
            (u.coachId === user.uid ||
              (!unlinkedIds.includes(u.uid) &&
                (!u.coachId || u.coachId === user.uid) &&
                (u.clubId === activeClubId ||
                  (user.clubId && u.clubId === user.clubId) ||
                  (user.clubInviteCode && u.clubInviteCode === user.clubInviteCode))))
        );
        setRoster(athletes);
        linkedAthleteUids = new Set(athletes.map((a) => a.uid));
      }

      const sessionList = await getLocalSessions();
      const filteredSessions = sessionList.filter((s) => {
        if (isFictitiousSession(s, s.id) || s.isDraft || s.isDuel || s.deletedByArcher === true) {
          return false;
        }
        const sUid = s.userId || s.userUid;
        if (!isCoach) {
          return sUid === user.uid;
        }
        return sUid === user.uid || linkedAthleteUids.has(sUid) || (activeClubId && s.clubId === activeClubId);
      });
      setSessions(filteredSessions);
      
      const eventList = (await getLocalEvents()) as SyncedCalendarEvent[];
      const cleanEvents: SyncedCalendarEvent[] = [];
      const badMacroIds = new Set<string>(["MAC-DEMO-1"]);
      for (const ev of eventList) {
        const itemsText = (ev.dailyItems || []).join(" ");
        const fullDesc = `${ev.title || ""} ${ev.description || ""} ${ev.coachNotes || ""} ${ev.phaseName || ""} ${itemsText}`.toLowerCase();
        const isBadEvent = ev.macrocycleId === "MAC-DEMO-1" ||
          fullDesc.includes("indoor 2026") ||
          fullDesc.includes("preparación indoor") ||
          fullDesc.includes("preparacion indoor") ||
          fullDesc.includes("offline mode active") ||
          fullDesc.includes("connect to the internet") ||
          fullDesc.includes("15 min calentamiento con liga") ||
          fullDesc.includes("core y estabilidad") ||
          fullDesc.includes("actividad 1 (tiro / distancia)") ||
          fullDesc.includes("actividad 2 (técnica / liga)") ||
          fullDesc.includes("volumen técnico 70m");

        if (isBadEvent) {
          if (ev.macrocycleId) badMacroIds.add(ev.macrocycleId);
          await deleteLocalEvent(ev.id);
        } else {
          // Limpiar cualquier texto de enfoque o notas inventado previamente por IA/plantilla
          let changed = false;
          if (ev.focusPoints && ev.focusPoints.length > 0) {
            const cleaned = ev.focusPoints.filter((pt) => {
              const ptl = pt.toLowerCase();
              return !(
                ptl.includes("ejecución técnica") ||
                ptl.includes("ejecucion tecnica") ||
                ptl.includes("postura de tiro") ||
                ptl.includes("ritmo y respiración") ||
                ptl.includes("ritmo y respiracion") ||
                ptl.includes("cumplimiento del objetivo asignado") ||
                ptl.includes("descanso neuromuscular") ||
                ptl.includes("estiramiento ligero") ||
                ptl.includes("consistencia técnica") ||
                ptl.includes("consistencia tecnica") ||
                ptl.includes("postura olímpica") ||
                ptl.includes("postura olimpica") ||
                ptl.includes("ritmo constante por flecha")
              );
            });
            if (cleaned.length !== ev.focusPoints.length) {
              ev.focusPoints = cleaned;
              changed = true;
            }
          }

          if (ev.coachNotes) {
            const cnl = ev.coachNotes.toLowerCase();
            if (
              cnl.includes("postura olímpica y ritmo constante") ||
              cnl.includes("postura olimpica y ritmo constante") ||
              cnl.includes("asimilar las cargas de tiro") ||
              (cnl.includes("cumplir las") && cnl.includes("flechas asignadas"))
            ) {
              ev.coachNotes = "";
              changed = true;
            }
          }

          if (ev.description) {
            const dsl = ev.description.toLowerCase();
            if (
              dsl.includes("asignación del entrenador para la etapa") ||
              dsl.includes("asignacion del entrenador para la etapa") ||
              dsl.includes("día de recuperación física y neuromuscular") ||
              dsl.includes("dia de recuperacion fisica y neuromuscular")
            ) {
              ev.description = "";
              changed = true;
            }
          }

          if (changed) {
            await saveLocalEvent(ev.id, ev);
          }
          cleanEvents.push(ev);
        }
      }
      setEvents(cleanEvents);

      const macroList = await getLocalMacrocycles();
      const cleanMacroList: Macrocycle[] = [];
      for (const mac of macroList) {
        const lowerName = (mac.name || "").trim().toLowerCase();
        const hasTestUid = (mac.assignedAthleteIds || []).some((id: string) =>
          id.startsWith("qNEkEf15NKZABcadQ0l")
        );
        const isTestSheetsPlan =
          (lowerName === "plan google sheets" &&
            (mac.startDate === "2026-10-01" || (mac.volumeGoal || 0) === 0 || hasTestUid)) ||
          hasTestUid;
        const isIndoorDemo =
          badMacroIds.has(mac.id) ||
          mac.id === "MAC-DEMO-1" ||
          isTestSheetsPlan ||
          lowerName.includes("indoor 2026") ||
          lowerName.includes("preparación indoor") ||
          lowerName.includes("preparacion indoor") ||
          lowerName.includes("offline mode active") ||
          lowerName.includes("connect to the internet");
        if (isIndoorDemo) {
          await unlinkAndPurgePlan(mac.id);
        } else {
          const belongsToScope =
            mac.coachId === user.uid ||
            (activeClubId && mac.clubId === activeClubId) ||
            (user.clubId && mac.clubId === user.clubId) ||
            (mac.assignedAthleteIds && mac.assignedAthleteIds.includes(user.uid));
          if (belongsToScope) {
            cleanMacroList.push(mac);
          }
        }
      }
      setMacrocycles(cleanMacroList);
      if (cleanMacroList.length > 0) {
        setSyncMacroId((prev) => prev || cleanMacroList[0].id);
      }
    }
    loadData();

    const handleDbChange = (e: any) => {
      const targetStores = ["sessions_local", "calendar_events", "macrocycles_local"];
      if (targetStores.includes(e.detail?.store)) {
        loadData();
      }
    };

    window.addEventListener("local-db-change", handleDbChange);
    return () => {
      window.removeEventListener("local-db-change", handleDbChange);
    };
  }, [canonicalClubId, isCoach, user]);

  const getPhaseOnDate = (dateStr: string) => {
    let filteredMacros = selectedMacrocycleId === "ALL" 
      ? macrocycles 
      : macrocycles.filter(m => m.id === selectedMacrocycleId);

    if (isCoach && selectedAthleteFilter !== "ALL") {
      filteredMacros = filteredMacros.filter((m) =>
        m.assignmentType === "club" ||
        !m.assignedAthleteIds ||
        m.assignedAthleteIds.length === 0 ||
        m.assignedAthleteIds.includes(selectedAthleteFilter)
      );
    } else if (!isCoach) {
      filteredMacros = filteredMacros.filter((m) =>
        (m.assignedAthleteIds && m.assignedAthleteIds.includes(user.uid)) ||
        (Boolean(user.clubId) &&
          m.clubId === user.clubId &&
          (m.assignmentType === "club" || !m.assignedAthleteIds || m.assignedAthleteIds.length === 0))
      );
    }

    for (const macro of filteredMacros) {
      const phase = macro.phases?.find((p: any) => dateStr >= p.startDate && dateStr <= p.endDate);
      if (phase) {
        return { phase, macroName: macro.name, macrocycle: macro };
      }
    }
    return null;
  };

  // Compute attendance stats based on current month sessions
  useEffect(() => {
    const y = currentDate.getFullYear();
    const m = currentDate.getMonth();

    const monthSessions = sessions.filter((s) => {
      const date = new Date(s.timestamp);
      return date.getFullYear() === y && date.getMonth() === m;
    });

    const uniqueDaysTrained = new Set(
      monthSessions.map((s) => new Date(s.timestamp).getDate())
    ).size;

    const targetSessions = 12;
    const rate = Math.min(100, Math.round((uniqueDaysTrained / targetSessions) * 100));
    setTrainedDaysCount(uniqueDaysTrained);
    setAttendanceRate(rate);
  }, [currentDate, sessions]);

  // Calendar calculations
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const firstDayOfMonth = new Date(year, month, 1).getDay();
  // Start week on Sunday: 0 (Sun) through 6 (Sat)
  const startOffset = firstDayOfMonth;

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();

  const activeLocale =
    LANG_TO_BCP47[language] || LANG_TO_BCP47[toStandardLangCode(language)] || "en-US";
  const rawMonthOnly = formatRegionalDate(currentDate, language, {
    month: "long"
  });
  const monthName = `${rawMonthOnly.charAt(0).toUpperCase()}${rawMonthOnly.slice(1)} ${year}`;

  const nextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1));
  };

  const prevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1));
  };

  // Filter events that belong to the user's club or were created by the user or are assigned directly
  const visibleEvents = events.filter((e) => {
    // If filtering by specific macrocycle:
    if (selectedMacrocycleId !== "ALL" && e.macrocycleId && e.macrocycleId !== selectedMacrocycleId) {
      return false;
    }

    if (isCoach) {
      // Coach athlete filter:
      if (selectedAthleteFilter !== "ALL") {
        if (e.assignedAthleteIds && e.assignedAthleteIds.length > 0) {
          return e.assignedAthleteIds.includes(selectedAthleteFilter);
        }
        return Boolean(
          e.clubId === canonicalClubId ||
          (user.clubId && e.clubId === user.clubId) ||
          e.createdByUid === user.uid
        );
      }

      if (e.clubId === canonicalClubId || (user.clubId && e.clubId === user.clubId)) return true;
      if (e.createdByUid === user.uid) return true;
      return false;
    }

    // Archer (Student): allow direct assignment regardless of legacy clubId mismatch, OR club-wide events
    if (e.createdByUid === user.uid) return true;
    if (e.assignedAthleteIds && e.assignedAthleteIds.includes(user.uid)) return true;
    if (
      user.clubId &&
      e.clubId === user.clubId &&
      (!e.assignedAthleteIds || e.assignedAthleteIds.length === 0)
    ) {
      return true;
    }
    return false;
  });

  // Filter visible events to show in list (current month + optional search filter)
  const monthEvents = visibleEvents
    .filter((e) => {
      const date = new Date(e.date + "T00:00:00");
      if (date.getFullYear() !== year || date.getMonth() !== month) return false;
      if (eventSearchTerm.trim()) {
        const q = eventSearchTerm.trim().toLowerCase();
        const hay = `${e.title || ""} ${e.description || ""} ${(e.dailyItems || []).join(" ")} ${
          e.phaseName || ""
        }`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Helper to check if a specific day has an training session registered
  const hasSessionOnDay = (day: number): boolean => {
    return sessions.some((s) => {
      if (isCoach && selectedAthleteFilter !== "ALL" && selectedAthleteFilter !== "CLUB_ONLY") {
        if ((s.userId || s.userUid) !== selectedAthleteFilter) return false;
      }
      const d = new Date(s.timestamp);
      return d.getFullYear() === year && d.getMonth() === month && d.getDate() === day;
    });
  };

  // Get sessions on a date string YYYY-MM-DD (using local timezone so evening sessions stay on the correct day)
  const getSessionsOnDate = (dateStr: string) => {
    return sessions.filter((s) => {
      if (isCoach && selectedAthleteFilter !== "ALL" && selectedAthleteFilter !== "CLUB_ONLY") {
        if ((s.userId || s.userUid) !== selectedAthleteFilter) return false;
      }
      const d = new Date(s.timestamp);
      const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return dStr === dateStr;
    });
  };

  // Calculate arrows shot on a date
  const getArrowsShotOnDate = (dateStr: string) => {
    const daySessions = getSessionsOnDate(dateStr);
    return daySessions.reduce((total, s) => total + getSessionArrows(s), 0);
  };

  // Get events on a specific day
  const getEventsOnDay = (day: number): CalendarEvent[] => {
    const dayStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return visibleEvents.filter((e) => e.date === dayStr);
  };

  // Render days array
  const cells = [];

  // Previous month filler cells
  for (let i = startOffset - 1; i >= 0; i--) {
    cells.push({
      day: prevMonthDays - i,
      isCurrentMonth: false,
      hasSession: false,
      dayEvents: [] as CalendarEvent[]
    });
  }

  // Current month cells
  for (let i = 1; i <= daysInMonth; i++) {
    cells.push({
      day: i,
      isCurrentMonth: true,
      hasSession: hasSessionOnDay(i),
      dayEvents: getEventsOnDay(i)
    });
  }

  // Next month filler cells to complete 42 cells grid (6 weeks)
  const remaining = 42 - cells.length;
  for (let i = 1; i <= remaining; i++) {
    cells.push({
      day: i,
      isCurrentMonth: false,
      hasSession: false,
      dayEvents: [] as CalendarEvent[]
    });
  }

  const daysOfWeek =
    isEs
      ? ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sa"]
      : language === "en"
      ? ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
      : Array.from({ length: 7 }, (_, i) => {
          try {
            const d = new Date(2026, 10, 1 + i, 12, 0, 0);
            if (/^(ar|iw|he|ko|ja|zh)/i.test(language)) {
              return d.toLocaleDateString(activeLocale, { weekday: "narrow" }).replace(/\.$/, "");
            }
            return d
              .toLocaleDateString(activeLocale, { weekday: "short" })
              .replace(/\.$/, "")
              .slice(0, 3);
          } catch {
            return ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][i];
          }
        });

  // Helper to calculate countdown
  const getDaysRemaining = (eventDateStr: string): { text: string; colorClass: string; isPast: boolean } => {
    const evDate = new Date(eventDateStr + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const diffTime = evDate.getTime() - today.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays === 0) {
      return { 
        text: language === "es" ? "Hoy" : "Today", 
        colorClass: "text-yellow-gold bg-yellow-gold/10 border-yellow-gold/25 shadow-sm", 
        isPast: false 
      };
    } else if (diffDays === 1) {
      return { 
        text: language === "es" ? "Mañana" : "Tomorrow", 
        colorClass: "text-cyan-neon bg-cyan-neon/10 border-cyan-neon/20 shadow-sm", 
        isPast: false 
      };
    } else if (diffDays > 1) {
      return { 
        text: language === "es" ? `En ${diffDays} días` : `In ${diffDays} days`, 
        colorClass: "text-cyan-neon bg-cyan-neon/10 border-cyan-neon/20", 
        isPast: false 
      };
    } else if (diffDays === -1) {
      return { 
        text: language === "es" ? "Ayer" : "Yesterday", 
        colorClass: "text-white bg-neutral-900 border-neutral-800", 
        isPast: true 
      };
    } else {
      return { 
        text: language === "es" ? `Hace ${Math.abs(diffDays)} días` : `${Math.abs(diffDays)} days ago`, 
        colorClass: "text-white bg-neutral-900 border-neutral-800", 
        isPast: true 
      };
    }
  };

  const getLocalizedEventType = (type?: string, isRestDay?: boolean) => {
    if (isRestDay) return tx("Descanso", "Rest");
    switch (type) {
      case "competition":
        return tx("Torneo", "Tournament");
      case "training":
        return tx("Entrenamiento", "Training");
      case "meeting":
        return tx("Reunión", "Meeting");
      default:
        return tx("Otro", "Other");
    }
  };

  const getEventBadgeColor = (type: string, isRestDay?: boolean) => {
    if (isRestDay) {
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/30";
    }
    switch (type) {
      case "competition":
        return "bg-white text-black border-white";
      case "training":
        return "bg-cyan-neon/15 text-cyan-neon border-cyan-neon/20";
      case "meeting":
        return "bg-yellow-gold/15 text-yellow-gold border-yellow-gold/25";
      default:
        return "bg-cyan-neon/15 text-cyan-neon border-cyan-neon/20";
    }
  };

  const getEventDotColor = (type: string, isRestDay?: boolean) => {
    if (isRestDay) return "bg-emerald-400";
    switch (type) {
      case "competition": return "bg-red-rival";
      case "training": return "bg-cyan-neon";
      case "meeting": return "bg-yellow-gold";
      default: return "bg-cyan-neon";
    }
  };

  // Day Cell Tap Handler -> Opens Day Detail Inspection Modal
  const handleDayClick = (dateStr: string) => {
    setSelectedDay(dateStr);
    setShowDayModal(true);
  };

  // Coach Sync Cycle to Calendar Handler
  const handleSyncCycleToMonth = async () => {
    const macro = macrocycles.find((m) => m.id === syncMacroId) || macrocycles[0];
    if (!macro) {
      await showOledAlert(
        tx(
          "No hay ningún ciclo disponible para sincronizar.",
          "No training cycle available to sync."
        )
      );
      return;
    }

    setIsSyncing(true);
    try {
      const summary = await syncCycleToMonthCalendar(macro, year, month, user, { lang: language });
      
      // Reload events
      const updatedEvents = await getLocalEvents();
      setEvents(updatedEvents);
      setShowSyncModal(false);

      await showOledAlert(
        tx(
          `¡Calendario Sincronizado con Éxito!\n\n` +
            `• Plan: ${summary.macrocycleName}\n` +
            `• Mes: ${summary.monthName} ${summary.year}\n` +
            `• Días planificados: ${summary.syncedDaysCount} (${summary.trainingDaysCount} entrenamientos, ${summary.restDaysCount} descansos)\n` +
            `• Flechas totales asignadas: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
            `Tus arqueros ahora pueden entrar a cada día y ver exactamente lo que les asignaste.`,
          `Calendar Synced Successfully!\n\n` +
            `• Plan: ${summary.macrocycleName}\n` +
            `• Month: ${summary.monthName} ${summary.year}\n` +
            `• Planned days: ${summary.syncedDaysCount} (${summary.trainingDaysCount} training, ${summary.restDaysCount} rest)\n` +
            `• Total assigned arrows: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
            `Your archers can now open each day and view their exact assignments.`
        )
      );
    } catch (err) {
      console.error("Error syncing cycle:", err);
      await showOledAlert(
        tx(
          "Hubo un error al sincronizar el ciclo con el calendario.",
          "An error occurred while syncing the cycle to the calendar."
        )
      );
    } finally {
      setIsSyncing(false);
    }
  };

  // Coach & Student: Edit or Create Daily Agenda (Propuesta 1)
  const handleOpenEditAssignment = (event: CalendarEvent) => {
    setAssignmentEventId(event.id);
    setAssignDate(event.date);
    setAssignTitle(event.title || "");
    setAssignTargetArrows(event.targetArrows || 0);
    setAssignEventType(
      event.isRestDay
        ? "rest"
        : event.type === "competition"
        ? "competition"
        : "training"
    );

    const existingItems =
      event.dailyItems && event.dailyItems.length > 0
        ? event.dailyItems
        : [
            event.title,
            ...(event.focusPoints || []),
            event.coachNotes || event.description || ""
          ]
            .map((s) => (s || "").trim())
            .filter(Boolean);

    setAssignLinesText(existingItems.join("\n"));
    setAssignFocusPoint("");
    setAssignNotes("");
    setAssignRepeatMode("none");

    if (!isCoach) {
      setAssignRecipientMode("personal");
      setAssignSelectedAthletes([user.uid]);
    } else if (event.assignedAthleteIds && event.assignedAthleteIds.length > 0) {
      if (event.assignedAthleteIds.length === 1 && event.assignedAthleteIds[0] === user.uid) {
        setAssignRecipientMode("personal");
      } else {
        setAssignRecipientMode("selected");
        setAssignSelectedAthletes(event.assignedAthleteIds);
      }
    } else {
      setAssignRecipientMode("all");
      setAssignSelectedAthletes([]);
    }

    setShowAssignmentModal(true);
  };

  const handleOpenCreateAssignment = (dateStr: string, _phaseInfo?: any) => {
    setAssignmentEventId(null);
    setAssignDate(dateStr);
    setAssignTitle("");
    setAssignLinesText("");
    setAssignTargetArrows(0);
    setAssignEventType("training");
    setAssignFocusPoint("");
    setAssignNotes("");
    setAssignRepeatMode("none");

    if (!isCoach) {
      setAssignRecipientMode("personal");
      setAssignSelectedAthletes([user.uid]);
    } else if (selectedAthleteFilter !== "ALL") {
      setAssignRecipientMode("selected");
      setAssignSelectedAthletes([selectedAthleteFilter]);
    } else {
      setAssignRecipientMode("all");
      setAssignSelectedAthletes([]);
    }

    setShowAssignmentModal(true);
  };

  const toggleAssignAthlete = (uid: string) => {
    setAssignSelectedAthletes((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleDeleteDailyAssignment = async (evId?: string | null, askConfirm = false) => {
    const targetId = evId || assignmentEventId;
    if (!targetId) return;
    if (askConfirm) {
      const confirmed = await showOledConfirm(
        tx(
          "¿Borrar únicamente las actividades programadas para este día?",
          "Delete only the activities scheduled for this day?"
        ),
        { confirmLabel: tx("Borrar este día", "Delete this day") }
      );
      if (!confirmed) return;
    }
    await deleteLocalEvent(targetId);
    await addToSyncQueue({
      id: generateResilientId("TXN"),
      collection: "calendar_events",
      operation: "DELETE",
      payloadId: targetId,
      payload: {},
      timestamp: Date.now()
    });
    const refreshedEvents = await getLocalEvents();
    setEvents(refreshedEvents);
    setShowAssignmentModal(false);
  };

  const toggleEventTaskCompletion = async (
    ev: SyncedCalendarEvent,
    itemIdx: number,
    totalItemsCount: number
  ) => {
    const targetUid =
      isCoach && selectedAthleteFilter !== "ALL" ? selectedAthleteFilter : user.uid;
    const currentCompleted = !isCoach
      ? ev.completedByAthlete?.[user.uid] ?? ev.completedItems ?? []
      : ev.completedByAthlete?.[targetUid] ??
        (targetUid === user.uid ? ev.completedItems ?? [] : []);

    const nextCompleted = currentCompleted.includes(itemIdx)
      ? currentCompleted.filter((i) => i !== itemIdx)
      : [...currentCompleted, itemIdx];

    const nextCompletedByAthlete: Record<string, number[]> = {
      ...(ev.completedByAthlete || {}),
      [targetUid]: nextCompleted
    };

    const updatedAt = Date.now();
    const updatedEv: SyncedCalendarEvent = {
      ...ev,
      completedItems:
        !isCoach || targetUid === user.uid ? nextCompleted : ev.completedItems || [],
      completedByAthlete: nextCompletedByAthlete,
      isCompleted: totalItemsCount > 0 && nextCompleted.length >= totalItemsCount,
      updatedAt
    };

    await saveLocalEvent(updatedEv.id, updatedEv);
    setEvents((prev) => prev.map((item) => (item.id === updatedEv.id ? updatedEv : item)));

    const isAthleteSelfChecklistOnly = !isCoach && ev.createdByUid !== user.uid;
    await addToSyncQueue({
      id: generateResilientId("TXN"),
      collection: "calendar_events",
      operation: "UPDATE",
      payloadId: updatedEv.id,
      payload: isAthleteSelfChecklistOnly
        ? {
            id: updatedEv.id,
            athleteChecklistUid: user.uid,
            athleteChecklistItems: nextCompleted,
            updatedAt
          }
        : {
            id: updatedEv.id,
            completedItems: updatedEv.completedItems,
            completedByAthlete: updatedEv.completedByAthlete,
            updatedAt
          },
      timestamp: updatedAt
    });

    import("@/lib/db/syncManager")
      .then(({ runSync }) => runSync())
      .catch(() => {});
  };

  const handleSaveDailyAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignDate) return;

    const rawItems = assignLinesText
      .split(/\r?\n|\s*;\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    const isRestSelected = assignEventType === "rest";
    const effectiveTargetArrows = isRestSelected ? 0 : assignTargetArrows;
    const cleanItems =
      rawItems.length > 0
        ? rawItems
        : isRestSelected
        ? [tx("Descanso", "Rest Day")]
        : [];

    if (cleanItems.length === 0 && effectiveTargetArrows <= 0) {
      await showOledAlert(
        tx(
          "Escribe al menos una actividad para este día.",
          "Enter at least one activity for this day."
        )
      );
      return;
    }

    if (isCoach && assignRecipientMode === "selected" && assignSelectedAthletes.length === 0) {
      await showOledAlert(
        tx(
          "Marca al menos un alumno o selecciona 'Todos los Alumnos'.",
          "Select at least one athlete or choose 'All Athletes'."
        )
      );
      return;
    }

    const baseDateObj = new Date(assignDate + "T12:00:00");
    const targetYear = baseDateObj.getFullYear();
    const targetMonth = baseDateObj.getMonth(); // 0..11
    const baseDow = baseDateObj.getDay();
    const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();

    const targetDates: string[] = [];
    if (assignRepeatMode === "none") {
      targetDates.push(assignDate);
    } else {
      for (let d = 1; d <= daysInMonth; d++) {
        const dt = new Date(targetYear, targetMonth, d, 12, 0, 0);
        const dow = dt.getDay();
        const iso = `${targetYear}-${String(targetMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        if (assignRepeatMode === "same_weekday" && dow === baseDow) {
          targetDates.push(iso);
        } else if (assignRepeatMode === "mwf" && (dow === 1 || dow === 3 || dow === 5)) {
          targetDates.push(iso);
        } else if (assignRepeatMode === "tts" && (dow === 2 || dow === 4 || dow === 6)) {
          targetDates.push(iso);
        } else if (assignRepeatMode === "weekdays" && dow >= 1 && dow <= 5) {
          targetDates.push(iso);
        }
      }
    }

    const recipientIds: string[] = !isCoach || assignRecipientMode === "personal"
      ? [user.uid]
      : assignRecipientMode === "selected"
      ? assignSelectedAthletes
      : [];

    const isRest =
      isRestSelected ||
      (assignEventType === "training" &&
        cleanItems.length === 1 &&
        /^(descanso|libre|rest|off|día libre|dia libre|rest day)$/i.test(cleanItems[0]) &&
        effectiveTargetArrows === 0);

    const resolvedEventType: "competition" | "training" | "meeting" | "other" =
      assignEventType === "competition"
        ? "competition"
        : isRest
        ? "other"
        : "training";

    const mainTitle =
      cleanItems[0] ||
      (effectiveTargetArrows > 0
        ? `${effectiveTargetArrows} ${tx("flechas", "arrows")}`
        : resolvedEventType === "competition"
        ? tx("Torneo", "Tournament")
        : tx("Entrenamiento", "Training"));

    const defaultPhaseColor =
      resolvedEventType === "competition"
        ? "#FF3B30"
        : isRest
        ? "#4ADE80"
        : "#00A8F3";

    for (const dateIso of targetDates) {
      const existingEv =
        dateIso === assignDate && assignmentEventId
          ? events.find((ev) => ev.id === assignmentEventId)
          : undefined;
      const eventId =
        existingEv?.id || `EVT-AGENDA-${dateIso}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const updatedAssignment: SyncedCalendarEvent = {
        id: eventId,
        title: mainTitle,
        date: dateIso,
        description: cleanItems.length > 1 ? cleanItems.slice(1).join(" · ") : "",
        createdByRole: isCoach ? "coach" : "archer",
        createdByName: user.fullName || (isCoach ? "Coach" : "Arquero"),
        createdByUid: user.uid,
        clubId: isCoach
          ? canonicalClubId
          : user.clubId && user.clubId !== "CLB-DEMO"
          ? user.clubId
          : undefined,
        type: resolvedEventType,
        timestamp: Date.now(),
        macrocycleId: existingEv?.macrocycleId,
        phaseId: existingEv?.phaseId,
        phaseName: existingEv?.phaseName,
        phaseType: existingEv?.phaseType,
        phaseColor: existingEv?.phaseColor || defaultPhaseColor,
        targetArrows: effectiveTargetArrows,
        assignedAthleteIds: recipientIds,
        focusPoints: [],
        coachNotes: "",
        dailyItems: cleanItems,
        completedItems: existingEv?.completedItems || [],
        completedByAthlete: existingEv?.completedByAthlete,
        isRestDay: isRest,
        isCompleted: false
      };

      await saveLocalEvent(eventId, updatedAssignment);
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "calendar_events",
        operation: "UPDATE",
        payloadId: eventId,
        payload: updatedAssignment,
        timestamp: Date.now()
      });
    }

    const refreshedEvents = (await getLocalEvents()) as SyncedCalendarEvent[];
    setEvents(refreshedEvents);
    setShowAssignmentModal(false);

    if (selectedDay === assignDate) {
      setSelectedDay(assignDate);
    }
  };

  // Form handlers for regular events
  const handleOpenAdd = () => {
    setModalMode("add");
    setTitle("");
    setEventDate(selectedDay || getLocalISODate());
    setDescription("");
    setEventType("training");
    setShowModal(true);
  };

  const handleOpenEdit = (event: CalendarEvent) => {
    setModalMode("edit");
    setEditingEventId(event.id);
    setTitle(event.title);
    setEventDate(event.date);
    setDescription(event.description || "");
    setEventType(event.type);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || !eventDate) return;

    if (modalMode === "add") {
      const eventId = generateResilientId("EVT");
      const newEvent: SyncedCalendarEvent = {
        id: eventId,
        title,
        date: eventDate,
        description,
        type: eventType,
        createdByRole: isCoach ? "coach" : "archer",
        createdByName: user.fullName,
        createdByUid: user.uid,
        clubId: isCoach
          ? canonicalClubId
          : user.clubId && user.clubId !== "CLB-DEMO"
          ? user.clubId
          : undefined,
        timestamp: Date.now()
      };

      await saveLocalEvent(eventId, newEvent);

      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "calendar_events",
        operation: "INSERT",
        payloadId: eventId,
        payload: newEvent,
        timestamp: Date.now()
      });

      setEvents((prev) => [...prev, newEvent]);
    } else if (modalMode === "edit" && editingEventId) {
      const existing = events.find(e => e.id === editingEventId);
      if (!existing) return;

      const updatedEvent: CalendarEvent = {
        ...existing,
        title,
        date: eventDate,
        description,
        type: eventType,
        timestamp: Date.now()
      };

      await saveLocalEvent(editingEventId, updatedEvent);

      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "calendar_events",
        operation: "UPDATE",
        payloadId: editingEventId,
        payload: updatedEvent,
        timestamp: Date.now()
      });

      setEvents((prev) => prev.map((e) => (e.id === editingEventId ? updatedEvent : e)));
    }

    setShowModal(false);
  };

  const handleDelete = async (id: string) => {
    const confirmed = await showOledConfirm(
      language === "es" ? "¿Eliminar este evento?" : "Delete this event?"
    );
    if (!confirmed) return;

    await deleteLocalEvent(id);

    await addToSyncQueue({
      id: generateResilientId("TXN"),
      collection: "calendar_events",
      operation: "DELETE",
      payloadId: id,
      payload: {},
      timestamp: Date.now()
    });

    setEvents((prev) => prev.filter((e) => e.id !== id));
  };

  return (
    <div className="flex flex-col gap-3 py-3 min-h-full">
      {/* Top Header: Title on top + Full-width 2-column action bar below */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label={language === "es" ? "Volver" : "Back"}
              className="w-9 h-9 rounded-xl bg-[#0D1017] border border-white/[0.08] text-white hover:bg-white/[0.05] flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition"
            >
              <ArrowLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-white text-[18px] sm:text-[20px] font-black uppercase tracking-wide leading-tight">
                  {language === "es" ? "Calendario" : "Calendar"}
                </h2>
                {isCoach && (
                  <span className="text-[9.5px] bg-yellow-gold/15 text-yellow-gold font-black uppercase px-2 py-0.5 rounded-full border border-yellow-gold/30 shrink-0 whitespace-nowrap">
                    Coach
                  </span>
                )}
              </div>
              <p className="text-[11px] text-white/70 font-semibold uppercase tracking-wider leading-tight mt-0.5">
                {language === "es" ? "Planificación y Tareas" : "Planning & Tasks"}
              </p>
            </div>
          </div>
        </div>

        {/* Action buttons below title: symmetric 2-column layout */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleOpenImportModal}
            className="h-10 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 font-black text-[11.5px] uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition whitespace-nowrap"
            title={tx(
              "Planificar todo el mes (Tabla Día 1 al 31 o pegar de hoja de cálculo)",
              "Plan the entire month (Day 1–31 table or paste from spreadsheet)"
            )}
          >
            <FileSpreadsheet size={14} className="shrink-0" aria-hidden="true" />
            <span>{language === "es" ? "Plan de Mes" : "Month Plan"}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              handleOpenCreateAssignment(
                selectedDay || getLocalISODate(),
                null
              )
            }
            className="h-10 px-3 rounded-xl bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/35 text-cyan-neon font-black text-[11.5px] uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition whitespace-nowrap"
            title={tx("Escribir agenda para un día", "Write daily schedule")}
          >
            <Plus size={15} className="shrink-0" aria-hidden="true" />
            <span>{language === "es" ? "Nueva Agenda" : "New Agenda"}</span>
          </button>
        </div>
      </div>

      {/* Compact Month Selector + View Switcher Bar */}
      <div className="flex items-center justify-between gap-1 bg-[#0D1017] px-1.5 sm:px-2.5 py-1.5 rounded-2xl border border-white/[0.08]">
        <div className="flex items-center gap-0.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={prevMonth}
            aria-label={language === "es" ? "Mes anterior" : "Previous month"}
            className="w-9 h-9 rounded-lg text-cyan-neon hover:bg-white/5 flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <ChevronLeft size={16} aria-hidden="true" className="rtl:rotate-180" />
          </button>
          <span
            className={
              isEs
                ? "text-white font-extrabold text-[14.5px] sm:text-[16.5px] tracking-tight capitalize break-words leading-tight px-0.5 tabular-nums"
                : "min-w-0 text-white font-extrabold text-[14px] sm:text-[16px] tracking-tight capitalize break-words leading-tight px-0.5 tabular-nums"
            }
          >
            {monthName}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label={language === "es" ? "Mes siguiente" : "Next month"}
            className="w-9 h-9 rounded-lg text-cyan-neon hover:bg-white/5 flex items-center justify-center transition cursor-pointer shrink-0"
          >
            <ChevronRight size={16} aria-hidden="true" className="rtl:rotate-180" />
          </button>
        </div>

        <div className="flex items-center gap-0.5 bg-[#090B0E] p-0.5 rounded-xl border border-white/[0.08] shrink-0">
          <button
            type="button"
            onClick={() => setCalendarViewMode("month")}
            className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-[12px] font-black uppercase tracking-tight transition flex items-center gap-1 cursor-pointer ${
              calendarViewMode === "month"
                ? "bg-cyan-neon text-black shadow-sm"
                : "text-white hover:bg-white/5"
            }`}
          >
            <CalendarIcon size={11} className="shrink-0" aria-hidden="true" />
            <span>{tx("Mes", "Month")}</span>
          </button>
          <button
            type="button"
            onClick={() => setCalendarViewMode("agenda")}
            className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-[12px] font-black uppercase tracking-tight transition flex items-center gap-1 cursor-pointer ${
              calendarViewMode === "agenda"
                ? "bg-cyan-neon text-black shadow-sm"
                : "text-white hover:bg-white/5"
            }`}
          >
            <CheckCircle2 size={11} className="shrink-0" aria-hidden="true" />
            <span>{tx("Agenda", "Schedule")}</span>
          </button>
        </div>
      </div>

      {/* Macrocycle Filter & Unlink Plan Action */}
      {(macrocycles.length > 0 || (isCoach && roster.length > 0)) && (
        <div className="flex flex-col gap-2 bg-[#0D1017]/80 p-2.5 rounded-2xl border border-white/[0.06]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {macrocycles.length > 0 && (
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-[78px] shrink-0 text-[12px] text-white font-black uppercase tracking-wide">
                  Plan:
                </span>
                <select
                  value={selectedMacrocycleId}
                  onChange={(e) => setSelectedMacrocycleId(e.target.value)}
                  className="flex-1 min-w-0 bg-[#07090E] border border-white/10 rounded-xl px-2.5 py-1.5 text-white text-xs uppercase font-bold outline-none focus:border-cyan-neon break-words leading-tight cursor-pointer"
                >
                  <option value="ALL">
                    {tx("Todos los Planes", "All Plans")}
                  </option>
                  {macrocycles.map((mac) => (
                    <option key={mac.id} value={mac.id}>
                      {mac.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isCoach && roster.length > 0 && (
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-[78px] shrink-0 text-[12px] text-cyan-neon font-black uppercase tracking-wide flex items-center gap-1">
                  <User size={11} className="shrink-0" />
                  <span>{tx("Alumno:", "Athlete:")}</span>
                </span>
                <select
                  value={selectedAthleteFilter}
                  onChange={(e) => setSelectedAthleteFilter(e.target.value)}
                  className="flex-1 min-w-0 bg-[#07090E] border border-cyan-neon/30 rounded-xl px-2.5 py-1.5 text-white text-xs font-bold outline-none focus:border-cyan-neon break-words leading-tight cursor-pointer"
                >
                  <option value="ALL">{tx("Todos los Alumnos", "All Athletes")}</option>
                  {roster.map((ath) => (
                    <option key={ath.uid} value={ath.uid}>
                      {ath.fullName || ath.email}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Botón Desvincular Plan (solo coach o dueño del plan personal) */}
          {(() => {
            const currentPlan = selectedMacrocycleId !== "ALL" 
              ? macrocycles.find((m) => m.id === selectedMacrocycleId) 
              : macrocycles[0];
            if (!canUnlinkPlan(currentPlan)) return null;
            return (
              <div className="flex justify-end pt-0.5">
                <button
                  type="button"
                  onClick={() => handleRequestUnlink(currentPlan!)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-[11px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer active:scale-95 transition shadow-sm whitespace-nowrap shrink-0"
                  title={language === "es" ? "Desvincular este plan y borrar sus tareas del calendario" : "Unlink this plan"}
                >
                  <Unlink size={11} className="shrink-0" />
                  <span>{language === "es" ? "Desvincular Plan" : "Unlink Plan"}</span>
                </button>
              </div>
            );
          })()}
        </div>
      )}

      {/* VISTA 1: CUADRÍCULA DE MES (calendarViewMode === "month") */}
      {calendarViewMode === "month" ? (
        <div className="bg-neutral-900/40 p-2.5 sm:p-3 rounded-3xl border border-white/5 flex flex-col gap-2.5 sm:gap-3">
          {/* Days of week header */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center border-b border-white/5 pb-2">
            {daysOfWeek.map((day, dIdx) => (
              <div key={`${day}-${dIdx}`} className="flex items-center justify-center py-0.5">
                <span
                  className={`text-xs sm:text-sm font-black uppercase tracking-wider leading-none ${
                    dIdx === 0 ? "text-cyan-neon" : "text-white"
                  }`}
                >
                  {day}
                </span>
              </div>
            ))}
          </div>

          {/* Days Grid cells */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {cells.map((cell, idx) => {
              const isToday =
                cell.isCurrentMonth &&
                cell.day === new Date().getDate() &&
                month === new Date().getMonth() &&
                year === new Date().getFullYear();

              const cellDateStr = cell.isCurrentMonth
                ? `${year}-${String(month + 1).padStart(2, "0")}-${String(cell.day).padStart(2, "0")}`
                : "";
              
              const activePhaseInfo = cell.isCurrentMonth ? getPhaseOnDate(cellDateStr) : null;

              const coachAssignment = cell.dayEvents.find(
                (e) =>
                  e.createdByRole === "coach" ||
                  e.targetArrows !== undefined ||
                  e.macrocycleId ||
                  (e.dailyItems && e.dailyItems.length > 0)
              );

              const customStyle = coachAssignment?.phaseColor
                ? {
                    borderColor: `${coachAssignment.phaseColor}40`,
                    backgroundColor: `${coachAssignment.phaseColor}10`
                  }
                : activePhaseInfo
                ? {
                    backgroundColor: `${activePhaseInfo.phase.color}15`,
                    borderColor: `${activePhaseInfo.phase.color}35`,
                    color: activePhaseInfo.phase.color
                  }
                : {};

              const indicatorDots: Array<{ key: string; className: string; title: string }> = [];
              const hasCompetition = cell.dayEvents.some((ev) => ev.type === "competition");
              const hasRest = cell.dayEvents.some((ev) => ev.isRestDay);
              const hasTrainingOrEvent = cell.dayEvents.some(
                (ev) => ev.type !== "competition" && !ev.isRestDay
              );
              if (hasCompetition) {
                indicatorDots.push({
                  key: "comp",
                  className: "bg-red-rival",
                  title: tx("Torneo", "Tournament")
                });
              }
              if (hasTrainingOrEvent) {
                indicatorDots.push({
                  key: "train",
                  className: "bg-cyan-neon",
                  title: tx("Entrenamiento", "Training")
                });
              } else if (hasRest) {
                indicatorDots.push({
                  key: "rest",
                  className: "bg-emerald-400",
                  title: tx("Descanso", "Rest")
                });
              }
              if (cell.hasSession) {
                indicatorDots.push({
                  key: "sess",
                  className: "bg-yellow-gold",
                  title: tx("Práctica Realizada", "Completed Practice")
                });
              }
              const visibleDots = indicatorDots.slice(0, 2);

              return (
                <div
                  key={idx}
                  onClick={() => {
                    if (cell.isCurrentMonth) {
                      handleDayClick(cellDateStr);
                    }
                  }}
                  style={customStyle}
                  className={`min-h-[54px] sm:aspect-square rounded-xl p-1 sm:p-1.5 flex flex-col items-center justify-center gap-1 relative font-bold tabular-nums transition-all border overflow-hidden ${
                    !cell.isCurrentMonth
                      ? "text-white/25 border-transparent pointer-events-none"
                      : cell.hasSession && !activePhaseInfo && !coachAssignment
                      ? "bg-cyan-neon/5 text-cyan-neon border-cyan-neon/15 shadow-sm cursor-pointer hover:border-cyan-neon/50 active:scale-95"
                      : "text-white hover:bg-neutral-900/80 border-white/[0.06] cursor-pointer hover:border-cyan-neon/50 active:scale-95"
                  } ${isToday ? "border-cyan-neon bg-cyan-neon/15" : ""}`}
                  title={cell.isCurrentMonth ? tx("Toca para ver la agenda de este día", "Tap to view this day's schedule") : ""}
                >
                  <span
                    className={`text-[15px] sm:text-[16px] leading-none text-center tabular-nums ${
                      !cell.isCurrentMonth
                        ? "text-white/25 font-semibold"
                        : isToday
                        ? "text-cyan-neon font-black"
                        : "font-extrabold text-white"
                    }`}
                  >
                    {cell.day}
                  </span>

                  {cell.isCurrentMonth &&
                    coachAssignment &&
                    !coachAssignment.isRestDay &&
                    coachAssignment.targetArrows &&
                    coachAssignment.targetArrows > 0 && (
                      <span
                        style={{ color: coachAssignment.phaseColor || "#00E5FF" }}
                        className="text-[9.5px] sm:text-[10.5px] font-black leading-none whitespace-nowrap tabular-nums px-1 py-0.5 rounded bg-black/45"
                      >
                        {coachAssignment.targetArrows}
                      </span>
                    )}

                  {cell.isCurrentMonth && visibleDots.length > 0 && (
                    <div className="flex gap-1 justify-center items-center w-full">
                      {visibleDots.map((dot) => (
                        <span
                          key={dot.key}
                          className={`w-1.5 h-1.5 rounded-full ${dot.className}`}
                          title={dot.title}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* VISTA 2: AGENDA CORRIDA ESTILO GOOGLE CALENDAR (calendarViewMode === "agenda") */
        <div className="bg-neutral-900/40 p-3 sm:p-4 rounded-3xl border border-white/5 flex flex-col gap-2.5">
          {(() => {
            const currentMonthCells = cells.filter((c) => c.isCurrentMonth);
            const weekdayLabelsShort = Array.from({ length: 7 }, (_, i) => {
              try {
                const d = new Date(2026, 10, 1 + i, 12, 0, 0);
                if (!isEs && /^(ar|iw|he|ko|ja|zh)/i.test(language)) {
                  return d.toLocaleDateString(activeLocale, { weekday: "narrow" }).replace(/\.$/, "");
                }
                return new Intl.DateTimeFormat(activeLocale, { weekday: "short" })
                  .format(d)
                  .replace(/\.$/, "")
                  .toUpperCase();
              } catch {
                return ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][i];
              }
            });

            const rowsToRender = currentMonthCells.filter((c) => {
              if (agendaShowEmptyDays) return true;
              const dateIso = `${year}-${String(month + 1).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
              const isTodayCell =
                c.day === new Date().getDate() &&
                month === new Date().getMonth() &&
                year === new Date().getFullYear();
              return c.dayEvents.length > 0 || c.hasSession || isTodayCell || Boolean(getPhaseOnDate(dateIso));
            });

            if (rowsToRender.length === 0) {
              return (
                <div className="py-8 px-4 text-center flex flex-col items-center gap-3">
                  <p className="text-xs text-white font-bold">
                    {tx(
                      "No hay actividades programadas todavía en este mes.",
                      "No activities scheduled for this month yet."
                    )}
                  </p>
                  <div className="flex items-center gap-2 flex-wrap justify-center">
                    <button
                      type="button"
                      onClick={handleOpenImportModal}
                      className="px-4 py-2 rounded-xl bg-cyan-neon text-black font-black text-xs uppercase tracking-wider cursor-pointer"
                    >
                      {tx("Planificar Mes (Día 1 al 31)", "Plan Month (Day 1 to 31)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgendaShowEmptyDays(true)}
                      className="px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-white font-bold text-xs cursor-pointer"
                    >
                      {tx("Ver los días del mes para escribir", "Show month days to write")}
                    </button>
                  </div>
                </div>
              );
            }

            return rowsToRender.map((c) => {
              const dateIso = `${year}-${String(month + 1).padStart(2, "0")}-${String(c.day).padStart(2, "0")}`;
              const dtObj = new Date(year, month, c.day);
              const dowShort = weekdayLabelsShort[dtObj.getDay()];
              const isTodayCell =
                c.day === new Date().getDate() &&
                month === new Date().getMonth() &&
                year === new Date().getFullYear();

              const dayAssign = c.dayEvents.find(
                (e) =>
                  e.createdByRole === "coach" ||
                  e.targetArrows !== undefined ||
                  e.macrocycleId ||
                  (e.dailyItems && e.dailyItems.length > 0)
              );

              const itemsList: string[] = [];
              const pushItem = (txt?: string) => {
                if (!txt) return;
                const cl = txt.replace(/^actividad\s*\d*\s*(\([^)]*\))?\s*:\s*/i, "").trim();
                if (!cl || /^flechas\s*:\s*\d+/i.test(cl)) return;
                if (!itemsList.includes(cl)) itemsList.push(cl);
              };

              if (dayAssign) {
                if (dayAssign.dailyItems && dayAssign.dailyItems.length > 0) {
                  dayAssign.dailyItems.forEach((it) => pushItem(it));
                } else {
                  if (dayAssign.title) {
                    dayAssign.title.split(/\s*·\s*/).forEach((p) => pushItem(p));
                  }
                  if (dayAssign.focusPoints) {
                    dayAssign.focusPoints.forEach((fp) => pushItem(fp));
                  }
                  if (dayAssign.coachNotes) {
                    dayAssign.coachNotes.split(/\s*\|\s*|\s*·\s*/).forEach((n) => pushItem(n));
                  }
                }
              }

              const activeAgendaUid =
                isCoach && selectedAthleteFilter !== "ALL" ? selectedAthleteFilter : user.uid;
              const completedItemsForView = !isCoach
                ? dayAssign?.completedByAthlete?.[user.uid] ?? dayAssign?.completedItems ?? []
                : dayAssign?.completedByAthlete?.[activeAgendaUid] ??
                  (activeAgendaUid === user.uid ? dayAssign?.completedItems ?? [] : []);
              const completedSet = new Set<number>(completedItemsForView);

              const handleToggleAgendaItem = async (itemIdx: number) => {
                if (!dayAssign) return;
                await toggleEventTaskCompletion(dayAssign, itemIdx, itemsList.length);
              };

              const assignedTargetsForSummary =
                isCoach && dayAssign
                  ? dayAssign.assignedAthleteIds && dayAssign.assignedAthleteIds.length > 0
                    ? dayAssign.assignedAthleteIds.filter((id) => id !== user.uid)
                    : roster.map((r) => r.uid)
                  : [];
              const completedAthletesCount =
                isCoach && dayAssign && itemsList.length > 0
                  ? assignedTargetsForSummary.filter(
                      (uid) => (dayAssign.completedByAthlete?.[uid]?.length || 0) >= itemsList.length
                    ).length
                  : 0;

              return (
                <div
                  key={dateIso}
                  className={`flex items-start gap-3 p-3 rounded-2xl border transition ${
                    isTodayCell
                      ? "bg-cyan-neon/[0.07] border-cyan-neon/40"
                      : itemsList.length > 0
                      ? "bg-[#0D1017] border-white/10"
                      : "bg-neutral-950/50 border-white/[0.05]"
                  }`}
                >
                  {/* Columna Fecha estilo Google Calendar */}
                  <button
                    type="button"
                    onClick={() => handleDayClick(dateIso)}
                    className={`w-14 shrink-0 rounded-xl py-2 px-1.5 text-center border cursor-pointer transition ${
                      isTodayCell
                        ? "bg-cyan-neon text-black border-cyan-neon font-black"
                        : "bg-neutral-950 border-white/10 text-white hover:border-cyan-neon/40"
                    }`}
                  >
                    <span className="text-[10px] font-black uppercase block leading-none opacity-80">
                      {dowShort}
                    </span>
                    <span className="text-base font-black tabular-nums block leading-tight mt-0.5">
                      {c.day}
                    </span>
                  </button>

                  {/* Contenido de la Agenda de ese Día */}
                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    {itemsList.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {itemsList.map((txt, idx) => {
                          const done = completedSet.has(idx);
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => handleToggleAgendaItem(idx)}
                              className={`w-full text-start px-3 py-2 rounded-xl border flex items-start gap-2 transition cursor-pointer ${
                                done
                                  ? "bg-emerald-500/10 border-emerald-500/35 text-white"
                                  : "bg-neutral-950 border-white/10 hover:border-cyan-neon/40 text-white"
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded-md border flex items-center justify-center text-[10px] font-black shrink-0 mt-0.5 tabular-nums ${
                                  done
                                    ? "bg-emerald-400 border-emerald-400 text-black"
                                    : "bg-cyan-neon/15 border-cyan-neon/40 text-cyan-neon"
                                }`}
                              >
                                {done ? "✓" : idx + 1}
                              </span>
                              <span
                                className={`text-xs font-bold leading-snug break-words flex-1 ${
                                  done ? "line-through opacity-75" : "text-white"
                                }`}
                              >
                                {txt}
                              </span>
                            </button>
                          );
                        })}

                        <div className="flex items-center gap-3 flex-wrap ps-1">
                          {dayAssign && dayAssign.targetArrows && dayAssign.targetArrows > 0 ? (
                            <div className="flex items-center gap-1.5 text-[11px] text-cyan-neon font-black tabular-nums">
                              <Target size={12} />
                              <span>{tx("Meta:", "Goal:")} {dayAssign.targetArrows} {t("arrowsLabel")}</span>
                            </div>
                          ) : null}
                          {isCoach && assignedTargetsForSummary.length > 0 ? (
                            <div className="flex items-center gap-1.5 text-[10.5px] text-emerald-400 font-black tabular-nums">
                              <Users size={11} />
                              <span>
                                {tx("Cumplimiento:", "Completion:")} {completedAthletesCount}/{assignedTargetsForSummary.length}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <div className="py-1.5 flex items-center text-xs text-white">
                        <span>{tx("Sin actividades programadas", "No activities scheduled")}</span>
                      </div>
                    )}
                  </div>

                  {/* Botón rápido para escribir o editar ese día */}
                  <button
                    type="button"
                    onClick={() =>
                      dayAssign
                        ? handleOpenEditAssignment(dayAssign)
                        : handleOpenCreateAssignment(dateIso, null)
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-cyan-neon/15 border border-white/10 hover:border-cyan-neon/40 text-cyan-neon text-[10.5px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 cursor-pointer transition"
                  >
                    {dayAssign ? <Edit2 size={11} /> : <Plus size={12} />}
                    <span>{dayAssign ? tx("Editar", "Edit") : tx("Escribir", "Write")}</span>
                  </button>
                </div>
              );
            });
          })()}
        </div>
      )}

      {/* Fase Actual details block */}
      {(() => {
        const todayStr = getLocalISODate();
        const activePhaseInfo = getPhaseOnDate(todayStr);
        if (!activePhaseInfo) return null;

        const { phase, macroName } = activePhaseInfo;
        return (
          <div className="bg-neutral-900/40 border border-white/10 rounded-3xl p-5 flex flex-col gap-3 shadow-xl relative overflow-hidden">
            <div 
              style={{ backgroundColor: phase.color }}
              className="absolute start-0 top-0 bottom-0 w-[4px]"
            />
            <div className="flex justify-between items-start gap-2 flex-wrap">
              <div className="min-w-0 flex-1">
                <span className="text-[9.3px] font-black uppercase text-cyan-neon tracking-widest block">
                  {tx("Fase Activa Hoy", "Active Phase Today")}
                </span>
                <h4 className="text-sm font-black text-white uppercase mt-0.5 break-words leading-tight">{phase.name}</h4>
                <span className="text-[10.5px] text-white block mt-0.5 break-words leading-tight">
                  Plan: {macroName}
                </span>
              </div>
              <span 
                style={{ color: phase.color, borderColor: `${phase.color}30`, backgroundColor: `${phase.color}15` }}
                className="text-[10.5px] font-bold px-2.5 py-0.5 rounded-full border uppercase shrink-0 whitespace-nowrap tabular-nums"
              >
                {phase.startDate} — {phase.endDate}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-neutral-950/40 p-3 rounded-2xl border border-white/5 mt-1 tabular-nums">
              <div>
                <span className="text-[9.3px] text-white font-black uppercase tracking-wider block">
                  {tx("Sesiones Semanales", "Weekly Sessions")}
                </span>
                <span className="text-xs font-bold text-white mt-0.5 block">
                  {phase.weeklySessionGoal} {tx("sesiones", "sessions")}
                </span>
              </div>
              <div>
                <span className="text-[9.3px] text-white font-black uppercase tracking-wider block">
                  {tx("Volumen de Flechas", "Arrow Volume")}
                </span>
                <span className="text-xs font-bold text-cyan-neon mt-0.5 block">
                  {phase.weeklyArrowGoal} {t("arrowsLabel")}
                </span>
              </div>
            </div>

            {phase.notes && (
              <p className="text-[11.6px] text-white leading-relaxed italic border-t border-white/[0.03] pt-2.5 mt-0.5 select-text">
                &ldquo;{phase.notes}&rdquo;
              </p>
            )}

            {(() => {
              const linkedActivePlan =
                macrocycles.find((mc) => mc.id === activePhaseInfo.macrocycle?.id || mc.name === macroName) ||
                macrocycles[0];
              return (
                <div className="flex items-center justify-between border-t border-white/[0.04] pt-2.5 mt-1 gap-2">
                  <span className="text-[10.5px] text-white">
                    {canUnlinkPlan(linkedActivePlan)
                      ? tx("Plan vinculado", "Linked plan")
                      : tx("Plan asignado por Coach", "Coach-assigned plan")}
                  </span>
                  {canUnlinkPlan(linkedActivePlan) && (
                    <button
                      type="button"
                      onClick={() => handleRequestUnlink(linkedActivePlan!)}
                      className="text-[11.6px] text-black hover:bg-neutral-200 font-black uppercase tracking-wider flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white border border-white active:scale-95 transition cursor-pointer shrink-0"
                    >
                      <Unlink size={11} />
                      <span>{tx("Desvincular Plan", "Unlink Plan")}</span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        );
      })()}

      {/* Attendance Stats Widget */}
      <div className="bg-neutral-900/60 px-5 py-4 rounded-3xl border border-white/5 flex items-center justify-between gap-4">
        <div className="flex-1 flex flex-col items-start justify-center gap-1 min-w-0">
          <span className="text-[15.5px] sm:text-[16.5px] text-cyan-neon font-black uppercase tracking-[0.1em] leading-tight break-words">
            {tx("Constancia Mensual", "Monthly Attendance")}
          </span>
          <span className="text-xs text-white/85 font-bold tabular-nums">
            {trainedDaysCount} / 12 {tx("días", "days")}
          </span>
        </div>

        {/* Circular Progress SVG widget */}
        <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
          <svg className="w-16 h-16 transform -rotate-90">
            <circle
              cx="32"
              cy="32"
              r="24"
              className="stroke-neutral-800"
              strokeWidth="4"
              fill="none"
            />
            <motion.circle
              cx="32"
              cy="32"
              r="24"
              className={attendanceRate >= 75 ? "stroke-yellow-gold" : "stroke-cyan-neon"}
              strokeWidth="4"
              fill="none"
              strokeDasharray="150.8"
              initial={{ strokeDashoffset: 150.8 }}
              animate={{ strokeDashoffset: 150.8 - (150.8 * attendanceRate) / 100 }}
              transition={{ duration: 1.2, ease: "easeInOut" }}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center pt-0.5">
            <span className="text-[11.6px] font-black text-white tabular-nums">{attendanceRate}%</span>
          </div>
        </div>
      </div>

      {/* Event list */}
      <div className="flex flex-col gap-3">
        <div className="flex justify-between items-center px-1">
          <span className="text-xs text-white font-bold uppercase tracking-wider">
            {tx("Eventos de este mes", "Events this month")}
          </span>
          <span className="text-[11.6px] text-white tabular-nums">
            {monthEvents.length}{" "}
            {monthEvents.length === 1 ? tx("evento", "event") : tx("eventos", "events")}
          </span>
        </div>

        <div className="relative w-full">
          <Search
            size={14}
            className="absolute start-3.5 top-1/2 -translate-y-1/2 text-white pointer-events-none"
          />
          <input
            type="text"
            value={eventSearchTerm}
            onChange={(e) => setEventSearchTerm(e.target.value)}
            placeholder={tx(
              "Buscar tarea o evento de este mes...",
              "Search task or event this month..."
            )}
            className="w-full ps-10 pe-9 py-2 rounded-2xl bg-[#0D1017] border border-white/[0.08] focus:border-cyan-neon text-white text-xs outline-none transition placeholder:text-white/60"
          />
          {eventSearchTerm && (
            <button
              type="button"
              onClick={() => setEventSearchTerm("")}
              aria-label={tx("Limpiar búsqueda", "Clear search")}
              className="absolute end-2.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-white cursor-pointer"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-col gap-2">
          {monthEvents.length === 0 ? (
            <div className="p-8 rounded-3xl border border-white/[0.03] bg-neutral-900/20 text-center flex flex-col items-center gap-2">
              <CalendarIcon size={24} className="text-white" />
              <p className="text-xs text-white">
                {language === "es" ? "No hay eventos programados" : "No events scheduled"}
              </p>
            </div>
          ) : (
            monthEvents.map((ev) => {
              const countdown = getDaysRemaining(ev.date);
              const isCoachEvent = ev.createdByRole === "coach";
              const isOwner = ev.createdByUid === user.uid;
              const canEdit = isCoach || isOwner;

              return (
                <motion.div
                  key={ev.id}
                  layout
                  onClick={() => handleDayClick(ev.date)}
                  className="p-4 rounded-3xl border border-white/5 bg-neutral-900/40 flex flex-col gap-3 relative overflow-hidden cursor-pointer hover:border-white/15 transition"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-[10.5px] px-2 py-0.5 rounded-full border uppercase tracking-wider font-extrabold ${getEventBadgeColor(ev.type, ev.isRestDay)}`}>
                          {getLocalizedEventType(ev.type, ev.isRestDay)}
                        </span>
                        
                        {isCoachEvent && (
                          <span className="text-[10.5px] px-2 py-0.5 rounded-full border border-yellow-gold/25 text-yellow-gold bg-yellow-gold/5 uppercase tracking-wider font-extrabold flex items-center gap-1">
                            <Shield size={9} />
                            <span>{tx("Asignado por Coach", "Assigned by Coach")}</span>
                          </span>
                        )}

                        {ev.phaseName && (
                          <span 
                            style={{ color: ev.phaseColor, backgroundColor: `${ev.phaseColor}15`, borderColor: `${ev.phaseColor}30` }}
                            className="text-[10.5px] px-2 py-0.5 rounded-full border font-bold uppercase"
                          >
                            {ev.phaseName}
                          </span>
                        )}
                      </div>

                      <h4 className="text-white text-xs font-black mt-1">{ev.title}</h4>
                      
                      <div className="flex items-center gap-1 text-[10.5px] text-white">
                        <Clock size={10} />
                        <span>
                          {formatRegionalDate(ev.date, language, {
                            weekday: "short",
                            day: "numeric",
                            month: "short"
                          })}
                        </span>
                        {ev.createdByName && (
                          <span>· {tx("Por", "By")} {ev.createdByName}</span>
                        )}
                      </div>
                    </div>

                    {/* Countdown Badge */}
                    <span className={`text-[11.6px] px-2.5 py-1 rounded-xl font-extrabold uppercase border shrink-0 whitespace-nowrap ${countdown.colorClass}`}>
                      {countdown.text}
                    </span>
                  </div>

                  {ev.description && (
                    <p className="text-[11.6px] text-white leading-relaxed border-t border-white/[0.02] pt-2">
                      {ev.description}
                    </p>
                  )}

                  {/* Actions (Edit / Delete) */}
                  <div className="flex justify-end gap-2 border-t border-white/[0.03] pt-2" onClick={(e) => e.stopPropagation()}>
                    {canEdit ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(ev)}
                          aria-label={tx(`Editar ${ev.title}`, `Edit ${ev.title}`)}
                          className="w-9 h-9 flex items-center justify-center rounded-xl border border-white/10 bg-neutral-950 text-white hover:bg-neutral-800 transition cursor-pointer"
                          title={tx("Editar", "Edit")}
                        >
                          <Edit size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(ev.id)}
                          aria-label={tx(`Eliminar ${ev.title}`, `Delete ${ev.title}`)}
                          className="w-9 h-9 flex items-center justify-center rounded-xl border border-white bg-white text-black hover:bg-neutral-200 transition cursor-pointer"
                          title={tx("Eliminar", "Delete")}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <span className="text-[10.5px] text-white flex items-center gap-1">
                        <Lock size={10} />
                        <span>{tx("Solo lectura (Coach)", "Read-only (Coach)")}</span>
                      </span>
                    )}
                  </div>
                </motion.div>
              );
            })
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* MODAL 1: DAY DETAIL INSPECTION MODAL (ATHLETE & COACH DAILY VIEW) */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showDayModal && selectedDay && (() => {
          const dayEvents = visibleEvents.filter((e) => e.date === selectedDay);
          const activePhaseInfo = getPhaseOnDate(selectedDay);
          const daySessions = getSessionsOnDate(selectedDay);
          const arrowsShot = getArrowsShotOnDate(selectedDay);

          const coachAssignment = dayEvents.find(
            (e) =>
              e.createdByRole === "coach" ||
              e.targetArrows !== undefined ||
              e.macrocycleId ||
              (e.dailyItems && e.dailyItems.length > 0)
          );

          const countdown = getDaysRemaining(selectedDay);

          const formattedDayTitle = formatRegionalDate(selectedDay, language, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric"
          });

          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
              <div className="absolute inset-0" onClick={() => setShowDayModal(false)} />
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.95, opacity: 0 }}
                className="relative bg-[#0A0A0C] border border-white/10 rounded-3xl p-5 w-full max-w-lg shadow-2xl z-10 flex flex-col gap-4 max-h-[90dvh] overflow-y-auto overscroll-contain text-start"
              >
                {/* Header */}
                <div className="flex justify-between items-start gap-2 border-b border-white/5 pb-3">
                  <div className="min-w-0 flex-1">
                    <span className="text-[10.5px] text-cyan-neon font-black uppercase tracking-widest block">
                      {tx("Agenda del Día", "Daily Schedule")}
                    </span>
                    <h3 className="text-sm font-black text-white capitalize mt-0.5">
                      {formattedDayTitle}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-[11.6px] px-2.5 py-0.5 rounded-full font-bold uppercase border whitespace-nowrap shrink-0 tabular-nums ${countdown.colorClass}`}>
                      {countdown.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowDayModal(false)}
                      aria-label={tx("Cerrar detalle del día", "Close day details")}
                      className="w-9 h-9 flex items-center justify-center rounded-full text-white hover:bg-white/5 transition cursor-pointer shrink-0"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* 1. SECCIÓN PRINCIPAL: AGENDA DEL DÍA */}
                {(() => {
                  const canModifyAssignment =
                    !coachAssignment ||
                    isCoach ||
                    coachAssignment.createdByUid === user.uid ||
                    coachAssignment.createdByRole !== "coach";
                  const linkedMacro = coachAssignment?.macrocycleId
                    ? macrocycles.find((mc) => mc.id === coachAssignment.macrocycleId) || null
                    : null;
                  return (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] text-white uppercase font-black tracking-widest flex items-center gap-1.5">
                      <CalendarIcon size={12} className="text-cyan-neon shrink-0" />
                      <span>{tx("Actividades de este Día", "Today's Activities")}</span>
                    </span>
                    {canModifyAssignment && (
                      <button
                        type="button"
                        onClick={() =>
                          coachAssignment
                            ? handleOpenEditAssignment(coachAssignment)
                            : handleOpenCreateAssignment(selectedDay, activePhaseInfo)
                        }
                        className="px-2.5 py-1 rounded-xl bg-cyan-neon/15 hover:bg-cyan-neon/25 border border-cyan-neon/35 text-cyan-neon text-[10.5px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer transition shrink-0 whitespace-nowrap"
                      >
                        {coachAssignment ? <Edit2 size={11} /> : <Plus size={12} />}
                        <span>{coachAssignment ? tx("Editar Agenda", "Edit Schedule") : tx("Escribir Agenda", "Write Schedule")}</span>
                      </button>
                    )}
                  </div>

                  {coachAssignment ? (
                    <div className="bg-[#0D1017] border border-white/[0.08] rounded-3xl p-4 flex flex-col gap-3 relative overflow-hidden shadow-xl">
                      {/* Accent color bar */}
                      <div
                        style={{ backgroundColor: coachAssignment.phaseColor || "#00E5FF" }}
                        className="absolute start-0 top-0 bottom-0 w-[4px]"
                      />

                      {/* Header row */}
                      <div className="flex flex-col gap-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[9.3px] font-black uppercase px-2 py-0.5 rounded-full border ${getEventBadgeColor(coachAssignment.type, coachAssignment.isRestDay)}`}>
                            {getLocalizedEventType(coachAssignment.type, coachAssignment.isRestDay)}
                          </span>

                          <span className="text-[9.3px] font-black uppercase px-2 py-0.5 rounded-full bg-yellow-gold/15 text-yellow-gold border border-yellow-gold/30 flex items-center gap-1">
                            <Shield size={9} />
                            <span>{tx("Por:", "By:")} {coachAssignment.createdByName || "Coach"}</span>
                          </span>

                          {coachAssignment.assignedAthleteIds && coachAssignment.assignedAthleteIds.length > 0 ? (
                            <span className="text-[9.3px] font-black uppercase px-2 py-0.5 rounded-full bg-cyan-neon/15 text-cyan-neon border border-cyan-neon/30 flex items-center gap-1">
                              <User size={9} />
                              <span>
                                {isCoach 
                                  ? `${tx("Para:", "For:")} ${coachAssignment.assignedAthleteIds.map(id => roster.find(r => r.uid === id)?.fullName || (id === user.uid ? tx("Mí", "Me") : id)).join(", ")}`
                                  : tx("Agenda Personal", "Personal Schedule")}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[9.3px] font-black uppercase px-2 py-0.5 rounded-full bg-white/5 text-white border border-white/5 flex items-center gap-1">
                              <Users size={9} />
                              <span>{tx("Todo el Club", "All Club")}</span>
                            </span>
                          )}

                          {coachAssignment.phaseName && (
                            <span
                              style={{
                                color: coachAssignment.phaseColor,
                                backgroundColor: `${coachAssignment.phaseColor}15`,
                                borderColor: `${coachAssignment.phaseColor}30`
                              }}
                              className="text-[9.3px] font-black uppercase px-2 py-0.5 rounded-full border"
                            >
                              {coachAssignment.phaseName}
                            </span>
                          )}
                        </div>

                        {(!coachAssignment.dailyItems || coachAssignment.dailyItems.length === 0) && (
                          <h4 className="text-white text-sm font-black mt-1">
                            {coachAssignment.title}
                          </h4>
                        )}
                      </div>

                      {/* LISTA DE LO QUE CORRESPONDE ESTE DÍA */}
                      {(() => {
                        const rawList: string[] = [];
                        const addUniqueItem = (text?: string) => {
                          if (!text) return;
                          const clean = text
                            .replace(/^actividad\s*\d*\s*(\([^)]*\))?\s*:\s*/i, "")
                            .trim();
                          if (!clean || /^flechas\s*:\s*\d+/i.test(clean)) return;
                          if (!rawList.includes(clean)) {
                            rawList.push(clean);
                          }
                        };

                        if (coachAssignment.dailyItems && coachAssignment.dailyItems.length > 0) {
                          coachAssignment.dailyItems.forEach((it) => addUniqueItem(it));
                        } else {
                          if (coachAssignment.customFields && coachAssignment.customFields.length > 0) {
                            coachAssignment.customFields.forEach((f) => {
                              addUniqueItem(f.value);
                            });
                          }
                          if (coachAssignment.title) {
                            coachAssignment.title.split(/\s*·\s*/).forEach((part) => addUniqueItem(part));
                          }
                          if (coachAssignment.focusPoints && coachAssignment.focusPoints.length > 0) {
                            coachAssignment.focusPoints.forEach((fp) => addUniqueItem(fp));
                          }
                          if (coachAssignment.coachNotes && coachAssignment.coachNotes.trim()) {
                            coachAssignment.coachNotes.split(/\s*\|\s*|\s*·\s*/).forEach((n) => addUniqueItem(n));
                          }
                        }

                        if (rawList.length === 0) return null;

                        const activeModalUid =
                          isCoach && selectedAthleteFilter !== "ALL"
                            ? selectedAthleteFilter
                            : user.uid;
                        const completedForModal = !isCoach
                          ? coachAssignment.completedByAthlete?.[user.uid] ??
                            coachAssignment.completedItems ??
                            []
                          : coachAssignment.completedByAthlete?.[activeModalUid] ??
                            (activeModalUid === user.uid
                              ? coachAssignment.completedItems ?? []
                              : []);
                        const completedSet = new Set<number>(completedForModal);
                        const dayNumber = parseInt(selectedDay.split("-")[2], 10) || "";

                        const handleToggleChecklistItem = async (itemIdx: number) => {
                          await toggleEventTaskCompletion(coachAssignment, itemIdx, rawList.length);
                        };

                        const coachTrackingAthletes = isCoach
                          ? (() => {
                              const baseList =
                                coachAssignment.assignedAthleteIds &&
                                coachAssignment.assignedAthleteIds.length > 0
                                  ? coachAssignment.assignedAthleteIds
                                      .filter((id) => id !== user.uid)
                                      .map(
                                        (id) =>
                                          roster.find((r) => r.uid === id) ||
                                          ({ uid: id, fullName: id } as UserProfile)
                                      )
                                  : roster;
                              const extraUids = Object.keys(
                                coachAssignment.completedByAthlete || {}
                              ).filter(
                                (uid) =>
                                  uid !== user.uid && !baseList.some((b) => b.uid === uid)
                              );
                              return [
                                ...baseList,
                                ...extraUids.map(
                                  (uid) =>
                                    roster.find((r) => r.uid === uid) ||
                                    ({ uid, fullName: uid } as UserProfile)
                                )
                              ];
                            })()
                          : [];

                        return (
                          <div className="flex flex-col gap-2.5 border-t border-white/[0.08] pt-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-cyan-neon uppercase font-black tracking-wider flex items-center gap-1.5">
                                <CheckCircle2 size={13} className="text-cyan-neon shrink-0" />
                                <span>{tx(`Lo que corresponde este día (Día ${dayNumber})`, `Scheduled tasks (Day ${dayNumber})`)}</span>
                              </span>
                              <span className="text-[10.5px] text-white font-bold tabular-nums bg-white/5 px-2 py-0.5 rounded-full border border-white/10">
                                {completedSet.size}/{rawList.length} {rawList.length === 1 ? tx("tarea", "task") : tx("tareas", "tasks")}
                              </span>
                            </div>

                            <div className="flex flex-col gap-1.5">
                              {rawList.map((itemText, idx) => {
                                const isDone = completedSet.has(idx);
                                return (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => handleToggleChecklistItem(idx)}
                                    className={`w-full text-start px-3 py-2.5 rounded-2xl border flex items-start gap-2.5 transition cursor-pointer ${
                                      isDone
                                        ? "bg-emerald-500/10 border-emerald-500/35 text-white"
                                        : "bg-neutral-950/90 border-white/[0.08] hover:border-cyan-neon/40 text-white"
                                    }`}
                                  >
                                    <span
                                      className={`w-5 h-5 rounded-lg border flex items-center justify-center text-[11px] font-black shrink-0 mt-0.5 transition tabular-nums ${
                                        isDone
                                          ? "bg-emerald-400 border-emerald-400 text-black"
                                          : "bg-cyan-neon/15 border-cyan-neon/40 text-cyan-neon"
                                      }`}
                                    >
                                      {isDone ? "✓" : idx + 1}
                                    </span>
                                    <span className={`text-xs font-bold leading-snug break-words flex-1 ${isDone ? "line-through opacity-80" : "text-white"}`}>
                                      {itemText}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {/* Vista Coach: Cumplimiento individual por Arquero sincronizado en la nube */}
                            {isCoach && coachTrackingAthletes.length > 0 && (
                              <div className="mt-1 bg-neutral-950/80 border border-white/[0.08] rounded-2xl p-3 flex flex-col gap-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-cyan-neon flex items-center gap-1.5">
                                    <Users size={12} />
                                    <span>{tx("Cumplimiento por Arquero", "Completion by Archer")}</span>
                                  </span>
                                  <span className="text-[10px] text-white/75 font-bold tabular-nums">
                                    {
                                      coachTrackingAthletes.filter(
                                        (a) =>
                                          (coachAssignment.completedByAthlete?.[a.uid]?.length || 0) >=
                                          rawList.length
                                      ).length
                                    }
                                    /{coachTrackingAthletes.length} {tx("al 100%", "at 100%")}
                                  </span>
                                </div>
                                <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto">
                                  {coachTrackingAthletes.map((ath) => {
                                    const athDoneCount = Math.min(
                                      rawList.length,
                                      (coachAssignment.completedByAthlete?.[ath.uid] || []).filter(
                                        (idx) => idx >= 0 && idx < rawList.length
                                      ).length
                                    );
                                    const isFullDone = athDoneCount >= rawList.length;
                                    const isPartial = athDoneCount > 0 && !isFullDone;
                                    return (
                                      <div
                                        key={ath.uid}
                                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#0B0E14] border border-white/[0.06]"
                                      >
                                        <span className="text-xs font-bold text-white break-words leading-tight">
                                          {ath.fullName || ath.email || ath.uid}
                                        </span>
                                        <div className="flex items-center gap-2 shrink-0">
                                          <span className="text-[11px] font-black text-white tabular-nums">
                                            {athDoneCount}/{rawList.length}
                                          </span>
                                          <span
                                            className={`text-[9.5px] font-black uppercase px-2 py-0.5 rounded-full border ${
                                              isFullDone
                                                ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-400"
                                                : isPartial
                                                ? "bg-cyan-neon/15 border-cyan-neon/35 text-cyan-neon"
                                                : "bg-white/5 border-white/10 text-white/70"
                                            }`}
                                          >
                                            {isFullDone
                                              ? tx("Completado", "Completed")
                                              : isPartial
                                              ? tx("En curso", "In progress")
                                              : tx("Pendiente", "Pending")}
                                          </span>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Meta de Flechas (solo si el Excel/Sheet o el Coach indicó un número > 0) */}
                      {!coachAssignment.isRestDay && coachAssignment.targetArrows && coachAssignment.targetArrows > 0 ? (
                        <div className="bg-neutral-950/70 p-3 rounded-2xl border border-white/5 flex flex-col gap-2">
                          <div className="flex justify-between items-center">
                            <span className="text-[11.6px] text-white uppercase font-bold flex items-center gap-1">
                              <Target size={12} className="text-cyan-neon" />
                              <span>{tx("Flechas del Día", "Daily Arrows")}</span>
                            </span>
                            <span className="text-xs font-black text-cyan-neon tabular-nums">
                              {coachAssignment.targetArrows} {tx("flechas", "arrows")}
                            </span>
                          </div>

                          {/* Progress bar comparing with arrows shot */}
                          <div className="flex flex-col gap-1">
                            <div className="flex justify-between text-[10.5px]">
                              <span className="text-white">{tx("Progreso registrado hoy:", "Logged today:")}</span>
                              <span className="text-white font-extrabold tabular-nums">
                                {arrowsShot} / {coachAssignment.targetArrows} (
                                {Math.min(100, Math.round((arrowsShot / coachAssignment.targetArrows) * 100))}%)
                              </span>
                            </div>
                            <div className="w-full bg-neutral-900 h-2 rounded-full overflow-hidden border border-white/5">
                              <div
                                style={{
                                  width: `${Math.min(100, Math.round((arrowsShot / coachAssignment.targetArrows) * 100))}%`,
                                  backgroundColor: coachAssignment.phaseColor || "#00E5FF"
                                }}
                                className="h-full rounded-full transition-all duration-500"
                              />
                            </div>
                          </div>

                          {arrowsShot >= coachAssignment.targetArrows && (
                            <div className="flex items-center gap-1 text-[10.5px] text-green-400 font-bold bg-green-500/10 px-2 py-1 rounded-xl border border-green-500/20">
                              <CheckCircle2 size={12} />
                              <span>{tx("Meta de flechas completada", "Arrow goal completed")}</span>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {/* Action Button for Archer: Start Practice */}
                      {!isCoach && !coachAssignment.isRestDay && (
                        <button
                          onClick={() => {
                            setShowDayModal(false);
                            if (onNavigate) onNavigate("TARGET");
                          }}
                          className="w-full mt-1 py-3 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition"
                        >
                          <Target size={14} />
                          <span>{tx("Iniciar Práctica de Hoy", "Start Today's Practice")}</span>
                          <ArrowRight size={14} className="rtl:rotate-180" />
                        </button>
                      )}

                      {/* Separated Delete Day vs Unlink Plan actions */}
                      {(canModifyAssignment || canUnlinkPlan(linkedMacro)) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 mt-1">
                          {canModifyAssignment && (
                            <button
                              type="button"
                              onClick={() => handleDeleteDailyAssignment(coachAssignment.id, true)}
                              className="flex-1 min-w-[130px] py-2 px-3 rounded-xl bg-white hover:bg-neutral-200 text-black border border-white transition text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                            >
                              <Trash2 size={12} className="shrink-0" />
                              <span>{tx("Borrar este día", "Delete this day")}</span>
                            </button>
                          )}
                          {canUnlinkPlan(linkedMacro) && (
                            <button
                              type="button"
                              onClick={() => handleRequestUnlink(linkedMacro!)}
                              className="flex-1 min-w-[130px] py-2 px-3 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white border border-white/20 transition text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                            >
                              <Unlink size={12} className="shrink-0" />
                              <span>{tx("Desvincular plan", "Unlink plan")}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ) : activePhaseInfo ? (
                    <div className="bg-neutral-900/40 border border-white/10 rounded-3xl p-4 flex flex-col gap-2.5">
                      <div className="flex justify-between items-center">
                        <span 
                          style={{ color: activePhaseInfo.phase.color }}
                          className="text-xs font-black uppercase flex items-center gap-1.5"
                        >
                          <span style={{ backgroundColor: activePhaseInfo.phase.color }} className="w-2 h-2 rounded-full" />
                          {tx("Fase Activa:", "Active Phase:")} {activePhaseInfo.phase.name}
                        </span>
                        <span className="text-[10.5px] text-white">{tx("Plan:", "Plan:")} {activePhaseInfo.macroName}</span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[11.6px] bg-neutral-950/50 p-2 rounded-xl border border-white/5">
                        <div>
                          <span className="text-white block uppercase font-bold text-[9.3px]">{tx("Meta Semanal", "Weekly Goal")}</span>
                          <span className="text-white font-medium tabular-nums">{activePhaseInfo.phase.weeklySessionGoal} {tx("sesiones", "sessions")}</span>
                        </div>
                        <div>
                          <span className="text-white block uppercase font-bold text-[9.3px]">{tx("Flechas Semanales", "Weekly Arrows")}</span>
                          <span className="text-cyan-neon font-medium tabular-nums">{activePhaseInfo.phase.weeklyArrowGoal} {tx("flechas", "arrows")}</span>
                        </div>
                      </div>

                      {activePhaseInfo.phase.notes && (
                        <p className="text-[11.6px] text-white italic">&ldquo;{activePhaseInfo.phase.notes}&rdquo;</p>
                      )}

                      <button
                        onClick={() => handleOpenCreateAssignment(selectedDay, activePhaseInfo)}
                        className="mt-1 py-2 rounded-xl bg-cyan-neon text-black font-black text-[11.6px] uppercase tracking-wider flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus size={12} />
                        <span>{tx("Escribir Agenda para este Día", "Write Schedule for this Day")}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="bg-neutral-900/20 border border-white/5 rounded-2xl p-4 text-center flex flex-col items-center gap-2">
                      <p className="text-xs text-white">{tx("No hay actividades programadas en esta fecha.", "No activities scheduled for this date.")}</p>
                      <button
                        onClick={() => handleOpenCreateAssignment(selectedDay, null)}
                        className="py-2 px-4 rounded-xl bg-cyan-neon text-black font-black text-[11.6px] uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus size={13} />
                        <span>{tx("Escribir Agenda para este Día", "Write Schedule for this Day")}</span>
                      </button>
                    </div>
                  )}
                </div>
                  );
                })()}

                {/* 2. REGISTRO DE TIRO EN ESTA FECHA */}
                <div className="flex flex-col gap-2 border-t border-white/5 pt-3">
                  <span className="text-[10.5px] text-white uppercase font-black tracking-widest flex items-center justify-between">
                    <span>{tx("Sesiones Realizadas en esta Fecha", "Sessions Logged on this Date")}</span>
                    <span className="text-cyan-neon font-black">{arrowsShot} {tx("flechas totales", "total arrows")}</span>
                  </span>

                  {daySessions.length === 0 ? (
                    <p className="text-[12.8px] text-white py-2 text-center bg-neutral-950/30 rounded-2xl">
                      {tx("No hay registros de tiro guardados en esta fecha.", "No shooting sessions logged on this date.")}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {daySessions.map((ses) => (
                        <div
                          key={ses.id}
                          className="bg-neutral-950/60 border border-white/5 rounded-2xl p-3 flex justify-between items-center"
                        >
                          <div className="flex flex-col">
                            <span className="text-xs font-bold text-white">
                              {isEs
                                ? `${ses.practiceType || "Práctica"} (${ses.bowType || "Arco"})`
                                : `${
                                    ses.practiceType === "Control"
                                      ? t("practiceControl")
                                      : ses.practiceType === "Volumen"
                                      ? t("practiceVolume")
                                      : ses.practiceType === "Análisis"
                                      ? t("navAnalysis")
                                      : ses.practiceType === "Práctica" || !ses.practiceType
                                      ? t("practicePractice")
                                      : ses.practiceType
                                  } (${
                                    ses.bowType === "Recurve"
                                      ? t("bowRecurve")
                                      : ses.bowType === "Compound"
                                      ? t("bowCompound")
                                      : ses.bowType === "Barebow"
                                      ? t("bowBarebow")
                                      : ses.bowType || t("bowRecurve")
                                  })`}
                            </span>
                            <span className="text-[10.5px] text-white">
                              {ses.distance
                                ? `${formatShootingDistance(
                                    Number(ses.distance),
                                    unitSystem,
                                    ses.distanceUnit,
                                    ses.distanceValue
                                  )} · `
                                : ""}
                              {ses.endsCount && ses.arrowsPerEnd ? `${ses.endsCount * ses.arrowsPerEnd} ${tx("flechas", "arrows")}` : ""}
                            </span>
                          </div>

                          <div className="text-end">
                            <span className="text-sm font-black text-cyan-neon block">
                              {ses.score ? `${ses.score} pts` : tx("Completada", "Completed")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 3. OTROS EVENTOS DEL DÍA */}
                {dayEvents.filter(e => !e.macrocycleId && e.targetArrows === undefined).length > 0 && (
                  <div className="flex flex-col gap-2 border-t border-white/5 pt-3">
                    <span className="text-[10.5px] text-white uppercase font-black tracking-widest">
                      {tx("Otros Eventos Programados", "Other Scheduled Events")}
                    </span>
                    <div className="flex flex-col gap-1.5">
                      {dayEvents.filter(e => !e.macrocycleId && e.targetArrows === undefined).map(ev => (
                        <div key={ev.id} className="bg-neutral-950/40 p-2.5 rounded-xl border border-white/5 flex justify-between items-center">
                          <div>
                            <span className="text-xs font-bold text-white block">{ev.title}</span>
                            <span className="text-[10.5px] text-white">{ev.description}</span>
                          </div>
                          <span className={`text-[9.3px] px-2 py-0.5 rounded-full border uppercase font-bold ${getEventBadgeColor(ev.type, ev.isRestDay)}`}>
                            {getLocalizedEventType(ev.type, ev.isRestDay)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </motion.div>
            </div>
          );
        })()}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 2: COACH SYNC CYCLE WITH THIS MONTH MODAL                   */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showSyncModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <div className="absolute inset-0" onClick={() => setShowSyncModal(false)} />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative bg-[#0A0A0C] border border-white/10 rounded-3xl p-6 w-full max-w-md shadow-2xl z-10 flex flex-col gap-4 text-start"
            >
              <div className="flex justify-between items-center border-b border-white/5 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-yellow-gold/15 border border-yellow-gold/30 text-yellow-gold flex items-center justify-center shadow-sm">
                    <RefreshCw size={15} />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-white uppercase tracking-wider">
                      {tx("Sincronizar Calendario", "Sync Calendar")}
                    </h3>
                    <span className="text-[10.5px] text-white block">
                      {tx("Mes:", "Month:")} <strong className="text-white capitalize">{monthName}</strong>
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSyncModal(false)}
                  aria-label={tx("Cerrar ventana de sincronización", "Close sync dialog")}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white hover:bg-white/5 transition cursor-pointer shrink-0"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-col gap-3 text-xs">
                <p className="text-[12.8px] text-white leading-relaxed">
                  {tx(
                    "Esta acción sincronizará el ciclo con el calendario de la app para todos los días de",
                    "This action will sync the cycle to the app calendar for every day of"
                  )}{" "}
                  <strong className="text-cyan-neon capitalize">{monthName}</strong>.{" "}
                  {tx(
                    "Tus arqueros podrán entrar a cada día y ver sus metas de flechas, puntos técnicos y notas asignadas.",
                    "Your archers will be able to open each day and view their arrow goals, technical focus points, and assigned notes."
                  )}
                </p>

                {/* Macrocycle Selector */}
                <div className="flex flex-col gap-1 mt-1">
                  <label className="text-[10.5px] text-white uppercase font-black tracking-widest">
                    {tx("Seleccionar Plan / Ciclo", "Select Plan / Cycle")}
                  </label>
                  <select
                    value={syncMacroId}
                    onChange={(e) => setSyncMacroId(e.target.value)}
                    className="bg-neutral-900 border border-white/10 rounded-xl px-3 py-2 text-white text-xs outline-none focus:border-cyan-neon"
                  >
                    {macrocycles.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.startDate} {tx("al", "to")} {m.endDate})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Macrocycle Phases Preview */}
                {(() => {
                  const macro = macrocycles.find((m) => m.id === syncMacroId) || macrocycles[0];
                  if (!macro) return null;

                  return (
                    <div className="bg-neutral-950/60 p-3 rounded-2xl border border-white/5 flex flex-col gap-2 mt-1">
                      <span className="text-[10.5px] text-white uppercase font-bold">{tx("Fases Configurada(s)", "Configured Phase(s)")}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {macro.phases?.map((p) => (
                          <span
                            key={p.id}
                            style={{ color: p.color, borderColor: `${p.color}30`, backgroundColor: `${p.color}15` }}
                            className="text-[10.5px] font-bold px-2 py-0.5 border rounded-full uppercase"
                          >
                            {p.name} ({p.weeklyArrowGoal} {tx("flechas/sem", "arrows/wk")})
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Action Button */}
                <button
                  type="button"
                  disabled={isSyncing || macrocycles.length === 0}
                  onClick={handleSyncCycleToMonth}
                  className="w-full mt-2 py-3 rounded-xl bg-yellow-gold hover:bg-[#ffe919] text-black font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition disabled:opacity-40"
                >
                  <RefreshCw size={14} />
                  <span>{isSyncing ? tx("Sincronizando...", "Syncing...") : tx("Sincronizar y Publicar en Calendario", "Sync & Publish to Calendar")}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 3: AGENDA DIRECTA DEL DÍA (PROPUESTA 1 — COACH & ALUMNO)    */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showAssignmentModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <div className="absolute inset-0" onClick={() => setShowAssignmentModal(false)} />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative bg-[#0A0A0C] border border-white/10 rounded-3xl p-5 sm:p-6 w-full max-w-md shadow-2xl z-10 flex flex-col gap-4 text-start max-h-[90dvh] overflow-y-auto overscroll-contain"
            >
              <div className="flex justify-between items-center border-b border-white/5 pb-3">
                <div>
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">
                    {assignmentEventId ? tx("Editar Agenda del Día", "Edit Daily Schedule") : tx("Agenda del Día", "Daily Schedule")}
                  </h3>
                  <span className="text-[11px] text-cyan-neon font-black block mt-0.5">
                    {tx("Fecha:", "Date:")} {assignDate}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAssignmentModal(false)}
                  aria-label={tx("Cerrar agenda del día", "Close daily schedule")}
                  className="w-9 h-9 flex items-center justify-center rounded-full bg-white/5 text-white hover:bg-white/10 transition cursor-pointer shrink-0"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleSaveDailyAssignment} className="flex flex-col gap-3.5">
                {/* Tipo de día: Entrenamiento | Torneo | Descanso + Fecha */}
                <div className="flex flex-col gap-2">
                  <label className="text-[10.5px] text-white uppercase font-black tracking-widest">
                    {tx("Tipo de Actividad", "Activity Type")}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 bg-neutral-950 p-1 rounded-xl border border-white/10">
                    {[
                      { id: "training" as const, label: tx("Entrenamiento", "Training") },
                      { id: "competition" as const, label: tx("Torneo", "Tournament") },
                      { id: "rest" as const, label: tx("Descanso", "Rest") }
                    ].map((chip) => {
                      const active = assignEventType === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => {
                            setAssignEventType(chip.id);
                            if (chip.id === "rest") {
                              setAssignTargetArrows(0);
                            }
                          }}
                          className={`py-2 px-1.5 rounded-lg text-[10.5px] font-black uppercase tracking-tight text-center transition cursor-pointer leading-tight break-words ${
                            active
                              ? chip.id === "competition"
                                ? "bg-white text-black"
                                : chip.id === "rest"
                                ? "bg-emerald-400 text-black"
                                : "bg-cyan-neon text-black"
                              : "text-white hover:bg-white/5"
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selector de Fecha editable */}
                <div className="flex items-center justify-between gap-3 bg-neutral-950/80 border border-white/10 rounded-2xl px-3.5 py-2">
                  <label className="text-[11px] text-white font-bold uppercase tracking-wider shrink-0">
                    {tx("Fecha:", "Date:")}
                  </label>
                  <input
                    type="date"
                    required
                    value={assignDate}
                    onChange={(e) => setAssignDate(e.target.value)}
                    className="bg-neutral-900 border border-white/15 rounded-xl px-2.5 py-1.5 text-white font-bold text-xs outline-none focus:border-cyan-neon tabular-nums"
                  />
                </div>

                {/* Selector de destinatario (Solo para Coach) */}
                {isCoach && (
                  <div className="flex flex-col gap-2 bg-[#0D1017] border border-cyan-neon/25 rounded-2xl p-3">
                    <span className="text-[10.5px] text-cyan-neon uppercase font-black tracking-wider">
                      {tx("¿En el calendario de quién se guardará?", "Whose calendar should this be saved to?")}
                    </span>
                    <div className="grid grid-cols-3 gap-1 bg-neutral-950 p-1 rounded-xl border border-white/10">
                      <button
                        type="button"
                        onClick={() => setAssignRecipientMode("selected")}
                        className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase transition cursor-pointer ${
                          assignRecipientMode === "selected"
                            ? "bg-cyan-neon text-black"
                            : "text-white hover:bg-white/5"
                        }`}
                      >
                        {tx("1 o Varios", "1 or Multiple")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssignRecipientMode("all")}
                        className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase transition cursor-pointer ${
                          assignRecipientMode === "all"
                            ? "bg-cyan-neon text-black"
                            : "text-white hover:bg-white/5"
                        }`}
                      >
                        {tx("Todos", "All")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAssignRecipientMode("personal")}
                        className={`py-1.5 px-2 rounded-lg text-[10px] font-black uppercase transition cursor-pointer ${
                          assignRecipientMode === "personal"
                            ? "bg-cyan-neon text-black"
                            : "text-white hover:bg-white/5"
                        }`}
                      >
                        {tx("Solo Mí", "Only Me")}
                      </button>
                    </div>

                    {assignRecipientMode === "selected" && roster.length > 0 && (
                      <div className="flex flex-col gap-1.5 max-h-28 overflow-y-auto pt-1">
                        {roster.map((ath) => {
                          const checked = assignSelectedAthletes.includes(ath.uid);
                          return (
                            <button
                              key={ath.uid}
                              type="button"
                              onClick={() => toggleAssignAthlete(ath.uid)}
                              className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-start text-xs font-bold transition cursor-pointer ${
                                checked
                                  ? "bg-cyan-neon/15 border-cyan-neon text-white"
                                  : "bg-neutral-950 border-white/10 text-white"
                              }`}
                            >
                              <span className="break-words leading-tight">{ath.fullName}</span>
                              <span className="text-[10px] text-cyan-neon font-black">
                                {checked ? tx("✓ Marcado", "✓ Selected") : tx("Marcar", "Select")}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Cuadro único: 1 tarea por renglón */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10.5px] text-white uppercase font-black tracking-widest">
                    {assignEventType === "competition"
                      ? tx("Nombre y detalles del torneo (1 línea por detalle)", "Tournament name & details (1 per line)")
                      : assignEventType === "rest"
                      ? tx("Nota opcional para este día de descanso", "Optional note for this rest day")
                      : tx("Lo que corresponde este día (escribe 1 actividad por renglón)", "Activities for this day (1 per line)")}
                  </label>
                  <textarea
                    rows={assignEventType === "rest" ? 2 : 5}
                    value={assignLinesText}
                    onChange={(e) => setAssignLinesText(e.target.value)}
                    placeholder={
                      assignEventType === "competition"
                        ? tx(
                            "Ej. Torneo Nacional 70m\nHora de registro: 7:30 am...",
                            "e.g. National Tournament 70m\nCheck-in: 7:30 am..."
                          )
                        : assignEventType === "rest"
                        ? tx(
                            "Ej. Descanso activo, estiramientos o recuperación...",
                            "e.g. Active recovery, light stretching..."
                          )
                        : tx(
                            "Escribe aquí las actividades del día (cada renglón será un punto de la lista)...",
                            "Enter today's activities here (each line becomes a checklist item)..."
                          )
                    }
                    className="bg-neutral-950 border border-white/15 rounded-2xl p-3 text-xs text-white outline-none focus:border-cyan-neon resize-y leading-relaxed placeholder:text-white/35"
                  />
                </div>

                {/* Meta de flechas opcional (oculta si es Descanso) */}
                {assignEventType !== "rest" && (
                <div className="flex items-center justify-between gap-3 bg-neutral-950/80 border border-white/10 rounded-2xl px-3.5 py-2.5">
                  <label className="text-[11px] text-white font-bold">
                    {tx("Meta de Flechas del Día (opcional):", "Daily Arrow Goal (optional):")}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={assignTargetArrows || ""}
                    onChange={(e) => setAssignTargetArrows(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className="w-24 bg-neutral-900 border border-white/15 rounded-xl px-2.5 py-1.5 text-cyan-neon font-black text-xs text-center outline-none focus:border-cyan-neon tabular-nums"
                  />
                </div>
                )}

                {/* ¿Repetir en otros días del mes? */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10.5px] text-white uppercase font-black tracking-widest">
                    {tx("¿Repetir esta misma agenda en otros días de este mes?", "Repeat this schedule on other days this month?")}
                  </label>
                  <select
                    value={assignRepeatMode}
                    onChange={(e) => setAssignRepeatMode(e.target.value as any)}
                    className="bg-neutral-950 border border-white/15 rounded-xl px-3 py-2 text-white text-xs font-bold outline-none focus:border-cyan-neon cursor-pointer"
                  >
                    <option value="none">{tx(`Solo este día (${assignDate})`, `Only this day (${assignDate})`)}</option>
                    <option value="same_weekday">{tx("Todos los mismos días de la semana este mes", "Every same weekday this month")}</option>
                    <option value="mwf">{tx("Todos los Lunes, Miércoles y Viernes de este mes", "Every Mon, Wed & Fri this month")}</option>
                    <option value="tts">{tx("Todos los Martes, Jueves y Sábados de este mes", "Every Tue, Thu & Sat this month")}</option>
                    <option value="weekdays">{tx("Todos los Lunes a Viernes de este mes", "Every weekday (Mon–Fri) this month")}</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 mt-1">
                  {assignmentEventId && (
                    <button
                      type="button"
                      onClick={() => handleDeleteDailyAssignment(assignmentEventId, true)}
                      className="px-3.5 py-3 rounded-2xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase tracking-wider cursor-pointer transition whitespace-nowrap"
                    >
                      {tx("Borrar este día", "Delete this day")}
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 py-3 rounded-2xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider cursor-pointer active:scale-98 transition"
                  >
                    {tx("Guardar Agenda", "Save Schedule")}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 4: REGULAR EVENT ADD / EDIT                                 */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 sm:p-6 w-full max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain flex flex-col gap-4 text-start shadow-2xl"
            >
              <div className="flex justify-between items-center border-b border-white/5 pb-3">
                <h3 className="text-white text-base font-black uppercase">
                  {modalMode === "add" ? tx("Planificar Evento", "Schedule Event") : tx("Editar Evento", "Edit Event")}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  aria-label={tx("Cerrar formulario de evento", "Close event form")}
                  className="w-9 h-9 flex items-center justify-center rounded-full text-white hover:bg-white/5 transition cursor-pointer shrink-0"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleSave} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Título", "Title")}
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={tx("Nombre del evento o torneo", "Event or tournament name")}
                    className="w-full bg-neutral-950 border border-neutral-800 text-white text-xs px-3.5 py-2.5 rounded-xl outline-none focus:border-cyan-neon"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Tipo de Evento", "Event Type")}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: "training", label: tx("Práctica", "Practice") },
                      { value: "competition", label: tx("Torneo", "Tournament") },
                      { value: "meeting", label: tx("Reunión", "Meeting") },
                      { value: "other", label: tx("Otro", "Other") }
                    ].map((type) => (
                      <button
                        key={type.value}
                        type="button"
                        onClick={() => setEventType(type.value as any)}
                        className={`py-2 rounded-xl border text-[11.6px] font-bold tracking-wider uppercase transition-all duration-200 cursor-pointer ${
                          eventType === type.value
                            ? "border-cyan-neon bg-cyan-neon/10 text-cyan-neon"
                            : "border-white/5 bg-neutral-950 text-white hover:text-white"
                        }`}
                      >
                        {type.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Fecha", "Date")}
                  </label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full bg-neutral-950 border border-neutral-800 text-white text-xs px-3.5 py-2.5 rounded-xl outline-none focus:border-cyan-neon"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11.6px] text-white font-bold uppercase tracking-wider">
                    {tx("Notas / Detalles", "Notes / Details")}
                  </label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={tx(
                      "Detalles sobre distancia, diana o requerimientos...",
                      "Details on distance, target face, or requirements..."
                    )}
                    rows={3}
                    className="w-full bg-neutral-950 border border-neutral-800 text-white text-xs px-3.5 py-2.5 rounded-xl outline-none focus:border-cyan-neon resize-none"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3.5 mt-2 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs uppercase tracking-wider cursor-pointer transition active:scale-[0.98]"
                >
                  {modalMode === "add" ? tx("Programar Evento", "Schedule Event") : tx("Guardar Cambios", "Save Changes")}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 5: LAZY-LOADED MONTHLY PLAN IMPORTER */}
      {showImportModal && (
        <PlanImporterModal
          isOpen={showImportModal}
          onClose={() => setShowImportModal(false)}
          user={user}
          coachViewMode={isCoach}
          athletes={roster}
          preselectedAthleteIds={
            isCoach && selectedAthleteFilter !== "ALL" ? [selectedAthleteFilter] : undefined
          }
          onSuccess={handleImportSuccess}
          titleOverride={tx("Calendario y Planificación", "Calendar & Planning")}
        />
      )}

      {/* Unlink Plan Confirmation Modal */}
      <AnimatePresence>
        {showUnlinkModal && macroToUnlink && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <div 
              className="absolute inset-0" 
              onClick={() => {
                if (!isUnlinking) {
                  setShowUnlinkModal(false);
                  setMacroToUnlink(null);
                }
              }} 
            />
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="relative bg-neutral-950 border border-white/10 rounded-3xl p-6 max-w-sm w-full flex flex-col gap-4 shadow-2xl z-10 text-start"
            >
              <button
                type="button"
                onClick={() => {
                  if (!isUnlinking) {
                    setShowUnlinkModal(false);
                    setMacroToUnlink(null);
                  }
                }}
                aria-label={tx("Cerrar confirmación de desvinculación", "Close unlink confirmation")}
                className="absolute top-4 end-4 w-9 h-9 flex items-center justify-center rounded-xl bg-neutral-900 border border-white/10 text-white hover:bg-neutral-800 transition cursor-pointer"
              >
                <X size={16} aria-hidden="true" />
              </button>

              <div className="w-12 h-12 rounded-2xl bg-white border border-white flex items-center justify-center text-black">
                <Unlink size={24} />
              </div>

              <div>
                <h3 className="text-white text-base font-black uppercase tracking-wide">
                  {tx("¿Desvincular Plan?", "Unlink Plan?")}
                </h3>
                <p className="text-xs text-white mt-1 leading-relaxed">
                  {tx("Plan:", "Plan:")} <strong className="text-white">{macroToUnlink.name}</strong>
                </p>
                <p className="text-[12.8px] text-black font-bold mt-1.5 leading-relaxed bg-white p-2.5 rounded-xl border border-white">
                  {tx(
                    "Al confirmar, se eliminará el plan y se retirarán todas sus tareas, metas de flechas y descansos programados del calendario.",
                    "Confirming will remove this plan and delete all its scheduled tasks, arrow goals, and rest days from the calendar."
                  )}
                </p>
              </div>

              {/* If Coach and multiple athletes are assigned */}
              {isCoach && macroToUnlink.assignedAthleteIds && macroToUnlink.assignedAthleteIds.length > 0 && (
                <div className="flex flex-col gap-1.5 bg-neutral-900/60 p-3 rounded-2xl border border-white/5">
                  <label className="text-[10.5px] text-white uppercase font-black tracking-widest">
                    {tx("Desvincular a:", "Unlink for:")}
                  </label>
                  <select
                    value={unlinkTargetAthleteId}
                    onChange={(e) => setUnlinkTargetAthleteId(e.target.value)}
                    className="bg-neutral-950 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-neon font-bold"
                  >
                    <option value="ALL">{tx("Todo el plan (Borrar completamente)", "Entire plan (Delete completely)")}</option>
                    {macroToUnlink.assignedAthleteIds.map((athId) => {
                      const athleteObj = roster.find((r) => r.uid === athId);
                      return (
                        <option key={athId} value={athId}>
                          {tx(
                            `Solo al alumno ${athleteObj ? athleteObj.fullName : athId}`,
                            `Only athlete ${athleteObj ? athleteObj.fullName : athId}`
                          )}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => {
                    setShowUnlinkModal(false);
                    setMacroToUnlink(null);
                  }}
                  disabled={isUnlinking}
                  className="flex-1 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-850 text-white hover:text-white font-bold text-xs uppercase cursor-pointer transition border border-white/5"
                >
                  {tx("Cancelar", "Cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmUnlink}
                  disabled={isUnlinking}
                  className="flex-1 py-2.5 rounded-xl bg-white hover:bg-neutral-200 border border-white text-black font-black text-xs uppercase cursor-pointer transition shadow-lg flex items-center justify-center gap-1.5"
                >
                  {isUnlinking ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : (
                    <Unlink size={14} />
                  )}
                  <span>{tx("Confirmar", "Confirm")}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
