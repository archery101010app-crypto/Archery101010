"use client";

import React, { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { useLanguage } from "@/lib/contexts/LanguageContext";
import {
  UserProfile,
  isLinkedToExternalCoach,
  getCanonicalCoachClubId,
  CoachLinkNotification
} from "@/lib/authService";
import {
  getLocalSession,
  getLocalSessions,
  getLocalSetting,
  saveLocalSetting,
  saveLocalSession,
  deleteLocalSession,
  purgeAllFictitiousData,
  isFictitiousUser,
  isFictitiousSession
} from "@/lib/db/indexedDB";
import { motion, AnimatePresence } from "framer-motion";
import {
  LayoutDashboard,
  Users,
  Award,
  Calendar,
  ShieldCheck,
  Share2,
  RefreshCw,
  CheckCircle2,
  X,
  Swords
} from "lucide-react";

// Sub-components / Tabs
import CoachOverviewTab from "./tabs/CoachOverviewTab";
import CoachAthletesTab from "./tabs/CoachAthletesTab";
import CoachSessionsTab from "./tabs/CoachSessionsTab";
import CoachMacrocycleTab from "./tabs/CoachMacrocycleTab";
import CoachDuelsTab from "./tabs/CoachDuelsTab";
import AthleteDetailSheet from "./AthleteDetailSheet";
import { Macrocycle } from "@/lib/db/macrocycleTypes";
import { SyncCycleSummary, unlinkAndPurgePlan } from "@/lib/cycleCalendarSync";
import { activateCoachLaunchPromo } from "@/lib/billingService";
import { showOledAlert, showOledConfirm } from "@/lib/oledDialog";
import { getLocalISODate } from "@/lib/i18n/regionalUtils";

const PlanImporterModal = dynamic(() => import("@/components/planning/PlanImporterModal"), {
  ssr: false
});

interface CoachPortalViewProps {
  user: UserProfile;
  onNavigate: (screen: any) => void;
  onUserUpdate?: (updated: UserProfile) => void;
}

type Tab = "ATHLETES" | "SESSIONS" | "OVERVIEW" | "MACROCYCLES" | "DUELS";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function isRecentLiveDraft(s: any): boolean {
  if (!s?.isDraft) return false;
  const ts = Number(s.updatedAt || s.timestamp || 0);
  return ts >= Date.now() - SIX_HOURS_MS;
}

function filterAndSortClubSessions(
  allSessions: any[],
  linkedUids: Set<string>,
  activeClubId: string
): any[] {
  return allSessions
    .filter((s) => {
      if (!s || isFictitiousSession(s, s.id)) return false;
      const belongsToClub =
        linkedUids.has(s.userId || s.userUid) || s.clubId === activeClubId;
      if (!belongsToClub) return false;
      if (s.isDraft && !isRecentLiveDraft(s)) return false;
      return true;
    })
    .sort((a, b) => {
      const aLive = isRecentLiveDraft(a);
      const bLive = isRecentLiveDraft(b);
      if (aLive !== bLive) return aLive ? -1 : 1;
      return (b.updatedAt || b.timestamp || 0) - (a.updatedAt || a.timestamp || 0);
    });
}

export default function CoachPortalView({ user, onNavigate, onUserUpdate }: CoachPortalViewProps) {
  const { language, t, tx } = useLanguage();
  const isEs = language === "es";
  const [activeTab, setActiveTab] = useState<Tab>("ATHLETES");
  const [athletes, setAthletes] = useState<UserProfile[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeDuels, setActiveDuels] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<Record<string, boolean>>({});
  const [selectedAthlete, setSelectedAthlete] = useState<UserProfile | null>(null);
  const [showPlanImporter, setShowPlanImporter] = useState(false);
  const [importerPreselectedIds, setImporterPreselectedIds] = useState<string[]>([]);
  const [linkNotifications, setLinkNotifications] = useState<CoachLinkNotification[]>([]);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(true);

  const handleOpenPlanImporter = (preselectedAthleteId?: string) => {
    setImporterPreselectedIds(preselectedAthleteId ? [preselectedAthleteId] : []);
    setShowPlanImporter(true);
  };

  const handlePlanImportSuccess = async ({
    macrocycle,
    summary
  }: {
    macrocycle: Macrocycle;
    summary: SyncCycleSummary;
  }) => {
    const assignedIds = macrocycle.assignedAthleteIds || [];
    const recipientText =
      assignedIds.length > 0
        ? assignedIds.map((id) => athletes.find((a) => a.uid === id)?.fullName || id).join(", ")
        : tx("Todos los alumnos del Club", "All Club Athletes");

    await showOledAlert(
      tx(
        `¡Plan "${macrocycle.name}" cargado en formato literal!\n\n` +
          `• Destinatario(s): ${recipientText}\n` +
          `• Días programados: ${summary.syncedDaysCount} (${summary.trainingDaysCount} entrenamientos, ${summary.restDaysCount} descansos)\n` +
          `• Flechas totales asignadas: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
          `Ya está disponible en el calendario del alumno(s).`,
        `Plan "${macrocycle.name}" loaded!\n\n` +
          `• Recipient(s): ${recipientText}\n` +
          `• Scheduled days: ${summary.syncedDaysCount} (${summary.trainingDaysCount} training, ${summary.restDaysCount} rest)\n` +
          `• Total assigned arrows: ${summary.totalArrowsAssigned.toLocaleString()}\n\n` +
          `Now available on the athlete calendar(s).`
      )
    );
  };

  const canonicalCoachClubId = "CLB-" + (user.uid ? user.uid.replace("USR-", "") : "DIRECTOR");
  const activeClubId = getCanonicalCoachClubId(user);

  const isAthleteLinkedToCoach = useCallback(
    (u: UserProfile, unlinkedIds: string[]): boolean => {
      if (!u || !u.uid || isFictitiousUser(u) || u.uid === user.uid) return false;
      // Explicit coachId link always wins (even if athlete was previously unlinked and re-joined)
      if (u.coachId === user.uid) return true;
      if (u.coachId && u.coachId !== user.uid && user.role !== "superadmin") return false;
      if (unlinkedIds.includes(u.uid)) return false;
      if (user.role === "superadmin" && isLinkedToExternalCoach(u)) return true;
      return (
        u.clubId === activeClubId ||
        u.clubId === canonicalCoachClubId ||
        (!!user.clubId && !isLinkedToExternalCoach(user) && u.clubId === user.clubId) ||
        (!!user.clubInviteCode && u.clubInviteCode === user.clubInviteCode)
      );
    },
    [user, activeClubId, canonicalCoachClubId]
  );

  // Garantiza que el código de 6 dígitos, el rol de Coach y el clubId EXISTAN en Firestore
  // ANTES de ejecutar consultas dependientes o crear alumnos manuales.
  const ensureClean6DigitCode = useCallback(async () => {
    if (isLinkedToExternalCoach(user)) return;

    const localCode = user.clubInviteCode ? user.clubInviteCode.trim() : "";
    const hasValidLocalCode = /^\d{6}$/.test(localCode);
    try {
      const {
        generateUniqueClubInviteCode,
        promoteUserToCoachClub,
        syncCoachInviteCodeDoc,
        updateProfile
      } = await import("@/lib/authService");
      const { doc, getDoc } = await import("firebase/firestore");
      const { db } = await import("@/lib/firebase");

      let cloudData: any = null;
      if (typeof navigator === "undefined" || navigator.onLine) {
        try {
          const snap = await getDoc(doc(db, "users", user.uid));
          cloudData = snap.exists() ? snap.data() : null;
        } catch {
          cloudData = null;
        }
      }

      if (cloudData && isLinkedToExternalCoach(cloudData)) {
        return;
      }

      // If still an archer, promote via server-side `promoteToCoachClub` callable (never self-escalate via client write)
      if ((user.role === "archer" && !user.isClubCreator) || (cloudData && cloudData.role === "archer" && !cloudData.isClubCreator)) {
        try {
          const promoted = await promoteUserToCoachClub(user, { desiredRole: "coach" });
          if (onUserUpdate) onUserUpdate(promoted);
        } catch (promoteErr) {
          console.warn("Coach promotion skipped or deferred:", promoteErr);
        }
        return;
      }

      const cloudCode = cloudData?.clubInviteCode ? String(cloudData.clubInviteCode).trim() : "";
      const hasValidCloudCode = /^\d{6}$/.test(cloudCode);

      const finalCode = hasValidLocalCode
        ? localCode
        : hasValidCloudCode
        ? cloudCode
        : await generateUniqueClubInviteCode();
      const finalClubId = activeClubId;
      const cloudInSync =
        !!cloudData &&
        cloudData.clubInviteCode === finalCode &&
        cloudData.clubId === finalClubId &&
        cloudData.isClubCreator === true &&
        cloudData.role !== "archer";
      const localInSync =
        user.clubInviteCode === finalCode &&
        user.clubId === finalClubId &&
        user.isClubCreator === true &&
        user.role !== "archer";

      if (cloudInSync && localInSync) return;

      const updated = await updateProfile(user.uid, {
        clubInviteCode: finalCode,
        clubId: finalClubId,
        isClubCreator: true
      });
      await syncCoachInviteCodeDoc(updated).catch(() => {});
      if (!localInSync && onUserUpdate) {
        onUserUpdate(updated);
      }
    } catch (err) {
      console.error("Error asegurando código de 6 dígitos:", err);
    }
  }, [user, activeClubId, onUserUpdate]);

  // Sync 6-digit Coach invite code directory doc on mount when coach has a valid 6-digit code
  useEffect(() => {
    if (isLinkedToExternalCoach(user)) return;
    const code = (user?.clubInviteCode || "").trim();
    if (!/^\d{6}$/.test(code)) return;
    import("@/lib/authService")
      .then((m: any) => {
        if (typeof m.syncCoachInviteCodeDoc === "function") {
          m.syncCoachInviteCodeDoc(user).catch(() => {});
        }
      })
      .catch(() => {});
  }, [user?.uid, user?.clubInviteCode]);

  // Load real linked roster, cloud attendance, live/completed sessions, and active duels
  useEffect(() => {
    let isCancelled = false;
    let unsubNotifs: () => void = () => {};
    let unsubSessions: () => void = () => {};
    let unsubDuels: () => void = () => {};

    async function loadCoachData() {
      if (!isCancelled) setIsRefreshing(true);
      try {
        await purgeAllFictitiousData();

        // 0. Ensure Coach users/{uid} role & clubId are synced first so club-scoped Firestore rules pass
        await ensureClean6DigitCode();
        if (isCancelled) return;

        // 1. Get roster of real athletes linked to this coach/club
        const allUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
        let unlinkedIds = await getLocalSetting<string[]>(`unlinked_athletes_${activeClubId}`, []);

        let clubArchers = allUsers.filter((u) => isAthleteLinkedToCoach(u, unlinkedIds));
        if (!isCancelled && clubArchers.length > 0) {
          setAthletes(clubArchers);
        }

        // Pull any newly linked athletes directly from Firestore so Coach sees students immediately
        if (typeof navigator !== "undefined" && navigator.onLine) {
          try {
            const { collection, query, where, limit, getDocs } = await import("firebase/firestore");
            const { db } = await import("@/lib/firebase");
            const remoteAthletesMap = new Map<string, UserProfile>();

            const addRemoteDoc = (docSnap: any) => {
              const raw = docSnap.data();
              const uid = raw?.uid || docSnap.id;
              if (!raw || !uid || uid === user.uid) return;
              const data = { ...raw, uid } as UserProfile;
              if (!isFictitiousUser(data)) {
                remoteAthletesMap.set(uid, data);
              }
            };

            // Query 1: explicit coachId === user.uid
            try {
              const snapCoachId = await getDocs(
                query(collection(db, "users"), where("coachId", "==", user.uid), limit(300))
              );
              snapCoachId.forEach(addRemoteDoc);
            } catch (e) {
              console.warn("Query users by coachId failed:", e);
            }

            // Query 2: clubId === canonicalCoachClubId
            try {
              const snapCanonical = await getDocs(
                query(collection(db, "users"), where("clubId", "==", canonicalCoachClubId), limit(300))
              );
              snapCanonical.forEach(addRemoteDoc);
            } catch (e) {
              console.warn("Query users by canonicalCoachClubId failed:", e);
            }

            // Query 3: activeClubId if distinct from canonicalCoachClubId
            if (activeClubId && activeClubId !== canonicalCoachClubId) {
              try {
                const snapClub = await getDocs(
                  query(collection(db, "users"), where("clubId", "==", activeClubId), limit(300))
                );
                snapClub.forEach(addRemoteDoc);
              } catch (e) {
                console.warn("Query users by activeClubId failed:", e);
              }
            }

            // Query 4: superadmin bounded sample (full paginated directory lives in SuperAdmin panel)
            if (user.role === "superadmin") {
              try {
                const snapAll = await getDocs(query(collection(db, "users"), limit(50)));
                snapAll.forEach(addRemoteDoc);
              } catch (e) {
                console.warn("Query bounded users for superadmin failed:", e);
              }
            }

            const remoteAthletes = Array.from(remoteAthletesMap.values());
            if (remoteAthletes.length > 0) {
              const relinkedUids = new Set(
                remoteAthletes
                  .filter(
                    (r) =>
                      r.coachId === user.uid ||
                      r.clubId === activeClubId ||
                      r.clubId === canonicalCoachClubId
                  )
                  .map((r) => r.uid)
              );
              if (relinkedUids.size > 0 && unlinkedIds.some((id) => relinkedUids.has(id))) {
                unlinkedIds = unlinkedIds.filter((id) => !relinkedUids.has(id));
                await saveLocalSetting(`unlinked_athletes_${activeClubId}`, unlinkedIds);
              }

              const mergedMap = new Map<string, UserProfile>();
              for (const u of allUsers) {
                if (!isFictitiousUser(u)) mergedMap.set(u.uid, u);
              }
              for (const r of remoteAthletes) mergedMap.set(r.uid, r);
              const mergedUsers = Array.from(mergedMap.values());
              await saveLocalSetting("simulated_users", mergedUsers);
              clubArchers = mergedUsers.filter((u) => isAthleteLinkedToCoach(u, unlinkedIds));
            }
          } catch (err) {
            console.warn("Could not fetch club athletes from Firestore:", err);
          }
        }

        if (isCancelled) return;
        setAthletes(clubArchers);

        // 2. Load attendance for today (local + Firestore coach_records/ATT-<clubId>-<dateKey>)
        const dateKey = getLocalISODate();
        const localAttKey = `attendance_${activeClubId}_${dateKey}`;
        const savedAttendance = await getLocalSetting<Record<string, boolean>>(localAttKey, {});
        if (!isCancelled) {
          setAttendance(savedAttendance);
        }

        if (typeof navigator !== "undefined" && navigator.onLine) {
          try {
            const { doc, getDoc } = await import("firebase/firestore");
            const { db } = await import("@/lib/firebase");
            const attDocId = `ATT-${activeClubId}-${dateKey}`;
            const attSnap = await getDoc(doc(db, "coach_records", attDocId));
            if (attSnap.exists()) {
              const attData = attSnap.data();
              if (Array.isArray(attData?.presentUids)) {
                const cloudAttMap: Record<string, boolean> = {};
                for (const uid of attData.presentUids) {
                  if (typeof uid === "string" && uid) cloudAttMap[uid] = true;
                }
                await saveLocalSetting(localAttKey, cloudAttMap);
                if (!isCancelled) {
                  setAttendance(cloudAttMap);
                }
              }
            }
          } catch (attErr) {
            console.warn("Could not fetch cloud attendance:", attErr);
          }
        }

        // 3. Query sessions strictly by clubId, bounded by orderBy("timestamp", "desc"), limit(250)
        // with fallback query(..., limit(250)) if composite index is still warming.
        if (typeof navigator !== "undefined" && navigator.onLine && activeClubId) {
          try {
            const { collection, query, where, orderBy, limit, getDocs, onSnapshot } = await import(
              "firebase/firestore"
            );
            const { db } = await import("@/lib/firebase");

            const qClubSessOrdered = query(
              collection(db, "sessions"),
              where("clubId", "==", activeClubId),
              orderBy("timestamp", "desc"),
              limit(250)
            );
            const qClubSessFallback = query(
              collection(db, "sessions"),
              where("clubId", "==", activeClubId),
              limit(250)
            );

            let activeClubSessQuery = qClubSessOrdered;
            let snapClubSess;
            try {
              snapClubSess = await getDocs(qClubSessOrdered);
            } catch {
              activeClubSessQuery = qClubSessFallback;
              snapClubSess = await getDocs(qClubSessFallback);
            }

            for (const d of snapClubSess.docs) {
              const data = d.data();
              if (data && !isFictitiousSession(data, d.id)) {
                await saveLocalSession(d.id, { ...data, id: d.id, syncedAt: data?.syncedAt || Date.now() });
              }
            }

            // Live listener for active sessions (including isDraft: true live scoring)
            unsubSessions();
            const attachClubSessionsListener = (
              targetQuery: typeof qClubSessOrdered,
              allowFallback: boolean
            ) => {
              unsubSessions = onSnapshot(
                targetQuery,
                async (snap) => {
                  let changed = false;
                  for (const change of snap.docChanges()) {
                    if (change.type === "removed") {
                      if (snap.size < 250 && !snap.metadata?.fromCache) {
                        const existingLocal = await getLocalSession(change.doc.id);
                        if (existingLocal?.syncedAt) {
                          await deleteLocalSession(change.doc.id).catch(() => {});
                          changed = true;
                        }
                      }
                      continue;
                    }
                    const data = change.doc.data();
                    if (data && !isFictitiousSession(data, change.doc.id)) {
                      await saveLocalSession(change.doc.id, { ...data, id: change.doc.id, syncedAt: data?.syncedAt || Date.now() });
                      changed = true;
                    }
                  }
                  if (changed && !isCancelled) {
                    const latestUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
                    const latestUnlinked = await getLocalSetting<string[]>(
                      `unlinked_athletes_${activeClubId}`,
                      []
                    );
                    const latestArchers = latestUsers.filter((u) =>
                      isAthleteLinkedToCoach(u, latestUnlinked)
                    );
                    const latestUids = new Set(latestArchers.map((a) => a.uid));
                    const latestSessions = await getLocalSessions();
                    setSessions(filterAndSortClubSessions(latestSessions, latestUids, activeClubId));
                  }
                },
                () => {
                  if (allowFallback && !isCancelled) {
                    unsubSessions();
                    attachClubSessionsListener(qClubSessFallback, false);
                  }
                }
              );
            };
            attachClubSessionsListener(
              activeClubSessQuery,
              activeClubSessQuery === qClubSessOrdered
            );
          } catch (err) {
            console.warn("Could not fetch club sessions from Firestore:", err);
          }
        }

        const allSessions = await getLocalSessions();
        const linkedUids = new Set(clubArchers.map((a) => a.uid));
        if (!isCancelled) {
          setSessions(filterAndSortClubSessions(allSessions, linkedUids, activeClubId));
        }

        // 4. Subscribe to waiting active_duels scoped to Coach's club (bounded to 50 and compliant with Firestore security rules)
        if (typeof navigator !== "undefined" && navigator.onLine) {
          try {
            const { collection, query, where, limit, onSnapshot } = await import(
              "firebase/firestore"
            );
            const { db } = await import("@/lib/firebase");
            const effectiveClubId =
              activeClubId && activeClubId !== "CLB-DIRECTOR"
                ? activeClubId
                : (user.clubId || "").trim();
            const qActiveDuels = effectiveClubId
              ? query(
                  collection(db, "active_duels"),
                  where("status", "==", "waiting"),
                  where("clubId", "==", effectiveClubId),
                  limit(50)
                )
              : query(
                  collection(db, "active_duels"),
                  where("status", "==", "waiting"),
                  limit(50)
                );
            unsubDuels();
            unsubDuels = onSnapshot(
              qActiveDuels,
              (snap) => {
                if (isCancelled) return;
                const matches: any[] = [];
                snap.forEach((d) => {
                  const data = d.data();
                  if (!data) return;
                  const involvesClub =
                    linkedUids.has(data.creatorUid) ||
                    linkedUids.has(data.playerUid) ||
                    (effectiveClubId && data.clubId === effectiveClubId) ||
                    data.clubId === activeClubId ||
                    data.creatorUid === user.uid ||
                    data.playerUid === user.uid;
                  if (involvesClub) {
                    matches.push({ ...data, id: d.id });
                  }
                });
                matches.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
                setActiveDuels(matches);
              },
              () => {}
            );
          } catch (duelErr) {
            console.warn("Could not subscribe to active_duels:", duelErr);
          }
        }
      } finally {
        if (!isCancelled) {
          setIsRefreshing(false);
        }
      }
    }

    loadCoachData();

    // Listen for realtime database changes (new athlete sessions or roster updates synced from cloud)
    const refreshFromLocalDb = async () => {
      if (isCancelled) return;
      const allUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
      const unlinkedIds = await getLocalSetting<string[]>(`unlinked_athletes_${activeClubId}`, []);
      const clubArchers = allUsers.filter((u) => isAthleteLinkedToCoach(u, unlinkedIds));
      setAthletes(clubArchers);

      const linkedUids = new Set(clubArchers.map((a) => a.uid));
      const freshSessions = await getLocalSessions();
      setSessions(filterAndSortClubSessions(freshSessions, linkedUids, activeClubId));
    };

    const handleDbChange = async (e: any) => {
      if (
        !e.detail ||
        e.detail.store === "sessions_local" ||
        e.detail.store === "settings_local" ||
        e.detail.store === "simulated_users"
      ) {
        await refreshFromLocalDb();
      }
    };

    const handleRosterUpdated = () => {
      refreshFromLocalDb();
    };

    // Real-time listener for unread Coach Link Notifications inside the Coach Portal
    (async () => {
      try {
        if (typeof navigator !== "undefined" && !navigator.onLine) return;
        const { collection, query, where, onSnapshot } = await import("firebase/firestore");
        const { db } = await import("@/lib/firebase");
        const qNotifs = query(
          collection(db, "coach_notifications"),
          where("coachUid", "==", user.uid),
          where("read", "==", false)
        );
        unsubNotifs = onSnapshot(
          qNotifs,
          (snap) => {
            const list: CoachLinkNotification[] = [];
            snap.forEach((d) => {
              const data = d.data() as CoachLinkNotification;
              if (data && !data.read) {
                list.push({ ...data, id: d.id });
              }
            });
            list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            setLinkNotifications(list);
            if (list.length > 0) {
              loadCoachData();
            }
          },
          () => {}
        );
      } catch {
        // ignore
      }
    })();

    window.addEventListener("local-db-change", handleDbChange);
    window.addEventListener("users-roster-updated", handleRosterUpdated);
    return () => {
      isCancelled = true;
      unsubNotifs();
      unsubSessions();
      unsubDuels();
      window.removeEventListener("local-db-change", handleDbChange);
      window.removeEventListener("users-roster-updated", handleRosterUpdated);
    };
  }, [user, activeClubId, canonicalCoachClubId, ensureClean6DigitCode, isAthleteLinkedToCoach]);

  // Unlink athlete from club callback
  const handleUnlinkAthlete = async (athleteToUnlink: UserProfile) => {
    try {
      const targetUid = athleteToUnlink.uid;
      const unlinkTs = Date.now();

      // 1. Track unlinked UID locally for this club so realtime sync doesn't re-add stale cache
      const unlinkedKey = `unlinked_athletes_${activeClubId}`;
      const prevUnlinked = await getLocalSetting<string[]>(unlinkedKey, []);
      if (!prevUnlinked.includes(targetUid)) {
        await saveLocalSetting(unlinkedKey, [...prevUnlinked, targetUid]);
      }

      // 2. Purge/unlink assigned macrocycles & calendar events for this athlete
      try {
        await unlinkAndPurgePlan("*", targetUid);
      } catch (planErr) {
        console.warn("Error unlinking athlete plans:", planErr);
      }

      // 3. Clean club/coach fields locally in simulated_users (preserving athlete's optional clubName text)
      const unlinkFields = {
        clubId: null,
        clubLogo: "",
        clubInviteCode: "",
        joinedWithInviteCode: "",
        coachId: null,
        coachName: "",
        coachEmail: "",
        updatedAt: unlinkTs
      };

      const allUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
      const updatedUsers = allUsers.map((u) => {
        if (u.uid === targetUid) {
          return {
            ...u,
            ...unlinkFields
          } as UserProfile;
        }
        return u;
      });
      await saveLocalSetting("simulated_users", updatedUsers);

      // 4. Remove from active UI state and close detail sheet
      setAthletes((prev) => prev.filter((a) => a.uid !== targetUid));
      setSelectedAthlete(null);

      // 5. Detach athlete's sessions from this club locally and in Firestore so private history is no longer shared
      try {
        const { getLocalSessions, saveLocalSession } = await import("@/lib/db/indexedDB");
        const localSessions = await getLocalSessions();
        for (const s of localSessions) {
          if ((s.userId === targetUid || s.userUid === targetUid) && s.clubId) {
            await saveLocalSession(s.id, { ...s, clubId: null, updatedAt: unlinkTs });
          }
        }
        if (typeof navigator === "undefined" || navigator.onLine) {
          const { collection, query, where, limit, getDocs, doc, updateDoc } = await import("firebase/firestore");
          const { db } = await import("@/lib/firebase");
          const clubIdsToDetach = Array.from(
            new Set([activeClubId, canonicalCoachClubId, `CLB-${user.uid}`].filter(Boolean))
          );
          for (const cid of clubIdsToDetach) {
            const sessSnap = await getDocs(
              query(collection(db, "sessions"), where("clubId", "==", cid), limit(250))
            ).catch(() => null);
            if (sessSnap && !sessSnap.empty) {
              await Promise.allSettled(
                sessSnap.docs
                  .filter((d) => {
                    const ownerUid = (d.data() as any)?.userId || (d.data() as any)?.userUid;
                    return ownerUid === targetUid;
                  })
                  .map((d) => updateDoc(doc(db, "sessions", d.id), { clubId: null, updatedAt: unlinkTs }))
              );
            }
          }
        }
      } catch (sessErr) {
        console.warn("Session clubId detach warning on unlink:", sessErr);
      }

      // 6. Update ONLY permitted unlink fields via updateDoc in Firestore (or fallback to sync queue)
      let wroteDirectlyToCloud = false;
      try {
        if (typeof navigator === "undefined" || navigator.onLine) {
          const { doc, updateDoc } = await import("firebase/firestore");
          const { db } = await import("@/lib/firebase");
          await updateDoc(doc(db, "users", targetUid), unlinkFields);
          wroteDirectlyToCloud = true;
        }
      } catch (cloudErr) {
        console.warn("Direct cloud unlink updateDoc deferred to sync queue:", cloudErr);
      }

      if (!wroteDirectlyToCloud) {
        try {
          const { addToSyncQueue, generateResilientId } = await import("@/lib/db/indexedDB");
          const { runSync } = await import("@/lib/db/syncManager");
          await addToSyncQueue({
            id: generateResilientId("TXN"),
            collection: "users",
            operation: "UPDATE",
            payloadId: targetUid,
            payload: { uid: targetUid, ...unlinkFields },
            timestamp: unlinkTs
          });
          runSync();
        } catch (syncErr) {
          console.warn("Cloud sync skipped on unlink:", syncErr);
        }
      }
    } catch (err) {
      console.error("Error unlinking athlete:", err);
      await showOledAlert(
        tx(
          "No se pudo desvincular al alumno. Inténtalo de nuevo.",
          "Could not unlink the athlete. Please try again."
        )
      );
    }
  };

  // Create new athlete profile callback
  const handleCreateAthlete = async (newAthlete: UserProfile) => {
    try {
      await ensureClean6DigitCode();

      const athleteWithClub: UserProfile = {
        ...newAthlete,
        clubId: activeClubId,
        coachId: user.uid,
        coachName: user.fullName || t("roleCoach"),
        coachEmail: user.email || ""
      };

      const allUsers = await getLocalSetting<UserProfile[]>("simulated_users", []);
      const updatedList = [athleteWithClub, ...allUsers];
      await saveLocalSetting("simulated_users", updatedList);

      setAthletes((prev) => [athleteWithClub, ...prev]);

      try {
        const { addToSyncQueue, generateResilientId } = await import("@/lib/db/indexedDB");
        const { runSync } = await import("@/lib/db/syncManager");
        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "users",
          operation: "INSERT",
          payloadId: athleteWithClub.uid,
          payload: athleteWithClub,
          timestamp: Date.now()
        });
        runSync();
      } catch (syncErr) {
        console.warn("Cloud sync skipped:", syncErr);
      }

      await showOledAlert(
        tx(
          `¡Perfil de ${athleteWithClub.fullName} creado con éxito! Ya puedes ver su ficha y recibir sus resultados.`,
          `Profile for ${athleteWithClub.fullName} created! You can now view their card and receive their scores.`
        )
      );
    } catch (err) {
      console.error("Error creating athlete:", err);
      await showOledAlert(
        tx("Error al guardar el perfil del alumno.", "Error saving athlete profile.")
      );
    }
  };

  // Toggle Attendance (Local + Firestore coach_records/ATT-<clubId>-<dateKey>)
  const handleToggleAttendance = async (uid: string) => {
    const nextAttendance = {
      ...attendance,
      [uid]: !attendance[uid]
    };
    setAttendance(nextAttendance);

    const dateKey = getLocalISODate();
    await saveLocalSetting(`attendance_${activeClubId}_${dateKey}`, nextAttendance);

    const presentUids = Object.entries(nextAttendance)
      .filter(([, isPresent]) => Boolean(isPresent))
      .map(([athleteUid]) => athleteUid);

    const nowTs = Date.now();
    const attDocId = `ATT-${activeClubId}-${dateKey}`;
    const attPayload = {
      id: attDocId,
      coachId: user.uid,
      clubId: activeClubId,
      type: "attendance" as const,
      dateKey,
      presentUids,
      updatedAt: nowTs
    };

    try {
      if (typeof navigator === "undefined" || navigator.onLine) {
        const { doc, setDoc } = await import("firebase/firestore");
        const { db } = await import("@/lib/firebase");
        await setDoc(doc(db, "coach_records", attDocId), attPayload, { merge: true });
      }
    } catch (cloudErr) {
      console.warn("Direct cloud attendance write deferred to sync queue:", cloudErr);
    }

    try {
      const { addToSyncQueue, generateResilientId } = await import("@/lib/db/indexedDB");
      const { runSync } = await import("@/lib/db/syncManager");
      await addToSyncQueue({
        id: generateResilientId("TXN"),
        collection: "coach_records",
        operation: "UPDATE",
        payloadId: attDocId,
        payload: attPayload,
        timestamp: nowTs
      });
      runSync();
    } catch (syncErr) {
      console.warn("Attendance sync queue skipped:", syncErr);
    }
  };

  const handleUpgradeToPro = async () => {
    try {
      const res = await activateCoachLaunchPromo(user);
      if (res.success && res.updatedUser) {
        if (onUserUpdate) onUserUpdate(res.updatedUser);
        await showOledAlert(
          tx(
            "¡Coach PRO activado gratis por 30 días! Renuévalo sin costo cada mes.",
            "Coach PRO activated free for 30 days! Renew at no cost each month."
          )
        );
      }
    } catch (e: unknown) {
      console.error(e);
      const msg =
        e instanceof Error && e.message
          ? e.message
          : tx(
              "No se pudo activar Coach PRO en este momento.",
              "Could not activate Coach PRO right now."
            );
      await showOledAlert(msg);
    }
  };

  const handleRestoreSession = async (sessionId: string) => {
    try {
      const {
        getLocalSession,
        saveLocalSession,
        addToSyncQueue,
        generateResilientId
      } = await import("@/lib/db/indexedDB");
      const { runSync } = await import("@/lib/db/syncManager");

      const session = await getLocalSession(sessionId);
      if (session) {
        const restoredSession = {
          ...session,
          deletedByArcher: false,
          restoredByCoach: true
        };

        await saveLocalSession(sessionId, restoredSession);

        await addToSyncQueue({
          id: generateResilientId("TXN"),
          collection: "sessions",
          operation: "UPDATE",
          payloadId: sessionId,
          payload: restoredSession,
          timestamp: Date.now()
        });

        const list = await getLocalSessions();
        const linkedUids = new Set(athletes.map((a) => a.uid));
        setSessions(filterAndSortClubSessions(list, linkedUids, activeClubId));
        runSync();

        await showOledAlert(
          tx(
            "Sesión restituida correctamente. Se ha notificado al arquero.",
            "Session restored. The archer has been notified."
          )
        );
      }
    } catch (err) {
      console.error("Error restoring session:", err);
    }
  };

  // Get full club sessions and recent activity slice for Overview
  const clubSessions = sessions.filter(
    (s) => athletes.some((a) => a.uid === s.userId || a.uid === s.userUid) || s.clubId === activeClubId
  );
  const getRecentActivities = () => clubSessions.slice(0, 12);

  return (
    <div className="flex flex-col gap-3.5 min-h-[500px] pt-0.5">
      {/* Compact Director Identity & Invite Code Card */}
      <div className="bg-[#0D1017] p-3.5 rounded-2xl border border-white/[0.09] flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2.5 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-cyan-neon/10 border border-cyan-neon/25 flex items-center justify-center font-black text-cyan-neon text-sm shrink-0">
              {user.fullName ? user.fullName.substring(0, 2).toUpperCase() : "CH"}
            </div>
            <h2 className="text-white text-[16px] sm:text-[17.5px] font-black uppercase tracking-wide break-words leading-tight min-w-0">
              {t("roleCoach")} {user.fullName || t("navDirector")}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("open-coach-payment"))}
            className="text-[10px] bg-yellow-gold/10 hover:bg-yellow-gold/20 text-yellow-gold font-black uppercase px-2.5 py-1 rounded-full border border-yellow-gold/30 flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition"
          >
            <ShieldCheck size={11} />
            <span>{t("proBadge")}</span>
          </button>
        </div>

        {/* Slim Integrated Student Code Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#06080C] px-3 py-2 rounded-xl border border-white/[0.07]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] text-white uppercase font-bold tracking-wider whitespace-nowrap">
              {tx("Código Alumnos", "Student Code")}
            </span>
            <span className="text-[15px] tabular-nums font-black text-cyan-neon tracking-widest select-text whitespace-nowrap">
              {user.clubInviteCode && /^\d{6}$/.test(user.clubInviteCode)
                ? user.clubInviteCode
                : "······"}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const codeToShare =
                  user.clubInviteCode && /^\d{6}$/.test(user.clubInviteCode)
                    ? user.clubInviteCode
                    : "";
                if (!codeToShare) {
                  await showOledAlert(
                    tx(
                      "Tu código se está generando. Espera unos segundos e inténtalo de nuevo.",
                      "Your invite code is being generated. Please wait a moment and try again."
                    )
                  );
                  return;
                }
                const shareMessage = tx(
                  `Únete a mi equipo en ARCHERY 101010 THE APP usando mi código de Coach de 6 dígitos: ${codeToShare}`,
                  `Join my team on ARCHERY 101010 THE APP using my 6-digit Coach code: ${codeToShare}`
                );
                if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
                  try {
                    await navigator.share({
                      title: tx("Código de Coach · ARCHERY 101010", "Coach Invite Code · ARCHERY 101010"),
                      text: shareMessage
                    });
                    return;
                  } catch (err: any) {
                    if (err?.name === "AbortError") return;
                  }
                }
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  try {
                    await navigator.clipboard.writeText(codeToShare);
                    await showOledAlert(
                      tx(
                        `Código "${codeToShare}" copiado al portapapeles. Compártelo con tus alumnos para que se vinculen contigo.`,
                        `Code "${codeToShare}" copied to clipboard. Share it with your athletes so they can link with you.`
                      )
                    );
                  } catch {
                    await showOledAlert(shareMessage);
                  }
                } else {
                  await showOledAlert(shareMessage);
                }
              }}
              className="h-8 px-2.5 bg-[#121620] hover:bg-white/[0.08] border border-white/10 rounded-lg text-cyan-neon text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              title={tx("Compartir o copiar código para alumnos", "Share or copy student invite code")}
            >
              <Share2 size={12} />
              <span>{tx("Compartir", "Share")}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const confirmed = await showOledConfirm(
                  tx(
                    "¿Deseas borrar el código actual y generar uno nuevo de 6 dígitos para tus alumnos?",
                    "Generate a new 6-digit invite code for your athletes and replace the current one?"
                  )
                );
                if (confirmed) {
                  try {
                    const { rotateCoachClubInviteCode } = await import("@/lib/authService");
                    const { clubInviteCode: freshCode, updatedUser } =
                      await rotateCoachClubInviteCode(user);
                    if (onUserUpdate) onUserUpdate(updatedUser);
                    await showOledAlert(
                      tx(
                        `Nuevo código de 6 dígitos generado: ${freshCode}`,
                        `New 6-digit invite code generated: ${freshCode}`
                      )
                    );
                  } catch (err: unknown) {
                    console.error("Error al regenerar código:", err);
                    const msg =
                      err instanceof Error && err.message
                        ? err.message
                        : tx(
                            "No se pudo generar el nuevo código en este momento.",
                            "Could not generate a new invite code right now."
                          );
                    await showOledAlert(msg);
                  }
                }
              }}
              aria-label={tx("Generar nuevo código de 6 dígitos", "Generate new 6-digit code")}
              className="h-8 px-2 bg-[#121620] hover:bg-white/[0.08] border border-white/10 rounded-lg text-white hover:text-yellow-gold text-[10.5px] font-black uppercase tracking-wider flex items-center justify-center gap-1 transition cursor-pointer shrink-0 whitespace-nowrap"
              title={tx(
                "Cambiar y generar un nuevo código de 6 dígitos",
                "Reset and generate a new 6-digit invite code"
              )}
            >
              <RefreshCw size={11} className="shrink-0" />
              <span>{tx("Nuevo cód.", "New code")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Real-time New Linked Student Notification Banner */}
      <AnimatePresence>
        {linkNotifications.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex flex-col gap-2"
          >
            {linkNotifications.map((notif) => {
              const dismissNotif = async () => {
                setLinkNotifications((prev) => prev.filter((n) => n.id !== notif.id));
                try {
                  const { doc, setDoc } = await import("firebase/firestore");
                  const { db } = await import("@/lib/firebase");
                  await setDoc(
                    doc(db, "coach_notifications", notif.id),
                    { read: true },
                    { merge: true }
                  );
                } catch {
                  // ignore
                }
              };

              return (
                <div
                  key={notif.id}
                  className="bg-[#0B0E14] border border-cyan-neon/35 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start sm:items-center justify-between gap-2.5 min-w-0 flex-1">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-xl bg-cyan-neon/15 border border-cyan-neon/35 flex items-center justify-center text-cyan-neon shrink-0">
                        {(notif as any).type === "athlete_unlinked" ? (
                          <Users size={19} />
                        ) : (
                          <CheckCircle2 size={20} />
                        )}
                      </div>
                      <div className="flex flex-col min-w-0 flex-1 gap-0.5">
                        <span className="text-xs sm:text-[12.6px] font-black uppercase tracking-wider text-white leading-snug">
                          {(notif as any).type === "athlete_unlinked"
                            ? tx("Alumno Desvinculado", "Athlete Unlinked")
                            : tx("¡Nuevo Alumno Vinculado!", "New Linked Athlete!")}
                        </span>
                        <span className="text-[13.5px] font-bold uppercase tracking-wide text-white break-words leading-tight">
                          {notif.athleteName || t("roleAthlete")}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={dismissNotif}
                      className="sm:hidden p-1.5 rounded-xl bg-[#111620] border border-white/10 text-white hover:bg-white/10 cursor-pointer transition shrink-0"
                      title={tx("Descartar aviso", "Dismiss notice")}
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={async () => {
                        const targetAth = athletes.find((a) => a.uid === notif.athleteUid);
                        if (targetAth) {
                          setSelectedAthlete(targetAth);
                        } else {
                          setActiveTab("ATHLETES");
                        }
                        await dismissNotif();
                      }}
                      className="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-cyan-neon hover:bg-[#19c8ff] text-black font-black text-xs sm:text-[12.6px] uppercase tracking-wider cursor-pointer transition text-center"
                    >
                      {tx("Ver Ficha", "View Profile")}
                    </button>
                    <button
                      type="button"
                      onClick={dismissNotif}
                      className="hidden sm:flex p-2 rounded-xl bg-[#111620] border border-white/10 text-white hover:bg-white/10 cursor-pointer transition items-center justify-center"
                      title={tx("Descartar aviso", "Dismiss notice")}
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Tabs Panel Switcher: ALUMNOS | RESULTADOS | RESUMEN | PLANES | DUELOS */}
      <div className="grid grid-cols-5 bg-[#0A0C10] border border-white/[0.09] rounded-2xl p-1 shrink-0 gap-1">
        {[
          { id: "ATHLETES", label: tx("Alumnos", "Athletes"), icon: Users },
          { id: "SESSIONS", label: t("navResults"), icon: Award },
          { id: "OVERVIEW", label: tx("Resumen", "Overview"), icon: LayoutDashboard },
          { id: "MACROCYCLES", label: tx("Planes", "Plans"), icon: Calendar },
          { id: "DUELS", label: tx("Duelos", "Duels"), icon: Swords }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const cleanLabel = isEs
            ? tab.label
            : tab.label.replace(/\s*\([^)]*\)/g, "").trim() || tab.label;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as Tab)}
              className={`min-w-0 flex flex-col items-center justify-center gap-1 px-1 py-2.5 rounded-xl ${
                isEs
                  ? "text-[9.8px] min-[390px]:text-[10.4px] sm:text-[11.8px]"
                  : "text-[9.4px] min-[390px]:text-[10.2px] sm:text-[11.8px]"
              } font-black uppercase tracking-[-0.02em] sm:tracking-wider transition-all duration-200 cursor-pointer ${
                active
                  ? "bg-cyan-neon/12 border border-cyan-neon/35 text-cyan-neon"
                  : "text-white hover:bg-white/[0.04] border border-transparent"
              }`}
            >
              <Icon size={15} className={active ? "text-cyan-neon" : "text-white"} />
              <span className="block w-full text-center leading-tight break-words">
                {cleanLabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* Subtle Matte OLED Loading Skeleton when initial roster is syncing */}
      {isRefreshing && athletes.length === 0 && activeTab === "ATHLETES" && (
        <div className="flex flex-col gap-2.5" role="status" aria-label={t("loading")}>
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="bg-[#0D1017] px-3.5 py-3.5 rounded-2xl border border-white/[0.08] flex items-center justify-between gap-3 animate-pulse"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="w-10 h-10 rounded-full bg-[#121620] border border-white/[0.08] shrink-0" />
                <div className="flex flex-col gap-2 flex-1 min-w-0">
                  <div className="h-3.5 w-32 bg-white/10 rounded-md" />
                  <div className="h-2.5 w-48 bg-white/[0.06] rounded-md" />
                </div>
              </div>
              <div className="h-8 w-16 rounded-xl bg-white/[0.06] shrink-0" />
            </div>
          ))}
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1">
        {activeTab === "ATHLETES" && !(isRefreshing && athletes.length === 0) && (
          <CoachAthletesTab
            athletes={athletes}
            onViewAthlete={setSelectedAthlete}
            sessions={sessions}
            coachUid={user.uid}
            coachCountry={user.country}
            activeClubId={activeClubId}
            onCreateAthlete={handleCreateAthlete}
            onOpenPlanImporter={handleOpenPlanImporter}
          />
        )}

        {activeTab === "SESSIONS" && (
          <CoachSessionsTab athletes={athletes} sessions={sessions} />
        )}

        {activeTab === "OVERVIEW" && (
          <CoachOverviewTab
            user={user}
            athletes={athletes}
            attendance={attendance}
            onToggleAttendance={handleToggleAttendance}
            recentActivities={getRecentActivities()}
            allSessions={clubSessions}
            onViewAthlete={setSelectedAthlete}
            onNavigate={onNavigate}
          />
        )}

        {activeTab === "MACROCYCLES" && (
          <CoachMacrocycleTab
            user={user}
            onUpgrade={handleUpgradeToPro}
            athletes={athletes}
            sessions={sessions}
          />
        )}

        {activeTab === "DUELS" && (
          <CoachDuelsTab
            athletes={athletes}
            sessions={sessions}
            activeDuels={activeDuels}
          />
        )}
      </div>

      {/* Slide-up detail sheet drawer for athlete */}
      <AnimatePresence>
        {selectedAthlete && (
          <AthleteDetailSheet
            athlete={selectedAthlete}
            onClose={() => setSelectedAthlete(null)}
            sessions={sessions}
            coachUid={user.uid}
            activeClubId={activeClubId}
            onRestoreSession={handleRestoreSession}
            onUnlinkAthlete={handleUnlinkAthlete}
            onOpenPlanImporter={(athleteId) => {
              setSelectedAthlete(null);
              handleOpenPlanImporter(athleteId);
            }}
          />
        )}
      </AnimatePresence>

      {/* Direct Plan Importer Modal (lazy-loaded on demand) */}
      {showPlanImporter && (
        <PlanImporterModal
          isOpen={showPlanImporter}
          onClose={() => setShowPlanImporter(false)}
          user={user}
          coachViewMode={true}
          athletes={athletes}
          preselectedAthleteIds={importerPreselectedIds}
          onSuccess={handlePlanImportSuccess}
          titleOverride={tx(
            "Cargar Plan al Calendario del Alumno",
            "Load Plan to Athlete Calendar"
          )}
        />
      )}
    </div>
  );
}
